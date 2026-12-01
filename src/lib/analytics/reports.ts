import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normCity, normCountry, normState } from "@/lib/analytics/geo-names";
import { convertCents } from "@/lib/expenses";
import type { StoreCurrency } from "@/lib/store-currency";
import { pathMatches } from "@/lib/analytics/classify";

// Read side of Analytics. Traffic comes from AnalyticsSession (one row per
// visit) and TrackingEvent (individual hits, joined to their visit by
// sessionKey); money from OrderTouchAttribution + Order. Everything is scoped
// to the store(s) in view, own/staff/excluded traffic left out, and narrowed
// by the active filters. Days are UTC.

// ---------------------------------------------------------------------------
// Filters: ?f_<key>=value (or =!value for "is not"). Stack with AND.
// ---------------------------------------------------------------------------

export const FILTER_KEYS = {
  channel: { label: "Channel", column: "channel" },
  source: { label: "Source", column: "source" },
  campaign: { label: "Campaign", column: "campaign" },
  referrer: { label: "Referrer", column: "referrer" },
  entry: { label: "Entry page", column: "landingPath" },
  exit: { label: "Exit page", column: "lastPath" },
  hostname: { label: "Hostname", column: "hostname" },
  country: { label: "Country", column: "country" },
  region: { label: "Region", column: "region" },
  city: { label: "City", column: "city" },
  device: { label: "Device", column: "device" },
  browser: { label: "Browser", column: "browser" },
  os: { label: "OS", column: "os" },
  page: { label: "Visited page", column: null }, // any page_view in the visit
  goal: { label: "Completed goal", column: null }, // event name in the visit
  visit: { label: "Visitor type", column: null }, // new | returning
} as const;
export type FilterKey = keyof typeof FILTER_KEYS;
export type Filters = Partial<Record<FilterKey, string>>;

export function parseFilters(sp: Record<string, string | undefined>): Filters {
  const out: Filters = {};
  for (const key of Object.keys(FILTER_KEYS) as FilterKey[]) {
    const v = sp[`f_${key}`];
    if (v && v.trim()) out[key] = v.trim().slice(0, 300);
  }
  return out;
}

export type Scope = {
  organizationId: string;
  brandIds: string[] | null; // null = every store in the org
  start: Date;
  end: Date;
  display: StoreCurrency;
  currencyByBrand: Map<string, StoreCurrency>;
  filters: Filters;
};

export const RANGES = [
  { value: "30m", label: "Now", minutes: 30 },
  { value: "today", label: "Today", days: 0 },
  { value: "24h", label: "24h", minutes: 24 * 60 },
  { value: "7d", label: "7 days", days: 7 },
  { value: "30d", label: "30 days", days: 30 },
  { value: "90d", label: "90 days", days: 90 },
  { value: "365d", label: "12 months", days: 365 },
] as const;

const DAY = 86400000;
const dayStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** Range from ?range=..., or ?from=YYYY-MM-DD&to=YYYY-MM-DD (custom, inclusive). */
export function resolveRange(sp: { range?: string; from?: string; to?: string }, now = new Date()) {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (sp.from && iso.test(sp.from)) {
    const start = new Date(`${sp.from}T00:00:00Z`);
    const toDay = sp.to && iso.test(sp.to) ? new Date(`${sp.to}T00:00:00Z`) : dayStart(now);
    const end = new Date(Math.max(start.getTime() + DAY, toDay.getTime() + DAY));
    return { value: "custom", label: `${sp.from} → ${sp.to ?? "today"}`, start, end, hourly: end.getTime() - start.getTime() <= 2 * DAY };
  }
  const r = RANGES.find((x) => x.value === sp.range) ?? RANGES[4];
  const end = new Date(now.getTime() + 60000);
  let start: Date;
  if ("minutes" in r) start = new Date(now.getTime() - r.minutes * 60000);
  else if (r.days === 0) start = dayStart(now);
  else start = new Date(dayStart(now).getTime() - (r.days - 1) * DAY);
  return { value: r.value as string, label: r.label as string, start, end, hourly: end.getTime() - start.getTime() <= 2 * DAY };
}

export function previousScope(scope: Scope): Scope {
  const len = scope.end.getTime() - scope.start.getTime();
  return { ...scope, start: new Date(scope.start.getTime() - len), end: scope.start };
}

const brandClause = (scope: Scope, a: Prisma.Sql) =>
  scope.brandIds ? Prisma.sql`AND ${a}."brandId" IN (${Prisma.join(scope.brandIds.length ? scope.brandIds : ["-"])})` : Prisma.empty;

function filterClause(f: Filters, alias: string): Prisma.Sql {
  const a = Prisma.raw(`"${alias}"`);
  const parts: Prisma.Sql[] = [];
  for (const [key, raw] of Object.entries(f) as [FilterKey, string][]) {
    if (!raw) continue;
    const negate = raw.startsWith("!");
    const value = negate ? raw.slice(1) : raw;
    const def = FILTER_KEYS[key];
    let cond: Prisma.Sql;
    if (key === "visit") {
      cond = value === "new" ? Prisma.sql`${a}."visitNumber" = 1` : Prisma.sql`${a}."visitNumber" > 1`;
    } else if (key === "goal") {
      cond = Prisma.sql`${value} = ANY(${a}."eventNames")`;
    } else if (key === "page") {
      const like = value.includes("*") ? value.replace(/\*/g, "%") : value;
      cond = Prisma.sql`EXISTS (SELECT 1 FROM "TrackingEvent" pe WHERE pe."sessionKey" = ${a}."sessionKey" AND pe."eventName" = 'page_view' AND pe."path" LIKE ${like})`;
    } else {
      const col = Prisma.raw(`"${alias}"."${def.column}"`);
      cond = value === "(none)" ? Prisma.sql`${col} IS NULL` : Prisma.sql`${col} = ${value}`;
    }
    parts.push(negate ? Prisma.sql`AND NOT (${cond})` : Prisma.sql`AND ${cond}`);
  }
  return parts.length ? Prisma.join(parts, " ") : Prisma.empty;
}

/** WHERE clause over AnalyticsSession aliased `alias`, with filters. */
function where(scope: Scope, alias = "s") {
  const a = Prisma.raw(`"${alias}"`);
  return Prisma.sql`${a}."organizationId" = ${scope.organizationId}
    ${brandClause(scope, a)}
    AND ${a}."startedAt" >= ${scope.start} AND ${a}."startedAt" < ${scope.end}
    AND ${a}."excluded" = false
    ${filterClause(scope.filters, alias)}`;
}

const num = (v: unknown) => (typeof v === "bigint" ? Number(v) : typeof v === "number" ? v : Number(v ?? 0));

// ---------------------------------------------------------------------------
// Traffic
// ---------------------------------------------------------------------------

export async function trafficTotals(scope: Scope) {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT count(*) AS sessions,
           count(DISTINCT s."visitorId") AS visitors,
           coalesce(sum(s."pageviews"), 0) AS pageviews,
           count(*) FILTER (WHERE s."pageviews" <= 1 AND cardinality(array_remove(array_remove(s."eventNames", 'page_view'), 'ping')) = 0) AS bounces,
           coalesce(avg(extract(epoch FROM (s."lastSeenAt" - s."startedAt"))), 0) AS avg_seconds,
           count(DISTINCT s."visitorId") FILTER (WHERE s."eventNames" && ARRAY['order_created','order_submitted']) AS converted
    FROM "AnalyticsSession" s WHERE ${where(scope)}`;
  const r = rows[0] ?? {};
  return {
    sessions: num(r.sessions),
    visitors: num(r.visitors),
    pageviews: num(r.pageviews),
    bounceRate: num(r.sessions) ? num(r.bounces) / num(r.sessions) : 0,
    avgSeconds: num(r.avg_seconds),
    convertedVisitors: num(r.converted),
  };
}

export type SeriesPoint = {
  bucket: string;
  visitors: number;
  sessions: number;
  converted: number;
  bounces: number;
  seconds: number;
  revenue: number;
  profit: number;
};

/** Per day (or per hour for ranges of 2 days or less), money included. */
export async function series(scope: Scope, hourly: boolean): Promise<SeriesPoint[]> {
  const unit = Prisma.raw(hourly ? "'hour'" : "'day'");
  const fmt = Prisma.raw(hourly ? "'YYYY-MM-DD\"T\"HH24'" : "'YYYY-MM-DD'");
  const rows = await prisma.$queryRaw<any[]>`
    SELECT to_char(date_trunc(${unit}, s."startedAt" AT TIME ZONE 'UTC'), ${fmt}) AS bucket,
           count(DISTINCT s."visitorId") AS visitors, count(*) AS sessions,
           count(DISTINCT s."visitorId") FILTER (WHERE s."eventNames" && ARRAY['order_created','order_submitted']) AS converted,
           count(*) FILTER (WHERE s."pageviews" <= 1 AND cardinality(array_remove(array_remove(s."eventNames", 'page_view'), 'ping')) = 0) AS bounces,
           coalesce(sum(extract(epoch FROM (s."lastSeenAt" - s."startedAt"))), 0) AS seconds
    FROM "AnalyticsSession" s WHERE ${where(scope)}
    GROUP BY 1 ORDER BY 1`;
  const byBucket = new Map<string, SeriesPoint>();
  for (const r of rows) {
    byBucket.set(String(r.bucket), {
      bucket: String(r.bucket),
      visitors: num(r.visitors),
      sessions: num(r.sessions),
      converted: num(r.converted),
      bounces: num(r.bounces),
      seconds: num(r.seconds),
      revenue: 0,
      profit: 0,
    });
  }
  const { orders } = await loadOrders(scope);
  for (const o of orders) {
    if (!o.paid) continue;
    const iso = o.placedAt.toISOString();
    const key = hourly ? iso.slice(0, 13) : iso.slice(0, 10);
    const p = byBucket.get(key) ?? { bucket: key, visitors: 0, sessions: 0, converted: 0, bounces: 0, seconds: 0, revenue: 0, profit: 0 };
    p.revenue += o.revenue;
    p.profit += o.profit;
    byBucket.set(key, p);
  }
  // Fill empty buckets so the chart has a continuous axis.
  const step = hourly ? 3600000 : DAY;
  const first = hourly ? Math.floor(scope.start.getTime() / step) * step : dayStart(scope.start).getTime();
  const out: SeriesPoint[] = [];
  for (let t = first; t < scope.end.getTime() && out.length < 800; t += step) {
    const iso = new Date(t).toISOString();
    const key = hourly ? iso.slice(0, 13) : iso.slice(0, 10);
    out.push(byBucket.get(key) ?? { bucket: key, visitors: 0, sessions: 0, converted: 0, bounces: 0, seconds: 0, revenue: 0, profit: 0 });
  }
  return out;
}

export const DIMENSIONS = {
  channel: { label: "Channel", session: "channel", first: "firstChannel", last: "lastChannel", filter: "channel" },
  source: { label: "Source", session: "source", first: "firstSource", last: "lastSource", filter: "source" },
  referrer: { label: "Referrer", session: "referrer", first: null, last: null, filter: "referrer" },
  campaign: { label: "Campaign", session: "campaign", first: "firstCampaign", last: "lastCampaign", filter: "campaign" },
  landing: { label: "Entry page", session: "landingPath", first: "firstLandingPath", last: "lastLandingPath", filter: "entry" },
  page: { label: "Exit page", session: "lastPath", first: null, last: null, filter: "exit" },
  hostname: { label: "Hostname", session: "hostname", first: null, last: null, filter: "hostname" },
  country: { label: "Country", session: "country", first: null, last: null, filter: "country" },
  region: { label: "Region", session: "region", first: null, last: null, filter: "region" },
  city: { label: "City", session: "city", first: null, last: null, filter: "city" },
  device: { label: "Device", session: "device", first: null, last: null, filter: "device" },
  browser: { label: "Browser", session: "browser", first: null, last: null, filter: "browser" },
  os: { label: "OS", session: "os", first: null, last: null, filter: "os" },
} as const;
export type Dimension = keyof typeof DIMENSIONS;

export type TrafficRow = { key: string; visitors: number; sessions: number; carts: number; checkouts: number; orders: number };

export async function trafficBy(scope: Scope, dim: Dimension, limit = 50): Promise<TrafficRow[]> {
  const col = Prisma.raw(`s."${DIMENSIONS[dim].session}"`);
  const rows = await prisma.$queryRaw<any[]>`
    SELECT coalesce(${col}, '(none)') AS key,
           count(DISTINCT s."visitorId") AS visitors, count(*) AS sessions,
           count(*) FILTER (WHERE 'add_to_cart' = ANY(s."eventNames")) AS carts,
           count(*) FILTER (WHERE 'begin_checkout' = ANY(s."eventNames")) AS checkouts,
           count(*) FILTER (WHERE s."eventNames" && ARRAY['order_created','order_submitted']) AS orders
    FROM "AnalyticsSession" s WHERE ${where(scope)}
    GROUP BY 1 ORDER BY visitors DESC, sessions DESC LIMIT ${limit}`;
  return rows.map((r) => ({
    key: String(r.key),
    visitors: num(r.visitors),
    sessions: num(r.sessions),
    carts: num(r.carts),
    checkouts: num(r.checkouts),
    orders: num(r.orders),
  }));
}

/** Every page viewed (not only entry/exit), from individual page_view hits. */
export async function pagesBy(scope: Scope, limit = 50) {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT e."path" AS key, count(*) AS views, count(DISTINCT s."visitorId") AS visitors,
           count(DISTINCT s."id") FILTER (WHERE s."eventNames" && ARRAY['order_created','order_submitted']) AS orders
    FROM "TrackingEvent" e JOIN "AnalyticsSession" s ON s."sessionKey" = e."sessionKey"
    WHERE ${where(scope)} AND e."eventName" = 'page_view' AND e."path" IS NOT NULL
    GROUP BY 1 ORDER BY visitors DESC, views DESC LIMIT ${limit}`;
  return rows.map((r) => ({ key: String(r.key), views: num(r.views), visitors: num(r.visitors), orders: num(r.orders) }));
}

/** Clicks on links to other sites. */
export async function outboundBy(scope: Scope, limit = 30) {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT coalesce(e."properties"->>'url', '(unknown)') AS key, count(*) AS clicks, count(DISTINCT s."visitorId") AS visitors
    FROM "TrackingEvent" e JOIN "AnalyticsSession" s ON s."sessionKey" = e."sessionKey"
    WHERE ${where(scope)} AND e."eventName" = 'outbound_click'
    GROUP BY 1 ORDER BY visitors DESC, clicks DESC LIMIT ${limit}`;
  return rows.map((r) => ({ key: String(r.key), clicks: num(r.clicks), visitors: num(r.visitors) }));
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

type LoadedOrder = {
  id: string;
  brandId: string;
  placedAt: Date;
  paid: boolean;
  revenue: number; // display currency, products paid
  profit: number;
  attribution: Record<string, unknown> | null;
  visitorId: string | null;
  contactId: string | null;
  shipCountry: string | null;
  shipState: string | null;
  shipCity: string | null;
};

const filtersActive = (f: Filters) => Object.values(f).some(Boolean);

/** Visitors with at least one matching visit in range (only computed when filters are on). */
async function matchingVisitors(scope: Scope): Promise<Set<string> | null> {
  if (!filtersActive(scope.filters)) return null;
  const rows = await prisma.$queryRaw<{ v: string }[]>`
    SELECT DISTINCT s."visitorId" AS v FROM "AnalyticsSession" s WHERE ${where(scope)}`;
  return new Set(rows.map((r) => r.v));
}

/**
 * Orders placed in range (not refunded). With filters on, only orders whose
 * buyer had a visit matching the filters in range.
 */
async function loadOrders(scope: Scope): Promise<{ orders: LoadedOrder[]; filtered: boolean }> {
  const raw = await prisma.order.findMany({
    where: {
      organizationId: scope.organizationId,
      ...(scope.brandIds ? { brandId: { in: scope.brandIds } } : {}),
      placedAt: { gte: scope.start, lt: scope.end },
      status: { not: "REFUNDED" },
    },
    select: {
      id: true, brandId: true, status: true, placedAt: true, grossCents: true, netProfitCents: true, touchAttribution: true,
      contactId: true, shipToCountry: true, shipToState: true, shipToCity: true,
    },
  });
  const allowed = await matchingVisitors(scope);
  const orders: LoadedOrder[] = [];
  for (const o of raw) {
    const vid = o.touchAttribution?.visitorId ?? null;
    if (allowed && (!vid || !allowed.has(vid))) continue;
    const from = scope.currencyByBrand.get(o.brandId) ?? "USD";
    orders.push({
      id: o.id,
      brandId: o.brandId,
      placedAt: o.placedAt,
      paid: o.status === "COMPLETED" || o.status === "PROCESSING",
      revenue: convertCents(o.grossCents, from, scope.display),
      profit: convertCents(o.netProfitCents ?? 0, from, scope.display),
      attribution: (o.touchAttribution as unknown as Record<string, unknown>) ?? null,
      visitorId: vid,
      contactId: o.contactId ?? null,
      shipCountry: o.shipToCountry ?? null,
      shipState: o.shipToState ?? null,
      shipCity: o.shipToCity ?? null,
    });
  }
  return { orders, filtered: !!allowed };
}

export type MoneyRow = { orders: number; paidOrders: number; revenue: number; profit: number };
const emptyMoney = (): MoneyRow => ({ orders: 0, paidOrders: 0, revenue: 0, profit: 0 });

export async function revenueSummary(scope: Scope, dim: Dimension | null, model: "first" | "last") {
  const { orders } = await loadOrders(scope);
  const total = emptyMoney();
  const unattributed = emptyMoney();
  const byKey = new Map<string, MoneyRow>();
  const field = dim ? DIMENSIONS[dim][model] : null;
  const paidVisitors = new Set<string>();
  const revenueByVisitor = new Map<string, number>();
  for (const o of orders) {
    const add = (m: MoneyRow) => {
      m.orders += 1;
      if (o.paid) {
        m.paidOrders += 1;
        m.revenue += o.revenue;
        m.profit += o.profit;
      }
    };
    add(total);
    if (!o.attribution || !o.visitorId) {
      add(unattributed);
      continue;
    }
    if (o.paid) {
      paidVisitors.add(o.visitorId);
      revenueByVisitor.set(o.visitorId, (revenueByVisitor.get(o.visitorId) ?? 0) + o.revenue);
    }
    if (field) {
      const key = String(o.attribution[field] ?? "(none)");
      const m = byKey.get(key) ?? emptyMoney();
      add(m);
      byKey.set(key, m);
    }
  }
  return { total, unattributed, byKey, paidVisitors, revenueByVisitor, attributedOrders: total.orders - unattributed.orders };
}

// ---------------------------------------------------------------------------
// Funnels and goals
// ---------------------------------------------------------------------------

/** Visitor-level standard funnel: a visitor counts at a step if any visit in range reached it. */
export async function funnel(scope: Scope, channel: string | null) {
  const s2: Scope = channel ? { ...scope, filters: { ...scope.filters, channel } } : scope;
  const rows = await prisma.$queryRaw<any[]>`
    SELECT count(DISTINCT s."visitorId") AS visit,
           count(DISTINCT s."visitorId") FILTER (WHERE 'view_content' = ANY(s."eventNames")) AS product,
           count(DISTINCT s."visitorId") FILTER (WHERE 'add_to_cart' = ANY(s."eventNames")) AS cart,
           count(DISTINCT s."visitorId") FILTER (WHERE 'begin_checkout' = ANY(s."eventNames")) AS checkout,
           count(DISTINCT s."visitorId") FILTER (WHERE s."eventNames" && ARRAY['order_created','order_submitted']) AS "order",
           count(DISTINCT s."visitorId") FILTER (WHERE 'research_gate_view' = ANY(s."eventNames")) AS gate_view,
           count(DISTINCT s."visitorId") FILTER (WHERE 'research_gate_accept' = ANY(s."eventNames")) AS gate_accept
    FROM "AnalyticsSession" s WHERE ${where(s2)}`;
  const r = rows[0] ?? {};
  return {
    visit: num(r.visit),
    product: num(r.product),
    cart: num(r.cart),
    checkout: num(r.checkout),
    order: num(r.order),
    gateView: num(r.gate_view),
    gateAccept: num(r.gate_accept),
  };
}

/** Pages where visits that never added to cart ended. */
export async function exitPagesBeforeCart(scope: Scope, limit = 15) {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT coalesce(s."lastPath", s."landingPath") AS path, count(*) AS sessions
    FROM "AnalyticsSession" s
    WHERE ${where(scope)} AND NOT ('add_to_cart' = ANY(s."eventNames"))
    GROUP BY 1 ORDER BY 2 DESC LIMIT ${limit}`;
  return rows.map((r) => ({ path: String(r.path), sessions: num(r.sessions) }));
}

export const HIDDEN_EVENTS = ["page_view", "ping", "identify"];

/** Every event name seen (custom goals included), by visits and visitors. */
export async function goals(scope: Scope) {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT e.name AS name, count(DISTINCT s."id") AS sessions, count(DISTINCT s."visitorId") AS visitors
    FROM "AnalyticsSession" s, unnest(s."eventNames") AS e(name)
    WHERE ${where(scope)} AND e.name NOT IN ('page_view', 'ping')
    GROUP BY 1 ORDER BY 3 DESC LIMIT 80`;
  return rows.map((r) => ({ name: String(r.name), sessions: num(r.sessions), visitors: num(r.visitors) }));
}

/** One goal: completions over time, properties sent with it, sources of completers, and orders. */
export async function goalDetail(scope: Scope, name: string, hourly: boolean) {
  const unit = Prisma.raw(hourly ? "'hour'" : "'day'");
  const fmt = Prisma.raw(hourly ? "'YYYY-MM-DD\"T\"HH24'" : "'YYYY-MM-DD'");
  const [totals, byDay, props, channels, pages] = await Promise.all([
    prisma.$queryRaw<any[]>`
      SELECT count(*) AS completions, count(DISTINCT s."visitorId") AS visitors
      FROM "TrackingEvent" e JOIN "AnalyticsSession" s ON s."sessionKey" = e."sessionKey"
      WHERE ${where(scope)} AND e."eventName" = ${name}`,
    prisma.$queryRaw<any[]>`
      SELECT to_char(date_trunc(${unit}, e."createdAt" AT TIME ZONE 'UTC'), ${fmt}) AS bucket,
             count(*) AS completions, count(DISTINCT s."visitorId") AS visitors
      FROM "TrackingEvent" e JOIN "AnalyticsSession" s ON s."sessionKey" = e."sessionKey"
      WHERE ${where(scope)} AND e."eventName" = ${name}
      GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<any[]>`
      SELECT p.key AS key, p.value AS value, count(*) AS completions, count(DISTINCT s."visitorId") AS visitors
      FROM "TrackingEvent" e JOIN "AnalyticsSession" s ON s."sessionKey" = e."sessionKey",
           jsonb_each_text(CASE WHEN jsonb_typeof(e."properties") = 'object' THEN e."properties" ELSE '{}'::jsonb END) AS p(key, value)
      WHERE ${where(scope)} AND e."eventName" = ${name} AND p.key NOT IN ('goal', 'items', 'truncated', 'keys')
      GROUP BY 1, 2 ORDER BY 1, 4 DESC`,
    prisma.$queryRaw<any[]>`
      SELECT s."channel" AS key, count(DISTINCT s."visitorId") AS visitors
      FROM "AnalyticsSession" s WHERE ${where(scope)} AND ${name} = ANY(s."eventNames")
      GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
    prisma.$queryRaw<any[]>`
      SELECT coalesce(e."path", '(none)') AS key, count(*) AS completions
      FROM "TrackingEvent" e JOIN "AnalyticsSession" s ON s."sessionKey" = e."sessionKey"
      WHERE ${where(scope)} AND e."eventName" = ${name}
      GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
  ]);
  const properties = new Map<string, { value: string; completions: number; visitors: number }[]>();
  for (const r of props) {
    const list = properties.get(String(r.key)) ?? [];
    if (list.length < 15) list.push({ value: String(r.value), completions: num(r.completions), visitors: num(r.visitors) });
    properties.set(String(r.key), list);
  }
  return {
    completions: num(totals[0]?.completions),
    visitors: num(totals[0]?.visitors),
    series: byDay.map((r) => ({ bucket: String(r.bucket), completions: num(r.completions), visitors: num(r.visitors) })),
    properties,
    channels: channels.map((r) => ({ key: String(r.key), visitors: num(r.visitors) })),
    pages: pages.map((r) => ({ key: String(r.key), completions: num(r.completions) })),
  };
}

export type FunnelStep = { type: "page" | "goal"; value: string; label?: string };

export function parseFunnelSteps(text: string): FunnelStep[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 10)
    .map((l) => {
      const m = l.match(/^(page|goal)\s*:\s*(.+)$/i);
      if (m) return { type: m[1].toLowerCase() as "page" | "goal", value: m[2].trim() };
      return l.startsWith("/") ? { type: "page" as const, value: l } : { type: "goal" as const, value: l };
    });
}

/**
 * Custom funnel: visitors who did step 1, then step 2 later, and so on
 * (in order, within the range). Page steps accept * wildcards. Revenue per
 * step = paid orders by visitors who reached it.
 */
export async function customFunnel(scope: Scope, steps: FunnelStep[]) {
  const goalNames = steps.filter((s) => s.type === "goal").map((s) => s.value);
  const hasPages = steps.some((s) => s.type === "page");
  const names = [...new Set([...goalNames, ...(hasPages ? ["page_view"] : [])])];
  const result = steps.map((s) => ({ step: s, visitors: 0, revenue: 0, topChannel: "" as string, channels: new Map<string, number>() }));
  if (names.length === 0) return result;
  const rows = await prisma.$queryRaw<{ v: string; n: string; p: string | null; t: Date; c: string }[]>`
    SELECT s."visitorId" AS v, e."eventName" AS n, e."path" AS p, e."createdAt" AS t, s."channel" AS c
    FROM "TrackingEvent" e JOIN "AnalyticsSession" s ON s."sessionKey" = e."sessionKey"
    WHERE ${where(scope)} AND e."eventName" IN (${Prisma.join(names)})
    ORDER BY s."visitorId", e."createdAt" LIMIT 300000`;
  const money = await revenueSummary(scope, null, "last");
  let i = 0;
  while (i < rows.length) {
    const v = rows[i].v;
    let stepIdx = 0;
    let firstChannel = rows[i].c;
    for (; i < rows.length && rows[i].v === v; i++) {
      if (stepIdx >= steps.length) continue;
      const st = steps[stepIdx];
      const r = rows[i];
      const hit = st.type === "goal" ? r.n === st.value : r.n === "page_view" && !!r.p && pathMatches(st.value, r.p);
      if (hit) {
        if (stepIdx === 0) firstChannel = r.c;
        const res = result[stepIdx];
        res.visitors++;
        res.revenue += money.revenueByVisitor.get(v) ?? 0;
        res.channels.set(firstChannel, (res.channels.get(firstChannel) ?? 0) + 1);
        stepIdx++;
      }
    }
  }
  for (const r of result) r.topChannel = [...r.channels.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  return result;
}

// ---------------------------------------------------------------------------
// Live, visitors, journeys
// ---------------------------------------------------------------------------

export async function liveSessions(organizationId: string, brandIds: string[] | null) {
  return prisma.analyticsSession.findMany({
    where: {
      organizationId,
      ...(brandIds ? { brandId: { in: brandIds } } : {}),
      excluded: false,
      lastSeenAt: { gte: new Date(Date.now() - 5 * 60 * 1000) },
    },
    orderBy: { lastSeenAt: "desc" },
    take: 200,
  });
}

/** Recent hits across live visits, newest first (Live event log). */
export async function liveEvents(organizationId: string, brandIds: string[] | null, limit = 40) {
  return prisma.$queryRaw<any[]>`
    SELECT e."eventName" AS name, e."path" AS path, e."createdAt" AS at, s."country" AS country, s."device" AS device,
           s."channel" AS channel, s."visitorId" AS "visitorId", s."brandId" AS "brandId"
    FROM "TrackingEvent" e JOIN "AnalyticsSession" s ON s."sessionKey" = e."sessionKey"
    WHERE s."organizationId" = ${organizationId}
      ${brandIds ? Prisma.sql`AND s."brandId" IN (${Prisma.join(brandIds.length ? brandIds : ["-"])})` : Prisma.empty}
      AND s."excluded" = false AND e."createdAt" >= ${new Date(Date.now() - 30 * 60 * 1000)}
    ORDER BY e."createdAt" DESC LIMIT ${limit}`;
}

/** Visitors with a visit in range, optionally only those who completed `goal` ("order" = placed an order). */
export async function visitorList(scope: Scope, goal: string | null, limit = 100) {
  const goalCond =
    goal === "order"
      ? Prisma.sql`AND s."eventNames" && ARRAY['order_created','order_submitted']`
      : goal
        ? Prisma.sql`AND ${goal} = ANY(s."eventNames")`
        : Prisma.empty;
  const rows = await prisma.$queryRaw<any[]>`
    SELECT s."visitorId" AS "visitorId", s."brandId" AS "brandId", count(*) AS visits, sum(s."pageviews") AS pageviews,
           max(s."lastSeenAt") AS "lastSeen", min(s."startedAt") AS "firstInRange",
           (array_agg(s."country" ORDER BY s."startedAt"))[1] AS country,
           (array_agg(s."device" ORDER BY s."startedAt"))[1] AS device,
           (array_agg(s."channel" ORDER BY s."startedAt"))[1] AS channel,
           (array_agg(coalesce(s."campaign", s."source") ORDER BY s."startedAt"))[1] AS source
    FROM "AnalyticsSession" s WHERE ${where(scope)} ${goalCond}
    GROUP BY 1, 2 ORDER BY max(s."lastSeenAt") DESC LIMIT ${limit}`;
  return rows.map((r) => ({
    visitorId: String(r.visitorId),
    brandId: String(r.brandId),
    visits: num(r.visits),
    pageviews: num(r.pageviews),
    lastSeen: new Date(r.lastSeen),
    country: r.country as string | null,
    device: r.device as string | null,
    channel: String(r.channel),
    source: String(r.source ?? ""),
  }));
}

/** Everything known about one visitor: first touch, every visit with its hits, linked contact and orders. */
export async function visitorProfile(organizationId: string, brandIds: string[] | null, visitorId: string) {
  const visitors = await prisma.analyticsVisitor.findMany({
    where: { organizationId, visitorId, ...(brandIds ? { brandId: { in: brandIds } } : {}) },
  });
  if (visitors.length === 0) return null;
  const brandSet = visitors.map((v) => v.brandId);
  const [sessions, events, attributions, contact] = await Promise.all([
    prisma.analyticsSession.findMany({ where: { visitorId, brandId: { in: brandSet } }, orderBy: { startedAt: "desc" }, take: 100 }),
    prisma.trackingEvent.findMany({
      where: { visitorId, brandId: { in: brandSet } },
      orderBy: { createdAt: "asc" },
      take: 2000,
      select: { eventName: true, path: true, createdAt: true, sessionKey: true, properties: true, valueCents: true },
    }),
    prisma.orderTouchAttribution.findMany({
      where: { visitorId, brandId: { in: brandSet } },
      include: { order: { select: { id: true, externalOrderNumber: true, orderSeq: true, status: true, grossCents: true, netProfitCents: true, placedAt: true, brandId: true } } },
    }),
    prisma.contact.findFirst({ where: { organizationId, lastVisitorId: visitorId }, select: { id: true, email: true, name: true } }),
  ]);
  return { visitor: visitors[0], sessions, events, attributions, contact };
}

// ---------------------------------------------------------------------------
// Sales map: where paid orders ship to (country → state → city), next to
// where visitors browse from (IP geo), so conversion per state is visible.
// ---------------------------------------------------------------------------

export type GeoRow = {
  key: string;
  orders: number;
  paidOrders: number;
  revenue: number;
  profit: number;
  customers: number;
  visitors: number;
};

export async function salesGeo(scope: Scope, country: string | null) {
  const { orders } = await loadOrders(scope);
  const visits = await prisma.$queryRaw<{ country: string | null; region: string | null; city: string | null; visitors: bigint }[]>`
    SELECT s."country", s."region", s."city", COUNT(DISTINCT s."visitorId") AS visitors
    FROM "AnalyticsSession" s WHERE ${where(scope)}
    GROUP BY 1, 2, 3`;

  type Acc = GeoRow & { contacts: Set<string> };
  const mk = (key: string): Acc => ({ key, orders: 0, paidOrders: 0, revenue: 0, profit: 0, customers: 0, visitors: 0, contacts: new Set() });
  const bump = (map: Map<string, Acc>, key: string, o: LoadedOrder) => {
    const r = map.get(key) ?? mk(key);
    r.orders += 1;
    if (o.paid) {
      r.paidOrders += 1;
      r.revenue += o.revenue;
      r.profit += o.profit;
      r.contacts.add(o.contactId ?? o.id);
    }
    map.set(key, r);
  };

  const countries = new Map<string, Acc>();
  const states = new Map<string, Acc>();
  const cities = new Map<string, Acc>();
  let noAddress = 0;
  for (const o of orders) {
    const c = normCountry(o.shipCountry);
    if (!c) {
      noAddress += 1;
      continue;
    }
    bump(countries, c, o);
    if (country && c === country) {
      bump(states, normState(c, o.shipState) ?? "(unknown)", o);
      const city = normCity(o.shipCity);
      const st = normState(c, o.shipState);
      bump(cities, city ? `${city}|${st ?? ""}` : "(unknown)|", o);
    }
  }
  for (const v of visits) {
    const c = normCountry(v.country);
    if (!c) continue;
    const n = num(v.visitors);
    (countries.get(c) ?? countries.set(c, mk(c)).get(c)!).visitors += n;
    if (country && c === country) {
      const st = normState(c, v.region) ?? "(unknown)";
      (states.get(st) ?? states.set(st, mk(st)).get(st)!).visitors += n;
      if (v.city) {
        const key = `${normCity(v.city)}|${normState(c, v.region) ?? ""}`;
        (cities.get(key) ?? cities.set(key, mk(key)).get(key)!).visitors += n;
      }
    }
  }
  const out = (m: Map<string, Acc>): GeoRow[] =>
    [...m.values()]
      .map(({ contacts, ...r }) => ({ ...r, customers: contacts.size }))
      .sort((a, b) => b.revenue - a.revenue || b.paidOrders - a.paidOrders || b.visitors - a.visitors);
  return { countries: out(countries), states: out(states), cities: out(cities), noAddress, totalOrders: orders.length };
}

/** Chart notes in range: this store's own plus notes for every store. */
export async function notesInRange(scope: Scope) {
  const from = new Date(Date.UTC(scope.start.getUTCFullYear(), scope.start.getUTCMonth(), scope.start.getUTCDate()));
  return prisma.analyticsNote.findMany({
    where: {
      organizationId: scope.organizationId,
      day: { gte: from, lt: scope.end },
      ...(scope.brandIds ? { OR: [{ brandId: null }, { brandId: { in: scope.brandIds } }] } : {}),
    },
    orderBy: { day: "asc" },
    select: { id: true, day: true, text: true, brandId: true },
  });
}
