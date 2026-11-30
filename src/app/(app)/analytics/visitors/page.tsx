import Link from "next/link";
import clsx from "clsx";
import { PageHeader, Card, EmptyState } from "@/components/ui";
import { money } from "@/lib/format";
import { goals, revenueSummary, visitorList } from "@/lib/analytics/reports";
import { loadAnalyticsScope, type SP } from "../scope";
import { AnalyticsTabs, flag } from "../tabs";
import { EVENT_LABELS } from "../labels";

export const dynamic = "force-dynamic";

const DEVICE_ICON: Record<string, string> = { mobile: "ri-smartphone-line", tablet: "ri-tablet-line", desktop: "ri-computer-line" };

export default async function VisitorsPage({ searchParams }: { searchParams: SP & { goal?: string } }) {
  const { scope, range, filters, storeLabel, q } = await loadAnalyticsScope(searchParams);
  const goal = searchParams.goal === "all" ? null : (searchParams.goal ?? "order");
  const [rows, goalRows, money_] = await Promise.all([visitorList(scope, goal), goals(scope), revenueSummary(scope, null, "last")]);
  const options = ["order", "all", ...goalRows.map((g) => g.name).filter((n) => n !== "order_created" && n !== "order_submitted")];

  return (
    <div>
      <PageHeader title="Analytics" subtitle={`${storeLabel} · who did it, and the path each visitor took`} />
      <AnalyticsTabs current="/analytics/visitors" q={q} range={range} filters={filters} />
      <div className="flex flex-wrap items-center gap-1 mb-4">
        <span className="text-xs text-foreground-500 mr-1">Visitors who:</span>
        {options.slice(0, 14).map((o) => (
          <Link
            key={o}
            href={q.href("/analytics/visitors", { goal: o })}
            className={clsx(
              "rounded-md border px-2.5 py-1 text-xs",
              (goal ?? "all") === o ? "border-primary-500 bg-primary-50 text-primary-700 font-medium" : "border-background-200 text-foreground-600 hover:bg-background-100"
            )}
          >
            {o === "order" ? "Placed an order" : o === "all" ? "Anyone" : (EVENT_LABELS[o] ?? o)}
          </Link>
        ))}
      </div>
      {rows.length === 0 ? (
        <EmptyState icon="ri-user-search-line" title="No visitors match" body="Try another goal or a longer range." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs min-w-[720px]">
            <thead className="bg-background-100 text-foreground-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">Visitor</th>
                <th className="text-left font-medium px-2 py-2">First came from</th>
                <th className="text-right font-medium px-2 py-2">Visits</th>
                <th className="text-right font-medium px-2 py-2">Pages</th>
                <th className="text-right font-medium px-2 py-2">Paid revenue</th>
                <th className="text-right font-medium px-4 py-2">Last seen</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.brandId}-${r.visitorId}`} className="border-t border-background-200 hover:bg-background-100">
                  <td className="px-4 py-2 whitespace-nowrap">
                    <Link href={`/analytics/visitors/${encodeURIComponent(r.visitorId)}`} className="inline-flex items-center gap-1.5 hover:text-primary-700">
                      <span>{flag(r.country)}</span>
                      <i className={`${DEVICE_ICON[r.device ?? "desktop"] ?? "ri-computer-line"} text-foreground-500`} />
                      <span className="font-mono text-[11px]">{r.visitorId.slice(0, 8)}</span>
                    </Link>
                  </td>
                  <td className="px-2 py-2 truncate max-w-[240px]">
                    {r.channel}
                    {r.source && r.source !== "direct" && <span className="text-foreground-500"> · {r.source}</span>}
                  </td>
                  <td className="text-right tabular-nums px-2">{r.visits}</td>
                  <td className="text-right tabular-nums px-2">{r.pageviews}</td>
                  <td className="text-right tabular-nums px-2">{money_.revenueByVisitor.has(r.visitorId) ? money(money_.revenueByVisitor.get(r.visitorId)!, scope.display) : "–"}</td>
                  <td className="text-right tabular-nums px-4 text-foreground-500 whitespace-nowrap">{r.lastSeen.toISOString().slice(0, 16).replace("T", " ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
