import { notFound } from "next/navigation";
import Link from "next/link";
import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { PageHeader, Card, Badge } from "@/components/ui";
import { shortDate, dateTime } from "@/lib/format";
import {
  sendInvoiceAction,
  sendReminderAction,
  markInvoicePaid,
  setInvoiceStatus,
  logFollowUp,
  snoozeFollowUp,
  updateReminderSettings,
  duplicateInvoice,
  deleteInvoice,
} from "../actions";
import { effectiveStatus, fmt } from "@/lib/invoices";

export const dynamic = "force-dynamic";

const ACTIVITY_ICONS: Record<string, string> = {
  CREATED: "ri-add-circle-line",
  UPDATED: "ri-edit-line",
  SENT: "ri-send-plane-line",
  REMINDER: "ri-notification-3-line",
  CALL: "ri-phone-line",
  NOTE: "ri-sticky-note-line",
  PAID: "ri-checkbox-circle-line",
  STATUS: "ri-refresh-line",
  SNOOZED: "ri-time-line",
};

export default async function InvoiceDetailPage({ params }: { params: { id: string } }) {
  const { organization } = await requireAdmin();

  const invoice = await prisma.invoice.findFirst({
    where: { id: params.id, organizationId: organization.id },
    include: {
      lineItems: { orderBy: { position: "asc" } },
      brand: true,
      order: { select: { id: true, externalOrderNumber: true } },
      contact: { select: { id: true, name: true, email: true } },
      activities: { orderBy: { createdAt: "desc" }, take: 30 },
    },
  });
  if (!invoice) notFound();

  const now = new Date();
  const status = effectiveStatus(invoice, now);
  const currency = invoice.currency;
  const isEditable = status === "DRAFT" || status === "SENT" || status === "OVERDUE";
  const daysOverdue =
    invoice.dueDate && status === "OVERDUE"
      ? Math.floor((now.getTime() - invoice.dueDate.getTime()) / 86_400_000)
      : 0;

  return (
    <div>
      <PageHeader
        title={invoice.invoiceNumber}
        subtitle={invoice.customerName + (invoice.customerCompany ? ` · ${invoice.customerCompany}` : "")}
        actions={
          <>
            <a
              href={`/api/invoices/${invoice.id}/pdf`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm border border-background-300 rounded-md px-3 py-1.5 text-foreground-700 hover:bg-background-100"
            >
              <i className="ri-download-2-line mr-1" />
              PDF
            </a>
            {isEditable && (
              <Link
                href={`/invoices/${invoice.id}/edit`}
                className="text-sm border border-background-300 rounded-md px-3 py-1.5 text-foreground-700 hover:bg-background-100"
              >
                Edit
              </Link>
            )}
            <Link
              href="/invoices"
              className="text-sm border border-background-300 rounded-md px-3 py-1.5 text-foreground-700 hover:bg-background-100"
            >
              ← Back
            </Link>
          </>
        }
      />

      {status === "OVERDUE" && (
        <div className="mb-4 bg-accent-50 border border-accent-200 rounded-lg p-3 text-sm text-accent-800">
          <strong>{invoice.invoiceNumber}</strong> is {daysOverdue} day{daysOverdue !== 1 ? "s" : ""} overdue.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Line items + totals */}
        <Card className="p-4 lg:col-span-2">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-foreground-950">Line items</h2>
            <Badge status={status} />
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-foreground-500 border-b border-background-200">
                <th className="py-1.5 font-medium">Description</th>
                <th className="py-1.5 font-medium text-center hidden sm:table-cell">Kind</th>
                <th className="py-1.5 font-medium text-right">Qty</th>
                <th className="py-1.5 font-medium text-right">Unit</th>
                <th className="py-1.5 font-medium text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lineItems.map((line) => (
                <tr key={line.id} className="border-b border-background-100 last:border-0">
                  <td className="py-2 text-foreground-800">
                    {line.description}
                    {line.sku && <span className="ml-1 text-xs text-foreground-500">{line.sku}</span>}
                  </td>
                  <td className="py-2 text-center hidden sm:table-cell">
                    <span className="text-xs text-foreground-500">{line.kind.toLowerCase()}</span>
                  </td>
                  <td className="py-2 text-right tabular-nums">{line.quantity}</td>
                  <td className="py-2 text-right tabular-nums">{fmt(line.unitPriceCents, currency)}</td>
                  <td className="py-2 text-right tabular-nums">{fmt(line.totalCents, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-end pt-3 mt-2 border-t border-background-200">
            <div className="w-52 space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-foreground-600">Subtotal</span>
                <span className="tabular-nums">{fmt(invoice.subtotalCents, currency)}</span>
              </div>
              {invoice.discountCents > 0 && (
                <div className="flex justify-between">
                  <span className="text-foreground-600">Discount</span>
                  <span className="tabular-nums text-primary-600">−{fmt(invoice.discountCents, currency)}</span>
                </div>
              )}
              {invoice.shippingCents > 0 && (
                <div className="flex justify-between">
                  <span className="text-foreground-600">Shipping</span>
                  <span className="tabular-nums">{fmt(invoice.shippingCents, currency)}</span>
                </div>
              )}
              {invoice.taxCents > 0 && (
                <div className="flex justify-between">
                  <span className="text-foreground-600">Tax</span>
                  <span className="tabular-nums">{fmt(invoice.taxCents, currency)}</span>
                </div>
              )}
              <div className="flex justify-between font-semibold text-foreground-950 border-t border-background-200 pt-1">
                <span>Total ({currency})</span>
                <span className="tabular-nums">{fmt(invoice.totalCents, currency)}</span>
              </div>
            </div>
          </div>
          {invoice.notes && (
            <p className="text-xs text-foreground-500 mt-4 pt-3 border-t border-background-200 whitespace-pre-wrap">
              {invoice.notes}
            </p>
          )}
          {invoice.paymentInstructions && (
            <div className="mt-3 pt-3 border-t border-background-200">
              <div className="text-xs font-medium text-foreground-500 mb-1">Payment instructions</div>
              <p className="text-xs text-foreground-700 whitespace-pre-wrap">{invoice.paymentInstructions}</p>
            </div>
          )}
        </Card>

        {/* Sidebar */}
        <div className="space-y-4">
          {/* Details */}
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-foreground-950 mb-3">Details</h2>
            <dl className="space-y-1.5 text-xs">
              {invoice.customerEmail && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500">Email</dt>
                  <dd className="text-foreground-800 truncate">{invoice.customerEmail}</dd>
                </div>
              )}
              {invoice.customerPhone && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500">Phone</dt>
                  <dd className="text-foreground-800">{invoice.customerPhone}</dd>
                </div>
              )}
              {invoice.customerAddress && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500 shrink-0">Address</dt>
                  <dd className="text-foreground-800 text-right">{invoice.customerAddress}</dd>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <dt className="text-foreground-500">Issued</dt>
                <dd className="text-foreground-800">{shortDate(invoice.issueDate)}</dd>
              </div>
              {invoice.dueDate && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500">Due</dt>
                  <dd className="text-foreground-800">{shortDate(invoice.dueDate)}</dd>
                </div>
              )}
              {invoice.sentAt && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500">Sent</dt>
                  <dd className="text-foreground-800">{shortDate(invoice.sentAt)}</dd>
                </div>
              )}
              {invoice.paidAt && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500">Paid</dt>
                  <dd className="text-foreground-800">{shortDate(invoice.paidAt)}</dd>
                </div>
              )}
              {invoice.paymentMethod && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500">Method</dt>
                  <dd className="text-foreground-800">{invoice.paymentMethod}</dd>
                </div>
              )}
              {invoice.paymentReference && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500">Ref</dt>
                  <dd className="text-foreground-800 truncate">{invoice.paymentReference}</dd>
                </div>
              )}
              {invoice.poNumber && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500">PO#</dt>
                  <dd className="text-foreground-800">{invoice.poNumber}</dd>
                </div>
              )}
              {invoice.brand && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500">Brand</dt>
                  <dd className="text-foreground-800">{invoice.brand.name}</dd>
                </div>
              )}
              {invoice.order && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500">Order</dt>
                  <dd>
                    <Link href={`/orders/${invoice.order.id}`} className="text-primary-600 hover:underline">
                      #{invoice.order.externalOrderNumber}
                    </Link>
                  </dd>
                </div>
              )}
              {invoice.contact && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-500">Contact</dt>
                  <dd>
                    <Link href={`/contacts/${invoice.contact.id}`} className="text-primary-600 hover:underline">
                      {invoice.contact.name || invoice.contact.email}
                    </Link>
                  </dd>
                </div>
              )}
            </dl>
          </Card>

          {/* Send / remind */}
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-foreground-950 mb-3">Email</h2>
            {invoice.customerEmail ? (
              <div className="space-y-2">
                {status !== "PAID" && status !== "VOID" && (
                  <>
                    <form action={sendInvoiceAction} className="space-y-2">
                      <input type="hidden" name="id" value={invoice.id} />
                      <textarea
                        name="message"
                        rows={2}
                        placeholder="Optional personal note to include…"
                        className="w-full text-xs border border-background-300 rounded px-2 py-1.5 bg-background-50 resize-none"
                      />
                      <button className="w-full text-sm bg-primary-500 text-background-50 rounded px-3 py-1.5 font-medium hover:bg-primary-600">
                        {invoice.sentAt ? "Resend invoice" : "Send invoice"}
                      </button>
                    </form>
                    {status === "OVERDUE" && (
                      <form action={sendReminderAction} className="space-y-2">
                        <input type="hidden" name="id" value={invoice.id} />
                        <textarea
                          name="message"
                          rows={2}
                          placeholder="Optional reminder note…"
                          className="w-full text-xs border border-background-300 rounded px-2 py-1.5 bg-background-50 resize-none"
                        />
                        <button className="w-full text-sm border border-background-300 text-foreground-700 rounded px-3 py-1.5 hover:bg-background-100">
                          Send reminder
                        </button>
                      </form>
                    )}
                  </>
                )}
              </div>
            ) : (
              <p className="text-xs text-foreground-500">
                No email on file.{" "}
                <Link href={`/invoices/${invoice.id}/edit`} className="underline">
                  Add one
                </Link>
                .
              </p>
            )}
          </Card>

          {/* Mark paid */}
          {status !== "PAID" && status !== "VOID" && (
            <Card className="p-4">
              <h2 className="text-sm font-semibold text-foreground-950 mb-3">Mark as paid</h2>
              <form action={markInvoicePaid} className="space-y-2">
                <input type="hidden" name="id" value={invoice.id} />
                <select
                  name="paymentMethod"
                  className="w-full text-xs border border-background-300 rounded px-2 py-1.5 bg-background-50"
                  defaultValue=""
                >
                  <option value="">— method —</option>
                  {["Bank transfer / ACH", "Wire", "Zelle", "Venmo", "Cash App", "Card", "Crypto", "Cash", "Other"].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
                <input
                  name="paymentReference"
                  placeholder="Reference / note (optional)"
                  className="w-full text-xs border border-background-300 rounded px-2 py-1.5 bg-background-50"
                />
                <input
                  name="paidOn"
                  type="date"
                  defaultValue={new Date().toISOString().slice(0, 10)}
                  className="w-full text-xs border border-background-300 rounded px-2 py-1.5 bg-background-50"
                />
                <button className="w-full text-sm bg-primary-500 text-background-50 rounded px-3 py-1.5 font-medium hover:bg-primary-600">
                  Mark paid
                </button>
              </form>
            </Card>
          )}

          {/* Reminders */}
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-foreground-950 mb-3">Reminders</h2>
            <div className="text-xs text-foreground-600 mb-2">
              {invoice.autoRemind
                ? `Auto-send every ${invoice.reminderEveryDays}d, up to ${invoice.maxReminders} times (${invoice.reminderCount} sent so far)`
                : `Manual reminders · ${invoice.reminderCount} sent`}
            </div>
            <form action={updateReminderSettings} className="space-y-2">
              <input type="hidden" name="id" value={invoice.id} />
              <label className="flex items-center gap-2 text-xs text-foreground-700">
                <input
                  type="checkbox"
                  name="autoRemind"
                  value="on"
                  defaultChecked={invoice.autoRemind}
                  className="rounded"
                />
                Auto-send reminders
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  name="reminderEveryDays"
                  type="number"
                  min="1"
                  max="30"
                  defaultValue={invoice.reminderEveryDays}
                  placeholder="Every N days"
                  className="text-xs border border-background-300 rounded px-2 py-1 bg-background-50"
                />
                <input
                  name="maxReminders"
                  type="number"
                  min="1"
                  max="10"
                  defaultValue={invoice.maxReminders}
                  placeholder="Max count"
                  className="text-xs border border-background-300 rounded px-2 py-1 bg-background-50"
                />
              </div>
              <button className="text-xs border border-background-300 rounded px-2.5 py-1 hover:bg-background-100">
                Save
              </button>
            </form>
            {status === "OVERDUE" && (
              <form action={snoozeFollowUp} className="mt-2">
                <input type="hidden" name="id" value={invoice.id} />
                <div className="flex gap-2">
                  {[1, 3, 7].map((d) => (
                    <button
                      key={d}
                      name="days"
                      value={String(d)}
                      className="text-xs border border-background-300 rounded px-2 py-1 hover:bg-background-100"
                    >
                      Snooze {d}d
                    </button>
                  ))}
                </div>
              </form>
            )}
          </Card>

          {/* Log follow-up */}
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-foreground-950 mb-3">Log follow-up</h2>
            <form action={logFollowUp} className="space-y-2">
              <input type="hidden" name="id" value={invoice.id} />
              <select
                name="type"
                className="w-full text-xs border border-background-300 rounded px-2 py-1.5 bg-background-50"
              >
                <option value="CALL">Phone call</option>
                <option value="NOTE">Note</option>
              </select>
              <textarea
                name="body"
                rows={2}
                placeholder="Outcome, notes…"
                className="w-full text-xs border border-background-300 rounded px-2 py-1.5 bg-background-50 resize-none"
              />
              <button className="text-xs border border-background-300 rounded px-2.5 py-1 hover:bg-background-100">
                Log
              </button>
            </form>
          </Card>

          {/* Status & danger */}
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-foreground-950 mb-3">Change status</h2>
            <div className="grid grid-cols-2 gap-2">
              {(["DRAFT", "SENT", "PAID", "VOID"] as const).map((s) => (
                <form key={s} action={setInvoiceStatus}>
                  <input type="hidden" name="id" value={invoice.id} />
                  <input type="hidden" name="status" value={s} />
                  <button
                    disabled={status === s || invoice.status === s}
                    className="w-full text-xs border border-background-300 rounded px-2 py-1.5 text-foreground-700 hover:bg-background-100 disabled:opacity-40 disabled:cursor-default capitalize"
                  >
                    {s.toLowerCase()}
                  </button>
                </form>
              ))}
            </div>

            <div className="mt-3 pt-3 border-t border-background-200 flex gap-3">
              <form action={duplicateInvoice}>
                <input type="hidden" name="id" value={invoice.id} />
                <button className="text-xs text-foreground-500 hover:underline">Duplicate</button>
              </form>
              <form action={deleteInvoice}>
                <input type="hidden" name="id" value={invoice.id} />
                <button className="text-xs text-accent-700 hover:underline">Delete</button>
              </form>
            </div>
          </Card>
        </div>
      </div>

      {/* Activity timeline */}
      {invoice.activities.length > 0 && (
        <Card className="p-4 mt-4">
          <h2 className="text-sm font-semibold text-foreground-950 mb-3">Activity</h2>
          <ol className="space-y-3">
            {invoice.activities.map((act) => (
              <li key={act.id} className="flex gap-3 text-sm">
                <div className="w-6 h-6 rounded-full bg-background-100 flex items-center justify-center shrink-0 mt-0.5">
                  <i className={`${ACTIVITY_ICONS[act.type] ?? "ri-circle-line"} text-xs text-foreground-500`} />
                </div>
                <div>
                  <span className="font-medium text-foreground-950 capitalize">{act.type.toLowerCase()}</span>
                  {act.body && <span className="text-foreground-600"> — {act.body}</span>}
                  <div className="text-xs text-foreground-400 mt-0.5">
                    {act.actor && <span>{act.actor} · </span>}
                    {dateTime(act.createdAt)}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  );
}
