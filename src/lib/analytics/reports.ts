import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { convertCents } from "@/lib/expenses";
import type { StoreCurrency } from "@/lib/store-currency";

// Read side of Analytics. Everything is computed from AnalyticsSession
// (traffic) and OrderTouchAttribution + Order (money), scoped to the
// store(s) in view, own/staff traffic excluded. Days are UTC.

export type Scope = {
  organizationId: string;
  brandIds: string[] | null; // null = every store in the org
  start: Date;
  end: Date;
  display: StoreCurrency;
  currencyByBrand: Map<string, StoreCurrency>;
};

export const RANGES = [
  { value: "today", label: "Today", days: 0 },
  { value: "7d", label: "7 days", days: 7 },
  { value: "30d", label: "30 days", days: 30 },
  { value: "90d", label: "90 days", days: 90 },
  { value: "365d", label: "12 months", days: 365 },
] as const;

export function resolveRange(value: string | undefined, now = new Date()) {
  const r = RANGES.find((x) => x.value === value) ?? RANGES[2];
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = r.days === 0 ? todayStart : new Date(todayStart.getTime() - (r.days - 1) * 86400000);
  return { ...r, start, end: new Date(now.getTime() + 60000) };
}

function where(scope: Scope, alias = "s") {
  const a = Prisma.raw(`"${alias}"`);
  return Prisma.sql`${a}."organizationId" = ${scope.organizationId}
    ${scope.brandIds ? Prisma.sql`AND ${a}."brandId" IN (${Prisma.join(scope.brandIds.length ? scope.brandIds : ["-"])})` : Prisma.empty}
    AND ${a}."startedAt" >= ${scope.start} AND ${a}."startedAt" < ${scope.end}
    AND ${a}."excluded" = false`;
}

const num = (v: unknown) => (typeof v === "bigint" ? Number(v) : typeof v === "number" ? v : Number(v ?? 0));

export async function trafficTotals(scope: Scope) {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT count(*) AS sessions,
           count(DISTINCT s."visitorId") AS visitors,
           coalesce(sum(s."pageviews"), 0) AS pageviews,
           count(*) FILTER (WHERE s."pageviews" <= 1 AND cardinality(array_remove(array_remove(s."eventNames", 'page_view'), 'ping')) = 0) AS bounces,
           coalesce(avg(extract(epoch FROM (s."lastSeenAt" - s."startedAt"))), 0) AS avg_seconds
    FROM "AnalyticsSession" s WHERE ${where(scope)}`;
  const r = rows[0] ?? {};
  return {
    sessions: num(r.sessions),
    visitors: num(r.visitors),
    pageviews: num(r.pageviews),
    bounceRate: num(r.sessions) ? num(r.bounces) / num(r.sessions) : 0,
    avgSeconds: num(r.avg_seconds),
  };
}

export async function dailySeries(scope: Scope) {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT to_char(date_trunc('day', s."startedAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
           count(DISTINCT s."visitorId") AS visitors, count(*) AS sessions
    FROM "AnalyticsSession" s WHERE ${where(scope)}
    GROUP BY 1 ORDER BY 1`;
  return rows.map((r) => ({ day: String(r.day), visitors: num(r.visitors), sessions: num(r.sessions) }));
}

export const DIMENSIONS = {
  channel: { label: "Channel", session: "channel", first: "firstChannel", last: "lastChannel" },
  source: { label: "Source", session: "source", first: "firstSource", last: "lastSource" },
  campaign: { label: "Campaign", session: "campaign", first: "firstCampaign", last: "lastCampaign" },
  landing: { label: "Landing page", session: "landingPath", first: "firstLandingPath", last: "lastLandingPath" },
  referrer: { label: "Referrer", session: "referrer", first: null, last: null },
  page: { label: "Exit page", session: "lastPath", first: null, last: null },
  country: { label: "Country", session: "country", first: null, last: null },
  device: { label: "Device", session: "device", first: null, last: null },
  browser: { label: "Browser", session: "browser", first: null, last: null },
  os: { label: "OS", session: "os", first: null, last: null },
} as const;
export type Dimension = keyof typeof DIMENSIONS;

export async function trafficBy(scope: Scope, dim: Dimension, limit = 50) {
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

/** Orders placed in range (not refunded), with their touch attribution if linked. */
async function ordersInRange(scope: Scope) {
  return prisma.order.findMany({
    where: {
      organizationId: scope.organizationId,
      ...(scope.brandIds ? { brandId: { in: scope.brandIds } } : {}),
      placedAt: { gte: scope.start, lt: scope.end },
      status: { not: "REFUNDED" },
    },
    select: {
      id: true,
      brandId: true,
      status: true,
      grossCents: true,
      netProfitCents: true,
      touchAttribution: true,
    },
  });
}

export type MoneyRow = { orders: number; paidOrders: number; revenue: number; profit: number };
const emptyMoney = (): MoneyRow => ({ orders: 0, paidOrders: 0, revenue: 0, profit: 0 });

export async function revenueSummary(scope: Scope, dim: Dimension | null, model: "first" | "last") {
  const orders = await ordersInRange(scope);
  const total = emptyMoney();
  const unattributed = emptyMoney();
  const byKey = new Map<string, MoneyRow>();
  const field = dim ? DIMENSIONS[dim][model] : null;
  const paidVisitors = new Set<string>();
  for (const o of orders) {
    const paid = o.status === "COMPLETED" || o.status === "PROCESSING";
    const from = scope.currencyByBrand.get(o.brandId) ?? "USD";
    const add = (m: MoneyRow) => {
      m.orders += 1;
      if (paid) {
        m.paidOrders += 1;
        m.revenue += convertCents(o.grossCents, from, scope.display);
        m.profit += convertCents(o.netProfitCents ?? 0, from, scope.display);
      }
    };
    add(total);
    const t = o.touchAttribution;
    if (!t) {
      add(unattributed);
      continue;
    }
    if (paid) paidVisitors.add(t.visitorId);
    if (field) {
      const key = String((t as Record<string, unknown>)[field] ?? "(none)");
      const m = byKey.get(key) ?? emptyMoney();
      add(m);
      byKey.set(key, m);
    }
  }
  return { total, unattributed, byKey, paidVisitors, attributedOrders: total.orders - unattributed.orders };
}

export const FUNNEL_STEPS = [
  { key: "visit", label: "Visited", events: null },
  { key: "product", label: "Viewed a product", events: ["view_content"] },
  { key: "cart", label: "Added to cart", events: ["add_to_cart"] },
  { key: "checkout", label: "Started checkout", events: ["begin_checkout"] },
  { key: "order", label: "Placed order", events: ["order_created", "order_submitted"] },
] as const;

/** Visitor-level funnel: a visitor counts at a step if any of their visits in range reached it. */
export async function funnel(scope: Scope, channel: string | null) {
  const ch = channel ? Prisma.sql`AND s."channel" = ${channel}` : Prisma.empty;
  const rows = await prisma.$queryRaw<any[]>`
    SELECT count(DISTINCT s."visitorId") AS visit,
           count(DISTINCT s."visitorId") FILTER (WHERE 'view_content' = ANY(s."eventNames")) AS product,
           count(DISTINCT s."visitorId") FILTER (WHERE 'add_to_cart' = ANY(s."eventNames")) AS cart,
           count(DISTINCT s."visitorId") FILTER (WHERE 'begin_checkout' = ANY(s."eventNames")) AS checkout,
           count(DISTINCT s."visitorId") FILTER (WHERE s."eventNames" && ARRAY['order_created','order_submitted']) AS "order",
           count(DISTINCT s."visitorId") FILTER (WHERE 'research_gate_view' = ANY(s."eventNames")) AS gate_view,
           count(DISTINCT s."visitorId") FILTER (WHERE 'research_gate_accept' = ANY(s."eventNames")) AS gate_accept
    FROM "AnalyticsSession" s WHERE ${where(scope)} ${ch}`;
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

/** Every event name seen (custom goals included), by visits and visitors. */
export async function goals(scope: Scope) {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT e.name AS name, count(DISTINCT s."id") AS sessions, count(DISTINCT s."visitorId") AS visitors
    FROM "AnalyticsSession" s, unnest(s."eventNames") AS e(name)
    WHERE ${where(scope)} AND e.name NOT IN ('page_view', 'ping')
    GROUP BY 1 ORDER BY 3 DESC LIMIT 60`;
  return rows.map((r) => ({ name: String(r.name), sessions: num(r.sessions), visitors: num(r.visitors) }));
}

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
