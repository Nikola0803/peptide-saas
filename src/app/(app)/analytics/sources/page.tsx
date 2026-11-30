import Link from "next/link";
import clsx from "clsx";
import { PageHeader, Card, EmptyState } from "@/components/ui";
import { money } from "@/lib/format";
import { DIMENSIONS, revenueSummary, trafficBy, type Dimension } from "@/lib/analytics/reports";
import { loadAnalyticsScope } from "../scope";
import { AnalyticsTabs, BarCell, pct } from "../tabs";

export const dynamic = "force-dynamic";

type SP = { range?: string; dim?: string; model?: string };

export default async function AnalyticsSourcesPage({ searchParams }: { searchParams: SP }) {
  const { scope, range, storeLabel } = await loadAnalyticsScope(searchParams.range);
  const dim: Dimension = (searchParams.dim && searchParams.dim in DIMENSIONS ? searchParams.dim : "channel") as Dimension;
  const model = searchParams.model === "first" ? "first" : "last";
  const hasMoney = DIMENSIONS[dim].first !== null;

  const [traffic, rev] = await Promise.all([trafficBy(scope, dim, 200), revenueSummary(scope, hasMoney ? dim : null, model)]);
  const cur = scope.display;

  // Merge traffic rows with money rows; keys that only have orders (e.g. a
  // first-touch campaign from before this range) still show.
  const keys = new Set([...traffic.map((t) => t.key), ...(hasMoney ? [...rev.byKey.keys()] : [])]);
  const rows = [...keys].map((key) => {
    const t = traffic.find((x) => x.key === key) ?? { key, visitors: 0, sessions: 0, carts: 0, checkouts: 0, orders: 0 };
    const m = rev.byKey.get(key) ?? { orders: 0, paidOrders: 0, revenue: 0, profit: 0 };
    return { ...t, money: m };
  });
  rows.sort((a, b) => b.money.revenue - a.money.revenue || b.visitors - a.visitors);
  const maxVisitors = Math.max(1, ...rows.map((r) => r.visitors));

  const link = (patch: Partial<SP>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ range: range.value, dim, model, ...patch })) if (v) p.set(k, v);
    return `/analytics/sources?${p.toString()}`;
  };

  return (
    <div>
      <PageHeader title="Analytics" subtitle={`${storeLabel} · which traffic brings orders, revenue and profit`} />
      <AnalyticsTabs current="/analytics/sources" range={range.value} extra={{ dim, model }} />

      <div className="flex flex-wrap items-center gap-2 mb-4">
        {(Object.keys(DIMENSIONS) as Dimension[]).map((d) => (
          <Link
            key={d}
            href={link({ dim: d })}
            className={clsx(
              "rounded-md border px-2.5 py-1 text-xs",
              d === dim ? "border-primary-500 bg-primary-50 text-primary-700 font-medium" : "border-background-200 text-foreground-600 hover:bg-background-100"
            )}
          >
            {DIMENSIONS[d].label}
          </Link>
        ))}
        {hasMoney && (
          <div className="ml-auto flex items-center gap-1 text-xs">
            <span className="text-foreground-500 mr-1">Credit orders to</span>
            {(["last", "first"] as const).map((m) => (
              <Link
                key={m}
                href={link({ model: m })}
                className={clsx(
                  "rounded-md border px-2.5 py-1",
                  m === model ? "border-primary-500 bg-primary-50 text-primary-700 font-medium" : "border-background-200 text-foreground-600 hover:bg-background-100"
                )}
              >
                {m === "last" ? "Last touch" : "First touch"}
              </Link>
            ))}
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <EmptyState icon="ri-route-line" title="Nothing in this range" body="Try a longer range, or check back once visits come in." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs min-w-[860px]">
            <thead className="bg-background-100 text-foreground-500">
              <tr>
                <th className="text-left font-medium px-3 py-2">{DIMENSIONS[dim].label}</th>
                <th className="text-right font-medium px-2 py-2">Visitors</th>
                <th className="text-right font-medium px-2 py-2">Visits</th>
                <th className="text-right font-medium px-2 py-2">Cart</th>
                <th className="text-right font-medium px-2 py-2">Checkout</th>
                <th className="text-right font-medium px-2 py-2">Order visits</th>
                <th className="text-right font-medium px-2 py-2">Conv.</th>
                {hasMoney && (
                  <>
                    <th className="text-right font-medium px-2 py-2">Paid orders</th>
                    <th className="text-right font-medium px-2 py-2">Revenue</th>
                    <th className="text-right font-medium px-2 py-2">Net profit</th>
                    <th className="text-right font-medium px-3 py-2">Profit / visitor</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-background-200">
                  <td className="px-3 py-2">
                    <div className="truncate max-w-[280px] text-foreground-900 font-medium" title={r.key}>{r.key}</div>
                    <BarCell value={r.visitors} max={maxVisitors} />
                  </td>
                  <td className="text-right tabular-nums px-2">{r.visitors.toLocaleString()}</td>
                  <td className="text-right tabular-nums px-2">{r.sessions.toLocaleString()}</td>
                  <td className="text-right tabular-nums px-2">{r.carts}</td>
                  <td className="text-right tabular-nums px-2">{r.checkouts}</td>
                  <td className="text-right tabular-nums px-2">{r.orders}</td>
                  <td className="text-right tabular-nums px-2 text-foreground-500">{pct(r.orders, r.sessions)}</td>
                  {hasMoney && (
                    <>
                      <td className="text-right tabular-nums px-2">{r.money.paidOrders}</td>
                      <td className="text-right tabular-nums px-2">{money(r.money.revenue, cur)}</td>
                      <td className="text-right tabular-nums px-2 font-medium">{money(r.money.profit, cur)}</td>
                      <td className="text-right tabular-nums px-3">{r.visitors ? money(Math.round(r.money.profit / r.visitors), cur) : "–"}</td>
                    </>
                  )}
                </tr>
              ))}
              {hasMoney && rev.unattributed.orders > 0 && (
                <tr className="border-t border-background-200 text-foreground-500">
                  <td className="px-3 py-2 italic">Orders not linked to a visit</td>
                  <td colSpan={6} />
                  <td className="text-right tabular-nums px-2">{rev.unattributed.paidOrders}</td>
                  <td className="text-right tabular-nums px-2">{money(rev.unattributed.revenue, cur)}</td>
                  <td className="text-right tabular-nums px-2">{money(rev.unattributed.profit, cur)}</td>
                  <td className="px-3" />
                </tr>
              )}
            </tbody>
          </table>
        </Card>
      )}

      <p className="text-xs text-foreground-500 mt-3 max-w-3xl">
        Visitor and visit columns count visits that started in this range, grouped by that visit&apos;s own source.
        {hasMoney &&
          ` Money columns count orders placed in this range, credited to the buyer's ${
            model === "last" ? "last non-direct visit within 30 days before the order" : "very first visit"
          }. Revenue is products paid (shipping excluded) and profit is the order's saved net profit, paid orders only.`}
      </p>
    </div>
  );
}
