import { timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { pushNotifyContactForm } from "@/lib/push-notify";
import { sendTemplate, escapeHtml } from "@/lib/email";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

// Spam guard. The publicKey is visible in every storefront page (the
// tracking pixel uses it), so on its own it stops nobody: bots were posting
// straight to this endpoint. Brands listed in FORMS_PROTECTED_BRANDS (comma
// separated brand slugs or ids, e.g. "evlv,evlv-au,evlv-uk") only accept
// submissions carrying the shared FORMS_SUBMIT_SECRET header, which only the
// storefront's server-side /api/contact proxy knows (it runs the honeypot
// and Cloudflare Turnstile checks first). Brands not listed (e.g. WordPress
// sites using the connector plugin) behave exactly as before.
function protectedBrands(): Set<string> {
  return new Set(
    (process.env.FORMS_PROTECTED_BRANDS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

function hasValidSecret(req: NextRequest): boolean {
  const expected = process.env.FORMS_SUBMIT_SECRET || "";
  const given = req.headers.get("x-forms-secret") || "";
  if (!expected || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

// POST /api/forms/submit
// body: { publicKey, name?, email?, phone?, subject?, message }
//
// `publicKey` is the same per-brand key the tracking pixel uses (see
// TrackingConfig on the Tracking & Pixels page) — already safe to expose
// client-side, no reason to mint a second kind of key for this. Every
// submission becomes its own Conversation (a "ticket"), not merged into
// an existing thread, since contact-form submissions aren't really an
// ongoing back-and-forth the way WhatsApp is.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body?.publicKey || !body?.message) {
    return NextResponse.json({ error: "publicKey and message are required" }, { status: 400, headers: CORS_HEADERS });
  }

  const config = await prisma.trackingConfig.findUnique({
    where: { publicKey: body.publicKey },
    include: { brand: { include: { organization: true } } },
  });
  if (!config) {
    return NextResponse.json({ error: "Unknown key" }, { status: 404, headers: CORS_HEADERS });
  }

  const guarded = protectedBrands();
  if (
    (guarded.has(config.brand.slug.toLowerCase()) || guarded.has(config.brandId.toLowerCase())) &&
    !hasValidSecret(req)
  ) {
    console.warn("[forms/submit] rejected direct submission for protected brand", config.brand.slug);
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: CORS_HEADERS });
  }

  const conversation = await prisma.conversation.create({
    data: {
      organizationId: config.brand.organizationId,
      brandId: config.brandId,
      channel: "CONTACT_FORM",
      contactName: body.name || null,
      contactEmail: body.email || null,
      contactPhone: body.phone || null,
      subject: body.subject || null,
      status: "OPEN",
      messages: {
        create: { direction: "INBOUND", body: String(body.message) },
      },
    },
  });

  pushNotifyContactForm({
    name: body.name || "",
    email: body.email || "",
    subject: body.subject || undefined,
    preview: String(body.message),
    conversationId: conversation.id,
  }).catch((err) => console.error("Contact form push notification failed", err));

  // Email too, not just the phone push -- ntfy is a nice-to-have someone
  // has to remember to subscribe their phone to; the office inbox is the
  // one place a lead genuinely can't be missed if nobody's watching
  // /support. Same organization.notifyEmail every other office
  // notification (new orders, supplier invoices) already goes to.
  // replyTo is set to the contact's email so a quick email reply goes
  // directly back to them without opening the CRM.
  if (config.brand.organization.notifyEmail) {
    const crmUrl = process.env.NEXTAUTH_URL || "";
    sendTemplate(
      config.brand.organizationId,
      "contact_form_received",
      config.brand.organization.notifyEmail,
      {
        contactName: body.name || "Unknown",
        contactEmail: body.email || "",
        contactPhone: body.phone || "",
        subjectLine: body.subject || "(no subject)",
        messageHtml: escapeHtml(String(body.message)),
        subjectSuffix: body.subject ? `: ${body.subject}` : "",
        conversationUrl: crmUrl ? `${crmUrl}/support/${conversation.id}` : "",
      },
      { replyTo: body.email || undefined },
    ).catch((err) => console.error("Contact form office email failed", err));
  }

  return NextResponse.json({ ok: true, conversationId: conversation.id }, { headers: CORS_HEADERS });
}
