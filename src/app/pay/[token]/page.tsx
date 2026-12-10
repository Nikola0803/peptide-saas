import { notFound } from "next/navigation";
import { getPayOrder } from "./actions";
import { PayForm } from "./pay-form";
import { money } from "@/lib/format";
import type { StoreCurrency } from "@/lib/store-currency";

export default async function PayPage({ params }: { params: { token: string } }) {
  const order = await getPayOrder(params.token);

  if (!order) notFound();

  const currency = order.currency as StoreCurrency;

  if (order.paymentConfirmedAt) {
    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-lg p-8 max-w-md w-full text-center">
          <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <i className="ri-checkbox-circle-fill text-emerald-500 text-3xl" />
          </div>
          <h1 className="text-2xl font-bold text-slate-800 mb-2">Payment Confirmed</h1>
          <p className="text-slate-500">Order #{order.orderSeq} is confirmed. Thank you!</p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg max-w-lg w-full overflow-hidden">
        <div className="bg-indigo-600 px-6 py-5 text-white">
          <p className="text-indigo-200 text-sm">Order from</p>
          <h1 className="text-xl font-bold">{order.brandName}</h1>
          <p className="text-indigo-200 text-sm mt-0.5">Order #{order.orderSeq}</p>
        </div>

        <div className="p-6 space-y-5">
          {/* Items */}
          <div>
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-2">Your Order</h2>
            <div className="space-y-1.5">
              {order.items.map((item, i) => (
                <div key={i} className="flex justify-between text-sm">
                  <span className="text-slate-700">{item.name} × {item.quantity}</span>
                  <span className="text-slate-600 font-medium">{money(item.unitPriceCents * item.quantity, currency)}</span>
                </div>
              ))}
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 space-y-1 text-sm">
              {order.discountCents > 0 && (
                <div className="flex justify-between text-emerald-600">
                  <span>Discount</span>
                  <span>-{money(order.discountCents, currency)}</span>
                </div>
              )}
              {order.shippingCents > 0 && (
                <div className="flex justify-between text-slate-500">
                  <span>Shipping</span>
                  <span>{money(order.shippingCents, currency)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-slate-800 text-base pt-1">
                <span>Total</span>
                <span>{money(order.totalCents, currency)}</span>
              </div>
            </div>
          </div>

          {/* Payment instructions */}
          {order.instructions && (
            <div className="bg-indigo-50 border border-indigo-100 rounded-xl p-4">
              <h2 className="text-sm font-semibold text-indigo-800 mb-1">How to Pay</h2>
              <p className="text-sm text-indigo-700 whitespace-pre-line">{order.instructions}</p>
            </div>
          )}

          {/* Ship-to + confirmation form */}
          <PayForm token={params.token} defaultName={order.shipToName ?? ""} />
        </div>
      </div>
    </main>
  );
}
