import Link from "next/link";
import clsx from "clsx";
import { PageHeader, Card, EmptyState } from "@/components/ui";
import { CHANNELS } from "@/lib/analytics/classify";
import { prisma } from "@/lib/prisma";
import { money } from "@/lib/format";
import type { StoreCurrency } from "@/lib/store-currency";
import { customFunnel, exitPagesBeforeCart, funnel, revenueSummary, type FunnelStep } from "@/lib/analytics/reports";
import { loadAnalyticsScope, type SP } from "../scope";
import { AnalyticsTabs, FilterLink, pct } from "../tabs";
import { EVENT_LABELS } from "../labels";
import { createFunnel, deleteFunnel } from "../actions";

export const dynamic = "force-dynamic";

export default async function AnalyticsFunnelPage({ searchParams }: { searchParams: SP & { channel?: string; funnel?: string; error?: string } }) {
  const { scope, range, filters, storeLabel, q, organization, scopedBrand } = await loadAnalyticsScope(searchParams);
  const channel = CHANNELS.find((c) => c === searchParams.channel) ?? null;

  const saved = await prisma.analyticsFunnel.findMany({
    where: { organizationId: organization.id, OR: [{ brandId: null }, ...(scopedBrand ? [{ brandId: scopedBrand.id }] : [])] },
    orderBy: { createdAt: "asc" },
  });
  const selected = saved.find((x) => x.id === searchParams.funnel) ?? null;

  const [f, perChannel, exits, rev, custom] = await Promise.all([
    funnel(scope, channel),
    Promise.all(CHANNELS.map(async (c) => ({ channel: c, f: await funnel(scope, c) }))),
    exitPagesBeforeCart(scope),
    revenueSummary(scope, null, "last"),
    selected ? customFunnel(scope, selected.steps as unknown as FunnelStep[]) : Promise.resolve(null),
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
      <AnalyticsTabs current="/analytics/funnel" q={q} range={range} filters={filters} />

      <div className="flex flex-wrap items-center gap-1 mb-4">
        <span className="text-xs text-foreground-500 mr-1">Funnel:</span>
        <Link
          href={q.href("/analytics/funnel")}
          className={clsx("rounded-md border px-2.5 py-1 text-xs", !selected ? "border-primary-500 bg-primary-50 text-primary-700 font-medium" : "border-background-200 text-foreground-600 hover:bg-background-100")}
        >
          Store funnel
        </Link>
        {saved.map((x) => (
          <Link
            key={x.id}
            href={q.href("/analytics/funnel", { funnel: x.id })}
            className={clsx("rounded-md border px-2.5 py-1 text-xs", selected?.id === x.id ? "border-primary-500 bg-primary-50 text-primary-700 font-medium" : "border-background-200 text-foreground-600 hover:bg-background-100")}
          >
            {x.name}
          </Link>
        ))}
        <a href="#new-funnel" className="rounded-md border border-dashed border-background-300 px-2.5 py-1 text-xs text-foreground-600 hover:bg-background-100">
          + Funnel
        </a>
      </div>

      {selected && custom && <CustomFunnelCard name={selected.name} id={selected.id} steps={custom} currency={scope.display} />}

      <div className="flex flex-wrap gap-1 mb-4">
        {[null, ...CHANNELS].map((c) => (
          <Link
            key={c ?? "all"}
            href={q.href("/analytics/funnel", { channel: c ?? undefined, funnel: selected?.id })}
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
                      <td className="px-4 py-1.5"><FilterLink href={q.withFilter("/analytics", "exit", e.path)} label={e.path} /></td>
                      <td className="text-right tabular-nums px-4">{e.sessions.toLocaleString()} visits</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>

        </>
      )}

      <Card className="p-4 mt-6" >
        <div id="new-funnel" className="text-sm font-semibold text-foreground-950 mb-1">New funnel</div>
        <p className="text-xs text-foreground-500 mb-3">
          One step per line, in order. <code className="text-[11px]">page:/shop/*</code> means a visit to that page (* is a wildcard),{" "}
          <code className="text-[11px]">goal:add_to_cart</code> means that goal was completed. A visitor counts at a step only after doing the steps before it.
          {searchParams.error === "steps" && <span className="text-accent-700 font-medium"> A funnel needs at least two steps.</span>}
        </p>
        <form action={createFunnel} className="grid md:grid-cols-[1fr_2fr_auto] gap-3 items-start">
          <input name="name" placeholder="Name, e.g. Kits page to order" className="rounded-md border border-background-200 bg-background-50 px-3 py-2 text-sm" />
          <textarea
            name="steps"
            rows={4}
            defaultValue={"page:/kits\npage:/shop/*\ngoal:add_to_cart\ngoal:order_created"}
            className="rounded-md border border-background-200 bg-background-50 px-3 py-2 text-xs font-mono"
          />
          <button type="submit" className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600">
            Save funnel
          </button>
        </form>
        <p className="text-xs text-foreground-500 mt-2">
          Goals you can use: {["view_content", "add_to_cart", "begin_checkout", "order_created", "research_gate_accept", "outbound_click"].join(", ")}, or any custom goal.
        </p>
      </Card>
    </div>
  );
}

function CustomFunnelCard({
  name,
  id,
  steps,
  currency,
}: {
  name: string;
  id: string;
  steps: Awaited<ReturnType<typeof customFunnel>>;
  currency: StoreCurrency;
}) {
  const top = Math.max(1, steps[0]?.visitors ?? 0);
  return (
    <Card className="p-4 mb-6">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-foreground-950">{name}</h2>
        <form action={deleteFunnel}>
          <input type="hidden" name="id" value={id} />
          <button type="submit" className="text-xs text-foreground-500 hover:text-accent-700">Delete funnel</button>
        </form>
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((s, i) => {
          const prev = i === 0 ? s.visitors : steps[i - 1].visitors;
          return (
            <div key={i} className="min-w-0">
              <div className="h-32 flex items-end rounded bg-background-100 overflow-hidden">
                <div className="w-full bg-primary-500 rounded-t" style={{ height: `${Math.max(2, (s.visitors / top) * 100)}%` }} />
              </div>
              <div className="mt-2 text-xs font-medium text-foreground-800 truncate" title={s.step.value}>
                {i + 1}. {s.step.type === "goal" ? (EVENT_LABELS[s.step.value] ?? s.step.value) : s.step.value}
              </div>
              <div className="text-xs text-foreground-500">{s.step.type === "goal" ? "goal" : "page"}</div>
              <div className="mt-1 text-lg font-semibold tabular-nums">{s.visitors.toLocaleString()}</div>
              <div className="text-xs text-foreground-500">
                {i === 0 ? "visitors" : `${pct(s.visitors, prev)} of previous · ${pct(s.visitors, top)} overall`}
              </div>
              <div className="text-xs text-foreground-700 mt-1">{money(s.revenue, currency)} revenue</div>
              {s.topChannel && <div className="text-xs text-foreground-500">top: {s.topChannel}</div>}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
