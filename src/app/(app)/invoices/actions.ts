"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { brandCurrency } from "@/lib/store-currency";
import { emailInvoice, logInvoiceActivity, nextInvoiceNumber, LINE_KINDS, fmt } from "@/lib/invoices";

type Status = "DRAFT" | "SENT" | "PAID" | "OVERDUE" | "VOID";

async function adminContext() {
  const ctx = await requireAdmin();
  const actor = (ctx.session.user as { email?: string | null })?.email ?? "staff";
  return { ...ctx, actor };
}

async function ownedInvoice(organizationId: string, invoiceId: string) {
  const inv = await prisma.invoice.findFirst({ where: { id: invoiceId, organizationId } });
  if (!inv) throw new Error("Invoice not found");
  return inv;
}

function refresh(invoiceId?: string) {
  revalidatePath("/invoices");
  if (invoiceId) revalidatePath(`/invoices/${invoiceId}`);
}

const cents = (v: unknown) => Math.max(0, Math.round(Number(v ?? 0) * 100) || 0);

export type InvoiceDraftInput = {
  id?: string | null;
  orderId?: string | null;
  brandId?: string | null;
  contactId?: string | null;
  saveContact?: boolean;
  customerName: string;
  customerCompany?: string;
  customerEmail?: string;
  customerPhone?: string;
  customerAddress?: string;
  poNumber?: string;
  issueDate?: string;
  dueDate?: string;
  notes?: string;
  paymentInstructions?: string;
  discount?: string | number;
  shipping?: string | number;
  tax?: string | number;
  autoRemind?: boolean;
  reminderEveryDays?: number;
  maxReminders?: number;
  lines: { kind: string; productId?: string | null; sku?: string | null; description: string; quantity: number | string; unitPrice: number | string }[];
};

/**
 * Create or update an invoice from the editor. sendNow=true emails it
 * straight away (PDF attached) after saving. Returns { error } instead of
 * throwing so the client editor can show the message inline.
 */
export async function saveInvoice(input: InvoiceDraftInput, sendNow: boolean): Promise<{ error?: string; id?: string; sendError?: string }> {
  const { organization, actor } = await adminContext();

  const customerName = (input.customerName ?? "").trim();
  if (!customerName) return { error: "Client name is required" };
  const customerEmail = (input.customerEmail ?? "").trim().toLowerCase() || null;
  if (sendNow && !customerEmail) return { error: "Add the client's email to send the invoice" };

  const kinds = new Set<string>(LINE_KINDS.map((k) => k.value));
  const lines = (input.lines ?? [])
    .map((l, i) => {
      const quantity = Math.max(0, Math.round(Number(l.quantity) || 0));
      const unitPriceCents = Math.round(Number(l.unitPrice ?? 0) * 100) || 0;
      return {
        kind: kinds.has(l.kind) ? l.kind : "CUSTOM",
        productId: l.productId || null,
        sku: (l.sku ?? "").trim() || null,
        description: (l.description ?? "").trim(),
        quantity,
        unitPriceCents,
        totalCents: quantity * unitPriceCents,
        position: i,
      };
    })
    .filter((l) => l.description && l.quantity > 0);
  if (lines.length === 0) return { error: "Add at least one line item" };

  // Only link products/brands that belong to this org.
  const productIds = Array.from(new Set(lines.map((l) => l.productId).filter(Boolean))) as string[];
  if (productIds.length) {
    const ok = new Set(
      (await prisma.product.findMany({ where: { organizationId: organization.id, id: { in: productIds } }, select: { id: true } })).map((p) => p.id)
    );
    for (const l of lines) if (l.productId && !ok.has(l.productId)) l.productId = null;
  }
  const brand = input.brandId ? await prisma.brand.findFirst({ where: { id: input.brandId, organizationId: organization.id } }) : null;

  // Contact sync: link the picked contact, or find/create one by email so
  // every partner we bill shows up in Contacts.
  let contactId: string | null = null;
  if (input.contactId) {
    const c = await prisma.contact.findFirst({ where: { id: input.contactId, organizationId: organization.id }, select: { id: true } });
    contactId = c?.id ?? null;
  }
  if (!contactId && customerEmail) {
    const existing = await prisma.contact.findUnique({
      where: { organizationId_email: { organizationId: organization.id, email: customerEmail } },
      select: { id: true },
    });
    if (existing) contactId = existing.id;
    else if (input.saveContact !== false) {
      const created = await prisma.contact.create({
        data: {
          organizationId: organization.id,
          email: customerEmail,
          name: customerName,
          company: (input.customerCompany ?? "").trim() || null,
          phone: (input.customerPhone ?? "").trim() || null,
        },
        select: { id: true },
      });
      contactId = created.id;
    }
  }

  const subtotalCents = lines.reduce((s, l) => s + l.totalCents, 0);
  const discountCents = Math.min(cents(input.discount), subtotalCents);
  const shippingCents = cents(input.shipping);
  const taxCents = cents(input.tax);
  const totalCents = subtotalCents - discountCents + shippingCents + taxCents;

  const dueDate = input.dueDate ? new Date(`${input.dueDate}T00:00:00Z`) : null;
  const issueDate = input.issueDate ? new Date(`${input.issueDate}T00:00:00Z`) : new Date();
  const data = {
    brandId: brand?.id ?? null,
    contactId,
    customerName,
    customerCompany: (input.customerCompany ?? "").trim() || null,
    customerEmail,
    customerPhone: (input.customerPhone ?? "").trim() || null,
    customerAddress: (input.customerAddress ?? "").trim() || null,
    poNumber: (input.poNumber ?? "").trim() || null,
    notes: (input.notes ?? "").trim() || null,
    paymentInstructions: (input.paymentInstructions ?? "").trim() || null,
    currency: brandCurrency(brand),
    issueDate,
    dueDate,
    subtotalCents,
    discountCents,
    shippingCents,
    taxCents,
    totalCents,
    autoRemind: Boolean(input.autoRemind),
    reminderEveryDays: Math.min(30, Math.max(1, Math.round(Number(input.reminderEveryDays) || 3))),
    maxReminders: Math.min(10, Math.max(1, Math.round(Number(input.maxReminders) || 3))),
  };

  let id: string;
  if (input.id) {
    const existing = await ownedInvoice(organization.id, input.id);
    // Moving the due date out (or back to the future) re-opens an OVERDUE invoice.
    const status = existing.status === "OVERDUE" && dueDate && dueDate.getTime() >= Date.now() - 86_400_000 ? "SENT" : existing.status;
    await prisma.$transaction([
      prisma.invoiceLineItem.deleteMany({ where: { invoiceId: existing.id } }),
      prisma.invoice.update({
        where: { id: existing.id },
        data: { ...data, status, lineItems: { create: lines } },
      }),
    ]);
    id = existing.id;
    await logInvoiceActivity(id, "UPDATED", `Edited, total ${fmt(totalCents, data.currency)}`, actor);
  } else {
    let orderId: string | null = null;
    if (input.orderId) {
      const order = await prisma.order.findFirst({ where: { id: input.orderId, organizationId: organization.id }, select: { id: true } });
      orderId = order?.id ?? null;
    }
    const created = await prisma.invoice.create({
      data: {
        ...data,
        organizationId: organization.id,
        orderId,
        invoiceNumber: await nextInvoiceNumber(organization.id),
        lineItems: { create: lines },
      },
    });
    id = created.id;
    await logInvoiceActivity(id, "CREATED", `Created for ${customerName}, total ${fmt(totalCents, data.currency)}`, actor);
  }

  let sendError: string | undefined;
  if (sendNow) {
    const res = await emailInvoice(id, "invoice", actor);
    if (!res.ok) sendError = res.error;
  }
  refresh(id);
  return { id, sendError };
}

export async function sendInvoiceAction(formData: FormData): Promise<void> {
  const { organization, actor } = await adminContext();
  const invoiceId = String(formData.get("id") ?? "");
  const message = String(formData.get("message") ?? "").trim() || null;
  await ownedInvoice(organization.id, invoiceId);
  await emailInvoice(invoiceId, "invoice", actor, { message });
  refresh(invoiceId);
}

export async function sendReminderAction(formData: FormData): Promise<void> {
  const { organization, actor } = await adminContext();
  const invoiceId = String(formData.get("id") ?? "");
  const message = String(formData.get("message") ?? "").trim() || null;
  const inv = await ownedInvoice(organization.id, invoiceId);
  if (inv.status === "PAID" || inv.status === "VOID") return;
  const res = await emailInvoice(invoiceId, "reminder", actor, { message });
  if (res.ok) await prisma.invoice.update({ where: { id: invoiceId }, data: { followUpSnoozedUntil: null } });
  refresh(invoiceId);
}

export async function markInvoicePaid(formData: FormData) {
  const { organization, actor } = await adminContext();
  const invoiceId = String(formData.get("id") ?? "");
  const inv = await ownedInvoice(organization.id, invoiceId);
  const method = String(formData.get("paymentMethod") ?? "").trim() || null;
  const reference = String(formData.get("paymentReference") ?? "").trim() || null;
  const paidOnRaw = String(formData.get("paidOn") ?? "").trim();
  const paidAt = paidOnRaw ? new Date(`${paidOnRaw}T12:00:00Z`) : new Date();
  await prisma.invoice.update({
    where: { id: inv.id },
    data: { status: "PAID", paidAt, paymentMethod: method, paymentReference: reference },
  });
  await logInvoiceActivity(
    inv.id,
    "PAID",
    [`Marked paid ${fmt(inv.totalCents, inv.currency)}`, method && `via ${method}`, reference && `ref ${reference}`].filter(Boolean).join(" "),
    actor
  );
  refresh(inv.id);
}

export async function setInvoiceStatus(formData: FormData) {
  const { organization, actor } = await adminContext();
  const invoiceId = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "") as Status;
  const inv = await ownedInvoice(organization.id, invoiceId);
  await prisma.invoice.update({
    where: { id: inv.id },
    data: {
      status,
      paidAt: status === "PAID" ? inv.paidAt ?? new Date() : null,
      ...(status === "SENT" && !inv.sentAt ? { sentAt: new Date() } : {}),
    },
  });
  await logInvoiceActivity(inv.id, "STATUS", `Status set to ${status.toLowerCase()}`, actor);
  refresh(inv.id);
}

export async function logFollowUp(formData: FormData) {
  const { organization, actor } = await adminContext();
  const invoiceId = String(formData.get("id") ?? "");
  const inv = await ownedInvoice(organization.id, invoiceId);
  const type = String(formData.get("type") ?? "NOTE") === "CALL" ? "CALL" : "NOTE";
  const outcome = String(formData.get("outcome") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const text = [outcome, body].filter(Boolean).join(": ");
  if (!text) return;
  await logInvoiceActivity(inv.id, type, text, actor);
  // A call counts as following up: hide it from "Needs follow-up" for 2 days.
  if (type === "CALL") {
    await prisma.invoice.update({ where: { id: inv.id }, data: { followUpSnoozedUntil: new Date(Date.now() + 2 * 86_400_000) } });
  }
  refresh(inv.id);
}

export async function snoozeFollowUp(formData: FormData) {
  const { organization, actor } = await adminContext();
  const invoiceId = String(formData.get("id") ?? "");
  const days = Math.max(1, Math.min(30, Number(formData.get("days") ?? 3) || 3));
  const inv = await ownedInvoice(organization.id, invoiceId);
  const until = new Date(Date.now() + days * 86_400_000);
  await prisma.invoice.update({ where: { id: inv.id }, data: { followUpSnoozedUntil: until } });
  await logInvoiceActivity(inv.id, "SNOOZED", `Follow-up snoozed ${days} day${days === 1 ? "" : "s"}`, actor);
  refresh(inv.id);
}

export async function updateReminderSettings(formData: FormData) {
  const { organization, actor } = await adminContext();
  const invoiceId = String(formData.get("id") ?? "");
  const inv = await ownedInvoice(organization.id, invoiceId);
  const autoRemind = formData.get("autoRemind") === "on";
  const reminderEveryDays = Math.min(30, Math.max(1, Math.round(Number(formData.get("reminderEveryDays")) || 3)));
  const maxReminders = Math.min(10, Math.max(1, Math.round(Number(formData.get("maxReminders")) || 3)));
  await prisma.invoice.update({ where: { id: inv.id }, data: { autoRemind, reminderEveryDays, maxReminders } });
  await logInvoiceActivity(
    inv.id,
    "UPDATED",
    autoRemind ? `Auto reminders on: every ${reminderEveryDays} days, max ${maxReminders}` : "Auto reminders off (ask me instead)",
    actor
  );
  refresh(inv.id);
}

export async function duplicateInvoice(formData: FormData) {
  const { organization, actor } = await adminContext();
  const invoiceId = String(formData.get("id") ?? "");
  const inv = await prisma.invoice.findFirst({
    where: { id: invoiceId, organizationId: organization.id },
    include: { lineItems: true },
  });
  if (!inv) throw new Error("Invoice not found");
  const term = inv.dueDate ? Math.max(0, Math.round((inv.dueDate.getTime() - inv.issueDate.getTime()) / 86_400_000)) : null;
  const now = new Date();
  const copy = await prisma.invoice.create({
    data: {
      organizationId: organization.id,
      brandId: inv.brandId,
      contactId: inv.contactId,
      invoiceNumber: await nextInvoiceNumber(organization.id),
      customerName: inv.customerName,
      customerCompany: inv.customerCompany,
      customerEmail: inv.customerEmail,
      customerPhone: inv.customerPhone,
      customerAddress: inv.customerAddress,
      notes: inv.notes,
      paymentInstructions: inv.paymentInstructions,
      currency: inv.currency,
      issueDate: now,
      dueDate: term !== null ? new Date(now.getTime() + term * 86_400_000) : null,
      subtotalCents: inv.subtotalCents,
      discountCents: inv.discountCents,
      shippingCents: inv.shippingCents,
      taxCents: inv.taxCents,
      totalCents: inv.totalCents,
      autoRemind: inv.autoRemind,
      reminderEveryDays: inv.reminderEveryDays,
      maxReminders: inv.maxReminders,
      lineItems: {
        create: inv.lineItems.map(({ kind, productId, sku, description, quantity, unitPriceCents, totalCents, position }) => ({
          kind,
          productId,
          sku,
          description,
          quantity,
          unitPriceCents,
          totalCents,
          position,
        })),
      },
    },
  });
  await logInvoiceActivity(copy.id, "CREATED", `Duplicated from ${inv.invoiceNumber}`, actor);
  refresh();
  redirect(`/invoices/${copy.id}/edit`);
}

export async function deleteInvoice(formData: FormData) {
  const { organization } = await adminContext();
  const invoiceId = String(formData.get("id") ?? "");
  await prisma.invoice.delete({ where: { id: invoiceId, organizationId: organization.id } });
  revalidatePath("/invoices");
  redirect("/invoices");
}
