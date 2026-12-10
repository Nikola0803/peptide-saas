"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { saveInvoice } from "@/app/(app)/invoices/actions";
import type { InvoiceDraftInput } from "@/app/(app)/invoices/actions";

type LineKindOption = { value: string; label: string };
type ContactOption = {
  id: string;
  email: string;
  name: string;
  company?: string | null;
  phone?: string | null;
  address?: string | null;
  wholesale?: boolean;
};
type BrandOption = { id: string; name: string };
type ProductOption = {
  id: string;
  name: string;
  sku?: string | null;
  retailCents: number;
  wholesaleCents: number;
};

export type InvoiceEditorPrefill = {
  id?: string | null;
  orderId?: string | null;
  brandId?: string | null;
  contactId?: string | null;
  customerName?: string;
  customerEmail?: string;
  customerCompany?: string;
  customerPhone?: string;
  customerAddress?: string;
  poNumber?: string;
  issueDate?: string;
  dueDate?: string;
  notes?: string;
  paymentInstructions?: string;
  discount?: string;
  shipping?: string;
  tax?: string;
  autoRemind?: boolean;
  reminderEveryDays?: number;
  maxReminders?: number;
  currency?: string;
  lines?: {
    kind: string;
    productId?: string | null;
    sku?: string | null;
    description: string;
    quantity: number;
    unitPrice: string;
  }[];
};

type Line = {
  kind: string;
  productId: string;
  sku: string;
  description: string;
  quantity: string;
  unitPrice: string;
};

function emptyLine(): Line {
  return { kind: "CUSTOM", productId: "", sku: "", description: "", quantity: "1", unitPrice: "" };
}

export function InvoiceEditor({
  prefill,
  brands,
  products,
  lineKinds,
  defaultPaymentInstructions,
}: {
  prefill?: InvoiceEditorPrefill;
  brands: BrandOption[];
  products: ProductOption[];
  lineKinds: LineKindOption[];
  defaultPaymentInstructions: string;
}) {
  const [lines, setLines] = useState<Line[]>(
    prefill?.lines?.length
      ? prefill.lines.map((l) => ({
          kind: l.kind,
          productId: l.productId ?? "",
          sku: l.sku ?? "",
          description: l.description,
          quantity: String(l.quantity),
          unitPrice: String(l.unitPrice),
        }))
      : [emptyLine(), emptyLine(), emptyLine()]
  );

  const [contactSearch, setContactSearch] = useState(prefill?.customerName ?? "");
  const [contactOptions, setContactOptions] = useState<ContactOption[]>([]);
  const [contactOpen, setContactOpen] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState(prefill?.contactId ?? "");
  const [saveContact, setSaveContact] = useState(true);
  const [customerName, setCustomerName] = useState(prefill?.customerName ?? "");
  const [customerEmail, setCustomerEmail] = useState(prefill?.customerEmail ?? "");
  const [customerCompany, setCustomerCompany] = useState(prefill?.customerCompany ?? "");
  const [customerPhone, setCustomerPhone] = useState(prefill?.customerPhone ?? "");
  const [customerAddress, setCustomerAddress] = useState(prefill?.customerAddress ?? "");

  const [discount, setDiscount] = useState(prefill?.discount ?? "");
  const [shipping, setShipping] = useState(prefill?.shipping ?? "");
  const [tax, setTax] = useState(prefill?.tax ?? "");
  const [paymentInstructions, setPaymentInstructions] = useState(
    prefill?.paymentInstructions ?? defaultPaymentInstructions
  );
  const [autoRemind, setAutoRemind] = useState(prefill?.autoRemind ?? false);
  const [reminderEveryDays, setReminderEveryDays] = useState(
    String(prefill?.reminderEveryDays ?? 3)
  );
  const [maxReminders, setMaxReminders] = useState(String(prefill?.maxReminders ?? 3));

  const [error, setError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const searchTimeout = useRef<ReturnType<typeof setTimeout>>();
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Contact search
  const searchContacts = useCallback((q: string) => {
    clearTimeout(searchTimeout.current);
    if (!q.trim()) {
      setContactOptions([]);
      setContactOpen(false);
      return;
    }
    searchTimeout.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/invoices/contacts?q=${encodeURIComponent(q)}`);
        if (res.ok) {
          const data = await res.json();
          setContactOptions(data.contacts ?? []);
          setContactOpen(true);
        }
      } catch {}
    }, 300);
  }, []);

  // Load initial suggestions on mount
  useEffect(() => {
    fetch("/api/invoices/contacts?q=")
      .then((r) => r.json())
      .then((d) => {
        if (!contactSearch) setContactOptions(d.contacts ?? []);
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function pickContact(c: ContactOption) {
    setSelectedContactId(c.id);
    setCustomerName(c.name || c.email);
    setCustomerEmail(c.email);
    setCustomerCompany(c.company ?? "");
    setCustomerPhone(c.phone ?? "");
    setCustomerAddress(c.address ?? "");
    setContactSearch(c.name || c.email);
    setContactOpen(false);
  }

  function clearContact() {
    setSelectedContactId("");
    setContactSearch("");
    setCustomerName("");
    setCustomerEmail("");
    setContactOpen(false);
  }

  // Product pick
  function pickProduct(lineIdx: number, productId: string) {
    const product = products.find((p) => p.id === productId);
    if (!product) {
      setLines((ls) => ls.map((l, i) => (i === lineIdx ? { ...l, productId: "", sku: "", description: "" } : l)));
      return;
    }
    setLines((ls) =>
      ls.map((l, i) =>
        i === lineIdx
          ? {
              ...l,
              productId: product.id,
              sku: product.sku ?? "",
              description: product.name,
              unitPrice: (product.retailCents / 100).toFixed(2),
            }
          : l
      )
    );
  }

  function setLineField(idx: number, field: keyof Line, value: string) {
    setLines((ls) => ls.map((l, i) => (i === idx ? { ...l, [field]: value } : l)));
  }

  function addLine(kind = "CUSTOM") {
    setLines((ls) => [...ls, { ...emptyLine(), kind }]);
  }

  function removeLine(idx: number) {
    setLines((ls) => ls.filter((_, i) => i !== idx));
  }

  // Live totals
  const subtotal = lines.reduce((s, l) => {
    const q = Math.max(0, Number(l.quantity) || 0);
    const p = Math.max(0, Number(l.unitPrice) || 0);
    return s + Math.round(q * p * 100);
  }, 0);
  const discountCents = Math.min(subtotal, Math.round(Number(discount || 0) * 100));
  const shippingCents = Math.round(Number(shipping || 0) * 100);
  const taxCents = Math.round(Number(tax || 0) * 100);
  const total = subtotal - discountCents + shippingCents + taxCents;

  function fmt(cents: number) {
    return `$${(Math.max(0, cents) / 100).toFixed(2)}`;
  }

  async function submit(sendNow: boolean) {
    setError(null);
    setSendError(null);

    const input: InvoiceDraftInput = {
      id: prefill?.id,
      orderId: prefill?.orderId,
      brandId: (document.getElementById("invoice-brandId") as HTMLSelectElement | null)?.value || null,
      contactId: selectedContactId || null,
      saveContact,
      customerName,
      customerCompany,
      customerEmail,
      customerPhone,
      customerAddress,
      poNumber: (document.getElementById("invoice-poNumber") as HTMLInputElement | null)?.value || "",
      issueDate: (document.getElementById("invoice-issueDate") as HTMLInputElement | null)?.value || "",
      dueDate: (document.getElementById("invoice-dueDate") as HTMLInputElement | null)?.value || "",
      notes: (document.getElementById("invoice-notes") as HTMLTextAreaElement | null)?.value || "",
      paymentInstructions,
      discount,
      shipping,
      tax,
      autoRemind,
      reminderEveryDays: Number(reminderEveryDays),
      maxReminders: Number(maxReminders),
      lines: lines.map((l) => ({
        kind: l.kind,
        productId: l.productId || null,
        sku: l.sku || null,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
      })),
    };

    startTransition(async () => {
      const result = await saveInvoice(input, sendNow);
      if (result.error) {
        setError(result.error);
      } else if (result.sendError) {
        setSendError(result.sendError);
      }
      // On success the action redirects; if no redirect, show nothing
    });
  }

  const inputCls = "w-full text-sm border border-background-300 rounded px-2.5 py-1.5 bg-background-50 focus:outline-none focus:border-primary-400";
  const labelCls = "block text-xs font-medium text-foreground-600 mb-1";

  return (
    <div className="max-w-4xl space-y-6">
      {error && (
        <div className="text-sm text-accent-700 bg-accent-50 border border-accent-200 rounded p-3">{error}</div>
      )}
      {sendError && (
        <div className="text-sm text-accent-700 bg-accent-50 border border-accent-200 rounded p-3">
          Invoice saved but could not send: {sendError}
        </div>
      )}

      {/* Hidden fields */}
      {prefill?.id && <input type="hidden" name="id" value={prefill.id} />}
      {prefill?.orderId && <input type="hidden" name="orderId" value={prefill.orderId} />}

      {/* Client section */}
      <div className="rounded-lg border border-background-200 bg-background-50 p-4">
        <div className="text-sm font-semibold text-foreground-950 mb-3">Client</div>
        <div className="relative mb-3" ref={dropdownRef}>
          <label className={labelCls}>Search existing contact</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={contactSearch}
              onChange={(e) => {
                setContactSearch(e.target.value);
                searchContacts(e.target.value);
              }}
              onFocus={() => contactOptions.length > 0 && setContactOpen(true)}
              placeholder="Name, email, company…"
              className={inputCls}
            />
            {selectedContactId && (
              <button type="button" onClick={clearContact} className="text-xs border border-background-300 rounded px-2.5 py-1.5 hover:bg-background-100">
                Clear
              </button>
            )}
          </div>
          {contactOpen && contactOptions.length > 0 && (
            <div className="absolute z-10 mt-1 w-full bg-background-50 border border-background-200 rounded-lg shadow-lg max-h-64 overflow-y-auto">
              {contactOptions.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => pickContact(c)}
                  className="w-full text-left px-3 py-2 hover:bg-background-100 border-b border-background-100 last:border-0"
                >
                  <div className="text-sm font-medium">{c.name || c.email}</div>
                  {c.company && <div className="text-xs text-foreground-500">{c.company}</div>}
                  <div className="text-xs text-foreground-500">{c.email}</div>
                  {c.wholesale && (
                    <span className="text-xs bg-secondary-100 text-secondary-700 px-1 rounded">Wholesale</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Name *</label>
            <input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              required
              className={inputCls}
              placeholder="John Smith"
            />
          </div>
          <div>
            <label className={labelCls}>Email</label>
            <input
              type="email"
              value={customerEmail}
              onChange={(e) => setCustomerEmail(e.target.value)}
              className={inputCls}
              placeholder="john@example.com"
            />
          </div>
          <div>
            <label className={labelCls}>Company</label>
            <input
              value={customerCompany}
              onChange={(e) => setCustomerCompany(e.target.value)}
              className={inputCls}
              placeholder="Acme Distribution"
            />
          </div>
          <div>
            <label className={labelCls}>Phone</label>
            <input
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              className={inputCls}
              placeholder="+1 555 000 0000"
            />
          </div>
          <div className="md:col-span-2">
            <label className={labelCls}>Billing address</label>
            <textarea
              value={customerAddress}
              onChange={(e) => setCustomerAddress(e.target.value)}
              rows={2}
              className={inputCls + " resize-none"}
              placeholder="123 Main St, City, State 12345"
            />
          </div>
        </div>

        {!selectedContactId && (
          <label className="flex items-center gap-2 mt-2 text-sm text-foreground-600">
            <input
              type="checkbox"
              checked={saveContact}
              onChange={(e) => setSaveContact(e.target.checked)}
              className="rounded"
            />
            Save as new contact
          </label>
        )}
      </div>

      {/* Invoice details */}
      <div className="rounded-lg border border-background-200 bg-background-50 p-4">
        <div className="text-sm font-semibold text-foreground-950 mb-3">Invoice details</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div>
            <label className={labelCls}>Brand</label>
            <select id="invoice-brandId" defaultValue={prefill?.brandId ?? ""} className={inputCls}>
              <option value="">—</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>PO number</label>
            <input id="invoice-poNumber" defaultValue={prefill?.poNumber ?? ""} className={inputCls} placeholder="PO-001" />
          </div>
          <div>
            <label className={labelCls}>Issue date</label>
            <input
              id="invoice-issueDate"
              type="date"
              defaultValue={prefill?.issueDate ?? new Date().toISOString().slice(0, 10)}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Due date</label>
            <input id="invoice-dueDate" type="date" defaultValue={prefill?.dueDate ?? ""} className={inputCls} />
          </div>
        </div>
      </div>

      {/* Line items */}
      <div className="rounded-lg border border-background-200 bg-background-50 p-4">
        <div className="text-sm font-semibold text-foreground-950 mb-3">Line items</div>

        <div className="hidden md:grid grid-cols-[120px_1fr_1fr_60px_90px_32px] gap-2 text-[11px] text-foreground-500 mb-1 px-0.5">
          <span>Type</span>
          <span>Product</span>
          <span>Description</span>
          <span>Qty</span>
          <span>Unit price</span>
          <span></span>
        </div>

        <div className="space-y-2">
          {lines.map((line, idx) => (
            <div key={idx} className="grid grid-cols-1 md:grid-cols-[120px_1fr_1fr_60px_90px_32px] gap-2 items-start">
              <select
                value={line.kind}
                onChange={(e) => setLineField(idx, "kind", e.target.value)}
                className={inputCls}
              >
                {lineKinds.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>

              {line.kind === "PRODUCT" ? (
                <select
                  value={line.productId}
                  onChange={(e) => pickProduct(idx, e.target.value)}
                  className={inputCls}
                >
                  <option value="">— pick product —</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.sku ? `(${p.sku})` : ""}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={line.sku}
                  onChange={(e) => setLineField(idx, "sku", e.target.value)}
                  placeholder="SKU (optional)"
                  className={inputCls}
                />
              )}

              <input
                value={line.description}
                onChange={(e) => setLineField(idx, "description", e.target.value)}
                placeholder="Description"
                className={inputCls}
              />
              <input
                type="number"
                value={line.quantity}
                min="0"
                onChange={(e) => setLineField(idx, "quantity", e.target.value)}
                placeholder="1"
                className={inputCls}
              />
              <input
                type="number"
                step="0.01"
                value={line.unitPrice}
                onChange={(e) => setLineField(idx, "unitPrice", e.target.value)}
                placeholder="0.00"
                className={inputCls}
              />
              <button
                type="button"
                onClick={() => removeLine(idx)}
                className="text-foreground-400 hover:text-accent-600 text-sm mt-1 md:mt-0 w-8 h-8 flex items-center justify-center rounded hover:bg-background-100"
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-2 mt-3">
          <button type="button" onClick={() => addLine("PRODUCT")} className="text-xs border border-background-300 rounded px-2.5 py-1 hover:bg-background-100">
            + Product
          </button>
          <button type="button" onClick={() => addLine("LABEL")} className="text-xs border border-background-300 rounded px-2.5 py-1 hover:bg-background-100">
            + Labels
          </button>
          <button type="button" onClick={() => addLine("BOX")} className="text-xs border border-background-300 rounded px-2.5 py-1 hover:bg-background-100">
            + Boxes
          </button>
          <button type="button" onClick={() => addLine("SHIPPING")} className="text-xs border border-background-300 rounded px-2.5 py-1 hover:bg-background-100">
            + Shipping
          </button>
          <button type="button" onClick={() => addLine("CUSTOM")} className="text-xs border border-background-300 rounded px-2.5 py-1 hover:bg-background-100">
            + Custom
          </button>
        </div>
      </div>

      {/* Totals */}
      <div className="rounded-lg border border-background-200 bg-background-50 p-4">
        <div className="text-sm font-semibold text-foreground-950 mb-3">Totals &amp; charges</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
          <div>
            <label className={labelCls}>Discount ($)</label>
            <input
              type="number"
              step="0.01"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              placeholder="0.00"
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Shipping ($)</label>
            <input
              type="number"
              step="0.01"
              value={shipping}
              onChange={(e) => setShipping(e.target.value)}
              placeholder="0.00"
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Tax ($)</label>
            <input
              type="number"
              step="0.01"
              value={tax}
              onChange={(e) => setTax(e.target.value)}
              placeholder="0.00"
              className={inputCls}
            />
          </div>
        </div>

        <div className="ml-auto max-w-xs space-y-1 text-sm">
          <div className="flex justify-between text-foreground-600">
            <span>Subtotal</span>
            <span className="tabular-nums">{fmt(subtotal)}</span>
          </div>
          {discountCents > 0 && (
            <div className="flex justify-between text-foreground-600">
              <span>Discount</span>
              <span className="tabular-nums text-primary-600">−{fmt(discountCents)}</span>
            </div>
          )}
          {shippingCents > 0 && (
            <div className="flex justify-between text-foreground-600">
              <span>Shipping</span>
              <span className="tabular-nums">{fmt(shippingCents)}</span>
            </div>
          )}
          {taxCents > 0 && (
            <div className="flex justify-between text-foreground-600">
              <span>Tax</span>
              <span className="tabular-nums">{fmt(taxCents)}</span>
            </div>
          )}
          <div className="flex justify-between font-semibold text-foreground-950 border-t border-background-200 pt-1">
            <span>Total</span>
            <span className="tabular-nums">{fmt(total)}</span>
          </div>
        </div>
      </div>

      {/* Notes + payment instructions */}
      <div className="rounded-lg border border-background-200 bg-background-50 p-4">
        <div className="text-sm font-semibold text-foreground-950 mb-3">Notes &amp; payment instructions</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Notes / terms</label>
            <textarea
              id="invoice-notes"
              defaultValue={prefill?.notes ?? ""}
              rows={3}
              className={inputCls + " resize-none"}
              placeholder="e.g. Net 30"
            />
          </div>
          <div>
            <label className={labelCls}>Payment instructions</label>
            <textarea
              value={paymentInstructions}
              onChange={(e) => setPaymentInstructions(e.target.value)}
              rows={3}
              className={inputCls + " resize-none"}
            />
          </div>
        </div>
      </div>

      {/* Reminders */}
      <div className="rounded-lg border border-background-200 bg-background-50 p-4">
        <div className="text-sm font-semibold text-foreground-950 mb-3">Reminders</div>
        <label className="flex items-center gap-2 text-sm text-foreground-700 mb-3">
          <input
            type="checkbox"
            checked={autoRemind}
            onChange={(e) => setAutoRemind(e.target.checked)}
            className="rounded"
          />
          Auto-send reminders when overdue
        </label>
        {autoRemind && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Every (days)</label>
              <input
                type="number"
                min="1"
                max="30"
                value={reminderEveryDays}
                onChange={(e) => setReminderEveryDays(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Max reminders</label>
              <input
                type="number"
                min="1"
                max="10"
                value={maxReminders}
                onChange={(e) => setMaxReminders(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>
        )}
        {!autoRemind && (
          <p className="text-xs text-foreground-500">
            When off, overdue invoices appear in the follow-up panel with manual options.
          </p>
        )}
      </div>

      {/* Actions */}
      <div className="flex gap-3 pb-6">
        <button
          type="button"
          onClick={() => submit(false)}
          disabled={isPending}
          className="text-sm border border-background-300 rounded-md px-4 py-2 text-foreground-700 hover:bg-background-100 disabled:opacity-50"
        >
          {isPending ? "Saving…" : "Save draft"}
        </button>
        <button
          type="button"
          onClick={() => submit(true)}
          disabled={isPending}
          className="text-sm bg-primary-500 text-background-50 rounded-md px-4 py-2 font-medium hover:bg-primary-600 disabled:opacity-50"
        >
          {isPending ? "Sending…" : "Save &amp; send"}
        </button>
      </div>
    </div>
  );
}
