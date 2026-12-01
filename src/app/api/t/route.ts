import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { relayToMeta, relayToTiktok, relayToGa4 } from "@/lib/tracking-relay";
import { isBot, pathOf } from "@/lib/analytics/classify";
import { excludeVisitor, ingestAnalyticsHit, isExcludedHit } from "@/lib/analytics/ingest";

// eslint-disable-next-line @typescript-eslint/no-require-imports
let geoip: null | { lookup: (ip: string) => { country: string; region?: string; city?: string } | null } = null;
// Loaded with a runtime require so webpack doesn't bundle it (bundled, it
// can't find its .dat files next to __dirname and every lookup is lost).
try { geoip = eval("require")("geoip-lite"); } catch { /* data files absent */ }

const DEFAULT_ALLOWED_ORIGINS = [
  "https://evlvpeptides.com",
  "https://www.evlvpeptides.com",
];

// Every brand's own domain (and its www. form) may post, so a new store
// (e.g. evlvpeptides.com.au) works without an env change. Cached briefly.
let brandOrigins: { at: number; origins: string[] } = { at: 0, origins: [] };
async function loadBrandOrigins(): Promise<string[]> {
  if (Date.now() - brandOrigins.at < 5 * 60 * 1000) return brandOrigins.origins;
  const brands = await prisma.brand.findMany({ select: { domain: true } }).catch(() => []);
  const origins = brands.flatMap((b) => {
    const d = b.domain?.toLowerCase().trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
    return d ? [`https://${d}`, `https://www.${d}`] : [];
  });
  brandOrigins = { at: Date.now(), origins };
  return origins;
}

async function corsHeaders(req: NextRequest) {
  const configured = process.env.TRACKING_ALLOWED_ORIGINS?.split(",").map((origin) => origin.trim()).filter(Boolean) ?? [];
  const allowed = new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured, ...(await loadBrandOrigins())]);
  const origin = req.headers.get("origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Credentials": "true",
    "Vary": "Origin",
  };
  if (origin && allowed.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

export async function OPTIONS(req: NextRequest) {
  const headers = await corsHeaders(req);
  if (!headers["Access-Control-Allow-Origin"]) {
    return NextResponse.json({ error: "Origin not allowed" }, { status: 403, headers });
  }
  return new NextResponse(null, { status: 204, headers });
}

// POST /api/t
// body: { publicKey, event, visitorId, valueCents?, currency?, pageUrl?, clickIds?, email? }
//
// Called by the embed snippet (see /webhooks — no, /tracking-pixels — page
// for the exact <script> tag). `publicKey` identifies the brand without
// exposing anything secret; it's fine to ship in client-side JS. This
// endpoint logs the event, then fires the server-side relay to whichever
// ad platforms this brand has configured — that relay is what still
// attributes a conversion even when the visitor's browser blocks
// client-side pixels.
export async function POST(req: NextRequest) {
  const headers = await corsHeaders(req);
  if (req.headers.get("origin") && !headers["Access-Control-Allow-Origin"]) {
    return NextResponse.json({ error: "Origin not allowed" }, { status: 403, headers });
  }
  const body = await req.json().catch(() => null);
  if (!body?.publicKey || !body?.event || !body?.visitorId) {
    return NextResponse.json({ error: "publicKey, event, and visitorId are required" }, { status: 400, headers });
  }

  const config = await prisma.trackingConfig.findUnique({
    where: { publicKey: body.publicKey },
    include: { brand: true },
  });
  if (!config) {
    return NextResponse.json({ error: "Unknown tracking key" }, { status: 404, headers });
  }

  // Bots and crawlers: accepted (so they don't retry) but never stored,
  // counted or relayed to ad platforms.
  const userAgent = req.headers.get("user-agent");
  if (isBot(userAgent)) {
    return NextResponse.json({ ok: true }, { headers });
  }

  // Hits relayed by a store's first-party proxy (/api/s/e on the storefront)
  // carry the visitor's own IP and the host's geo in x-cc-* headers; direct
  // hits use the connection's forwarded IP. Either can be spoofed, which only
  // affects this store's own analytics, same as posting a fake event.
  const proxied = req.headers.get("x-cc-proxied") === "1";
  const ip =
    (proxied ? req.headers.get("x-cc-client-ip")?.trim().slice(0, 64) : null) ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    null;
  const geo = ip ? geoip?.lookup(ip) ?? null : null;
  const hdrGeo = (name: string) => {
    const v = proxied ? req.headers.get(name) : null;
    if (!v) return null;
    try {
      return decodeURIComponent(v).slice(0, 80);
    } catch {
      return v.slice(0, 80);
    }
  };
  const proxiedCountry = hdrGeo("x-cc-geo-country");
  const country =
    proxiedCountry?.toUpperCase().slice(0, 2) || req.headers.get("cf-ipcountry")?.toUpperCase().slice(0, 2) || geo?.country || null;
  const sameCountry = !proxiedCountry || proxiedCountry.toUpperCase() === geo?.country;
  const analyticsHit = {
    organizationId: config.brand.organizationId,
    brandId: config.brandId,
    event: String(body.event).slice(0, 64),
    visitorId: String(body.visitorId).slice(0, 64),
    sessionId: typeof body.sessionId === "string" ? body.sessionId.slice(0, 64) : "",
    pageUrl: typeof body.pageUrl === "string" ? body.pageUrl.slice(0, 1000) : null,
    referrer: typeof body.referrer === "string" ? body.referrer.slice(0, 1000) : null,
    ignore: body.ignore === true,
    ip,
    userAgent,
    country: country && country !== "XX" && country !== "T1" ? country : null,
    region: hdrGeo("x-cc-geo-region") || (sameCountry ? geo?.region : null) || null,
    city: hdrGeo("x-cc-geo-city") || (sameCountry ? geo?.city : null) || null,
    hash: body.hash === true,
    orderNumber: body.order_number ?? body.orderNumber ? String(body.order_number ?? body.orderNumber).slice(0, 64) : null,
  };

  // Store exclusion rules (paths, IPs, countries, hosts): the hit still feeds
  // the pixels and abandonment flows, but never Analytics.
  if (analyticsHit.sessionId && (await isExcludedHit(config.brandId, analyticsHit).catch(() => false))) {
    analyticsHit.sessionId = "";
  }

  // Heartbeat from an open tab: only refreshes "live visitors", no event row.
  if (body.event === "ping") {
    if (analyticsHit.sessionId) await ingestAnalyticsHit(analyticsHit).catch(() => {});
    return NextResponse.json({ ok: true }, { headers });
  }

  const trackingEvent = await prisma.trackingEvent.create({
    data: {
      organizationId: config.brand.organizationId,
      brandId: config.brandId,
      eventName: body.event,
      visitorId: body.visitorId,
      valueCents: body.valueCents ?? null,
      currency: body.currency ?? null,
      properties: eventProperties(body),
      clickIds: body.clickIds ?? undefined,
      pageUrl: body.pageUrl ?? null,
      path: typeof body.pageUrl === "string" ? pathOf(body.pageUrl, body.hash === true) : null,
      sessionKey: analyticsHit.sessionId || null,
    },
  });

  // Fire-and-forget: the visitor's browser shouldn't wait on three outbound
  // ad-platform API calls just to record a page view. Failures are logged
  // back onto the event row instead of surfacing to the caller.
  // In-app navigations (body.spa) are new page views for Analytics only;
  // ad platforms keep getting the one page_view per page load they got before.
  if (!body.spa) relayEvent(config, trackingEvent.id, body).catch(() => {});

  if (analyticsHit.sessionId) {
    await ingestAnalyticsHit(analyticsHit).catch((err) => console.error("[analytics] ingest failed", err));
  }

  // Links this visitorId to a known Contact (see automation-job.ts's
  // browse/cart/checkout-abandonment flows, which have no other way to
  // know who an anonymous visitor is). Only updates an EXISTING contact --
  // never creates one from anonymous tracking data, that's what
  // /api/store/auth/register is for.
  if (body.email) {
    prisma.contact
      .updateMany({
        where: { organizationId: config.brand.organizationId, email: String(body.email).toLowerCase().trim() },
        data: { lastVisitorId: body.visitorId, lastVisitorSeenAt: new Date() },
      })
      .catch(() => {});

    // A CRM user browsing the shop is own traffic: keep it out of Analytics.
    prisma.user
      .findUnique({ where: { email: String(body.email).toLowerCase().trim() }, select: { id: true } })
      .then((user) => (user ? excludeVisitor(config.brandId, String(body.visitorId)) : undefined))
      .catch(() => {});
  }

  return NextResponse.json({ ok: true }, { headers });
}

// Fields the pixel sends that aren't columns (order_number, payment_method,
// items, ...) are kept in `properties`, capped so a hostile client can't
// store megabytes per hit.
const CORE_KEYS = new Set([
  "publicKey", "event", "visitorId", "sessionId", "valueCents", "currency", "pageUrl", "referrer",
  "clickIds", "email", "properties", "ignore", "spa", "hash", "goal",
]);
function eventProperties(body: any): any {
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body ?? {})) if (!CORE_KEYS.has(k)) extra[k] = v;
  const merged = { ...(body?.properties && typeof body.properties === "object" ? body.properties : {}), ...extra };
  if (Object.keys(merged).length === 0) return undefined;
  const json = JSON.stringify(merged);
  return json.length > 4000 ? { truncated: true, keys: Object.keys(merged).slice(0, 30) } : merged;
}

async function relayEvent(
  config: NonNullable<Awaited<ReturnType<typeof prisma.trackingConfig.findUnique>>>,
  eventId: string,
  body: any
) {
  const relayEventPayload = {
    eventName: body.event,
    visitorId: body.visitorId,
    valueCents: body.valueCents,
    currency: body.currency,
    pageUrl: body.pageUrl,
    clickIds: body.clickIds,
  };

  const updates: Record<string, any> = {};
  const errors: string[] = [];

  if (config.metaPixelId && config.metaAccessToken) {
    try {
      await relayToMeta(config.metaPixelId, config.metaAccessToken, relayEventPayload, body.email);
      updates.relayedMeta = true;
    } catch (err: any) {
      errors.push(`meta: ${err.message}`);
    }
  }

  if (config.tiktokPixelId && config.tiktokAccessToken) {
    try {
      await relayToTiktok(config.tiktokPixelId, config.tiktokAccessToken, relayEventPayload, body.email);
      updates.relayedTiktok = true;
    } catch (err: any) {
      errors.push(`tiktok: ${err.message}`);
    }
  }

  if (config.ga4MeasurementId && config.ga4ApiSecret) {
    try {
      await relayToGa4(config.ga4MeasurementId, config.ga4ApiSecret, relayEventPayload);
      updates.relayedGa4 = true;
    } catch (err: any) {
      errors.push(`ga4: ${err.message}`);
    }
  }

  if (errors.length > 0) {
    updates.relayError = errors.join("; ").slice(0, 500);
  }

  if (Object.keys(updates).length > 0) {
    await prisma.trackingEvent.update({ where: { id: eventId }, data: updates });
  }
}
