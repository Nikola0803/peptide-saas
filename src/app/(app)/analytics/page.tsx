import Link from "next/link";
import { PageHeader, Card, StatCard, EmptyState } from "@/components/ui";
import { money } from "@/lib/format";
import { dailySeries, revenueSummary, trafficBy, trafficTotals } from "@/lib/analytics/reports";
import { loadAnalyticsScope } from "./scope";
import { AnalyticsTabs, BarCell, duration, pct } from "./tabs";
import { VisitorsChart } from "./chart";

export const dynamic = "force-dynamic";

function fillDays(series: { day: string; visitors: number; sessions: number }[], start: Date, end: Date) {
  const map = new Map(series.map((s) => [s.day, s]));
  const out: { day: string; visitors: number; sessions: number }[] = [];
  for (let t = start.getTime(); t < end.getTime(); t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push(map.get(day) ?? { day, visitors: 0, sessions: 0 });
  }
  return out;
}

export default async function AnalyticsOverviewPage({ searchParams }: { searchParams: { range?: string } }) {
  const { scope, range, storeLabel } = await loadAnalyticsScope(searchParams.range);
  const [totals, series, channels, pages, countries, devices, money_] = await Promise.all([
    trafficTotals(scope),
    dailySeries(scope),
    trafficBy(scope, "channel", 10),
    trafficBy(scope, "landing", 10),
    trafficBy(scope, "country", 10),
    trafficBy(scope, "device", 5),
    revenueSummary(scope, null, "last"),
  ]);
  const cur = scope.display;
  const placedVisits = channels.reduce((s, c) => s + c.orders, 0);

  return (
    <div>
      <PageHeader
        title="Analytics"
        subtitle={`${storeLabel} · own visits and bots left out · days in UTC`}
        actions={
          <Link href="/tracking-pixels" className="text-xs text-primary-600 font-medium hover:underline">
            Tracking setup
          </Link>
        }
      />
      <AnalyticsTabs current="/analytics" range={range.value} />

      {totals.sessions === 0 ? (
        <EmptyState
          icon="ri-line-chart-line"
          title="No visits recorded yet"
          body="Visits appear here once the updated pixel.js is live on the store (it is already embedded on the EVLV sites). Open the shop with ?cc_ignore=1 once so your own browsing is not counted."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4 mb-6">
            <StatCard label="Visitors" value={totals.visitors.toLocaleString()} hint={`${totals.sessions.toLocaleString()} visits`} />
            <StatCard label="Page views" value={totals.pageviews.toLocaleString()} hint={`${(totals.pageviews / Math.max(1, totals.sessions)).toFixed(1)} per visit`} />
            <StatCard label="Bounce rate" value={pct(totals.bounceRate, 1)} hint={`avg visit ${duration(totals.avgSeconds)}`} />
            <StatCard label="Orders placed" value={money_.total.orders.toLocaleString()} hint={`${pct(placedVisits, totals.sessions)} of visits`} />
            <StatCard label="Paid revenue" value={money(money_.total.revenue, cur)} hint={`${money_.total.paidOrders} paid orders`} />
            <StatCard label="Net profit" value={money(money_.total.profit, cur)} hint={`per visitor ${money(Math.round(money_.total.profit / Math.max(1, totals.visitors)), cur)}`} />
          </div>

          <Card className="p-4 mb-6">
            <h2 className="text-sm font-semibold text-foreground-950 mb-2">Visitors per day</h2>
            <VisitorsChart data={fillDays(series, scope.start, scope.end)} />
          </Card>

          <div className="grid md:grid-cols-2 gap-4">
            <Breakdown title="Channels" rows={channels} total={totals.visitors} href={`/analytics/sources?range=${range.value}&dim=channel`} />
            <Breakdown title="Landing pages" rows={pages} total={totals.visitors} href={`/analytics/sources?range=${range.value}&dim=landing`} />
            <Breakdown title="Countries" rows={countries} total={totals.visitors} href={`/analytics/sources?range=${range.value}&dim=country`} />
            <Breakdown title="Devices" rows={devices} total={totals.visitors} href={`/analytics/sources?range=${range.value}&dim=device`} />
          </div>

          <p className="text-xs text-foreground-500 mt-4">
            {money_.attributedOrders} of {money_.total.orders} orders in this range are linked to a visit. Orders placed before
            Analytics went live, or from a browser that blocks the pixel, stay unlinked.
          </p>
        </>
      )}
    </div>
  );
}

function Breakdown({
  title,
  rows,
  total,
  href,
}: {
  title: string;
  rows: { key: string; visitors: number; orders: number }[];
  total: number;
  href: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.visitors));
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-foreground-950">{title}</h2>
        <Link href={href} className="text-xs text-primary-600 font-medium hover:underline">
          Details
        </Link>
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-foreground-500">
            <th className="text-left font-normal pb-1.5">&nbsp;</th>
            <th className="text-right font-normal pb-1.5 w-20">Visitors</th>
            <th className="text-right font-normal pb-1.5 w-14">Share</th>
            <th className="text-right font-normal pb-1.5 w-14">Orders</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-background-200">
              <td className="py-1.5 pr-2">
                <div className="truncate max-w-[240px] text-foreground-800" title={r.key}>{r.key}</div>
                <BarCell value={r.visitors} max={max} />
              </td>
              <td className="text-right tabular-nums">{r.visitors.toLocaleString()}</td>
              <td className="text-right tabular-nums text-foreground-500">{pct(r.visitors, total)}</td>
              <td className="text-right tabular-nums">{r.orders}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
