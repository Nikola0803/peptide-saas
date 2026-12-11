import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveHeaderOverride } from "@/lib/store-context";
import { bearerToken, verifyCustomerToken } from "@/lib/customer-auth";
import { runCheckout, CheckoutError } from "@/lib/order-engine";
import { attributeOrder } from "@/lib/analytics/attribution";

const bodySchema = z.object({
  items: z.array(z.object({ slug: z.string().min(1), quantity: z.number().int().positive() })).min(1),
  customerEmail: z.string().email().optional(),
  customerName: z.string().optional(),
  freeRewardSlug: z.string().max(128).optional(),
  wholesaleCheckout: z.boolean().optional(),
  // Sent by evlv-site when the customer is signed in — not currently used
  // to resolve the contact (the token already does that), accepted so the
  // request doesn't need to be stripped down before it reaches here.
  customerId: z.string().optional(),
  // Signed storefront customer session. The storefront proxies this in the
  // JSON body because its server-to-server request does not preserve the
  // browser's Authorization header.
  token: z.string().optional(),
  couponCode: z.string().optional(),
  // Real discount coupon code(s) -- distinct from couponCode above
  // (Affiliate attribution). Accepts either a single code or an array
  // so the storefront doesn't have to special-case one vs. many.
  discountCode: z.string().optional(),
  discountCodes: z.array(z.string()).optional(),
  paymentMethod: z.string().optional(),
  paymentMemo: z.string().optional(),
  storeCurrency: z.literal("CAD").optional(),
  applyStoreCredit: z.boolean().optional(),
  shippingCents: z.number().int().min(0).optional(),
  customerNote: z.string().optional(),
  // Santa's gift drop claim from POST /api/store/santa-gift (santa-gift.ts).
  santaGiftToken: z.string().max(512).optional(),
  // The storefront's own server sits between the real customer and this
  // API (see evlv-site's crm-proxy.ts), so req.headers here would just
  // show the storefront's own server IP — it has to forward the real
  // client's IP/UA itself. Falls back to the request's own header if a
  // caller doesn't (e.g. hitting this endpoint directly, not through a
  // proxying storefront).
  ipAddress: z.string().optional(),
  userAgent: z.string().optional(),
  // The shopper's _cc_vid pixel cookie, forwarded by the storefront's
  // server so Analytics can credit this order to its traffic source.
  visitorId: z.string().max(64).optional(),
  // evlv-site's real checkout payload shape — see CheckoutBillingInput.
  billing: z
    .object({
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      email: z.string().optional(),
      phone: z.string().optional(),
      address1: z.string().optional(),
      address2: z.string().optional(),
      city: z.string().optional(),
      state: z.string().optional(),
      zip: z.string().optional(),
      country: z.string().optional(),
    })
    .optional(),
  shipTo: z
    .object({
      name: z.string().optional(),
      address1: z.string().optional(),
      address2: z.string().optional(),
      city: z.string().optional(),
      state: z.string().optional(),
      postalCode: z.string().optional(),
      country: z.string().optional(),
    })
    .optional(),
});

// POST /api/store/checkout — matches CheckoutInput in src/lib/order-engine.ts.
// Works for both a logged-in customer (send the bearer token from
// /api/store/auth/login — customerEmail is then optional, taken from the
// token) and a guest checkout (customerEmail required in the body).
export async function POST(req: NextRequest) {
  const store = await resolveHeaderOverride(req);
  if (!store) {
    return NextResponse.json({ error: "Unknown or unauthorized store" }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", detail: parsed.error.flatten() }, { status: 400 });
  }

  const claims = verifyCustomerToken(bearerToken(req) ?? parsed.data.token);
  const customerEmail = claims?.email ?? parsed.data.customerEmail ?? parsed.data.billing?.email;
  if (!customerEmail) {
    return NextResponse.json({ error: "customerEmail is required for guest checkout" }, { status: 400 });
  }
  if (parsed.data.applyStoreCredit && (!claims || claims.organizationId !== store.organizationId || claims.brandId !== store.brandId)) {
    return NextResponse.json({ error: "Sign in to apply EVLV Credit." }, { status: 401 });
  }

  try {
    const result = await runCheckout(store.organizationId, store.brandId, {
      items: parsed.data.items,
      customerEmail,
      customerName: parsed.data.customerName,
      freeRewardSlug: parsed.data.freeRewardSlug,
      wholesaleCheckout: parsed.data.wholesaleCheckout,
      couponCode: parsed.data.couponCode,
      discountCodes: [
        ...(parsed.data.discountCode ? [parsed.data.discountCode] : []),
        ...(parsed.data.discountCodes ?? []),
      ],
      paymentMethod: parsed.data.paymentMethod,
      paymentMemo: parsed.data.paymentMemo,
      storeCurrency: parsed.data.storeCurrency,
      applyStoreCredit: parsed.data.applyStoreCredit,
      storeCreditContactId: parsed.data.applyStoreCredit ? claims?.contactId : undefined,
      shippingCents: parsed.data.shippingCents,
      customerNote: parsed.data.customerNote,
      santaGiftToken: parsed.data.santaGiftToken,
      billing: parsed.data.billing,
      shipTo: parsed.data.shipTo,
      ipAddress: parsed.data.ipAddress || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined,
      userAgent: parsed.data.userAgent || req.headers.get("user-agent") || undefined,
    });
    const orderId = (result as { orderId?: string; id?: string }).orderId ?? (result as { id?: string }).id;
    if (parsed.data.visitorId && orderId) {
      await attributeOrder(orderId, parsed.data.visitorId, "checkout").catch((err) =>
        console.error("[analytics] checkout attribution failed", err)
      );
    }
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof CheckoutError) {
      return NextResponse.json({ error: err.message, code: err.code, detail: err.detail }, { status: 422 });
    }
    console.error("Checkout failed", err);
    return NextResponse.json({ error: "Checkout failed" }, { status: 500 });
  }
}
