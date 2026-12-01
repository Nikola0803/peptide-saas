import Link from "next/link";
import clsx from "clsx";
import { PageHeader, Card, EmptyState } from "@/components/ui";
import { money } from "@/lib/format";
import { salesGeo, type GeoRow } from "@/lib/analytics/reports";
import { COUNTRY_NAMES, TILE_LAYOUTS, stateName } from "@/lib/analytics/geo-names";
import { loadAnalyticsScope, type SP as ScopeSP } from "../scope";
import { AnalyticsTabs, BarCell, flag, pct } from "../tabs";

export const dynamic = "force-dynamic";

type SP = ScopeSP & { country?: string; metric?: string; state?: string };

const METRICS = [
  { value: "revenue", label: "Revenue" },
  { value: "orders", label: "Paid orders" },
  { value: "profit", label: "Profit" },
  { value: "visitors", label: "Visitors" },
  { value: "conversion", label: "Conversion" },
] as const;
type Metric = (typeof METRICS)[number]["value"];

const metricValue = (r: GeoRow | undefined, m: Metric) =>
  !r ? 0 : m === "revenue" ? r.revenue : m === "orders" ? r.paidOrders : m === "profit" ? r.profit : m === "visitors" ? r.visitors : r.visitors ? r.paidOrders / r.visitors : 0;

export default async function AnalyticsMapPage({ searchParams }: { searchParams: SP }) {
  const { scope, range, filters, storeLabel, scopedBrand, q } = await loadAnalyticsScope(searchParams);
  const metric: Metric = (METRICS.find((m) => m.value === searchParams.metric)?.value ?? "revenue") as Metric;

  // Country in view: ?country=, else the store's home market, else the top seller.
  const first = await salesGeo(scope, null);
  const home = scopedBrand ? (scope.display === "AUD" ? "AU" : "US") : null;
  const requested = searchParams.country?.toUpperCase();
  const country = requested && /^[A-Z]{2}$/.test(requested) ? requested : (home ?? first.countries[0]?.key ?? "US");
  const geo = await salesGeo(scope, country);
  const cur = scope.display;
  const stateFilter = searchParams.state ?? null;

  const link = (patch: Partial<SP>) => q.href("/analytics/map", { country, metric, state: stateFilter ?? undefined, ...patch });
  const layout = TILE_LAYOUTS[country];
  const byState = new Map(geo.states.map((s) => [s.key, s]));
  const maxMetric = Math.max(1e-9, ...geo.states.map((s) => metricValue(s, metric)));
  const fmt = (r: GeoRow | undefined) => {
    const v = metricValue(r, metric);
    if (metric === "revenue" || metric === "profit") return money(v, cur);
    if (metric === "conversion") return r?.visitors ? `${(v * 100).toFixed(1)}%` : "–";
    return v.toLocaleString();
  };

  const countryRow = geo.countries.find((c) => c.key === country);
  const cities = geo.cities
    .filter((c) => !stateFilter || c.key.split("|")[1] === stateFilter)
    .filter((c) => c.paidOrders > 0 || c.visitors > 0);
  const maxCityRevenue = Math.max(1, ...cities.map((c) => c.revenue));
  const maxStateRevenue = Math.max(1, ...geo.states.map((c) => c.revenue));
  const totalRevenue = geo.countries.reduce((a, c) => a + c.revenue, 0);

  return (
    <div>
      <PageHeader title="Analytics" subtitle={`${storeLabel} · where orders ship to, by state and city`} />
      <AnalyticsTabs current="/analytics/map" q={q} range={range} filters={filters} />

      {/* Countries */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        {geo.countries.slice(0, 12).map((c) => (
          <Link
            key={c.key}
            href={link({ country: c.key, state: undefined })}
            className={clsx(
              "rounded-md border px-2.5 py-1 text-xs",
              c.key === country ? "border-primary-500 bg-primary-50 text-primary-700 font-medium" : "border-background-200 text-foreground-600 hover:bg-background-100"
            )}
          >
            {flag(c.key)} {COUNTRY_NAMES[c.key] ?? c.key}
            <span className="ml-1.5 text-foreground-500 tabular-nums">{money(c.revenue, cur)}</span>
          </Link>
        ))}
        {geo.countries.length === 0 && <span className="text-xs text-foreground-500">No orders or visits in this range.</span>}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
        <Stat label="Paid orders" value={(countryRow?.paidOrders ?? 0).toLocaleString()} />
        <Stat label="Revenue" value={money(countryRow?.revenue ?? 0, cur)} sub={totalRevenue ? `${pct(countryRow?.revenue ?? 0, totalRevenue)} of all` : undefined} />
        <Stat label="Net profit" value={money(countryRow?.profit ?? 0, cur)} />
        <Stat label="Avg order" value={countryRow?.paidOrders ? money(Math.round(countryRow.revenue / countryRow.paidOrders), cur) : "–"} />
        <Stat label="Visitor → order" value={countryRow?.visitors ? pct(countryRow.paidOrders, countryRow.visitors) : "–"} sub={`${(countryRow?.visitors ?? 0).toLocaleString()} visitors`} />
      </div>

      <div className="grid lg:grid-cols-5 gap-4 mb-4">
        <Card className="lg:col-span-3 p-4">
          <div className="flex flex-wrap items-center gap-1 mb-3 text-xs">
            <span className="font-medium text-foreground-700 mr-2">{COUNTRY_NAMES[country] ?? country} by state</span>
            <span className="ml-auto" />
            {METRICS.map((m) => (
              <Link
                key={m.value}
                href={link({ metric: m.value })}
                className={clsx(
                  "rounded-md border px-2 py-0.5",
                  m.value === metric ? "border-primary-500 bg-primary-50 text-primary-700 font-medium" : "border-background-200 text-foreground-600 hover:bg-background-100"
                )}
              >
                {m.label}
              </Link>
            ))}
          </div>
          {layout ? (
            <div
              className="grid gap-1 mx-auto"
              style={{ gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`, maxWidth: layout.cols * 64 }}
            >
              {Array.from({ length: layout.rows * layout.cols }).map((_, i) => {
                const row = Math.floor(i / layout.cols);
                const col = i % layout.cols;
                const code = Object.entries(layout.tiles).find(([, [r, c]]) => r === row && c === col)?.[0];
                if (!code) return <div key={i} className="aspect-square" />;
                const r = byState.get(code);
                const t = metricValue(r, metric) / maxMetric;
                const active = stateFilter === code;
                return (
                  <Link
                    key={i}
                    href={link({ state: active ? undefined : code })}
                    title={`${stateName(country, code)}: ${r?.paidOrders ?? 0} paid orders · ${money(r?.revenue ?? 0, cur)} · ${r?.visitors ?? 0} visitors`}
                    className={clsx(
                      "aspect-square rounded-md flex flex-col items-center justify-center leading-none border transition-colors",
                      active ? "border-foreground-800 ring-2 ring-foreground-800" : "border-background-200 hover:border-primary-500",
                      t > 0.5 ? "text-white" : "text-foreground-700"
                    )}
                    style={{ background: t > 0 ? `oklch(var(--primary-500) / ${(0.12 + 0.88 * t).toFixed(2)})` : undefined }}
                  >
                    <span className="text-[11px] font-semibold">{code}</span>
                    {r && metricValue(r, metric) > 0 && <span className="text-[9px] mt-0.5 opacity-90 tabular-nums hidden sm:block">{short(fmt(r))}</span>}
                  </Link>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-foreground-500">No state map for this country. The state and city tables below still apply.</p>
          )}
          <p className="text-[11px] text-foreground-500 mt-3">
            Each square is one state, same size regardless of area, so small states stay readable. Darker means more {METRICS.find((m) => m.value === metric)?.label.toLowerCase()}. Click a state to see its cities.
          </p>
        </Card>

        <Card className="lg:col-span-2 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-background-100 text-foreground-500">
              <tr>
                <th className="text-left font-medium px-3 py-2">State</th>
                <th className="text-right font-medium px-2 py-2">Orders</th>
                <th className="text-right font-medium px-2 py-2">Revenue</th>
                <th className="text-right font-medium px-3 py-2">Conv.</th>
              </tr>
            </thead>
            <tbody>
              {geo.states.filter((s) => s.paidOrders > 0 || s.visitors > 0).slice(0, 25).map((s) => (
                <tr key={s.key} className={clsx("border-t border-background-200", stateFilter === s.key && "bg-primary-50")}>
                  <td className="px-3 py-1.5">
                    <Link href={link({ state: stateFilter === s.key ? undefined : s.key })} className="hover:underline">
                      {stateName(country, s.key)}
                    </Link>
                    <BarCell value={s.revenue} max={maxStateRevenue} />
                  </td>
                  <td className="text-right tabular-nums px-2">{s.paidOrders}</td>
                  <td className="text-right tabular-nums px-2">{money(s.revenue, cur)}</td>
                  <td className="text-right tabular-nums px-3 text-foreground-500">{s.visitors ? pct(s.paidOrders, s.visitors) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {geo.states.length === 0 && <p className="text-xs text-foreground-500 p-3">Nothing for this country in this range.</p>}
        </Card>
      </div>

      <Card className="overflow-x-auto">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-background-200 text-xs">
          <span className="font-medium text-foreground-700">
            Cities{stateFilter ? ` in ${stateName(country, stateFilter)}` : ""}
          </span>
          {stateFilter && (
            <Link href={link({ state: undefined })} className="text-primary-600 hover:underline">
              show all
            </Link>
          )}
        </div>
        {cities.length === 0 ? (
          <EmptyState icon="ri-map-pin-line" title="No cities yet" body="Cities come from each order's shipping address and each visitor's IP location." />
        ) : (
          <table className="w-full text-xs min-w-[720px]">
            <thead className="bg-background-100 text-foreground-500">
              <tr>
                <th className="text-left font-medium px-3 py-2">City</th>
                <th className="text-left font-medium px-2 py-2">State</th>
                <th className="text-right font-medium px-2 py-2">Visitors</th>
                <th className="text-right font-medium px-2 py-2">Paid orders</th>
                <th className="text-right font-medium px-2 py-2">Customers</th>
                <th className="text-right font-medium px-2 py-2">Revenue</th>
                <th className="text-right font-medium px-2 py-2">Net profit</th>
                <th className="text-right font-medium px-3 py-2">Avg order</th>
              </tr>
            </thead>
            <tbody>
              {cities.slice(0, 100).map((c) => {
                const [city, st] = c.key.split("|");
                return (
                  <tr key={c.key} className="border-t border-background-200">
                    <td className="px-3 py-1.5">
                      {city}
                      <BarCell value={c.revenue} max={maxCityRevenue} />
                    </td>
                    <td className="px-2 text-foreground-500">{st ? stateName(country, st) : ""}</td>
                    <td className="text-right tabular-nums px-2">{c.visitors.toLocaleString()}</td>
                    <td className="text-right tabular-nums px-2">{c.paidOrders}</td>
                    <td className="text-right tabular-nums px-2">{c.customers}</td>
                    <td className="text-right tabular-nums px-2">{money(c.revenue, cur)}</td>
                    <td className="text-right tabular-nums px-2 font-medium">{money(c.profit, cur)}</td>
                    <td className="text-right tabular-nums px-3">{c.paidOrders ? money(Math.round(c.revenue / c.paidOrders), cur) : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>

      <p className="text-xs text-foreground-500 mt-3 max-w-3xl">
        Orders use the shipping address on the order (placed in this range, refunds left out; revenue and profit count paid orders only).
        Visitors use the visitor&apos;s IP location, so conversion is paid orders ÷ visitors from the same state or city.
        {geo.noAddress > 0 && ` ${geo.noAddress} order${geo.noAddress === 1 ? " has" : "s have"} no shipping country and ${geo.noAddress === 1 ? "is" : "are"} left out.`}
      </p>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-3">
      <div className="text-[11px] text-foreground-500">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-[11px] text-foreground-500">{sub}</div>}
    </Card>
  );
}

/** Compact tile label: "$12,345" → "$12k". */
function short(s: string) {
  const m = s.match(/^([^\d-]*)([\d,]+)(\.\d+)?(.*)$/);
  if (!m) return s;
  const n = Number(m[2].replace(/,/g, ""));
  if (n >= 1_000_000) return `${m[1]}${(n / 1_000_000).toFixed(1)}m`;
  if (n >= 10_000) return `${m[1]}${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${m[1]}${(n / 1000).toFixed(1)}k`;
  return s;
}
