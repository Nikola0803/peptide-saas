"use client";

import { useState, useEffect, useCallback, useTransition } from "react";
import { signOut } from "next-auth/react";
import { money } from "@/lib/format";
import { CALL_RESULTS } from "@/lib/pos-shared";
import type { PosProduct } from "@/lib/pos-shared";
import type { StoreCurrency } from "@/lib/store-currency";
import {
  createPosOrder,
  sendPayLinkEmail,
  getPayQr,
  transferCart,
  transferOrder,
  logCall,
  updateCustomer,
  getPosOrders,
  getPosCallLog,
  pollTransfers,
  respondTransfer,
  type PosCartItem,
  type DiscountInput,
} from "./actions";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Staff = { id: string; name: string; role: string };
type Caller = { id: string; brandId: string; phoneNumber: string | null; maxDiscountPercent: number | null } | null;
type PosCtx = {
  userId: string;
  userName: string;
  role: string;
  isManager: boolean;
  organizationId: string;
  caller: Caller;
};

type CartLine = PosProduct & { quantity: number };
type OrderRow = Awaited<ReturnType<typeof getPosOrders>>[number];
type CallLogRow = Awaited<ReturnType<typeof getPosCallLog>>[number];
type Transfer = Awaited<ReturnType<typeof pollTransfers>>[number];

// ---------------------------------------------------------------------------
// Tab type
// ---------------------------------------------------------------------------

type Tab = "sale" | "orders" | "calls";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export function PosApp({
  ctx,
  initialBrandId,
  brands,
  catalog,
  staff,
  currency,
}: {
  ctx: PosCtx;
  initialBrandId: string;
  brands: { id: string; name: string; slug: string }[];
  catalog: PosProduct[];
  staff: Staff[];
  currency: StoreCurrency;
}) {
  const [tab, setTab] = useState<Tab>("sale");
  const [brandId] = useState(initialBrandId);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [discountType, setDiscountType] = useState<"none" | "percent" | "fixed" | "coupon">("none");
  const [discountValue, setDiscountValue] = useState("");
  const [assignTo, setAssignTo] = useState(ctx.userId);
  const [shippingCents, setShippingCents] = useState(0);
  const [callNotes, setCallNotes] = useState("");
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [successOrder, setSuccessOrder] = useState<{ seq: number; payLink: string; orderId: string } | null>(null);
  const [qrData, setQrData] = useState<string | null>(null);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [callLog, setCallLog] = useState<CallLogRow[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [expandedOrder, setExpandedOrder] = useState<string | null>(null);
  const [orderTab, setOrderTab] = useState<"mine" | "all">("mine");
  const [showLogCall, setShowLogCall] = useState(false);
  const [logCallData, setLogCallData] = useState({ contactName: "", phone: "", result: "INTERESTED", notes: "", orderId: "" });
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferToUserId, setTransferToUserId] = useState("");
  const [transferTarget, setTransferTarget] = useState<{ type: "cart" } | { type: "order"; orderId: string } | null>(null);

  // Filtered catalog
  const filtered = catalog.filter(
    (p) =>
      !search ||
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.sku.toLowerCase().includes(search.toLowerCase())
  );

  // Cart helpers
  const addToCart = (product: PosProduct) => {
    setCart((prev) => {
      const existing = prev.find((l) => l.mappingId === product.mappingId);
      if (existing) return prev.map((l) => l.mappingId === product.mappingId ? { ...l, quantity: l.quantity + 1 } : l);
      return [...prev, { ...product, quantity: 1 }];
    });
  };

  const updateQty = (mappingId: string, qty: number) => {
    if (qty <= 0) setCart((prev) => prev.filter((l) => l.mappingId !== mappingId));
    else setCart((prev) => prev.map((l) => l.mappingId === mappingId ? { ...l, quantity: qty } : l));
  };

  const subtotalCents = cart.reduce((s, l) => s + l.priceCents * l.quantity, 0);

  const discountCents = (() => {
    if (discountType === "none" || !discountValue) return 0;
    const v = parseFloat(discountValue);
    if (isNaN(v) || v <= 0) return 0;
    if (discountType === "percent") {
      const cap = ctx.caller?.maxDiscountPercent ?? 100;
      return Math.round((subtotalCents * Math.min(v, cap)) / 100);
    }
    if (discountType === "fixed") return Math.min(Math.round(v * 100), subtotalCents);
    return 0; // coupon: computed server-side, show as "applied"
  })();

  const totalCents = Math.max(0, subtotalCents - discountCents) + shippingCents;

  const getDiscount = (): DiscountInput => {
    if (discountType === "none" || !discountValue) return null;
    if (discountType === "percent") return { type: "percent", value: parseFloat(discountValue) };
    if (discountType === "fixed") return { type: "fixed", value: parseFloat(discountValue) * 100 };
    if (discountType === "coupon") return { type: "coupon", code: discountValue };
    return null;
  };

  const handleCreateOrder = () => {
    setError("");
    if (!cart.length) { setError("Cart is empty"); return; }
    if (!customerEmail) { setError("Customer email is required"); return; }
    if (!customerName) { setError("Customer name is required"); return; }

    startTransition(async () => {
      try {
        const result = await createPosOrder({
          brandId,
          items: cart.map((l) => ({ mappingId: l.mappingId, quantity: l.quantity })),
          customerEmail,
          customerName,
          customerPhone,
          discount: getDiscount(),
          shippingCents,
          assignToUserId: assignTo || ctx.userId,
          callNotes,
        });
        setSuccessOrder({ seq: result.orderSeq, payLink: result.payLink, orderId: result.orderId });
        setCart([]);
        setCustomerEmail("");
        setCustomerName("");
        setCustomerPhone("");
        setDiscountType("none");
        setDiscountValue("");
        setCallNotes("");
        setAssignTo(ctx.userId);
        await loadOrders();
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : "Failed to create order");
      }
    });
  };

  const loadOrders = useCallback(async () => {
    const rows = await getPosOrders({ brandId, mine: orderTab === "mine" });
    setOrders(rows);
  }, [brandId, orderTab]);

  const loadCalls = useCallback(async () => {
    const rows = await getPosCallLog({ brandId });
    setCallLog(rows);
  }, [brandId]);

  const checkTransfers = useCallback(async () => {
    const rows = await pollTransfers();
    setTransfers(rows);
  }, []);

  useEffect(() => { loadOrders(); }, [loadOrders]);
  useEffect(() => { if (tab === "calls") loadCalls(); }, [tab, loadCalls]);

  // Poll for incoming transfers every 10s
  useEffect(() => {
    checkTransfers();
    const id = setInterval(checkTransfers, 10000);
    return () => clearInterval(id);
  }, [checkTransfers]);

  const handleRespondTransfer = (transferId: string, action: "ACCEPTED" | "DISMISSED") => {
    startTransition(async () => {
      const r = await respondTransfer(transferId, action);
      setTransfers((prev) => prev.filter((t) => t.id !== transferId));
      if (action === "ACCEPTED" && r.cart) {
        const items = r.cart as PosCartItem[];
        const lines: CartLine[] = [];
        for (const item of items) {
          const p = catalog.find((c) => c.mappingId === item.mappingId);
          if (p) lines.push({ ...p, quantity: item.quantity });
        }
        setCart(lines);
        setTab("sale");
      }
      await loadOrders();
    });
  };

  const handleSendEmail = (orderId: string) => {
    startTransition(async () => {
      await sendPayLinkEmail(orderId);
    });
  };

  const handleGetQr = async (orderId: string) => {
    const data = await getPayQr(orderId);
    setQrData(data);
  };

  const handleLogCallSubmit = () => {
    startTransition(async () => {
      await logCall({
        brandId,
        contactName: logCallData.contactName,
        phone: logCallData.phone,
        result: logCallData.result,
        notes: logCallData.notes,
        orderId: logCallData.orderId || undefined,
      });
      setShowLogCall(false);
      setLogCallData({ contactName: "", phone: "", result: "INTERESTED", notes: "", orderId: "" });
      await loadCalls();
    });
  };

  const handleTransferSubmit = () => {
    if (!transferToUserId || !transferTarget) return;
    startTransition(async () => {
      if (transferTarget.type === "cart") {
        await transferCart(transferToUserId, brandId, cart.map((l) => ({ mappingId: l.mappingId, quantity: l.quantity })));
        setCart([]);
      } else {
        await transferOrder(transferTarget.orderId, transferToUserId);
      }
      setShowTransferModal(false);
      setTransferTarget(null);
      setTransferToUserId("");
      await loadOrders();
    });
  };

  const otherStaff = staff.filter((s) => s.id !== ctx.userId);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top bar */}
      <header className="bg-slate-900 border-b border-slate-800 px-4 py-3 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3">
          <span className="font-semibold text-slate-100">{ctx.userName}</span>
          <span className="text-slate-400 text-sm">·</span>
          <span className="text-slate-400 text-sm capitalize">{ctx.role.replace("_", " ").toLowerCase()}</span>
          {ctx.caller?.phoneNumber && (
            <>
              <span className="text-slate-400 text-sm">·</span>
              <span className="text-slate-300 text-sm flex items-center gap-1">
                <i className="ri-phone-line" />
                {ctx.caller.phoneNumber}
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-3">
          {ctx.isManager && (
            <a href="/dashboard" className="text-sm text-slate-400 hover:text-slate-200 transition-colors">
              Back to CRM
            </a>
          )}
          <button
            onClick={() => signOut({ callbackUrl: "/login" })}
            className="text-sm border border-slate-700 rounded-md px-3 py-1.5 text-slate-300 hover:bg-slate-800 transition-colors"
          >
            Sign out
          </button>
        </div>
      </header>

      {/* Tabs */}
      <div className="bg-slate-900 border-b border-slate-800 px-4 flex gap-1">
        {(["sale", "orders", "calls"] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2.5 text-sm font-medium capitalize transition-colors border-b-2 ${
              tab === t
                ? "border-indigo-500 text-indigo-400"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            {t === "sale" ? "New Sale" : t === "orders" ? "Orders" : "My Calls"}
          </button>
        ))}
      </div>

      {/* Incoming transfer modal */}
      {transfers.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
          <div className="bg-slate-800 rounded-xl p-6 max-w-sm w-full mx-4 shadow-2xl border border-slate-700">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <i className="ri-swap-2-line text-indigo-400" />
              Incoming Transfer
            </h2>
            {transfers.map((t) => (
              <div key={t.id} className="mb-4 p-3 bg-slate-700 rounded-lg">
                <p className="text-sm text-slate-200 mb-1">
                  <span className="font-medium">{t.fromName}</span> transferred{" "}
                  {t.orderId ? `Order #${t.orderSeq}` : "a cart"} to you
                </p>
                <div className="flex gap-2 mt-3">
                  <button
                    onClick={() => handleRespondTransfer(t.id, "ACCEPTED")}
                    className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium py-2 rounded-lg transition-colors"
                  >
                    Take Over
                  </button>
                  <button
                    onClick={() => handleRespondTransfer(t.id, "DISMISSED")}
                    className="flex-1 bg-slate-600 hover:bg-slate-500 text-white text-sm py-2 rounded-lg transition-colors"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* QR modal */}
      {qrData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setQrData(null)}>
          <div className="bg-white rounded-xl p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <img src={qrData} alt="Payment QR" className="w-72 h-72" />
            <p className="text-center text-slate-600 text-sm mt-2">Customer scans to pay</p>
            <button onClick={() => setQrData(null)} className="mt-3 w-full text-sm text-slate-500 hover:text-slate-700">Close</button>
          </div>
        </div>
      )}

      {/* Log call modal */}
      {showLogCall && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
          <div className="bg-slate-800 rounded-xl p-6 max-w-sm w-full mx-4 shadow-2xl border border-slate-700">
            <h2 className="text-lg font-semibold mb-4">Log Call</h2>
            <div className="space-y-3">
              <input
                className="w-full bg-slate-700 rounded-lg px-3 py-2 text-sm placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                placeholder="Contact name *"
                value={logCallData.contactName}
                onChange={(e) => setLogCallData((p) => ({ ...p, contactName: e.target.value }))}
              />
              <input
                className="w-full bg-slate-700 rounded-lg px-3 py-2 text-sm placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                placeholder="Phone"
                value={logCallData.phone}
                onChange={(e) => setLogCallData((p) => ({ ...p, phone: e.target.value }))}
              />
              <select
                className="w-full bg-slate-700 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500"
                value={logCallData.result}
                onChange={(e) => setLogCallData((p) => ({ ...p, result: e.target.value }))}
              >
                {CALL_RESULTS.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
              <textarea
                className="w-full bg-slate-700 rounded-lg px-3 py-2 text-sm placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
                placeholder="Notes"
                rows={2}
                value={logCallData.notes}
                onChange={(e) => setLogCallData((p) => ({ ...p, notes: e.target.value }))}
              />
            </div>
            <div className="flex gap-2 mt-4">
              <button
                onClick={handleLogCallSubmit}
                disabled={!logCallData.contactName || isPending}
                className="flex-1 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium py-2 rounded-lg transition-colors"
              >
                Save
              </button>
              <button
                onClick={() => setShowLogCall(false)}
                className="flex-1 bg-slate-600 hover:bg-slate-500 text-white text-sm py-2 rounded-lg transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transfer modal */}
      {showTransferModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
          <div className="bg-slate-800 rounded-xl p-6 max-w-sm w-full mx-4 shadow-2xl border border-slate-700">
            <h2 className="text-lg font-semibold mb-4">Transfer to Staff</h2>
            <select
              className="w-full bg-slate-700 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500"
              value={transferToUserId}
              onChange={(e) => setTransferToUserId(e.target.value)}
            >
              <option value="">Select staff member…</option>
              {otherStaff.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.role})</option>
              ))}
            </select>
            <div className="flex gap-2 mt-4">
              <button
                onClick={handleTransferSubmit}
                disabled={!transferToUserId || isPending}
                className="flex-1 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium py-2 rounded-lg transition-colors"
              >
                Transfer
              </button>
              <button
                onClick={() => { setShowTransferModal(false); setTransferTarget(null); setTransferToUserId(""); }}
                className="flex-1 bg-slate-600 hover:bg-slate-500 text-white text-sm py-2 rounded-lg transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Success banner */}
      {successOrder && (
        <div className="bg-emerald-900/60 border-b border-emerald-700 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <i className="ri-checkbox-circle-fill text-emerald-400 text-lg" />
            <span className="text-sm text-emerald-200 font-medium">
              Order #{successOrder.seq} created!
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => handleSendEmail(successOrder.orderId)}
              className="text-xs bg-emerald-700 hover:bg-emerald-600 text-white px-3 py-1.5 rounded-md transition-colors"
            >
              Email Link
            </button>
            <button
              onClick={() => navigator.clipboard.writeText(successOrder.payLink)}
              className="text-xs bg-emerald-700 hover:bg-emerald-600 text-white px-3 py-1.5 rounded-md transition-colors"
            >
              Copy Link
            </button>
            <button
              onClick={() => handleGetQr(successOrder.orderId)}
              className="text-xs bg-emerald-700 hover:bg-emerald-600 text-white px-3 py-1.5 rounded-md transition-colors"
            >
              QR Code
            </button>
            <button onClick={() => setSuccessOrder(null)} className="text-emerald-400 hover:text-emerald-200 ml-1">
              <i className="ri-close-line" />
            </button>
          </div>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 overflow-hidden">
        {/* NEW SALE TAB */}
        {tab === "sale" && (
          <div className="flex h-full">
            {/* Product grid */}
            <div className="flex-1 flex flex-col overflow-hidden border-r border-slate-800">
              <div className="p-3 border-b border-slate-800">
                <div className="relative">
                  <i className="ri-search-line absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    className="w-full bg-slate-800 rounded-lg pl-9 pr-3 py-2 text-sm placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    placeholder="Search products…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-3">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                  {filtered.map((p) => (
                    <button
                      key={p.mappingId}
                      onClick={() => addToCart(p)}
                      className="bg-slate-800 hover:bg-slate-700 rounded-lg p-3 text-left transition-colors group"
                    >
                      <p className="text-xs text-slate-500 font-mono">{p.sku}</p>
                      <p className="text-sm font-medium text-slate-200 mt-1 leading-tight">{p.name}</p>
                      <p className="text-indigo-400 font-semibold mt-2">{money(p.priceCents, currency)}</p>
                    </button>
                  ))}
                  {filtered.length === 0 && (
                    <div className="col-span-full text-center text-slate-500 py-12 text-sm">No products found</div>
                  )}
                </div>
              </div>
            </div>

            {/* Cart + customer panel */}
            <div className="w-80 flex flex-col bg-slate-900">
              {/* Cart items */}
              <div className="flex-1 p-3 space-y-1 min-h-0 overflow-y-auto">
                {cart.length === 0 ? (
                  <div className="text-center text-slate-600 py-8 text-sm">Cart empty — tap a product to add</div>
                ) : (
                  cart.map((line) => (
                    <div key={line.mappingId} className="flex items-center gap-2 bg-slate-800 rounded-lg px-2 py-1.5">
                      <div className="flex-1 min-w-0">
                        <p className="text-xs text-slate-300 truncate">{line.name}</p>
                        <p className="text-xs text-indigo-400">{money(line.priceCents * line.quantity, currency)}</p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => updateQty(line.mappingId, line.quantity - 1)}
                          className="w-6 h-6 rounded flex items-center justify-center bg-slate-700 hover:bg-slate-600 text-slate-300 text-xs"
                        >
                          −
                        </button>
                        <span className="w-5 text-center text-sm text-slate-200">{line.quantity}</span>
                        <button
                          onClick={() => updateQty(line.mappingId, line.quantity + 1)}
                          className="w-6 h-6 rounded flex items-center justify-center bg-slate-700 hover:bg-slate-600 text-slate-300 text-xs"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Customer + order details */}
              <div className="border-t border-slate-800 p-3 space-y-2 flex-shrink-0 flex-shrink-0">
                <input
                  className="w-full bg-slate-800 rounded-lg px-3 py-2 text-sm placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  placeholder="First & Last Name *"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                />
                <input
                  className="w-full bg-slate-800 rounded-lg px-3 py-2 text-sm placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  placeholder="Email *"
                  type="email"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                />
                <input
                  className="w-full bg-slate-800 rounded-lg px-3 py-2 text-sm placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  placeholder="Phone"
                  type="tel"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                />

                {/* Discount */}
                <div className="flex gap-1">
                  <select
                    className="bg-slate-800 rounded-lg px-2 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500 w-28"
                    value={discountType}
                    onChange={(e) => { setDiscountType(e.target.value as typeof discountType); setDiscountValue(""); }}
                  >
                    <option value="none">No discount</option>
                    <option value="percent">% Off</option>
                    <option value="fixed">$ Off</option>
                    <option value="coupon">Coupon</option>
                  </select>
                  {discountType !== "none" && (
                    <input
                      className="flex-1 bg-slate-800 rounded-lg px-3 py-2 text-sm placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      placeholder={discountType === "coupon" ? "Code" : discountType === "percent" ? "%" : "$"}
                      value={discountValue}
                      onChange={(e) => setDiscountValue(e.target.value)}
                    />
                  )}
                </div>

                {/* Shipping */}
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-400 w-20 shrink-0">Shipping $</label>
                  <input
                    className="flex-1 bg-slate-800 rounded-lg px-3 py-2 text-sm placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    placeholder="0.00"
                    type="number"
                    min="0"
                    step="0.01"
                    value={shippingCents ? (shippingCents / 100).toFixed(2) : ""}
                    onChange={(e) => setShippingCents(Math.round(parseFloat(e.target.value || "0") * 100))}
                  />
                </div>

                {/* Assign to */}
                <select
                  className="w-full bg-slate-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  value={assignTo}
                  onChange={(e) => setAssignTo(e.target.value)}
                >
                  <option value={ctx.userId}>{ctx.userName} (me)</option>
                  {otherStaff.map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.role})</option>
                  ))}
                </select>

                {/* Call notes */}
                <textarea
                  className="w-full bg-slate-800 rounded-lg px-3 py-2 text-sm placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
                  placeholder="Call notes (optional)"
                  rows={2}
                  value={callNotes}
                  onChange={(e) => setCallNotes(e.target.value)}
                />

                {/* Totals */}
                <div className="bg-slate-800 rounded-lg p-2 space-y-1 text-sm">
                  <div className="flex justify-between text-slate-400">
                    <span>Subtotal</span>
                    <span>{money(subtotalCents, currency)}</span>
                  </div>
                  {discountCents > 0 && (
                    <div className="flex justify-between text-emerald-400">
                      <span>Discount</span>
                      <span>-{money(discountCents, currency)}</span>
                    </div>
                  )}
                  {discountType === "coupon" && discountValue && (
                    <div className="text-xs text-emerald-400">Coupon applied server-side at order creation</div>
                  )}
                  {shippingCents > 0 && (
                    <div className="flex justify-between text-slate-400">
                      <span>Shipping</span>
                      <span>{money(shippingCents, currency)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-semibold text-slate-100 border-t border-slate-700 pt-1 mt-1">
                    <span>Total</span>
                    <span>{money(totalCents, currency)}</span>
                  </div>
                </div>

                {error && <p className="text-red-400 text-xs">{error}</p>}

                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      if (cart.length === 0) return;
                      setTransferTarget({ type: "cart" });
                      setShowTransferModal(true);
                    }}
                    disabled={cart.length === 0}
                    className="flex-1 border border-slate-700 hover:bg-slate-800 disabled:opacity-30 text-slate-300 text-sm py-2 rounded-lg transition-colors"
                  >
                    Transfer Cart
                  </button>
                  <button
                    onClick={handleCreateOrder}
                    disabled={isPending || cart.length === 0}
                    className="flex-1 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold py-2 rounded-lg transition-colors"
                  >
                    {isPending ? "Creating…" : `Create Order · ${money(totalCents, currency)}`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ORDERS TAB */}
        {tab === "orders" && (
          <div className="flex flex-col h-full">
            <div className="flex items-center gap-4 p-3 border-b border-slate-800">
              {ctx.isManager && (
                <>
                  <button
                    onClick={() => { setOrderTab("mine"); loadOrders(); }}
                    className={`text-sm font-medium ${orderTab === "mine" ? "text-indigo-400" : "text-slate-400 hover:text-slate-200"}`}
                  >
                    My Orders
                  </button>
                  <button
                    onClick={() => { setOrderTab("all"); loadOrders(); }}
                    className={`text-sm font-medium ${orderTab === "all" ? "text-indigo-400" : "text-slate-400 hover:text-slate-200"}`}
                  >
                    All Orders
                  </button>
                </>
              )}
              <button
                onClick={() => { setShowLogCall(true); }}
                className="ml-auto text-sm border border-slate-700 rounded-md px-3 py-1.5 text-slate-300 hover:bg-slate-800 transition-colors flex items-center gap-1.5"
              >
                <i className="ri-phone-line" />
                Log Call
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {orders.length === 0 ? (
                <div className="text-center text-slate-500 py-12 text-sm">No on-hold orders</div>
              ) : (
                orders.map((order) => (
                  <div key={order.id} className="bg-slate-800 rounded-xl overflow-hidden">
                    <button
                      onClick={() => setExpandedOrder(expandedOrder === order.id ? null : order.id)}
                      className="w-full flex items-center gap-3 p-3 text-left hover:bg-slate-700 transition-colors"
                    >
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-200">#{order.orderSeq}</span>
                          <span className="text-xs bg-amber-900/50 text-amber-400 px-1.5 py-0.5 rounded">On-hold</span>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">{order.contact?.name || order.contact?.email}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-medium text-indigo-400">
                          {money(order.grossCents + order.shippingCents, currency)}
                        </p>
                        <p className="text-xs text-slate-500">
                          {new Date(order.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                      <i className={`ri-arrow-${expandedOrder === order.id ? "up" : "down"}-s-line text-slate-500`} />
                    </button>

                    {expandedOrder === order.id && (
                      <div className="border-t border-slate-700 p-3 space-y-3">
                        <div className="text-xs text-slate-400 space-y-0.5">
                          {order.contact?.email && <p>{order.contact.email}</p>}
                          {order.contact?.phone && <p>{order.contact.phone}</p>}
                        </div>
                        <div className="space-y-1">
                          {order.items.map((item, i) => (
                            <div key={i} className="flex justify-between text-xs">
                              <span className="text-slate-300">{item.name} × {item.quantity}</span>
                              <span className="text-slate-400">{money(item.unitPriceCents * item.quantity, currency)}</span>
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            onClick={() => handleSendEmail(order.id)}
                            className="flex items-center gap-1 text-xs bg-slate-700 hover:bg-slate-600 text-slate-200 px-2.5 py-1.5 rounded-lg transition-colors"
                          >
                            <i className="ri-mail-line" />
                            Email Link
                          </button>
                          <button
                            onClick={async () => {
                              const o = order as typeof order & { payToken?: string };
                              const rows = await getPosOrders({ brandId, mine: false });
                              const found = rows.find((r) => r.id === order.id);
                              // copy pay URL via payToken — we can't access it directly from the select
                              // so just trigger QR (which calls getPayQr server action)
                              handleGetQr(order.id);
                            }}
                            className="flex items-center gap-1 text-xs bg-slate-700 hover:bg-slate-600 text-slate-200 px-2.5 py-1.5 rounded-lg transition-colors"
                          >
                            <i className="ri-qr-code-line" />
                            QR Code
                          </button>
                          <button
                            onClick={() => { setTransferTarget({ type: "order", orderId: order.id }); setShowTransferModal(true); }}
                            className="flex items-center gap-1 text-xs bg-slate-700 hover:bg-slate-600 text-slate-200 px-2.5 py-1.5 rounded-lg transition-colors"
                          >
                            <i className="ri-swap-2-line" />
                            Transfer
                          </button>
                          <button
                            onClick={() => {
                              setLogCallData((p) => ({ ...p, contactName: order.contact?.name || "", phone: order.contact?.phone || "", orderId: order.id }));
                              setShowLogCall(true);
                            }}
                            className="flex items-center gap-1 text-xs bg-slate-700 hover:bg-slate-600 text-slate-200 px-2.5 py-1.5 rounded-lg transition-colors"
                          >
                            <i className="ri-phone-line" />
                            Log Call
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* CALLS TAB */}
        {tab === "calls" && (
          <div className="flex flex-col h-full">
            <div className="flex items-center justify-between p-3 border-b border-slate-800">
              <span className="text-sm font-medium text-slate-300">Call History</span>
              <button
                onClick={() => setShowLogCall(true)}
                className="text-sm border border-slate-700 rounded-md px-3 py-1.5 text-slate-300 hover:bg-slate-800 transition-colors flex items-center gap-1.5"
              >
                <i className="ri-add-line" />
                Log Call
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {callLog.length === 0 ? (
                <div className="text-center text-slate-500 py-12 text-sm">No calls logged yet</div>
              ) : (
                callLog.map((call) => (
                  <div key={call.id} className="bg-slate-800 rounded-lg p-3 flex items-start gap-3">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-200 text-sm">{call.contactName}</span>
                        {call.phone && <span className="text-xs text-slate-500">{call.phone}</span>}
                      </div>
                      {call.notes && <p className="text-xs text-slate-400 mt-0.5">{call.notes}</p>}
                    </div>
                    <div className="text-right">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                        call.result === "ORDER_PLACED" ? "bg-emerald-900/50 text-emerald-400" :
                        call.result === "INTERESTED" || call.result === "CALL_BACK" ? "bg-blue-900/50 text-blue-400" :
                        "bg-slate-700 text-slate-400"
                      }`}>
                        {CALL_RESULTS.find((r) => r.value === call.result)?.label ?? call.result}
                      </span>
                      <p className="text-xs text-slate-500 mt-1">
                        {new Date(call.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
