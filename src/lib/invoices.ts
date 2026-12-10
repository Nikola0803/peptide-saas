import "server-only";
import type { Invoice, InvoiceLineItem, Brand, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { escapeHtml, sendTemplate } from "@/lib/email";
import { renderBillingPdf } from "@/lib/billing-pdf";
import { money, shortDate } from "@/lib/format";
import type { StoreCurrency } from "@/lib/store-currency";

// ---------------------------------------------------------------------------
// Invoice management (partners, distributors, wholesale clients).
// Pages + server actions live in src/app/(app)/invoices; this file holds the
// pieces the background reminder job shares with them.
// ---------------------------------------------------------------------------

export const LINE_KINDS = [
  { value: "PRODUCT", label: "Product" },
  { value: "LABEL", label: "Labels" },
  { value: "BOX", label: "Boxes" },
  { value: "SHIPPING", label: "Shipping" },
  { value: "CUSTOM", label: "Custom" },
] as const;
export type LineKind = (typeof LINE_KINDS)[number]["value"];

export const PAYMENT_METHODS = ["Bank transfer / ACH", "Wire", "Zelle", "Venmo", "Cash App", "Card", "Crypto", "Cash", "Other"];

export const DEFAULT_PAYMENT_INSTRUCTIONS =
  "Please include the invoice number in the payment memo/reference. Reply to this email if you need our bank or Zelle details.";

export type InvoiceWithLines = Invoice & { lineItems: InvoiceLineItem[]; brand: Brand | null };

export function invoiceCurrency(inv: { currency: string }): StoreCurrency {
  return inv.currency === "AUD" ? "AUD" : "USD";
}

export function fmt(cents: number, currency: string): string {
  return money(cents, currency === "AUD" ? "AUD" : "USD");
}

/** SENT invoices past their due date read as OVERDUE even before the job flips them. */
export function effectiveStatus(inv: { status: string; dueDate: Date | null }, now = new Date()): string {
  if (inv.status === "SENT" && inv.dueDate && inv.dueDate.getTime() < startOfUtcDay(now).getTime()) return "OVERDUE";
  return inv.status;
}

export function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function daysBetween(a: Date, b: Date): number {
  return Math.floor((startOfUtcDay(b).getTime() - startOfUtcDay(a).getTime()) / 86_400_000);
}

/** Next number after the highest existing INV-###### (safe after deletes). */
export async function nextInvoiceNumber(organizationId: string): Promise<string> {
  const rows = await prisma.invoice.findMany({
    where: { organizationId, invoiceNumber: { startsWith: "INV-" } },
    select: { invoiceNumber: true },
  });
  let max = 0;
  for (const r of rows) {
    const n = Number(r.invoiceNumber.slice(4));
    if (Number.isFinite(n) && n > max) max = n;
  }
  // Invoice numbers are unique across orgs too (@unique), so step past any clash.
  for (let n = max + 1; ; n++) {
    const candidate = `INV-${String(n).padStart(6, "0")}`;
    const clash = await prisma.invoice.findUnique({ where: { invoiceNumber: candidate }, select: { id: true } });
    if (!clash) return candidate;
  }
}

export async function logInvoiceActivity(invoiceId: string, type: string, body?: string | null, actor?: string | null) {
  await prisma.invoiceActivity.create({ data: { invoiceId, type, body: body ?? null, actor: actor ?? null } });
}

export async function invoicePdf(inv: InvoiceWithLines, orgName: string): Promise<Buffer> {
  return renderBillingPdf({
    kind: "Invoice",
    documentNumber: inv.invoiceNumber,
    brandName: inv.brand?.name ?? orgName,
    brandDomain: inv.brand?.domain ?? "",
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    poNumber: inv.poNumber,
    customerName: inv.customerName,
    customerCompany: inv.customerCompany,
    customerEmail: inv.customerEmail,
    customerPhone: inv.customerPhone,
    customerAddress: inv.customerAddress,
    lines: [...inv.lineItems]
      .sort((a, b) => a.position - b.position)
      .map((l) => ({
        description: l.description,
        sku: l.sku,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
        totalCents: l.totalCents,
      })),
    subtotalCents: inv.subtotalCents,
    discountCents: inv.discountCents,
    shippingCents: inv.shippingCents,
    taxCents: inv.taxCents,
    totalCents: inv.totalCents,
    notes: inv.notes,
    paymentInstructions: inv.paymentInstructions,
    currency: invoiceCurrency(inv),
    status: effectiveStatus(inv),
    paidAt: inv.paidAt,
  });
}

function itemsTableHtml(inv: InvoiceWithLines): string {
  const cur = inv.currency;
  const rows = [...inv.lineItems]
    .sort((a, b) => a.position - b.position)
    .map(
      (l) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #e7e3da;font-size:14px;color:#314743;">${escapeHtml(l.description)}${l.quantity !== 1 ? ` &times; ${l.quantity}` : ""}</td><td align="right" style="padding:8px 0;border-bottom:1px solid #e7e3da;font-size:14px;color:#314743;white-space:nowrap;">${fmt(l.totalCents, cur)}</td></tr>`
    )
    .join("");
  const extra = [
    inv.discountCents > 0 ? ["Discount", `-${fmt(inv.discountCents, cur)}`] : null,
    inv.shippingCents > 0 ? ["Shipping", fmt(inv.shippingCents, cur)] : null,
    inv.taxCents > 0 ? ["Tax", fmt(inv.taxCents, cur)] : null,
  ]
    .filter(Boolean)
    .map(
      (r) =>
        `<tr><td style="padding:6px 0;font-size:13px;color:#6b7370;">${r![0]}</td><td align="right" style="padding:6px 0;font-size:13px;color:#6b7370;">${r![1]}</td></tr>`
    )
    .join("");
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:4px 0 22px 0;padding:14px 18px;background:#ffffff;border:1px solid #d8d3c7;border-radius:8px;">${rows}${extra}<tr><td style="padding:10px 0 0 0;font-size:15px;font-weight:700;color:#0e1113;">Total due</td><td align="right" style="padding:10px 0 0 0;font-size:15px;font-weight:700;color:#0e1113;">${fmt(inv.totalCents, cur)}</td></tr></table>`;
}

/**
 * Emails the invoice (PDF attached) to the client. kind "reminder" uses the
 * follow-up template and bumps reminderCount. Returns false (and logs
 * nothing) when the invoice has no email or Resend isn't configured.
 */
export async function emailInvoice(
  invoiceId: string,
  kind: "invoice" | "reminder",
  actor: string,
  opts?: { message?: string | null }
): Promise<{ ok: boolean; error?: string }> {
  const inv = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: { lineItems: true, brand: true, organization: true },
  });
  if (!inv) return { ok: false, error: "Invoice not found" };
  if (!inv.customerEmail) return { ok: false, error: "This invoice has no client email" };

  const pdf = await invoicePdf(inv, inv.organization.name);
  const now = new Date();
  const overdueDays = inv.dueDate ? Math.max(0, daysBetween(inv.dueDate, now)) : 0;
  const vars: Record<string, string> = {
    customerName: inv.customerName,
    invoiceNumber: inv.invoiceNumber,
    totalFormatted: fmt(inv.totalCents, inv.currency),
    dueDate: inv.dueDate ? shortDate(inv.dueDate) : "on receipt",
    issueDate: shortDate(inv.issueDate),
    daysOverdue: String(overdueDays),
    itemsTableHtml: itemsTableHtml(inv),
    paymentInstructionsHtml: inv.paymentInstructions
      ? `<p><strong>How to pay</strong><br>${escapeHtml(inv.paymentInstructions).replace(/\n/g, "<br>")}</p>`
      : "",
    messageHtml: opts?.message ? `<p>${escapeHtml(opts.message).replace(/\n/g, "<br>")}</p>` : "",
    notesHtml: inv.notes ? `<p style="font-size:13px;color:#6b7370;">${escapeHtml(inv.notes).replace(/\n/g, "<br>")}</p>` : "",
  };

  const ok = await sendTemplate(
    inv.organizationId,
    kind === "invoice" ? "invoice_sent" : "invoice_reminder",
    inv.customerEmail,
    vars,
    {
      brandId: inv.brandId ?? undefined,
      attachments: [{ filename: `${inv.invoiceNumber}.pdf`, content: pdf }],
    }
  );
  if (!ok) return { ok: false, error: "Email failed to send (check Resend settings)" };

  const data: Prisma.InvoiceUpdateInput =
    kind === "invoice"
      ? {
          sentAt: now,
          status: inv.status === "DRAFT" ? "SENT" : inv.status,
        }
      : { reminderCount: { increment: 1 }, lastReminderAt: now };
  await prisma.invoice.update({ where: { id: inv.id }, data });
  await logInvoiceActivity(
    inv.id,
    kind === "invoice" ? "SENT" : "REMINDER",
    kind === "invoice" ? `Emailed to ${inv.customerEmail}` : `Payment reminder emailed to ${inv.customerEmail}`,
    actor
  );
  return { ok: true };
}

/** Unpaid invoices whose due date has passed (SENT or OVERDUE). */
export function overdueWhere(organizationId: string, now = new Date()): Prisma.InvoiceWhereInput {
  return {
    organizationId,
    status: { in: ["SENT", "OVERDUE"] },
    dueDate: { lt: startOfUtcDay(now) },
  };
}
