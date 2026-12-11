import { prisma } from "@/lib/prisma";

// Launch reward: a future EVLV account credit for every paid qualifying US
// order. This is deliberately awarded after payment confirmation rather than
// checkout creation, so abandoned bank-transfer orders cannot mint value.
export const EVLV_CASHBACK_THRESHOLD_CENTS = 20_000;
export const EVLV_CASHBACK_CENTS = 2_000;

export async function issueEvlvCashbackForPaidOrder(orderId: string) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { brand: { select: { slug: true, domain: true } } },
    });
    if (!order) return { issued: false as const, reason: "missing" as const };

    const isEvlvUs = order.brand.slug.toLowerCase() === "evlv"
      || order.brand.domain.toLowerCase().replace(/^www\./, "") === "evlvpeptides.com";
    if (!isEvlvUs || order.currency !== "USD" || !order.contactId) {
      return { issued: false as const, reason: "ineligible" as const };
    }
    // Existing wallet value cannot itself mint another reward. Qualification
    // is the amount the shopper actually funded on this order.
    const paidAfterCreditCents = Math.max(0, order.grossCents + order.shippingCents - order.storeCreditCents);
    if (paidAfterCreditCents < EVLV_CASHBACK_THRESHOLD_CENTS) {
      return { issued: false as const, reason: "below-threshold" as const };
    }

    // The unique idempotency key makes this safe if payment confirmation is
    // clicked twice or a payment provider retries a webhook.
    const idempotencyKey = `evlv-cashback:${order.id}`;
    const existing = await tx.storeCreditEntry.findUnique({ where: { idempotencyKey } });
    if (existing) return { issued: false as const, reason: "already-issued" as const };

    await tx.storeCreditEntry.create({
      data: {
        organizationId: order.organizationId,
        contactId: order.contactId,
        orderId: order.id,
        amountCents: EVLV_CASHBACK_CENTS,
        currency: "USD",
        kind: "CASHBACK",
        idempotencyKey,
        note: "EVLV $20 account credit for a paid $200+ order",
      },
    });
    return { issued: true as const, amountCents: EVLV_CASHBACK_CENTS };
  });
}

// A paid order can still be cancelled before fulfillment. The reward must be
// removed in the same auditable ledger rather than silently changing a stored
// balance. This is also idempotent, so staff can safely retry a cancellation.
export async function reverseEvlvCashbackForRefundedOrder(orderId: string) {
  return prisma.$transaction(async (tx) => {
    const original = await tx.storeCreditEntry.findUnique({
      where: { idempotencyKey: `evlv-cashback:${orderId}` },
    });
    if (!original) return { reversed: false as const, reason: "not-issued" as const };

    const idempotencyKey = `evlv-cashback-reversal:${orderId}`;
    const existing = await tx.storeCreditEntry.findUnique({ where: { idempotencyKey } });
    if (existing) return { reversed: false as const, reason: "already-reversed" as const };

    await tx.storeCreditEntry.create({
      data: {
        organizationId: original.organizationId,
        contactId: original.contactId,
        orderId,
        amountCents: -original.amountCents,
        currency: original.currency,
        kind: "REVERSAL",
        idempotencyKey,
        note: "EVLV account credit reversed because the qualifying order was cancelled",
      },
    });
    return { reversed: true as const, amountCents: original.amountCents };
  });
}

// An account-credit redemption is reserved when checkout creates an order.
// If that unpaid order is explicitly cancelled, restore the value with a new
// ledger entry. Never mutate or delete the original debit.
export async function restoreStoreCreditForCancelledOrder(orderId: string) {
  return prisma.$transaction(async (tx) => {
    const original = await tx.storeCreditEntry.findUnique({ where: { idempotencyKey: `evlv-credit-redemption:${orderId}` } });
    if (!original) return { restored: false as const, reason: "not-used" as const };
    const idempotencyKey = `evlv-credit-redemption-reversal:${orderId}`;
    const existing = await tx.storeCreditEntry.findUnique({ where: { idempotencyKey } });
    if (existing) return { restored: false as const, reason: "already-restored" as const };
    await tx.storeCreditEntry.create({
      data: {
        organizationId: original.organizationId,
        contactId: original.contactId,
        orderId,
        amountCents: -original.amountCents,
        currency: original.currency,
        kind: "REVERSAL",
        idempotencyKey,
        note: "EVLV Credit restored after an unpaid order was cancelled",
      },
    });
    return { restored: true as const, amountCents: -original.amountCents };
  });
}

export async function availableStoreCreditCents(contactId: string, currency = "USD") {
  const result = await prisma.storeCreditEntry.aggregate({
    where: { contactId, currency },
    _sum: { amountCents: true },
  });
  return Math.max(0, result._sum.amountCents ?? 0);
}

function normalizedGiftCardCode(value: string) {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// Gift cards are redeemed into the recipient's account ledger once. Keeping
// value in the ledger means gift-card value and earned EVLV credit can be
// displayed and spent through the same checkout flow, while the original card
// remains an immutable audit record.
export async function redeemGiftCardToAccount(input: {
  code: string;
  organizationId: string;
  brandId: string;
  contactId: string;
  currency: string;
}) {
  const code = normalizedGiftCardCode(input.code);
  if (code.length < 8) return { redeemed: false as const, reason: "invalid-code" as const };

  return prisma.$transaction(async (tx) => {
    const [card, contact] = await Promise.all([
      tx.giftCard.findUnique({ where: { code } }),
      tx.contact.findUnique({ where: { id: input.contactId }, select: { email: true } }),
    ]);
    if (!card || !contact || card.organizationId !== input.organizationId || card.brandId !== input.brandId) {
      return { redeemed: false as const, reason: "invalid-code" as const };
    }
    if (card.currency !== input.currency || card.disabledAt || card.redeemedAt || card.balanceCents <= 0) {
      return { redeemed: false as const, reason: "unavailable" as const };
    }
    if (card.recipientEmail && card.recipientEmail.toLowerCase() !== contact.email.toLowerCase()) {
      return { redeemed: false as const, reason: "recipient-mismatch" as const };
    }

    const idempotencyKey = `gift-card-redemption:${card.id}`;
    const existing = await tx.storeCreditEntry.findUnique({ where: { idempotencyKey } });
    if (existing) return { redeemed: false as const, reason: "already-redeemed" as const };

    // The conditional update is the transaction's final ownership check: two
    // simultaneous attempts cannot both turn one card into account credit.
    const claimed = await tx.giftCard.updateMany({
      where: { id: card.id, redeemedAt: null, disabledAt: null, balanceCents: { gt: 0 } },
      data: { balanceCents: 0, redeemedAt: new Date(), recipientContactId: input.contactId },
    });
    if (claimed.count !== 1) return { redeemed: false as const, reason: "already-redeemed" as const };

    await tx.storeCreditEntry.create({
      data: {
        organizationId: input.organizationId,
        contactId: input.contactId,
        amountCents: card.balanceCents,
        currency: card.currency,
        kind: "GIFT_CARD",
        idempotencyKey,
        note: "EVLV digital gift card redeemed into account credit",
      },
    });
    return { redeemed: true as const, amountCents: card.balanceCents, currency: card.currency };
  });
}
