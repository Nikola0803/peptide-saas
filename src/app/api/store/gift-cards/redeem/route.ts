import { NextRequest, NextResponse } from "next/server";
import { resolveHeaderOverride } from "@/lib/store-context";
import { bearerToken, verifyCustomerToken } from "@/lib/customer-auth";
import { redeemGiftCardToAccount } from "@/lib/store-credit";

// POST /api/store/gift-cards/redeem { token?, code }
// A code is never redeemed anonymously: it becomes the signed-in customer's
// account credit, so it cannot be claimed from a forwarded browser request.
export async function POST(req: NextRequest) {
  const store = await resolveHeaderOverride(req);
  if (!store) return NextResponse.json({ error: "Unknown or unauthorized store" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const claims = verifyCustomerToken(bearerToken(req) ?? (typeof body?.token === "string" ? body.token : null));
  if (!claims || claims.organizationId !== store.organizationId || claims.brandId !== store.brandId) {
    return NextResponse.json({ error: "Sign in to redeem a gift card" }, { status: 401 });
  }
  if (typeof body?.code !== "string") return NextResponse.json({ error: "Enter a gift-card code" }, { status: 400 });

  const result = await redeemGiftCardToAccount({
    code: body.code,
    organizationId: store.organizationId,
    brandId: store.brandId,
    contactId: claims.contactId,
    currency: "USD",
  });
  if (!result.redeemed) {
    const error = result.reason === "recipient-mismatch"
      ? "This gift card was sent to a different email address."
      : result.reason === "already-redeemed"
        ? "This gift card has already been redeemed."
        : "That gift card is unavailable or invalid.";
    return NextResponse.json({ error }, { status: 400 });
  }
  return NextResponse.json(result);
}
