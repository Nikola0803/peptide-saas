"use server";

import { prisma } from "@/lib/prisma";
import { renderTemplate } from "@/lib/email";

export async function markPaymentSent(token: string, memo: string, shipTo: {
  name: string;
  address1: string;
  address2?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}) {
  const order = await prisma.order.findUnique({
    where: { payToken: token },
    select: { id: true, status: true, paymentConfirmedAt: true },
  });

  if (!order) throw new Error("Order not found");
  if (order.paymentConfirmedAt) return { ok: true, alreadyConfirmed: true };

  await prisma.$transaction([
    prisma.order.update({
      where: { id: order.id },
      data: {
        shipToName: shipTo.name,
        shipToAddress1: shipTo.address1,
        shipToAddress2: shipTo.address2 || null,
        shipToCity: shipTo.city,
        shipToState: shipTo.state,
        shipToPostalCode: shipTo.postalCode,
        shipToCountry: shipTo.country,
      },
    }),
    prisma.orderNote.create({
      data: {
        orderId: order.id,
        body: `Customer submitted payment: "${memo}". Awaiting staff confirmation.`,
      },
    }),
  ]);

  return { ok: true, alreadyConfirmed: false };
}

export async function getPayOrder(token: string) {
  const order = await prisma.order.findUnique({
    where: { payToken: token },
    include: {
      items: { select: { name: true, quantity: true, unitPriceCents: true } },
      brand: { select: { name: true, slug: true, domain: true, posPaymentInstructions: true } },
    },
  });

  if (!order) return null;

  const currency = order.brand.slug === "evlv-au" ? "AUD" : "USD";
  const totalCents = order.grossCents + order.shippingCents;

  const instructions = order.brand.posPaymentInstructions
    ? renderTemplate(order.brand.posPaymentInstructions, {
        orderNumber: String(order.orderSeq),
        total: (totalCents / 100).toFixed(2),
      })
    : null;

  return {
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
  };
}
