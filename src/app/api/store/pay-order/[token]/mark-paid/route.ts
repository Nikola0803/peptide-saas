import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveHeaderOverride } from "@/lib/store-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const store = await resolveHeaderOverride(req);
  if (!store) {
    return NextResponse.json({ error: "Unknown or unauthorized store" }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    memo?: string;
    shipTo?: { name?: string; address1?: string; address2?: string; city?: string; state?: string; postalCode?: string; country?: string };
  };

  const order = await prisma.order.findUnique({
    where: { payToken: params.token },
    select: { id: true, brandId: true, paymentConfirmedAt: true },
  });

  if (!order || order.brandId !== store.brandId) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }
  if (order.paymentConfirmedAt) {
    return NextResponse.json({ ok: true, alreadyConfirmed: true });
  }

  const shipTo = body.shipTo || {};
  const memo = (body.memo || "").trim() || "(no memo)";

  await prisma.$transaction([
    prisma.order.update({
      where: { id: order.id },
      data: {
        shipToName: shipTo.name || null,
        shipToAddress1: shipTo.address1 || null,
        shipToAddress2: shipTo.address2 || null,
        shipToCity: shipTo.city || null,
        shipToState: shipTo.state || null,
        shipToPostalCode: shipTo.postalCode || null,
        shipToCountry: shipTo.country || null,
      },
    }),
    prisma.orderNote.create({
      data: {
        orderId: order.id,
        body: `Customer submitted payment (memo: ${memo}). Awaiting staff confirmation.`,
      },
    }),
  ]);

  return NextResponse.json({ ok: true, alreadyConfirmed: false });
}
