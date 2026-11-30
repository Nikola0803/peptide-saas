import { prisma } from "@/lib/prisma";

// Links a CRM order to the visitor who placed it, saving their first touch
// (the visit that first brought them) and last touch (the last visit before
// the order that was not plain "Direct", within 30 days, GA's "last
// non-direct click" rule, so a buyer who clicked an email and came back by
// typing the URL still credits the email).
//
// Three ways an order gets linked, best first:
//   checkout: the storefront's server forwards the _cc_vid cookie with the
//             checkout call (exact).
//   event:    the browser's order_created / order_submitted hit carries the
//             order number (exact, but lost if the pixel is blocked).
//   email:    the job matches the buyer's Contact.lastVisitorId (set by the
//             pixel's identify call at checkout); a fallback.
// The first link wins; later ones are ignored.

const LAST_TOUCH_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

export type LinkVia = "checkout" | "event" | "email";

export async function attributeOrder(orderId: string, visitorId: string, via: LinkVia): Promise<boolean> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, brandId: true, organizationId: true, placedAt: true, touchAttribution: { select: { id: true } } },
  });
  if (!order || order.touchAttribution) return false;

  const visitor = await prisma.analyticsVisitor.findUnique({
    where: { brandId_visitorId: { brandId: order.brandId, visitorId } },
  });
  if (!visitor) return false;

  // Sessions up to a few minutes after placement (the order hit can land
  // just after the order row is written).
  const cutoff = new Date(order.placedAt.getTime() + 5 * 60 * 1000);
  const sessions = await prisma.analyticsSession.findMany({
    where: { brandId: order.brandId, visitorId, startedAt: { lte: cutoff } },
    orderBy: { startedAt: "desc" },
    take: 200,
    select: { sessionKey: true, startedAt: true, channel: true, source: true, medium: true, campaign: true, landingPath: true },
  });
  const lookback = order.placedAt.getTime() - LAST_TOUCH_LOOKBACK_MS;
  const last =
    sessions.find((s) => s.channel !== "Direct" && s.startedAt.getTime() >= lookback) ??
    sessions[0] ??
    null;

  try {
    await prisma.orderTouchAttribution.create({
      data: {
        orderId: order.id,
        organizationId: order.organizationId,
        brandId: order.brandId,
        visitorId,
        linkedVia: via,
        firstChannel: visitor.firstChannel,
        firstSource: visitor.firstSource,
        firstMedium: visitor.firstMedium,
        firstCampaign: visitor.firstCampaign,
        firstLandingPath: visitor.firstLandingPath,
        firstSeenAt: visitor.firstSeenAt,
        lastChannel: last?.channel ?? visitor.firstChannel,
        lastSource: last?.source ?? visitor.firstSource,
        lastMedium: last ? last.medium : visitor.firstMedium,
        lastCampaign: last ? last.campaign : visitor.firstCampaign,
        lastLandingPath: last?.landingPath ?? visitor.firstLandingPath,
        lastSessionKey: last?.sessionKey ?? null,
        sessionsToConvert: Math.max(1, sessions.length),
      },
    });
    return true;
  } catch {
    return false; // unique: another path linked it first
  }
}

export async function attributeOrderByNumber(brandId: string, orderNumber: string, visitorId: string, via: LinkVia) {
  const n = orderNumber.trim();
  if (!n) return false;
  const seq = /^\d+$/.test(n) && n.length < 10 ? Number(n) : null;
  const order = await prisma.order.findFirst({
    where: { brandId, OR: [{ externalOrderNumber: n }, ...(seq ? [{ orderSeq: seq }] : [])] },
    select: { id: true },
  });
  return order ? attributeOrder(order.id, visitorId, via) : false;
}

/** Job fallback: link recent unattributed orders through the buyer's last known visitor id. */
export async function backfillOrderAttribution(days = 14): Promise<number> {
  const orders = await prisma.order.findMany({
    where: {
      placedAt: { gte: new Date(Date.now() - days * 86400000) },
      touchAttribution: null,
      contact: { lastVisitorId: { not: null } },
    },
    select: { id: true, contact: { select: { lastVisitorId: true } } },
    take: 300,
    orderBy: { placedAt: "desc" },
  });
  let linked = 0;
  for (const o of orders) {
    const vid = o.contact?.lastVisitorId;
    if (vid && (await attributeOrder(o.id, vid, "email"))) linked++;
  }
  return linked;
}
