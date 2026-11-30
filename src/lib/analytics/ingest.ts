import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { classifyTouch, parseUserAgent, pathOf } from "@/lib/analytics/classify";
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
  orderNumber: string | null;
};

// Comma-separated IPs (or prefixes ending in ".") whose hits never count.
function ipExcluded(ip: string | null): boolean {
  if (!ip) return false;
  const list = (process.env.ANALYTICS_EXCLUDE_IPS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.some((entry) => (entry.endsWith(".") || entry.endsWith(":") ? ip.startsWith(entry) : ip === entry));
}

const ORDER_EVENTS = new Set(["order_created", "order_submitted"]);

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export async function ingestAnalyticsHit(hit: AnalyticsHit): Promise<void> {
  const now = new Date();
  const excludedNow = hit.ignore || ipExcluded(hit.ip);
  const isPageView = hit.event === "page_view";
  const path = pathOf(hit.pageUrl);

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
          country: hit.country,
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
