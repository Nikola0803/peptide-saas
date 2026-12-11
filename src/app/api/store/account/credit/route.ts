import { NextRequest, NextResponse } from "next/server";
import { resolveHeaderOverride } from "@/lib/store-context";
import { bearerToken, verifyCustomerToken } from "@/lib/customer-auth";
import { availableStoreCreditCents } from "@/lib/store-credit";
import { prisma } from "@/lib/prisma";

// POST /api/store/account/credit { token }
// The contact is derived exclusively from the signed storefront token. This
// makes the wallet safe to display in an account or at checkout without ever
// accepting a customer ID or email from the browser.
export async function POST(req: NextRequest) {
  const store = await resolveHeaderOverride(req);
  if (!store) return NextResponse.json({ error: "Unknown or unauthorized store" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const claims = verifyCustomerToken(bearerToken(req) ?? (typeof body?.token === "string" ? body.token : null));
  if (!claims || claims.organizationId !== store.organizationId || claims.brandId !== store.brandId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  // Wallet launch starts in USD. CAD wallet credit will be enabled with its
  // own denomination once Canadian checkout redemption is implemented.
  const currency = "USD";
  const [availableCents, entries] = await Promise.all([
    availableStoreCreditCents(claims.contactId, currency),
    prisma.storeCreditEntry.findMany({
      where: { contactId: claims.contactId, currency },
      orderBy: { createdAt: "desc" },
      take: 25,
      select: { id: true, amountCents: true, currency: true, kind: true, note: true, createdAt: true, order: { select: { externalOrderNumber: true } } },
    }),
  ]);

  return NextResponse.json({
    availableCents,
    currency,
    entries: entries.map((entry) => ({
      id: entry.id,
      amountCents: entry.amountCents,
      currency: entry.currency,
      kind: entry.kind,
      note: entry.note,
      createdAt: entry.createdAt,
      orderNumber: entry.order?.externalOrderNumber ?? null,
    })),
  });
}
