import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveHeaderOverride } from "@/lib/store-context";
import { renderTemplate } from "@/lib/email";
import { brandCurrency } from "@/lib/store-currency";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: { token: string } }) {
  const store = await resolveHeaderOverride(req);
  if (!store) {
    return NextResponse.json({ error: "Unknown or unauthorized store" }, { status: 401 });
  }

  const order = await prisma.order.findUnique({
    where: { payToken: params.token },
    include: {
      items: { select: { name: true, quantity: true, unitPriceCents: true } },
      brand: { select: { name: true, slug: true, domain: true, posPaymentInstructions: true } },
    },
  });

  if (!order || order.brandId !== store.brandId) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  const currency = brandCurrency(order.brand);
  const totalCents = order.grossCents + order.shippingCents;
  const instructions = order.brand.posPaymentInstructions
    ? renderTemplate(order.brand.posPaymentInstructions, {
        orderNumber: String(order.orderSeq),
        total: (totalCents / 100).toFixed(2),
      })
    : null;

  return NextResponse.json({
    orderSeq: order.orderSeq,
    status: order.status,
    paymentConfirmedAt: order.paymentConfirmedAt,
    grossCents: order.grossCents,
    discountCents: order.discountCents,
    shippingCents: order.shippingCents,
    totalCents,
    currency,
    brandName: order.brand.name || order.brand.slug,
    instructions,
    items: order.items,
    shipToName: order.shipToName,
  });
}
