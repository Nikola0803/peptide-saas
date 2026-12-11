import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { resolveHeaderOverride } from "@/lib/store-context";
import { issueEvlvCashbackForPaidOrder } from "@/lib/store-credit";

// AllScale checkout webhook payload.
// https://developer.allscale.io/webhooks/checkout-webhook
// Signature verification happens at the storefront edge (evlv-site's
// /allscale/webhook/route.ts) before the payload is forwarded here.
const bodySchema = z.object({
  all_scale_transaction_id: z.string().min(1),
  all_scale_checkout_intent_id: z.string().min(1),
  webhook_id: z.string().min(1),
  amount_cents: z.number().int().nonnegative(),
  currency: z.number().int().nullable().optional(),
  currency_symbol: z.string().nullable().optional(),
  amount_coins: z.string(),
  coin_contract_address: z.string(),
  coin_symbol: z.string(),
  chain_id: z.number().int(),
  tx_hash: z.string(),
  tx_from: z.string(),
  payment_method_type: z.number().int().optional(),
  user_id: z.string().nullable().optional(),
  order_id: z.string().nullable().optional(),
  user_name: z.string().nullable().optional(),
  extra_obj: z.record(z.string(), z.unknown()).nullable().optional(),
  status: z.number().int().nullable().optional(),
  actual_paid_amount: z.string().nullable().optional(),
  net_income_amount: z.string().nullable().optional(),
  receivedAt: z.string().optional(),
}).passthrough();

// AllScale's checkout-intent `status` enum. The webhook only fires on 20
// (CONFIRMED) per AllScale's docs; other states reach us only via
// GET /v1/checkout_intents/{id}/status polling, not this endpoint.
const CONFIRMED = 20;

export async function POST(req: NextRequest) {
  const store = await resolveHeaderOverride(req);
  if (!store) return NextResponse.json({ error: "Unknown or unauthorized store" }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid AllScale event" }, { status: 400 });
  const event = parsed.data;

  // order_id was created as `EVLV-<MARKET>-<reference>` (see evlv-site's
  // createAllscaleCheckoutIntent call); strip the market prefix to recover
  // the CRM's own order number.
  const rawReference = event.order_id || "";
  const orderNumber = rawReference.replace(/^EVLV-[A-Z]{2}-/, "");
  if (!orderNumber) return NextResponse.json({ error: "Missing order reference" }, { status: 400 });

  const order = await prisma.order.findFirst({
    where: { organizationId: store.organizationId, brandId: store.brandId, externalOrderNumber: orderNumber },
    select: { id: true, status: true },
  });
  if (!order) return NextResponse.json({ error: "Order reference not found" }, { status: 404 });

  const topic = event.status === CONFIRMED ? "payment.confirmed" : `payment.status_${event.status ?? "unknown"}`;
  const note = `AllScale ${topic} · ${rawReference} · tx ${event.tx_hash} · ${event.amount_coins} ${event.coin_symbol}`
    + (event.net_income_amount ? ` · net ${event.net_income_amount} ${event.coin_symbol}` : "");

  try {
    await prisma.$transaction(async (tx) => {
      await tx.webhookEvent.create({
        data: {
          organizationId: store.organizationId,
          brandId: store.brandId,
          topic,
          providerEventId: event.webhook_id,
          payload: event as Prisma.InputJsonValue,
          signatureValid: true,
          processedAt: new Date(),
        },
      });
      // Only the CONFIRMED status is payment authority here — a callback is
      // only ever built by AllScale on confirmed settlement, but we still
      // gate on it explicitly rather than assume arrival means paid.
      if (event.status === CONFIRMED && order.status === "ON_HOLD") {
        await tx.order.update({
          where: { id: order.id },
          data: { status: "PROCESSING", paymentConfirmedAt: new Date(), notes: { create: { body: note } } },
        });
      } else {
        await tx.orderNote.create({ data: { orderId: order.id, body: note } });
      }
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ ok: true, duplicate: true });
    }
    console.error("AllScale CRM webhook failed", error);
    return NextResponse.json({ error: "Could not process payment event" }, { status: 500 });
  }
  if (event.status === CONFIRMED) {
    await issueEvlvCashbackForPaidOrder(order.id).catch((error) => console.error("Store-credit issue failed", error));
  }
  return NextResponse.json({ ok: true });
}
