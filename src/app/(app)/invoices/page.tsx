import Link from "next/link";
import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { PageHeader, StatCard, Badge, EmptyState, Card } from "@/components/ui";
import { money, shortDate } from "@/lib/format";
import { effectiveStatus, fmt } from "@/lib/invoices";
import { InvoiceMonthlyChart, InvoiceStatusChart } from "@/components/invoice-charts";
import { sendReminderAction, snoozeFollowUp, markInvoicePaid, logFollowUp } from "./actions";

export const dynamic = "force-dynamic";

function getMonthKey(d: Date) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: { status?: string; brand?: string; q?: string; from?: string; to?: string };
}) {
  const { organization } = await requireAdmin();

  const brands = await prisma.brand.findMany({
    where: { organizationId: organization.id },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  const where: Record<string, unknown> = { organizationId: organization.id };
  if (searchParams.brand) where.brandId = searchParams.brand;
  if (searchParams.from || searchParams.to) {
    where.issueDate = {
      ...(searchParams.from ? { gte: new Date(searchParams.from) } : {}),
      ...(searchParams.to ? { lte: new Date(searchParams.to + "T23:59:59Z") } : {}),
    };
  }

  const all = await prisma.invoice.findMany({
    where,
    orderBy: { issueDate: "desc" },
    include: { brand: true, contact: { select: { email: true, name: true } } },
  });

  const now = new Date();

  // Apply status filter after deriving effectiveStatus
  const invoices = searchParams.status
    ? all.filter((i) => effectiveStatus(i, now) === searchParams.status!.toUpperCase())
    : all;

  // Also apply text search
  const q = (searchParams.q ?? "").toLowerCase().trim();
  const filtered = q
    ? invoices.filter(
        (i) =>
          i.invoiceNumber.toLowerCase().includes(q) ||
          i.customerName.toLowerCase().includes(q) ||
          (i.customerEmail ?? "").toLowerCase().includes(q) ||
          (i.customerCompany ?? "").toLowerCase().includes(q)
      )
    : invoices;

  // ---- Stat cards ----
  const outstanding = all.filter((i) => {
    const s = effectiveStatus(i, now);
    return s === "SENT" || s === "OVERDUE";
  });
  const overdue = all.filter((i) => effectiveStatus(i, now) === "OVERDUE");
  const paid = all.filter((i) => i.status === "PAID");
  const paidTotal = paid.reduce((s, i) => s + i.totalCents, 0);

  const avgDays =
    paid.length && paid.filter((i) => i.sentAt).length
      ? Math.round(
          paid
            .filter((i) => i.sentAt && i.paidAt)
            .reduce((s, i) => s + (i.paidAt!.getTime() - i.sentAt!.getTime()) / 86_400_000, 0) /
            paid.filter((i) => i.sentAt && i.paidAt).length
        )
      : null;

  // ---- Monthly chart data (last 12 months) ----
  const months: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push(getMonthKey(d));
  }
  const monthlyMap: Record<string, { invoiced: number; paid: number }> = {};
  for (const m of months) monthlyMap[m] = { invoiced: 0, paid: 0 };
  for (const inv of all) {
    const mk = getMonthKey(inv.issueDate);
    if (monthlyMap[mk]) {
      monthlyMap[mk].invoiced += inv.totalCents;
      if (inv.status === "PAID") monthlyMap[mk].paid += inv.totalCents;
    }
  }
  const chartData = months.map((m) => ({
    month: m.slice(5),
    ...monthlyMap[m],
  }));

  // ---- Status breakdown ----
  const statusCount: Record<string, number> = { DRAFT: 0, SENT: 0, PAID: 0, OVERDUE: 0, VOID: 0 };
  for (const inv of all) {
    const s = effectiveStatus(inv, now);
    statusCount[s] = (statusCount[s] ?? 0) + 1;
  }
  const statusPie = Object.entries(statusCount)
    .filter(([, v]) => v > 0)
    .map(([name, value]) => ({ name, value }));

  // ---- Needs follow-up: overdue, NOT auto-remind, NOT snoozed ----
  const needsFollowUp = all.filter((i) => {
    if (effectiveStatus(i, now) !== "OVERDUE") return false;
    if (i.autoRemind) return false;
    if (i.followUpSnoozedUntil && i.followUpSnoozedUntil.getTime() > now.getTime()) return false;
    return true;
  });

  return (
    <div>
      <PageHeader
        title="Invoices"
        subtitle="Partners, distributors and wholesale clients"
        actions={
          <Link
            href="/invoices/new"
            className="text-sm bg-primary-500 text-background-50 rounded-md px-3 py-1.5 font-medium hover:bg-primary-600"
          >
            New invoice
          </Link>
        }
      />

      {/* Stat cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <StatCard
          label="Outstanding"
          value={money(outstanding.reduce((s, i) => s + i.totalCents, 0))}
          hint={`${outstanding.length} unpaid`}
        />
        <StatCard
          label="Overdue"
          value={money(overdue.reduce((s, i) => s + i.totalCents, 0))}
          hint={`${overdue.length} invoices`}
        />
        <StatCard label="Paid (all-time)" value={money(paidTotal)} hint={`${paid.length} invoices`} />
        <StatCard
          label="Avg days to pay"
          value={avgDays !== null ? `${avgDays}d` : "—"}
          hint="sent → paid"
        />
      </div>

      {/* Charts row */}
      {all.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <Card className="p-4 md:col-span-2">
            <div className="text-xs font-medium text-foreground-600 mb-3">Monthly invoiced vs paid</div>
            <InvoiceMonthlyChart data={chartData} />
          </Card>
          <Card className="p-4">
            <div className="text-xs font-medium text-foreground-600 mb-3">By status</div>
            <InvoiceStatusChart data={statusPie} />
          </Card>
        </div>
      )}

      {/* Needs follow-up panel */}
      {needsFollowUp.length > 0 && (
        <Card className="p-4 mb-6 border-accent-200 bg-accent-50">
          <div className="text-sm font-semibold text-accent-800 mb-3">
            {needsFollowUp.length} invoice{needsFollowUp.length !== 1 ? "s" : ""} overdue — needs follow-up
          </div>
          <div className="space-y-3">
            {needsFollowUp.map((inv) => {
              const daysOver = inv.dueDate
                ? Math.floor((now.getTime() - inv.dueDate.getTime()) / 86_400_000)
                : 0;
              return (
                <div
                  key={inv.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-background-50 rounded p-3 border border-accent-100"
                >
                  <div>
                    <Link
                      href={`/invoices/${inv.id}`}
                      className="font-medium text-sm text-foreground-950 hover:underline"
                    >
                      {inv.invoiceNumber}
                    </Link>{" "}
                    <span className="text-sm text-foreground-600">
                      · {inv.customerName} · {fmt(inv.totalCents, inv.currency)}{" "}
                      · {daysOver}d overdue
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <form action={sendReminderAction}>
                      <input type="hidden" name="id" value={inv.id} />
                      <button className="text-xs bg-secondary-500 text-background-50 rounded px-2.5 py-1 hover:bg-secondary-600">
                        Send reminder
                      </button>
                    </form>
                    <form action={logFollowUp}>
                      <input type="hidden" name="id" value={inv.id} />
                      <input type="hidden" name="type" value="CALL" />
                      <input type="hidden" name="body" value="Follow-up call logged" />
                      <button className="text-xs border border-background-300 rounded px-2.5 py-1 hover:bg-background-100">
                        Log call
                      </button>
                    </form>
                    <form action={snoozeFollowUp}>
                      <input type="hidden" name="id" value={inv.id} />
                      <input type="hidden" name="days" value="3" />
                      <button className="text-xs border border-background-300 rounded px-2.5 py-1 hover:bg-background-100">
                        Snooze 3d
                      </button>
                    </form>
                    <form action={markInvoicePaid}>
                      <input type="hidden" name="id" value={inv.id} />
                      <button className="text-xs bg-primary-500 text-background-50 rounded px-2.5 py-1 hover:bg-primary-600">
                        Mark paid
                      </button>
                    </form>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Filters */}
      <form method="GET" className="flex flex-wrap gap-2 mb-4 items-end">
        <div>
          <label className="block text-xs text-foreground-500 mb-1">Status</label>
          <select
            name="status"
            defaultValue={searchParams.status ?? ""}
            className="text-sm border border-background-300 rounded px-2.5 py-1.5 bg-background-50"
          >
            <option value="">All statuses</option>
            {["DRAFT", "SENT", "PAID", "OVERDUE", "VOID"].map((s) => (
              <option key={s} value={s}>
                {s.charAt(0) + s.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        </div>
        {brands.length > 1 && (
          <div>
            <label className="block text-xs text-foreground-500 mb-1">Brand</label>
            <select
              name="brand"
              defaultValue={searchParams.brand ?? ""}
              className="text-sm border border-background-300 rounded px-2.5 py-1.5 bg-background-50"
            >
              <option value="">All brands</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="block text-xs text-foreground-500 mb-1">Search</label>
          <input
            name="q"
            defaultValue={searchParams.q ?? ""}
            placeholder="Number, client, email…"
            className="text-sm border border-background-300 rounded px-2.5 py-1.5 bg-background-50 w-52"
          />
        </div>
        <div>
          <label className="block text-xs text-foreground-500 mb-1">From</label>
          <input
            name="from"
            type="date"
            defaultValue={searchParams.from ?? ""}
            className="text-sm border border-background-300 rounded px-2.5 py-1.5 bg-background-50"
          />
        </div>
        <div>
          <label className="block text-xs text-foreground-500 mb-1">To</label>
          <input
            name="to"
            type="date"
            defaultValue={searchParams.to ?? ""}
            className="text-sm border border-background-300 rounded px-2.5 py-1.5 bg-background-50"
          />
        </div>
        <button className="text-sm bg-background-200 text-foreground-700 rounded px-3 py-1.5 hover:bg-background-300">
          Filter
        </button>
        {(searchParams.status || searchParams.brand || searchParams.q || searchParams.from || searchParams.to) && (
          <Link
            href="/invoices"
            className="text-sm border border-background-300 rounded px-3 py-1.5 text-foreground-600 hover:bg-background-100"
          >
            Clear
          </Link>
        )}
      </form>

      {/* Table */}
      {filtered.length === 0 ? (
        <EmptyState
          icon="ri-file-list-3-line"
          title="No invoices"
          body={q || searchParams.status ? "No invoices match the current filters." : "Create one from scratch or from an order."}
        />
      ) : (
        <div className="rounded-lg border border-background-200 bg-background-50 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-foreground-500 border-b border-background-200">
                <th className="py-2.5 px-4 font-medium">Invoice</th>
                <th className="py-2.5 px-4 font-medium">Client</th>
                <th className="py-2.5 px-4 font-medium">Brand</th>
                <th className="py-2.5 px-4 font-medium">Issued</th>
                <th className="py-2.5 px-4 font-medium">Due</th>
                <th className="py-2.5 px-4 font-medium text-right">Total</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium">Reminders</th>
                <th className="py-2.5 px-4 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((inv) => {
                const status = effectiveStatus(inv, now);
                return (
                  <tr key={inv.id} className="border-b border-background-100 last:border-0 hover:bg-background-100/50">
                    <td className="py-2.5 px-4 font-medium text-foreground-950">
                      <Link href={`/invoices/${inv.id}`} className="hover:underline">
                        {inv.invoiceNumber}
                      </Link>
                    </td>
                    <td className="py-2.5 px-4 text-foreground-700">
                      <div>{inv.customerName}</div>
                      {inv.customerEmail && (
                        <div className="text-xs text-foreground-500">{inv.customerEmail}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-foreground-600">{inv.brand?.name ?? "—"}</td>
                    <td className="py-2.5 px-4 text-foreground-600">{shortDate(inv.issueDate)}</td>
                    <td className="py-2.5 px-4 text-foreground-600">
                      {inv.dueDate ? shortDate(inv.dueDate) : "—"}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums font-medium text-foreground-950">
                      {fmt(inv.totalCents, inv.currency)}
                    </td>
                    <td className="py-2.5 px-4">
                      <Badge status={status} />
                    </td>
                    <td className="py-2.5 px-4 text-xs text-foreground-500">
                      {inv.autoRemind ? (
                        <span>
                          Auto ({inv.reminderCount}/{inv.maxReminders})
                        </span>
                      ) : inv.reminderCount > 0 ? (
                        <span>{inv.reminderCount} sent</span>
                      ) : null}
                    </td>
                    <td className="py-2.5 px-4">
                      <Link
                        href={`/invoices/${inv.id}`}
                        className="text-xs text-foreground-500 hover:text-foreground-950"
                      >
                        View →
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
