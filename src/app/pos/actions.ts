"use server";

import { prisma } from "@/lib/prisma";
import { requirePos } from "@/lib/session";
import { posCatalog, payUrl, CALL_RESULTS } from "@/lib/pos";
import { computeProductProfit } from "@/lib/order-profit";
import { createId } from "@/lib/id";
import { money } from "@/lib/format";
import { brandCurrency } from "@/lib/store-currency";
import { sendEmail, escapeHtml } from "@/lib/email";
import QRCode from "qrcode";
import { revalidatePath } from "next/cache";

// ---------------------------------------------------------------------------
// createPosOrder
// ---------------------------------------------------------------------------

export type PosCartItem = { mappingId: string; quantity: number };

export type DiscountInput =
  | { type: "percent"; value: number }
  | { type: "fixed"; value: number }
  | { type: "coupon"; code: string }
  | null;

export async function createPosOrder(input: {
  brandId: string;
  items: PosCartItem[];
  customerEmail: string;
  customerName: string;
  customerPhone?: string;
  discount: DiscountInput;
  shippingCents: number;
  assignToUserId?: string;
  callNotes?: string;
}) {
  const ctx = await requirePos();

  // Callers are locked to their own brand; managers can pick any brand in org.
  const brandId = ctx.caller ? ctx.caller.brandId : input.brandId;

  const brand = await prisma.brand.findUniqueOrThrow({
    where: { id: brandId },
    select: { id: true, slug: true, domain: true, organizationId: true },
  });

  if (brand.organizationId !== ctx.organization.id) {
    throw new Error("Brand not in organization");
  }

  const catalog = await posCatalog(ctx.organization.id, brandId);
  const catalogMap = new Map(catalog.map((p) => [p.mappingId, p]));

  // Resolve items + compute subtotal
  let subtotalCents = 0;
  let cogsCentsTotal = 0;
  const resolvedItems: {
    mappingId: string;
    productId: string;
    name: string;
    sku: string;
    quantity: number;
    unitPriceCents: number;
    cogsCents: number;
  }[] = [];

  for (const item of input.items) {
    const p = catalogMap.get(item.mappingId);
    if (!p) throw new Error(`Product not in catalog: ${item.mappingId}`);
    const lineCents = p.priceCents * item.quantity;
    subtotalCents += lineCents;
    cogsCentsTotal += p.cogsCents * item.quantity;
    resolvedItems.push({
      mappingId: item.mappingId,
      productId: p.productId,
      name: p.name,
      sku: p.sku,
      quantity: item.quantity,
      unitPriceCents: p.priceCents,
      cogsCents: p.cogsCents,
    });
  }

  if (resolvedItems.length === 0) throw new Error("Cart is empty");

  // Discount
  let discountCents = 0;
  let couponCode: string | null = null;

  if (input.discount) {
    if (input.discount.type === "percent") {
      const cap = ctx.caller?.maxDiscountPercent ?? 100;
      const pct = Math.min(input.discount.value, cap);
      discountCents = Math.round((subtotalCents * pct) / 100);
    } else if (input.discount.type === "fixed") {
      discountCents = Math.min(input.discount.value, subtotalCents);
    } else if (input.discount.type === "coupon") {
      const code = input.discount.code.trim().toUpperCase();
      const coupon = await prisma.coupon.findFirst({
        where: { organizationId: ctx.organization.id, code: { equals: code, mode: "insensitive" }, active: true },
      });
      if (!coupon) throw new Error("Coupon not found or inactive");
      if (coupon.type === "BOGO") throw new Error("BOGO coupons are not supported in POS");
      const now = new Date();
      if (coupon.expiresAt && coupon.expiresAt < now) throw new Error("Coupon has expired");
      if (coupon.maxRedemptions != null && coupon.redemptionCount >= coupon.maxRedemptions)
        throw new Error("Coupon has reached its redemption limit");
      if (coupon.minOrderCents != null && subtotalCents < coupon.minOrderCents)
        throw new Error(`Order must be at least ${money(coupon.minOrderCents)}`);

      if (coupon.type === "PERCENT") {
        discountCents = Math.round((subtotalCents * (coupon.percentOff ?? 0)) / 100);
      } else {
        discountCents = Math.min(coupon.fixedAmountCents ?? 0, subtotalCents);
      }
      couponCode = coupon.code;
      await prisma.coupon.update({ where: { id: coupon.id }, data: { redemptionCount: { increment: 1 } } });
    }
  }

  const grossCents = Math.max(0, subtotalCents - discountCents);
  const totalCents = grossCents + input.shippingCents;
  const currency = brandCurrency(brand);

  // Contact upsert
  const email = input.customerEmail.toLowerCase().trim();
  const contact = await prisma.contact.upsert({
    where: { organizationId_email: { organizationId: ctx.organization.id, email } },
    update: {
      ...(input.customerName ? { name: input.customerName } : {}),
      ...(input.customerPhone ? { phone: input.customerPhone } : {}),
    },
    create: {
      organizationId: ctx.organization.id,
      email,
      name: input.customerName,
      ...(input.customerPhone ? { phone: input.customerPhone } : {}),
    },
  });
  await prisma.contactBrandLink.upsert({
    where: { contactId_brandId: { contactId: contact.id, brandId } },
    update: {},
    create: { contactId: contact.id, brandId },
  });

  // Profit
  const { netProfitCents } = computeProductProfit({
    grossCents,
    paymentMethod: "pay-link",
    cogsCents: cogsCentsTotal,
    commissionCents: 0,
  });

  const externalOrderNumber = `POS-${createId()}`;
  const payToken = createId();
  const posAgentId = input.assignToUserId ?? ctx.userId;

  // Create order + items in a transaction
  const order = await prisma.$transaction(async (tx) => {
    const o = await tx.order.create({
      data: {
        organizationId: ctx.organization.id,
        brandId,
        contactId: contact.id,
        externalOrderNumber,
        status: "ON_HOLD",
        placedAt: new Date(),
        grossCents,
        discountCents,
        shippingCents: input.shippingCents,
        netProfitCents,
        paymentMethod: "pay-link",
        payToken,
        posAgentId,
        posCreatedById: ctx.userId,
        ...(couponCode ? { appliedCouponCodes: couponCode } : {}),
        shipToName: input.customerName,
      },
    });

    await tx.orderItem.createMany({
      data: resolvedItems.map((item) => ({
        orderId: o.id,
        productId: item.productId,
        quantity: item.quantity,
        unitPriceCents: item.unitPriceCents,
        name: item.name,
        sku: item.sku,
      })),
    });

    await tx.orderNote.create({
      data: {
        orderId: o.id,
        body: `POS order created by ${ctx.userName}. ${input.callNotes ? `Notes: ${input.callNotes}` : ""}`.trim(),
      },
    });

    return o;
  });

  // If assigned to someone else, create a PosTransfer
  if (input.assignToUserId && input.assignToUserId !== ctx.userId) {
    await prisma.posTransfer.create({
      data: {
        organizationId: ctx.organization.id,
        fromUserId: ctx.userId,
        toUserId: input.assignToUserId,
        orderId: order.id,
        brandId,
        status: "PENDING",
      },
    });
  }

  // Auto log call as ORDER_PLACED
  await prisma.callLog.create({
    data: {
      organizationId: ctx.organization.id,
      userId: ctx.userId,
      brandId,
      contactName: input.customerName,
      phone: input.customerPhone,
      result: "ORDER_PLACED",
      notes: input.callNotes,
      orderId: order.id,
    },
  });

  revalidatePath("/pos");

  return {
    orderSeq: order.orderSeq,
    orderId: order.id,
    payToken,
    payLink: payUrl(brand.domain, payToken),
    currency,
    totalCents,
  };
}

// ---------------------------------------------------------------------------
// sendPayLinkEmail
// ---------------------------------------------------------------------------

export async function sendPayLinkEmail(orderId: string) {
  const ctx = await requirePos();

  const order = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      contact: { select: { email: true, name: true } },
      brand: { select: { slug: true, name: true, domain: true, posPaymentInstructions: true } },
      items: { select: { name: true, quantity: true, unitPriceCents: true } },
    },
  });

  if (order.organizationId !== ctx.organization.id) throw new Error("Not found");
  if (!order.payToken) throw new Error("No pay token");

  const currency = brandCurrency(order.brand);
  const totalCents = order.grossCents + order.shippingCents;
  const totalStr = money(totalCents, currency);
  const link = payUrl(order.brand.domain, order.payToken);
  const customerName = order.contact?.name || "Customer";
  const brandName = order.brand.name || order.brand.slug;

  const itemsHtml = order.items
    .map((i) => `<li>${escapeHtml(i.name)} × ${i.quantity} — ${money(i.unitPriceCents * i.quantity, currency)}</li>`)
    .join("");

  const html = `
<p>Hi ${escapeHtml(customerName)},</p>
<p>Your order from ${escapeHtml(brandName)} is ready. Total: <strong>${escapeHtml(totalStr)}</strong>.</p>
<ul>${itemsHtml}</ul>
<p><a href="${escapeHtml(link)}" style="background:#4f46e5;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;display:inline-block">Pay Now</a></p>
<p>Or copy this link: ${escapeHtml(link)}</p>
`;

  await sendEmail(order.contact!.email, `Your order from ${brandName} — ${totalStr}`, html);
  await prisma.order.update({ where: { id: orderId }, data: { payLinkSentAt: new Date() } });

  revalidatePath("/pos");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// getPayQr
// ---------------------------------------------------------------------------

export async function getPayQr(orderId: string): Promise<string> {
  const ctx = await requirePos();

  const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { organizationId: true, payToken: true, brand: { select: { domain: true } } } });
  if (order.organizationId !== ctx.organization.id) throw new Error("Not found");
  if (!order.payToken) throw new Error("No pay token");

  return QRCode.toDataURL(payUrl(order.brand.domain, order.payToken), { margin: 1, width: 300 });
}

// ---------------------------------------------------------------------------
// transferCart / transferOrder
// ---------------------------------------------------------------------------

export async function transferCart(toUserId: string, brandId: string, items: PosCartItem[]) {
  const ctx = await requirePos();

  await prisma.posTransfer.create({
    data: {
      organizationId: ctx.organization.id,
      fromUserId: ctx.userId,
      toUserId,
      brandId,
      cart: items,
      status: "PENDING",
    },
  });

  return { ok: true };
}

export async function transferOrder(orderId: string, toUserId: string) {
  const ctx = await requirePos();

  const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { organizationId: true, posAgentId: true } });
  if (order.organizationId !== ctx.organization.id) throw new Error("Not found");

  await prisma.posTransfer.create({
    data: {
      organizationId: ctx.organization.id,
      fromUserId: ctx.userId,
      toUserId,
      orderId,
      status: "PENDING",
    },
  });

  return { ok: true };
}

// ---------------------------------------------------------------------------
// pollTransfers — returns pending transfers addressed to me
// ---------------------------------------------------------------------------

export async function pollTransfers() {
  const ctx = await requirePos();

  const transfers = await prisma.posTransfer.findMany({
    where: { toUserId: ctx.userId, status: "PENDING" },
    include: { fromUser: { select: { name: true, email: true } }, order: { select: { orderSeq: true } } },
    orderBy: { createdAt: "desc" },
    take: 10,
  });

  return transfers.map((t) => ({
    id: t.id,
    fromName: t.fromUser.name || t.fromUser.email,
    orderId: t.orderId,
    orderSeq: t.order?.orderSeq,
    cart: t.cart as PosCartItem[] | null,
    createdAt: t.createdAt,
  }));
}

// ---------------------------------------------------------------------------
// respondTransfer
// ---------------------------------------------------------------------------

export async function respondTransfer(transferId: string, action: "ACCEPTED" | "DISMISSED") {
  const ctx = await requirePos();

  const transfer = await prisma.posTransfer.findUniqueOrThrow({
    where: { id: transferId },
    select: { organizationId: true, toUserId: true, orderId: true, cart: true },
  });

  if (transfer.toUserId !== ctx.userId) throw new Error("Not addressed to you");
  if (transfer.organizationId !== ctx.organization.id) throw new Error("Not found");

  await prisma.posTransfer.update({
    where: { id: transferId },
    data: { status: action, respondedAt: new Date() },
  });

  if (action === "ACCEPTED" && transfer.orderId) {
    await prisma.order.update({ where: { id: transfer.orderId }, data: { posAgentId: ctx.userId } });
  }

  revalidatePath("/pos");

  return {
    ok: true,
    cart: action === "ACCEPTED" ? (transfer.cart as PosCartItem[] | null) : null,
  };
}

// ---------------------------------------------------------------------------
// logCall
// ---------------------------------------------------------------------------

export async function logCall(input: {
  brandId: string;
  contactName: string;
  phone?: string;
  result: string;
  notes?: string;
  orderId?: string;
}) {
  const ctx = await requirePos();

  const validResults = CALL_RESULTS.map((r) => r.value as string);
  if (!validResults.includes(input.result)) throw new Error("Invalid call result");

  const brandId = ctx.caller ? ctx.caller.brandId : input.brandId;

  await prisma.callLog.create({
    data: {
      organizationId: ctx.organization.id,
      userId: ctx.userId,
      brandId,
      contactName: input.contactName,
      phone: input.phone,
      result: input.result,
      notes: input.notes,
      orderId: input.orderId,
    },
  });

  revalidatePath("/pos");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// updateCustomer — edit contact on an existing order
// ---------------------------------------------------------------------------

export async function updateCustomer(orderId: string, patch: { name?: string; email?: string; phone?: string }) {
  const ctx = await requirePos();

  const order = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { organizationId: true, contactId: true, shipToName: true },
  });

  if (order.organizationId !== ctx.organization.id) throw new Error("Not found");

  if (order.contactId && (patch.name || patch.phone)) {
    await prisma.contact.update({
      where: { id: order.contactId },
      data: {
        ...(patch.name ? { name: patch.name } : {}),
        ...(patch.phone ? { phone: patch.phone } : {}),
      },
    });
  }

  if (patch.name) {
    await prisma.order.update({
      where: { id: orderId },
      data: { shipToName: patch.name },
    });
  }

  revalidatePath("/pos");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// getPosOrders — load orders for the POS orders tab
// ---------------------------------------------------------------------------

export async function getPosOrders(opts: { brandId?: string; mine?: boolean }) {
  const ctx = await requirePos();

  const brandId = ctx.caller ? ctx.caller.brandId : opts.brandId;

  const orders = await prisma.order.findMany({
    where: {
      organizationId: ctx.organization.id,
      ...(brandId ? { brandId } : {}),
      ...(opts.mine || ctx.caller ? { posAgentId: ctx.userId } : {}),
      status: "ON_HOLD",
    },
    include: {
      contact: { select: { name: true, email: true, phone: true } },
      items: { select: { name: true, quantity: true, unitPriceCents: true } },
      brand: { select: { slug: true, name: true, domain: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return orders;
}

// ---------------------------------------------------------------------------
// getPosCallLog
// ---------------------------------------------------------------------------

export async function getPosCallLog(opts: { brandId?: string }) {
  const ctx = await requirePos();

  const brandId = ctx.caller ? ctx.caller.brandId : opts.brandId;

  return prisma.callLog.findMany({
    where: {
      organizationId: ctx.organization.id,
      userId: ctx.userId,
      ...(brandId ? { brandId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}
