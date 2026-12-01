import Link from "next/link";
import { PageHeader, Card, EmptyState } from "@/components/ui";
import { money } from "@/lib/format";
import {
  DIMENSIONS,
  goals,
  outboundBy,
  pagesBy,
  previousScope,
  revenueSummary,
  series,
  trafficBy,
  trafficTotals,
  type Dimension,
  notesInRange,
} from "@/lib/analytics/reports";
import { loadAnalyticsScope, type SP } from "./scope";
import { AnalyticsTabs, Delta, duration, flag, pct } from "./tabs";
import { MainChart } from "./chart";
import { addNote, deleteNote } from "./actions";
import { Panel, type PanelRow } from "./panel";
import { EVENT_LABELS } from "./labels";

export const dynamic = "force-dynamic";

const PANELS = {
  pa: { title: "Sources", options: ["channel", "referrer", "campaign", "source"] as Dimension[] },
  pb: { title: "Pages", options: ["pages", "landing", "page", "hostname"] as (Dimension | "pages")[] },
  pc: { title: "Locations", options: ["country", "region", "city"] as Dimension[] },
  pd: { title: "Technology", options: ["device", "browser", "os"] as Dimension[] },
};
const TAB_LABEL: Record<string, string> = { pages: "All pages", landing: "Entry", page: "Exit", hostname: "Hostname" };

export default async function AnalyticsOverviewPage({ searchParams }: { searchParams: SP }) {
  const { scope, range, filters, storeLabel, q } = await loadAnalyticsScope(searchParams);
  const pick = <T extends string>(param: string, options: readonly T[]): T => (options as readonly string[]).includes(searchParams[param] ?? "") ? (searchParams[param] as T) : options[0];
  const pa = pick("pa", PANELS.pa.options);
  const pb = pick("pb", PANELS.pb.options);
  const pc = pick("pc", PANELS.pc.options);
  const pd = pick("pd", PANELS.pd.options);
  const prev = previousScope(scope);

  const back = q.href("/analytics", {}, true);
  const [totals, prevTotals, cur, prevSeries, money_, prevMoney, aRows, bRows, cRows, dRows, goalRows, outbound, notes] = await Promise.all([
    trafficTotals(scope),
    trafficTotals(prev),
    series(scope, range.hourly),
    series(prev, range.hourly),
    revenueSummary(scope, DIMENSIONS[pa].last ? pa : null, "last"),
    revenueSummary(prev, null, "last"),
    trafficBy(scope, pa, 10),
    pb === "pages" ? pagesBy(scope, 10) : trafficBy(scope, pb, 10),
    trafficBy(scope, pc, 10),
    trafficBy(scope, pd, 10),
    goals(scope),
    outboundBy(scope, 10),
    notesInRange(scope),
  ]);
  const cur$ = scope.display;
  const conv = totals.visitors ? totals.convertedVisitors / totals.visitors : 0;
  const prevConv = prevTotals.visitors ? prevTotals.convertedVisitors / prevTotals.visitors : 0;
  const rpv = totals.visitors ? money_.total.revenue / totals.visitors : 0;
  const prevRpv = prevTotals.visitors ? prevMoney.total.revenue / prevTotals.visitors : 0;

  const tabsFor = (param: keyof typeof PANELS) =>
    PANELS[param].options.map((o) => ({
      label: TAB_LABEL[o] ?? DIMENSIONS[o as Dimension].label,
      href: q.href("/analytics", { [param]: o }, true),
      active: searchParams[param] ? searchParams[param] === o : o === PANELS[param].options[0],
    }));
  const rowsFor = (dim: Dimension, rows: { key: string; visitors: number; orders: number }[], withMoney: boolean): PanelRow[] =>
    rows.map((r) => ({
      key: r.key,
      label: dim === "country" ? `${flag(r.key)} ${r.key}` : r.key,
      visitors: r.visitors,
      filterHref: q.withFilter("/analytics", DIMENSIONS[dim].filter, r.key),
      extra: withMoney ? money(money_.byKey.get(r.key)?.revenue ?? 0, cur$) : r.orders ? `${r.orders} order${r.orders === 1 ? "" : "s"}` : "",
    }));

  const stat = (label: string, value: string, delta: React.ReactNode, hint?: string) => (
    <div className="rounded-lg border border-background-200 bg-background-50 p-4">
      <div className="text-xs text-foreground-500 mb-1">{label}</div>
      <div className="flex items-baseline gap-2">
        <div className="text-2xl font-semibold text-foreground-950 tabular-nums">{value}</div>
        {delta}
      </div>
      {hint && <div className="text-xs text-foreground-500 mt-1">{hint}</div>}
    </div>
  );

  return (
    <div>
      <PageHeader
        title="Analytics"
        subtitle={`${storeLabel} · ${range.label} · own visits and bots left out · times in UTC`}
        actions={
          <Link href="/tracking-pixels" className="text-xs text-primary-600 font-medium hover:underline">
            Tracking setup
          </Link>
        }
      />
      <AnalyticsTabs current="/analytics" q={q} range={range} filters={filters} />

      {totals.sessions === 0 && prevTotals.sessions === 0 ? (
        <EmptyState
          icon="ri-line-chart-line"
          title="No visits recorded yet"
          body="Visits appear here once the updated pixel.js is live on the store (it is already embedded on the EVLV sites). Open the shop with ?cc_ignore=1 once so your own browsing is not counted."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
            {stat("Visitors", totals.visitors.toLocaleString(), <Delta now={totals.visitors} prev={prevTotals.visitors} />, `${totals.sessions.toLocaleString()} visits`)}
            {stat("Revenue", money(money_.total.revenue, cur$), <Delta now={money_.total.revenue} prev={prevMoney.total.revenue} />, `${money_.total.paidOrders} paid orders`)}
            {stat("Net profit", money(money_.total.profit, cur$), <Delta now={money_.total.profit} prev={prevMoney.total.profit} />)}
            {stat("Conversion rate", pct(conv, 1), <Delta now={conv} prev={prevConv} />, `${totals.convertedVisitors} ordering visitors`)}
            {stat("Revenue / visitor", money(Math.round(rpv), cur$), <Delta now={rpv} prev={prevRpv} />)}
            {stat("Orders placed", money_.total.orders.toLocaleString(), <Delta now={money_.total.orders} prev={prevMoney.total.orders} />)}
            {stat("Bounce rate", pct(totals.bounceRate, 1), <Delta now={totals.bounceRate} prev={prevTotals.bounceRate} invert />)}
            {stat("Visit time", duration(totals.avgSeconds), <Delta now={totals.avgSeconds} prev={prevTotals.avgSeconds} />, `${(totals.pageviews / Math.max(1, totals.sessions)).toFixed(1)} pages / visit`)}
          </div>

          <Card className="p-4 mb-6">
            <MainChart
              current={cur}
              previous={prevSeries}
              currency={cur$}
              hourly={range.hourly}
              notes={notes.map((n) => ({ day: n.day.toISOString().slice(0, 10), text: n.text }))}
            />
            <details className="mt-3 text-xs group" open={notes.length > 0}>
              <summary className="cursor-pointer text-foreground-500 hover:text-foreground-700 select-none">
                ✎ Chart notes{notes.length ? ` (${notes.length})` : ""}: mark launches, emails, price changes
              </summary>
              <div className="mt-2 flex flex-col gap-1.5">
                {notes.map((n) => (
                  <form key={n.id} action={deleteNote} className="flex items-center gap-2">
                    <input type="hidden" name="id" value={n.id} />
                    <input type="hidden" name="back" value={back} />
                    <span className="tabular-nums text-foreground-500 w-20">{n.day.toISOString().slice(0, 10)}</span>
                    <span className="flex-1">{n.text}</span>
                    {!n.brandId && <span className="text-[10px] text-foreground-400">all stores</span>}
                    <button type="submit" className="text-foreground-400 hover:text-red-600" title="Delete note">
                      <i className="ri-close-line" />
                    </button>
                  </form>
                ))}
                <form action={addNote} className="flex flex-wrap items-center gap-2 mt-1">
                  <input type="hidden" name="back" value={back} />
                  <input type="date" name="day" required defaultValue={new Date().toISOString().slice(0, 10)} className="rounded-md border border-background-200 bg-background-50 px-2 py-1" />
                  <input type="text" name="text" required maxLength={140} placeholder="e.g. Black Friday email sent" className="flex-1 min-w-[180px] rounded-md border border-background-200 bg-background-50 px-2 py-1" />
                  <button type="submit" className="rounded-md bg-primary-500 text-white px-3 py-1">Add note</button>
                </form>
              </div>
            </details>
          </Card>

          <div className="grid md:grid-cols-2 gap-4">
            <Panel
              title={PANELS.pa.title}
              tabs={tabsFor("pa")}
              rows={rowsFor(pa, aRows, !!DIMENSIONS[pa].last)}
              total={totals.visitors}
              extraLabel={DIMENSIONS[pa].last ? "Revenue" : "Orders"}
              footerHref={q.href("/analytics/sources", { dim: pa })}
            />
            <Panel
              title={PANELS.pb.title}
              tabs={tabsFor("pb")}
              rows={
                pb === "pages"
                  ? (bRows as { key: string; visitors: number; views: number; orders: number }[]).map((r) => ({
                      key: r.key,
                      visitors: r.visitors,
                      filterHref: q.withFilter("/analytics", "page", r.key),
                      extra: `${r.views.toLocaleString()} views`,
                    }))
                  : rowsFor(pb as Dimension, bRows as { key: string; visitors: number; orders: number }[], pb === "landing")
              }
              total={totals.visitors}
              extraLabel={pb === "pages" ? "Views" : pb === "landing" ? "Revenue" : "Orders"}
              footerHref={pb === "pages" ? undefined : q.href("/analytics/sources", { dim: pb })}
            />
            <Panel title={PANELS.pc.title} tabs={tabsFor("pc")} rows={rowsFor(pc, cRows, false)} total={totals.visitors} extraLabel="Orders" footerHref={q.href("/analytics/sources", { dim: pc })} />
            <Panel title={PANELS.pd.title} tabs={tabsFor("pd")} rows={rowsFor(pd, dRows, false)} total={totals.visitors} extraLabel="Orders" footerHref={q.href("/analytics/sources", { dim: pd })} />
            <Panel
              title="Goals"
              rows={goalRows.map((g) => ({
                key: g.name,
                label: EVENT_LABELS[g.name] ?? g.name,
                visitors: g.visitors,
                detailHref: q.href(`/analytics/goals/${encodeURIComponent(g.name)}`),
                extra: pct(g.visitors, totals.visitors),
              }))}
              total={totals.visitors}
              extraLabel="Conv."
              footerHref={q.href("/analytics/goals")}
              empty="No goals completed in this range."
            />
            <Panel
              title="Outbound links"
              rows={outbound.map((o) => ({ key: o.key, visitors: o.visitors, extra: `${o.clicks} clicks` }))}
              total={totals.visitors}
              extraLabel="Clicks"
              empty="No clicks to other sites in this range."
            />
          </div>

          <p className="text-xs text-foreground-500 mt-4">
            {money_.attributedOrders} of {money_.total.orders} orders in this range are linked to a visit
            {Object.values(filters).some(Boolean) ? " (with filters on, only orders by visitors matching them count)" : ""}. Revenue is products paid on
            paid orders, shipping excluded; revenue in the Sources card is credited to the last non-direct visit.
          </p>
        </>
      )}
    </div>
  );
}
