import Link from "next/link";
import clsx from "clsx";
import { PageHeader, Card, EmptyState } from "@/components/ui";
import { CHANNELS } from "@/lib/analytics/classify";
import { exitPagesBeforeCart, funnel, goals, revenueSummary } from "@/lib/analytics/reports";
import { loadAnalyticsScope } from "../scope";
import { AnalyticsTabs, pct } from "../tabs";

export const dynamic = "force-dynamic";

// Friendly names for the events the EVLV site already sends; anything else
// (custom goals) is shown by its raw name.
const EVENT_LABELS: Record<string, string> = {
  view_content: "Viewed a product",
  add_to_cart: "Added to cart",
  remove_from_cart: "Removed from cart",
  view_cart: "Opened cart",
  cart_checkout_click: "Clicked checkout in cart",
  begin_checkout: "Started checkout",
  identify: "Entered email",
  order_submit_attempt: "Pressed place order",
  order_submit_error: "Order error",
  order_created: "Placed order",
  order_submitted: "Saw order confirmation",
  payment_link_click: "Clicked payment link",
  research_gate_view: "Saw sign-in wall",
  research_gate_accept: "Passed sign-in wall",
  evlv_lead: "Lead (affiliate / wholesale)",
  evlv_purchase: "Purchase pixel",
  lead: "Lead",
  purchase: "Purchase",
};

export default async function AnalyticsFunnelPage({ searchParams }: { searchParams: { range?: string; channel?: string } }) {
  const { scope, range, storeLabel } = await loadAnalyticsScope(searchParams.range);
  const channel = CHANNELS.find((c) => c === searchParams.channel) ?? null;

  const [f, perChannel, exits, events, rev] = await Promise.all([
    funnel(scope, channel),
    Promise.all(CHANNELS.map(async (c) => ({ channel: c, f: await funnel(scope, c) }))),
    exitPagesBeforeCart(scope),
    goals(scope),
    revenueSummary(scope, null, "last"),
  ]);

  const steps = [
    { label: "Visited", value: f.visit },
    { label: "Viewed a product", value: f.product },
    { label: "Added to cart", value: f.cart },
    { label: "Started checkout", value: f.checkout },
    { label: "Placed order", value: f.order },
  ];
  // Paid step: unique buyers whose paid order is linked to a visitor in view.
  const paid = rev.paidVisitors.size;

  return (
    <div>
      <PageHeader title="Analytics" subtitle={`${storeLabel} · where visitors drop off, counted once per visitor`} />
      <AnalyticsTabs current="/analytics/funnel" range={range.value} extra={{ channel: channel ?? undefined }} />

      <div className="flex flex-wrap gap-1 mb-4">
        {[null, ...CHANNELS].map((c) => (
          <Link
            key={c ?? "all"}
            href={`/analytics/funnel?range=${range.value}${c ? `&channel=${encodeURIComponent(c)}` : ""}`}
            className={clsx(
              "rounded-md border px-2.5 py-1 text-xs",
              c === channel ? "border-primary-500 bg-primary-50 text-primary-700 font-medium" : "border-background-200 text-foreground-600 hover:bg-background-100"
            )}
          >
            {c ?? "All channels"}
          </Link>
        ))}
      </div>

      {f.visit === 0 ? (
        <EmptyState icon="ri-filter-3-line" title="No visits in this range" body="The funnel fills in as visits come in." />
      ) : (
        <>
          <div className="grid lg:grid-cols-3 gap-4 mb-6">
            <Card className="p-4 lg:col-span-2">
              <h2 className="text-sm font-semibold text-foreground-950 mb-3">Conversion funnel</h2>
              <div className="space-y-3">
                {steps.map((s, i) => {
                  const prev = i === 0 ? s.value : steps[i - 1].value;
                  const lost = prev - s.value;
                  return (
                    <div key={s.label}>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-foreground-700 font-medium">{s.label}</span>
                        <span className="tabular-nums text-foreground-800">
                          {s.value.toLocaleString()} <span className="text-foreground-500">({pct(s.value, f.visit)})</span>
                          {i > 0 && lost > 0 && <span className="ml-2 text-accent-700">−{lost.toLocaleString()} ({pct(lost, prev)} drop)</span>}
                        </span>
                      </div>
                      <div className="h-3 rounded bg-background-200 overflow-hidden">
                        <div className="h-full rounded bg-primary-500" style={{ width: `${Math.max(1, (s.value / Math.max(1, f.visit)) * 100)}%` }} />
                      </div>
                    </div>
                  );
                })}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-foreground-700 font-medium">Paid {channel ? "(all channels)" : ""}</span>
                    <span className="tabular-nums text-foreground-800">
                      {paid.toLocaleString()} buyers <span className="text-foreground-500">({pct(paid, f.order)} of order placers)</span>
                    </span>
                  </div>
                  <div className="h-3 rounded bg-background-200 overflow-hidden">
                    <div className="h-full rounded bg-secondary-500" style={{ width: `${Math.max(1, (paid / Math.max(1, f.visit)) * 100)}%` }} />
                  </div>
                </div>
              </div>
            </Card>

            <Card className="p-4">
              <h2 className="text-sm font-semibold text-foreground-950 mb-1">Sign-in wall</h2>
              <p className="text-xs text-foreground-500 mb-3">Visitors who got the research access gate, and how many got past it.</p>
              <div className="text-3xl font-semibold tabular-nums text-foreground-950">{pct(f.gateAccept, f.gateView)}</div>
              <div className="text-xs text-foreground-500 mb-3">passed ({f.gateAccept.toLocaleString()} of {f.gateView.toLocaleString()})</div>
              <div className="text-xs text-foreground-700">
                {pct(f.gateView, f.visit)} of all visitors saw the wall.{" "}
                {f.gateView - f.gateAccept > 0 && `${(f.gateView - f.gateAccept).toLocaleString()} visitors stopped there.`}
              </div>
            </Card>
          </div>

          <div className="grid lg:grid-cols-2 gap-4 mb-6">
            <Card className="overflow-x-auto">
              <div className="px-4 pt-4 pb-2 text-sm font-semibold text-foreground-950">Funnel by channel</div>
              <table className="w-full text-xs">
                <thead className="text-foreground-500">
                  <tr>
                    <th className="text-left font-normal px-4 py-1.5">Channel</th>
                    <th className="text-right font-normal px-2">Visitors</th>
                    <th className="text-right font-normal px-2">Product</th>
                    <th className="text-right font-normal px-2">Cart</th>
                    <th className="text-right font-normal px-2">Checkout</th>
                    <th className="text-right font-normal px-2">Order</th>
                    <th className="text-right font-normal px-4">Conv.</th>
                  </tr>
                </thead>
                <tbody>
                  {perChannel
                    .filter((c) => c.f.visit > 0)
                    .sort((a, b) => b.f.visit - a.f.visit)
                    .map(({ channel: c, f: cf }) => (
                      <tr key={c} className="border-t border-background-200">
                        <td className="px-4 py-1.5 font-medium text-foreground-800">{c}</td>
                        <td className="text-right tabular-nums px-2">{cf.visit}</td>
                        <td className="text-right tabular-nums px-2">{cf.product}</td>
                        <td className="text-right tabular-nums px-2">{cf.cart}</td>
                        <td className="text-right tabular-nums px-2">{cf.checkout}</td>
                        <td className="text-right tabular-nums px-2">{cf.order}</td>
                        <td className="text-right tabular-nums px-4 text-foreground-500">{pct(cf.order, cf.visit)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </Card>

            <Card className="overflow-x-auto">
              <div className="px-4 pt-4 pb-2 text-sm font-semibold text-foreground-950">Where visits end without a cart</div>
              <table className="w-full text-xs">
                <tbody>
                  {exits.map((e) => (
                    <tr key={e.path} className="border-t border-background-200">
                      <td className="px-4 py-1.5 truncate max-w-[320px]" title={e.path}>{e.path}</td>
                      <td className="text-right tabular-nums px-4">{e.sessions.toLocaleString()} visits</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>

          <Card className="overflow-x-auto">
            <div className="px-4 pt-4 pb-1 text-sm font-semibold text-foreground-950">Goals and events</div>
            <p className="px-4 pb-2 text-xs text-foreground-500">
              Every event the site sends counts as a goal. Add one from the storefront with{" "}
              <code className="text-[11px]">window.cc(&quot;track&quot;, &quot;signup&quot;)</code>.
            </p>
            <table className="w-full text-xs">
              <thead className="text-foreground-500">
                <tr>
                  <th className="text-left font-normal px-4 py-1.5">Goal</th>
                  <th className="text-left font-normal px-2">Event</th>
                  <th className="text-right font-normal px-2">Visitors</th>
                  <th className="text-right font-normal px-2">Visits</th>
                  <th className="text-right font-normal px-4">Of all visitors</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.name} className="border-t border-background-200">
                    <td className="px-4 py-1.5 font-medium text-foreground-800">{EVENT_LABELS[e.name] ?? e.name}</td>
                    <td className="px-2 text-foreground-500 font-mono text-[11px]">{e.name}</td>
                    <td className="text-right tabular-nums px-2">{e.visitors.toLocaleString()}</td>
                    <td className="text-right tabular-nums px-2">{e.sessions.toLocaleString()}</td>
                    <td className="text-right tabular-nums px-4 text-foreground-500">{pct(e.visitors, f.visit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}
