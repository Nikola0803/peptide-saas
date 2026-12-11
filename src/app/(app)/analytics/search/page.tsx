import Link from "next/link";
import clsx from "clsx";
import { PageHeader, Card, EmptyState } from "@/components/ui";
import { prisma } from "@/lib/prisma";
import { money } from "@/lib/format";
import { pathOf } from "@/lib/analytics/classify";
import { revenueSummary, trafficBy } from "@/lib/analytics/reports";
import { gscAccountEmail, gscAuthMethod, gscConfigured, gscQuery, type GscRow } from "@/lib/analytics/search-console";
import { loadAnalyticsScope, type SP as ScopeSP } from "../scope";
import { AnalyticsTabs, BarCell } from "../tabs";
import { SearchChart } from "./search-chart";

export const dynamic = "force-dynamic";

type SP = ScopeSP & { view?: string; page?: string };

const day = (d: Date) => d.toISOString().slice(0, 10);

export default async function AnalyticsSearchPage({ searchParams }: { searchParams: SP }) {
  const { scope, range, filters, storeLabel, scopedBrand, q } = await loadAnalyticsScope(searchParams);
  const view = searchParams.view === "pages" ? "pages" : "queries";
  const pageFilter = searchParams.page ?? null;
  const header = (
    <>
      <PageHeader title="Analytics" subtitle={`${storeLabel} · what people search on Google before they land, and what it earns`} />
      <AnalyticsTabs current="/analytics/search" q={q} range={range} filters={filters} />
    </>
  );

  if (!gscConfigured()) {
    return (
      <div>
        {header}
        <Card className="p-5 max-w-2xl text-sm space-y-3">
          <h2 className="font-semibold">Connect Google Search Console</h2>
          <ol className="list-decimal pl-5 space-y-1.5 text-foreground-700 text-xs">
            <li>In Google Cloud, enable the &quot;Google Search Console API&quot;.</li>
            <li>
              Recommended: connect a verified Search Console owner using OAuth. Add <code>GSC_OAUTH_CLIENT_ID</code>, <code>GSC_OAUTH_CLIENT_SECRET</code>, and <code>GSC_OAUTH_REFRESH_TOKEN</code> to the CRM&apos;s environment. The OAuth consent must request only <code>https://www.googleapis.com/auth/webmasters.readonly</code>.
            </li>
            <li>Fallback: put a Google service-account key in <code>GSC_SERVICE_ACCOUNT_JSON</code> (raw JSON or base64) and give that account property access in Search Console.</li>
            <li>In Analytics → Settings, enter each store&apos;s property, for example <code>sc-domain:evlvpeptides.com</code>.</li>
          </ol>
        </Card>
      </div>
    );
  }
  if (!scopedBrand) {
    return (
      <div>
        {header}
        <EmptyState icon="ri-store-2-line" title="Pick a store" body="Search Console data is per site: switch to one store in the sidebar." />
      </div>
    );
  }
  const settings = await prisma.analyticsSettings.findUnique({ where: { brandId: scopedBrand.id } });
  if (!settings?.gscProperty) {
    return (
      <div>
        {header}
        <EmptyState
          icon="ri-google-line"
          title="No Search Console property set"
          body={`Add this store's property (e.g. sc-domain:${scopedBrand.domain ?? "example.com"}) under Analytics → Settings. The CRM is connected via ${gscAuthMethod() === "oauth" ? "OAuth" : `service account ${gscAccountEmail()}`}.`}
        />
      </div>
    );
  }

  const start = day(scope.start);
  const end = day(new Date(Math.min(Date.now(), scope.end.getTime()) - 1));
  let error: string | null = null;
  let byDay: GscRow[] = [];
  let rows: GscRow[] = [];
  try {
    [byDay, rows] = await Promise.all([
      gscQuery(settings.gscProperty, start, end, ["date"], { rowLimit: 500, page: pageFilter ?? undefined }),
      gscQuery(settings.gscProperty, start, end, [view === "pages" ? "page" : "query"], { rowLimit: 250, page: pageFilter ?? undefined }),
    ]);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  // Our side for landing pages: organic visitors and the orders they led to.
  const organic = { ...scope, filters: { ...scope.filters, channel: "Organic Search" } };
  const [organicTraffic, organicMoney] = view === "pages" ? await Promise.all([trafficBy(organic, "landing", 500), revenueSummary(organic, "landing", "last")]) : [[], null];
  const visitorsByPath = new Map(organicTraffic.map((r) => [r.key, r.visitors]));

  const totals = byDay.reduce((a, r) => ({ clicks: a.clicks + r.clicks, impressions: a.impressions + r.impressions, pos: a.pos + r.position * r.impressions }), { clicks: 0, impressions: 0, pos: 0 });
  const maxClicks = Math.max(1, ...rows.map((r) => r.clicks));
  const cur = scope.display;
  const link = (patch: Partial<SP>) => q.href("/analytics/search", { view, page: pageFilter ?? undefined, ...patch });

  return (
    <div>
      {header}
      <div className="flex flex-wrap items-center gap-2 mb-4 text-xs">
        {(["queries", "pages"] as const).map((v) => (
          <Link
            key={v}
            href={link({ view: v })}
            className={clsx(
              "rounded-md border px-2.5 py-1",
              v === view ? "border-primary-500 bg-primary-50 text-primary-700 font-medium" : "border-background-200 text-foreground-600 hover:bg-background-100"
            )}
          >
            {v === "queries" ? "Keywords" : "Pages"}
          </Link>
        ))}
        {pageFilter && (
          <span className="inline-flex items-center gap-1 rounded-md bg-background-100 px-2 py-1">
            Page: {pathOf(pageFilter)}
            <Link href={link({ page: undefined })} className="text-foreground-400 hover:text-foreground-700">
              <i className="ri-close-line" />
            </Link>
          </span>
        )}
        <span className="ml-auto text-foreground-500">{settings.gscProperty} · Google data lags 2–3 days</span>
      </div>

      {error ? (
        <Card className="p-4 text-xs text-red-700">Search Console error: {error}</Card>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            <Stat label="Clicks" value={totals.clicks.toLocaleString()} />
            <Stat label="Impressions" value={totals.impressions.toLocaleString()} />
            <Stat label="Click rate" value={totals.impressions ? `${((totals.clicks / totals.impressions) * 100).toFixed(1)}%` : "–"} />
            <Stat label="Avg position" value={totals.impressions ? (totals.pos / totals.impressions).toFixed(1) : "–"} />
          </div>
          <Card className="p-4 mb-4">
            <SearchChart data={byDay.map((r) => ({ day: r.keys[0], clicks: r.clicks, impressions: r.impressions }))} />
          </Card>
          {rows.length === 0 ? (
            <EmptyState icon="ri-google-line" title="No search data in this range" body="Google shows data from about 3 days ago. Try a longer range." />
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full text-xs min-w-[760px]">
                <thead className="bg-background-100 text-foreground-500">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">{view === "pages" ? "Page" : "Keyword"}</th>
                    <th className="text-right font-medium px-2 py-2">Clicks</th>
                    <th className="text-right font-medium px-2 py-2">Impressions</th>
                    <th className="text-right font-medium px-2 py-2">Click rate</th>
                    <th className="text-right font-medium px-2 py-2">Position</th>
                    {view === "pages" && (
                      <>
                        <th className="text-right font-medium px-2 py-2">Organic visitors</th>
                        <th className="text-right font-medium px-2 py-2">Orders</th>
                        <th className="text-right font-medium px-3 py-2">Revenue</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const key = r.keys[0];
                    const path = view === "pages" ? pathOf(key) : "";
                    const m = organicMoney?.byKey.get(path);
                    return (
                      <tr key={key} className="border-t border-background-200">
                        <td className="px-3 py-1.5 max-w-[360px]">
                          {view === "pages" ? (
                            <Link href={link({ view: "queries", page: key })} className="hover:underline" title="Keywords for this page">
                              {path}
                            </Link>
                          ) : (
                            key
                          )}
                          <BarCell value={r.clicks} max={maxClicks} />
                        </td>
                        <td className="text-right tabular-nums px-2">{r.clicks.toLocaleString()}</td>
                        <td className="text-right tabular-nums px-2">{r.impressions.toLocaleString()}</td>
                        <td className="text-right tabular-nums px-2 text-foreground-500">{(r.ctr * 100).toFixed(1)}%</td>
                        <td className={clsx("text-right tabular-nums px-2", r.position <= 10 ? "text-primary-700 font-medium" : "text-foreground-500")}>{r.position.toFixed(1)}</td>
                        {view === "pages" && (
                          <>
                            <td className="text-right tabular-nums px-2">{(visitorsByPath.get(path) ?? 0).toLocaleString()}</td>
                            <td className="text-right tabular-nums px-2">{m?.paidOrders ?? 0}</td>
                            <td className="text-right tabular-nums px-3">{money(m?.revenue ?? 0, cur)}</td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}
          <p className="text-xs text-foreground-500 mt-3 max-w-3xl">
            Clicks, impressions and position come from Google Search Console. On Pages, organic visitors and orders are ours: visits from Organic Search that landed on that
            page, and paid orders whose last visit landed there. Position 10 or better (page one) is highlighted.
          </p>
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card className="p-3">
      <div className="text-[11px] text-foreground-500">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
    </Card>
  );
}
