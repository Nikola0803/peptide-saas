import Link from "next/link";
import { PageHeader, Card, StatCard } from "@/components/ui";
import { money } from "@/lib/format";
import { goalDetail, revenueSummary, trafficTotals } from "@/lib/analytics/reports";
import { loadAnalyticsScope, type SP } from "../../scope";
import { AnalyticsTabs, BarCell, FilterLink, pct } from "../../tabs";
import { EVENT_LABELS } from "../../labels";
import { GoalChart } from "./goal-chart";

export const dynamic = "force-dynamic";

export default async function GoalDetailPage({ params, searchParams }: { params: { name: string }; searchParams: SP }) {
  const name = decodeURIComponent(params.name);
  const { scope, range, filters, storeLabel, q } = await loadAnalyticsScope(searchParams);
  const goalScope = { ...scope, filters: { ...scope.filters, goal: name } };
  const [d, totals, money_] = await Promise.all([goalDetail(scope, name, range.hourly), trafficTotals(scope), revenueSummary(goalScope, null, "last")]);
  const maxCh = Math.max(1, ...d.channels.map((c) => c.visitors));

  return (
    <div>
      <PageHeader
        title={EVENT_LABELS[name] ?? name}
        subtitle={`${storeLabel} · goal ${name}`}
        actions={<Link href={q.href("/analytics/goals")} className="text-xs text-primary-600 font-medium hover:underline">All goals</Link>}
      />
      <AnalyticsTabs current={`/analytics/goals/${encodeURIComponent(name)}`} q={q} range={range} filters={filters} />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <StatCard label="Completions" value={d.completions.toLocaleString()} />
        <StatCard label="Visitors" value={d.visitors.toLocaleString()} hint={`${pct(d.visitors, totals.visitors)} of all visitors`} />
        <StatCard label="Revenue from these visitors" value={money(money_.total.revenue, scope.display)} hint={`${money_.total.paidOrders} paid orders`} />
        <StatCard label="Net profit" value={money(money_.total.profit, scope.display)} />
      </div>
      <Card className="p-4 mb-6">
        <h2 className="text-sm font-semibold text-foreground-950 mb-2">Completions over time</h2>
        <GoalChart data={d.series} hourly={range.hourly} />
      </Card>
      <div className="grid md:grid-cols-3 gap-4">
        <Card className="p-4 md:col-span-2">
          <h2 className="text-sm font-semibold text-foreground-950 mb-2">Properties sent with this goal</h2>
          {d.properties.size === 0 ? (
            <p className="text-xs text-foreground-500">No properties sent with this goal.</p>
          ) : (
            <div className="space-y-4">
              {[...d.properties.entries()].map(([key, values]) => {
                const max = Math.max(1, ...values.map((v) => v.visitors));
                return (
                  <details key={key} open className="group">
                    <summary className="cursor-pointer text-xs font-medium text-foreground-800 font-mono">{key}</summary>
                    <table className="w-full text-xs mt-1">
                      <tbody>
                        {values.map((v) => (
                          <tr key={v.value} className="border-t border-background-200">
                            <td className="py-1.5 pr-2">
                              <span className="truncate block max-w-[360px]" title={v.value}>{v.value}</span>
                              <BarCell value={v.visitors} max={max} />
                            </td>
                            <td className="text-right tabular-nums w-20">{v.visitors} visitors</td>
                            <td className="text-right tabular-nums w-24 text-foreground-500">{v.completions} times</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                );
              })}
            </div>
          )}
        </Card>
        <div className="space-y-4">
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-foreground-950 mb-2">Channels of completers</h2>
            <table className="w-full text-xs">
              <tbody>
                {d.channels.map((c) => (
                  <tr key={c.key} className="border-t border-background-200">
                    <td className="py-1.5 pr-2">
                      <FilterLink href={q.withFilter(`/analytics/goals/${encodeURIComponent(name)}`, "channel", c.key)} label={c.key} />
                      <BarCell value={c.visitors} max={maxCh} />
                    </td>
                    <td className="text-right tabular-nums">{c.visitors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-foreground-950 mb-2">Where it happened</h2>
            <table className="w-full text-xs">
              <tbody>
                {d.pages.map((p) => (
                  <tr key={p.key} className="border-t border-background-200">
                    <td className="py-1.5 truncate max-w-[200px]" title={p.key}>{p.key}</td>
                    <td className="py-1.5 text-right tabular-nums">{p.completions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Link href={q.href("/analytics/visitors", { goal: name })} className="block text-xs text-primary-600 font-medium hover:underline">
            See the journeys of visitors who completed this goal
          </Link>
        </div>
      </div>
    </div>
  );
}
