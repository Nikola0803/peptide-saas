"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { Badge } from "@/components/ui";
import { money, shortDate, dateTime } from "@/lib/format";
import { DeleteOrderButton } from "./delete-order-button";

export type OrderRow = {
  id: string;
  number: string;
  seq: number;
  brand: string;
  customerName: string;
  email: string | null;
  phone: string | null;
  placedAt: string;
  status: string;
  flaggedRisk: boolean;
  attribution: string | null;
  channel: string | null;
  source: string | null;
  campaign: string | null;
  origin: { source: string; channel: string; landing: string } | null;
  sessionsToConvert: number | null;
  affiliateCode: string | null;
  paymentMethod: string | null;
  paymentMemo: string | null;
  paymentConfirmed: boolean;
  couponCodes: string | null;
  discountCents: number;
  shipLines: string[];
  shippingCents: number;
  grossCents: number;
  totalCents: number;
  netProfitCents: number | null;
  tracking: {
    purchaseEvent: boolean;
    eventName: string | null;
    meta: boolean;
    tiktok: boolean;
    ga4: boolean;
    error: string | null;
  };
  shipment: {
    shipstationOrderId: string | null;
    trackingNumber: string | null;
    carrier: string | null;
    shippedAt: string | null;
  };
  items: { name: string; sku: string; quantity: number; unitPriceCents: number }[];
};

const PAYMENT_LABELS: Record<string, string> = {
  cashapp: "Cash App",
  zelle: "Zelle",
  venmo: "Venmo",
  card: "Card",
  crypto: "Crypto",
  applepay: "Apple Pay",
  googlepay: "Google Pay",
  etransfer: "Interac e-Transfer",
  interac: "Interac e-Transfer",
  bank: "Bank transfer",
  payid: "PayID",
};

function paymentLabel(method: string | null): string {
  if (!method) return "Unknown payment";
  const key = method.toLowerCase().replace(/[^a-z]/g, "");
  return PAYMENT_LABELS[key] ?? method;
}

function titleCase(s: string): string {
  return s.replace(/^www\./, "").replace(/^\w/, (c) => c.toUpperCase());
}

const ATTRIBUTION_STYLES: Record<string, string> = {
  "META ADS": "bg-[#1877F2]/10 text-[#1877F2]",
  "META ORGANIC": "bg-[#1877F2]/10 text-[#1877F2]",
  "GOOGLE ADS": "bg-secondary-100 text-secondary-700",
  "TIKTOK ADS": "bg-foreground-900 text-background-50",
  EMAIL: "bg-accent-100 text-accent-700",
  AFFILIATE: "bg-primary-100 text-primary-700",
  DIRECT: "bg-background-200 text-foreground-600",
};

function Check({ on, label }: { on: boolean; label: string }) {
  return (
    <span className={clsx("inline-flex items-center gap-1 whitespace-nowrap", on ? "text-foreground-800" : "text-foreground-400")}>
      <i className={on ? "ri-checkbox-circle-fill text-primary-600" : "ri-close-circle-line"} />
      {label}
    </span>
  );
}

export function OrdersTable({ rows, sort, dir }: { rows: OrderRow[]; sort: "date" | "total"; dir: "asc" | "desc" }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<OrderRow | null>(null);

  const allSelected = rows.length > 0 && selected.size === rows.length;
  const someSelected = selected.size > 0 && !allSelected;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function sortHref(key: "date" | "total") {
    const params = new URLSearchParams(searchParams.toString());
    const nextDir = sort === key && dir === "desc" ? "asc" : "desc";
    params.set("sort", key);
    params.set("dir", nextDir);
    return `${pathname}?${params.toString()}`;
  }

  function sortHeader(label: string, k: "date" | "total", right?: boolean) {
    const active = sort === k;
    return (
      <th key={k} className={clsx("py-2.5 px-3 font-medium whitespace-nowrap", right && "text-right")}>
        <Link
          href={sortHref(k)}
          className={clsx("inline-flex items-center gap-0.5 hover:text-foreground-900", active && "text-foreground-900")}
          title={active && dir === "desc" ? "Sort ascending" : "Sort descending"}
        >
          {label}
          <i className={active ? (dir === "asc" ? "ri-arrow-up-s-fill" : "ri-arrow-down-s-fill") : "ri-arrow-up-down-line text-foreground-400"} />
        </Link>
      </th>
    );
  }

  const exportRows = useMemo(() => (selected.size > 0 ? rows.filter((r) => selected.has(r.id)) : rows), [rows, selected]);

  function exportCsv() {
    const header = [
      "Order", "Store", "Date", "Status", "Customer", "Email", "Attribution", "Source", "Campaign", "Origin",
      "Payment", "Discount", "Ship to", "Shipping", "Total", "Net profit", "Purchase event", "Meta CAPI",
      "TikTok", "GA4", "Tracking number", "ShipStation ID",
    ];
    const lines = exportRows.map((r) => [
      r.number, r.brand, r.placedAt, r.status, r.customerName, r.email ?? "", r.attribution ?? "", r.source ?? "",
      r.campaign ?? "", r.origin?.source ?? "", paymentLabel(r.paymentMethod), (r.discountCents / 100).toFixed(2),
      r.shipLines.join(", "), (r.shippingCents / 100).toFixed(2), (r.totalCents / 100).toFixed(2),
      r.netProfitCents != null ? (r.netProfitCents / 100).toFixed(2) : "", r.tracking.purchaseEvent ? "yes" : "no",
      r.tracking.meta ? "yes" : "no", r.tracking.tiktok ? "yes" : "no", r.tracking.ga4 ? "yes" : "no",
      r.shipment.trackingNumber ?? "", r.shipment.shipstationOrderId ?? "",
    ]);
    const csv = [header, ...lines]
      .map((cols) => cols.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `orders-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <div className="flex items-center justify-between mb-2 text-xs text-foreground-600">
        <span>{selected.size > 0 ? `${selected.size} selected` : `${rows.length} orders`}</span>
        <div className="flex items-center gap-2">
          {selected.size > 0 && (
            <button onClick={() => setSelected(new Set())} className="px-2 py-1 rounded hover:bg-background-100">
              Clear
            </button>
          )}
          <button
            onClick={exportCsv}
            className="text-sm border border-background-300 rounded-md px-3 py-1.5 text-foreground-800 hover:bg-background-100 whitespace-nowrap"
          >
            {selected.size > 0 ? `Export ${selected.size} to CSV` : "Export CSV"}
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-background-200 bg-background-50 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-foreground-500 border-b border-background-200">
              <th className="py-2.5 pl-4 pr-2 w-8">
                <input
                  type="checkbox"
                  aria-label="Select all"
                  checked={allSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = someSelected;
                  }}
                  onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))}
                  className="accent-primary-600"
                />
              </th>
              <th className="py-2.5 px-3 font-medium">Order</th>
              {sortHeader("Date", "date")}
              <th className="py-2.5 px-3 font-medium">Status</th>
              <th className="py-2.5 px-3 font-medium">Attribution</th>
              <th className="py-2.5 px-3 font-medium">Source</th>
              <th className="py-2.5 px-3 font-medium min-w-[220px]">Billing</th>
              <th className="py-2.5 px-3 font-medium min-w-[220px]">Ship to</th>
              {sortHeader("Total", "total", true)}
              <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Net profit</th>
              <th className="py-2.5 px-3 font-medium whitespace-nowrap">Purchase event</th>
              <th className="py-2.5 px-3 font-medium">CAPI</th>
              <th className="py-2.5 px-3 font-medium">Origin</th>
              <th className="py-2.5 px-3 font-medium whitespace-nowrap">Shipment</th>
              <th className="py-2.5 px-3 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr
                key={o.id}
                className={clsx(
                  "border-b border-background-100 last:border-0 align-top hover:bg-background-100",
                  selected.has(o.id) && "bg-primary-50"
                )}
              >
                <td className="py-3 pl-4 pr-2">
                  <input
                    type="checkbox"
                    aria-label={`Select order ${o.number}`}
                    checked={selected.has(o.id)}
                    onChange={() => toggle(o.id)}
                    className="accent-primary-600"
                  />
                </td>
                <td className="py-3 px-3 whitespace-nowrap">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setPreview(o)}
                      className="text-[11px] border border-background-300 rounded px-1.5 py-0.5 text-foreground-600 hover:bg-background-200"
                    >
                      Preview
                    </button>
                    <Link href={`/orders/${o.id}`} className="font-medium text-foreground-900 hover:underline flex items-center gap-1">
                      {o.flaggedRisk && <i className="ri-alert-line text-accent-600" title="Flagged for risk review" />}
                      #{o.number} {o.customerName}
                    </Link>
                  </div>
                  <div className="text-[11px] text-foreground-500 mt-0.5 pl-[58px]">{o.brand}</div>
                </td>
                <td className="py-3 px-3 text-xs text-foreground-600 whitespace-nowrap" title={dateTime(o.placedAt)}>
                  {shortDate(o.placedAt)}
                </td>
                <td className="py-3 px-3">
                  <Badge status={o.status} />
                </td>
                <td className="py-3 px-3 whitespace-nowrap">
                  {o.attribution ? (
                    <span
                      className={clsx(
                        "inline-flex px-2 py-0.5 rounded text-[11px] font-semibold tracking-wide",
                        ATTRIBUTION_STYLES[o.attribution] ?? "bg-secondary-100 text-secondary-700"
                      )}
                      title={o.campaign ? `Campaign: ${o.campaign}` : undefined}
                    >
                      {o.attribution}
                    </span>
                  ) : (
                    <span className="text-xs text-foreground-400">Not linked</span>
                  )}
                  {o.affiliateCode && (
                    <div className="text-[11px] text-foreground-500 mt-1 font-mono">ref {o.affiliateCode}</div>
                  )}
                </td>
                <td className="py-3 px-3 text-xs text-foreground-700 whitespace-nowrap">
                  {o.source ?? <span className="text-foreground-400">—</span>}
                  {o.campaign && <div className="text-[11px] text-foreground-500 truncate max-w-[140px]">{o.campaign}</div>}
                </td>
                <td className="py-3 px-3 text-xs text-foreground-700">
                  <div className="text-foreground-900">{o.customerName}</div>
                  {o.email && o.email !== o.customerName && <div className="text-foreground-500">{o.email}</div>}
                  {o.phone && <div className="text-foreground-500">{o.phone}</div>}
                  <div className="mt-1 text-foreground-600">
                    via {paymentLabel(o.paymentMethod)}
                    {o.discountCents > 0 && (
                      <>
                        {" "}— Save {money(o.discountCents)}
                        {o.couponCodes && <span className="font-mono text-foreground-500"> ({o.couponCodes})</span>}
                      </>
                    )}
                  </div>
                  {o.paymentMemo && <div className="text-[11px] text-foreground-500 font-mono">memo {o.paymentMemo}</div>}
                </td>
                <td className="py-3 px-3 text-xs text-foreground-700">
                  {o.shipLines.length > 0 ? (
                    <>
                      {o.shipLines.map((l, i) => (
                        <div key={i} className={i === 0 ? "text-foreground-900" : undefined}>
                          {l}
                        </div>
                      ))}
                      <div className="mt-1 text-foreground-600">
                        via {o.shippingCents === 0 ? "Free Shipping" : `Shipping ${money(o.shippingCents)}`}
                      </div>
                    </>
                  ) : (
                    <span className="text-foreground-400">No address</span>
                  )}
                </td>
                <td className="py-3 px-3 text-right tabular-nums font-medium text-foreground-900 whitespace-nowrap">
                  {money(o.totalCents)}
                </td>
                <td className="py-3 px-3 text-right tabular-nums text-foreground-700 whitespace-nowrap">
                  {o.netProfitCents != null ? money(o.netProfitCents) : "—"}
                </td>
                <td className="py-3 px-3 whitespace-nowrap">
                  {o.tracking.purchaseEvent ? (
                    <span className="inline-flex px-2 py-0.5 rounded text-xs font-medium bg-primary-100 text-primary-700" title={o.tracking.eventName ?? undefined}>
                      Tracked
                    </span>
                  ) : (
                    <span className="inline-flex px-2 py-0.5 rounded text-xs font-medium bg-background-200 text-foreground-500">
                      Not tracked
                    </span>
                  )}
                </td>
                <td className="py-3 px-3 text-xs space-y-0.5">
                  {o.tracking.purchaseEvent ? (
                    <>
                      <Check on={o.tracking.meta} label="Meta Pixel/API" />
                      {o.tracking.tiktok && <div><Check on label="TikTok" /></div>}
                      {o.tracking.ga4 && <div><Check on label="GA4" /></div>}
                      {o.tracking.error && (
                        <div className="text-accent-700 flex items-center gap-1" title={o.tracking.error}>
                          <i className="ri-error-warning-line" /> relay error
                        </div>
                      )}
                    </>
                  ) : (
                    <span className="text-foreground-400">—</span>
                  )}
                </td>
                <td className="py-3 px-3 text-xs text-foreground-700 whitespace-nowrap">
                  {o.origin ? (
                    <span title={`First touch: ${o.origin.channel} · landed on ${o.origin.landing}`}>
                      Source: {titleCase(o.origin.source)}
                    </span>
                  ) : (
                    <span className="text-foreground-400">—</span>
                  )}
                  {o.sessionsToConvert != null && o.sessionsToConvert > 1 && (
                    <div className="text-[11px] text-foreground-500">{o.sessionsToConvert} visits</div>
                  )}
                </td>
                <td className="py-3 px-3 text-xs whitespace-nowrap">
                  {o.shipment.trackingNumber ? (
                    <>
                      <div className="font-mono text-foreground-800">{o.shipment.trackingNumber}</div>
                      <div className="text-[11px] text-foreground-500">
                        {o.shipment.carrier ?? "Shipped"}
                        {o.shipment.shippedAt ? ` · ${shortDate(o.shipment.shippedAt)}` : ""}
                      </div>
                    </>
                  ) : o.shipment.shipstationOrderId ? (
                    <>
                      <div className="font-mono text-foreground-700">SS {o.shipment.shipstationOrderId}</div>
                      <div className="text-[11px] text-foreground-500">Awaiting label</div>
                    </>
                  ) : (
                    <span className="text-foreground-400">Not pushed</span>
                  )}
                </td>
                <td className="py-3 px-3 text-right">
                  <DeleteOrderButton orderId={o.id} orderNumber={o.number} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {preview && <OrderPreview order={preview} onClose={() => setPreview(null)} />}
    </>
  );
}

function OrderPreview({ order, onClose }: { order: OrderRow; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-foreground-950/30" onClick={onClose}>
      <div
        className="w-full max-w-md h-full bg-background-50 border-l border-background-200 overflow-y-auto p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-4">
          <div>
            <div className="text-xs text-foreground-500">{order.brand} · {dateTime(order.placedAt)}</div>
            <div className="text-lg font-semibold text-foreground-950">#{order.number} {order.customerName}</div>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-foreground-500 hover:text-foreground-900">
            <i className="ri-close-line text-xl" />
          </button>
        </div>
        <div className="mb-4">
          <Badge status={order.status} />
          {!order.paymentConfirmed && order.status === "ON_HOLD" && (
            <span className="ml-2 text-xs text-accent-700">Payment not confirmed</span>
          )}
        </div>

        <div className="text-xs font-medium text-foreground-500 mb-1">Items</div>
        <div className="border border-background-200 rounded-md divide-y divide-background-100 mb-4">
          {order.items.map((it, i) => (
            <div key={i} className="flex justify-between gap-3 px-3 py-2 text-sm">
              <span className="text-foreground-800">
                {it.quantity} × {it.name}
              </span>
              <span className="tabular-nums text-foreground-700">{money(it.unitPriceCents * it.quantity)}</span>
            </div>
          ))}
          {order.discountCents > 0 && (
            <div className="flex justify-between px-3 py-2 text-sm text-foreground-600">
              <span>Discount {order.couponCodes ? `(${order.couponCodes})` : ""}</span>
              <span className="tabular-nums">-{money(order.discountCents)}</span>
            </div>
          )}
          <div className="flex justify-between px-3 py-2 text-sm text-foreground-600">
            <span>Shipping</span>
            <span className="tabular-nums">{order.shippingCents === 0 ? "Free" : money(order.shippingCents)}</span>
          </div>
          <div className="flex justify-between px-3 py-2 text-sm font-semibold text-foreground-950">
            <span>Total</span>
            <span className="tabular-nums">{money(order.totalCents)}</span>
          </div>
        </div>

        <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-sm mb-5">
          <dt className="text-foreground-500">Payment</dt>
          <dd className="text-foreground-800">{paymentLabel(order.paymentMethod)}{order.paymentMemo ? ` · ${order.paymentMemo}` : ""}</dd>
          <dt className="text-foreground-500">Attribution</dt>
          <dd className="text-foreground-800">{order.attribution ?? "Not linked"}{order.source ? ` · ${order.source}` : ""}</dd>
          <dt className="text-foreground-500">Origin</dt>
          <dd className="text-foreground-800">{order.origin ? `${titleCase(order.origin.source)} (${order.origin.landing})` : "—"}</dd>
          <dt className="text-foreground-500">Ship to</dt>
          <dd className="text-foreground-800">{order.shipLines.join(", ") || "—"}</dd>
          <dt className="text-foreground-500">Shipment</dt>
          <dd className="text-foreground-800 font-mono text-xs">{order.shipment.trackingNumber ?? order.shipment.shipstationOrderId ?? "Not pushed"}</dd>
        </dl>

        <Link
          href={`/orders/${order.id}`}
          className="inline-flex items-center gap-1 text-sm bg-primary-500 text-background-50 rounded-md px-3 py-1.5 font-medium hover:bg-primary-600"
        >
          Open full order <i className="ri-arrow-right-line" />
        </Link>
      </div>
    </div>
  );
}
