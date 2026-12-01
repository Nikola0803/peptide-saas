import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { classifyTouch, hostnameOf, parseUserAgent, pathMatches, pathOf } from "@/lib/analytics/classify";
import { attributeOrderByNumber } from "@/lib/analytics/attribution";

// Collector side of Analytics: turns one /api/t hit into the visitor and
// session rows the /analytics pages read. Called after the TrackingEvent row
// is written (that table keeps feeding the abandonment flows and pixels).

export type AnalyticsHit = {
  organizationId: string;
  brandId: string;
  event: string;
  visitorId: string;
  sessionId: string;
  pageUrl: string | null;
  referrer: string | null;
  ignore: boolean;
  ip: string | null;
  userAgent: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  hash: boolean;
  orderNumber: string | null;
};

// Per-store exclusion rules (Analytics → Settings), cached for a minute.
type Exclusions = { paths: string[]; ips: string[]; countries: string[]; hosts: string[] };
const exclusionCache = new Map<string, { at: number; value: Exclusions }>();
export function clearExclusionCache(brandId: string) {
  exclusionCache.delete(brandId);
}
async function exclusionsFor(brandId: string): Promise<Exclusions> {
  const hit = exclusionCache.get(brandId);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const row = await prisma.analyticsSettings.findUnique({ where: { brandId } }).catch(() => null);
  const value = {
    paths: row?.excludedPaths ?? [],
    ips: row?.excludedIps ?? [],
    countries: (row?.excludedCountries ?? []).map((c) => c.toUpperCase()),
    hosts: (row?.excludedHosts ?? []).map((h) => h.toLowerCase()),
  };
  exclusionCache.set(brandId, { at: Date.now(), value });
  return value;
}

function ipMatches(list: string[], ip: string | null): boolean {
  if (!ip) return false;
  return list.some((entry) => (entry.endsWith(".") || entry.endsWith(":") ? ip.startsWith(entry) : ip === entry));
}

/**
 * True when this hit must not count at all (store exclusion rules or the
 * ANALYTICS_EXCLUDE_IPS env): no session, no visitor, not in any report.
 */
export async function isExcludedHit(
  brandId: string,
  hit: { pageUrl: string | null; ip: string | null; country: string | null; hash: boolean }
): Promise<boolean> {
  const envIps = (process.env.ANALYTICS_EXCLUDE_IPS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (ipMatches(envIps, hit.ip)) return true;
  const ex = await exclusionsFor(brandId);
  if (ipMatches(ex.ips, hit.ip)) return true;
  if (hit.country && ex.countries.includes(hit.country.toUpperCase())) return true;
  const host = hostnameOf(hit.pageUrl);
  if (host && ex.hosts.includes(host)) return true;
  const path = pathOf(hit.pageUrl, hit.hash);
  return ex.paths.some((p) => pathMatches(p, path));
}

const ORDER_EVENTS = new Set(["order_created", "order_submitted"]);

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export async function ingestAnalyticsHit(hit: AnalyticsHit): Promise<void> {
  const now = new Date();
  const excludedNow = hit.ignore;
  const isPageView = hit.event === "page_view";
  const path = pathOf(hit.pageUrl, hit.hash);

  // Heartbeat: only keeps "live" accurate, never creates rows.
  if (hit.event === "ping") {
    await prisma.analyticsSession.updateMany({
      where: { sessionKey: hit.sessionId, brandId: hit.brandId },
      data: { lastSeenAt: now },
    });
    return;
  }

  const touch = classifyTouch(hit.pageUrl, hit.referrer);
  const ua = parseUserAgent(hit.userAgent);

  const visitorWhere = { brandId_visitorId: { brandId: hit.brandId, visitorId: hit.visitorId } };
  const upsertVisitor = () =>
    prisma.analyticsVisitor.upsert({
      where: visitorWhere,
      create: {
        organizationId: hit.organizationId,
        brandId: hit.brandId,
        visitorId: hit.visitorId,
        firstChannel: touch.channel,
        firstSource: touch.source,
        firstMedium: touch.medium,
        firstCampaign: touch.campaign,
        firstReferrer: touch.referrer,
        firstLandingPath: path,
        country: hit.country,
        device: ua.device,
        excluded: excludedNow,
      },
      update: { lastSeenAt: now, ...(excludedNow ? { excluded: true } : {}) },
    });
  let visitor;
  try {
    visitor = await upsertVisitor();
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    visitor = await upsertVisitor(); // lost a create race with a parallel hit
  }
  const excluded = excludedNow || visitor.excluded;

  let session = await prisma.analyticsSession.findUnique({ where: { sessionKey: hit.sessionId } });
  if (session && session.brandId !== hit.brandId) return; // key reused across stores: ignore

  if (!session) {
    try {
      session = await prisma.analyticsSession.create({
        data: {
          organizationId: hit.organizationId,
          brandId: hit.brandId,
          sessionKey: hit.sessionId,
          visitorId: hit.visitorId,
          channel: touch.channel,
          source: touch.source,
          medium: touch.medium,
          campaign: touch.campaign,
          term: touch.term,
          content: touch.content,
          referrer: touch.referrer,
          landingPath: path,
          lastPath: path,
          hostname: hostnameOf(hit.pageUrl),
          visitNumber: visitor.sessions + 1,
          country: hit.country,
          region: hit.region,
          city: hit.city,
          device: ua.device,
          browser: ua.browser,
          os: ua.os,
          pageviews: isPageView ? 1 : 0,
          eventNames: [hit.event],
          excluded,
        },
      });
      await prisma.analyticsVisitor.update({ where: visitorWhere, data: { sessions: { increment: 1 } } });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      session = await prisma.analyticsSession.findUnique({ where: { sessionKey: hit.sessionId } });
      if (!session) return;
      await updateSession(session, hit.event, isPageView, path, excluded, now);
    }
  } else {
    await updateSession(session, hit.event, isPageView, path, excluded, now);
  }

  if (ORDER_EVENTS.has(hit.event) && hit.orderNumber) {
    await attributeOrderByNumber(hit.brandId, hit.orderNumber, hit.visitorId, "event").catch(() => {});
  }
}

async function updateSession(
  session: { id: string; eventNames: string[]; excluded: boolean },
  event: string,
  isPageView: boolean,
  path: string,
  excluded: boolean,
  now: Date
) {
  await prisma.analyticsSession.update({
    where: { id: session.id },
    data: {
      lastSeenAt: now,
      ...(isPageView ? { pageviews: { increment: 1 }, lastPath: path } : {}),
      ...(!session.eventNames.includes(event) ? { eventNames: { push: event } } : {}),
      ...(excluded && !session.excluded ? { excluded: true } : {}),
    },
  });
}

/** Staff identified themselves (CRM user email) or asked to be ignored: drop their visits. */
export async function excludeVisitor(brandId: string, visitorId: string): Promise<void> {
  await prisma.$transaction([
    prisma.analyticsVisitor.updateMany({ where: { brandId, visitorId }, data: { excluded: true } }),
    prisma.analyticsSession.updateMany({ where: { brandId, visitorId }, data: { excluded: true } }),
  ]);
}
