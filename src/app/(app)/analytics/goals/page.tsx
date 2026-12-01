import Link from "next/link";
import { PageHeader, Card, EmptyState } from "@/components/ui";
import { goals, trafficTotals } from "@/lib/analytics/reports";
import { loadAnalyticsScope, type SP } from "../scope";
import { AnalyticsTabs, BarCell, pct } from "../tabs";
import { EVENT_LABELS } from "../labels";

export const dynamic = "force-dynamic";

export default async function AnalyticsGoalsPage({ searchParams }: { searchParams: SP }) {
  const { scope, range, filters, storeLabel, q } = await loadAnalyticsScope(searchParams);
  const [rows, totals] = await Promise.all([goals(scope), trafficTotals(scope)]);
  const max = Math.max(1, ...rows.map((r) => r.visitors));
  return (
    <div>
      <PageHeader title="Analytics" subtitle={`${storeLabel} · every event the store sends counts as a goal`} />
      <AnalyticsTabs current="/analytics/goals" q={q} range={range} filters={filters} />
      {rows.length === 0 ? (
        <EmptyState icon="ri-flag-2-line" title="No goals in this range" body="Goals appear as soon as the store sends events." />
      ) : (
        <Card className="overflow-x-auto mb-6">
          <table className="w-full text-xs min-w-[640px]">
            <thead className="bg-background-100 text-foreground-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">Goal</th>
                <th className="text-left font-medium px-2 py-2">Event</th>
                <th className="text-right font-medium px-2 py-2">Visitors</th>
                <th className="text-right font-medium px-2 py-2">Visits</th>
                <th className="text-right font-medium px-4 py-2">Conversion</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((g) => (
                <tr key={g.name} className="border-t border-background-200">
                  <td className="px-4 py-2">
                    <Link href={q.href(`/analytics/goals/${encodeURIComponent(g.name)}`)} className="font-medium text-foreground-800 hover:text-primary-700">
                      {EVENT_LABELS[g.name] ?? g.name}
                    </Link>
                    <BarCell value={g.visitors} max={max} />
                  </td>
                  <td className="px-2 text-foreground-500 font-mono text-[11px]">{g.name}</td>
                  <td className="text-right tabular-nums px-2">{g.visitors.toLocaleString()}</td>
                  <td className="text-right tabular-nums px-2">{g.sessions.toLocaleString()}</td>
                  <td className="text-right tabular-nums px-4 text-foreground-500">{pct(g.visitors, totals.visitors)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <Card className="p-4">
        <h2 className="text-sm font-semibold text-foreground-950 mb-2">Add a goal on the store</h2>
        <div className="grid md:grid-cols-3 gap-4 text-xs text-foreground-700">
          <div>
            <div className="font-medium mb-1">From JavaScript</div>
            <pre className="bg-background-100 rounded p-2 overflow-x-auto text-[11px]">{`window.cc("goal", "signup", { plan: "pro" })`}</pre>
            <p className="text-foreground-500 mt-1">Lowercase name (letters, digits, _ - :), up to 10 params.</p>
          </div>
          <div>
            <div className="font-medium mb-1">On a button or link, no code</div>
            <pre className="bg-background-100 rounded p-2 overflow-x-auto text-[11px]">{`<button data-cc-goal="open_quiz"\n  data-cc-goal-source="hero">`}</pre>
            <p className="text-foreground-500 mt-1">Fires on click; data-cc-goal-* become params.</p>
          </div>
          <div>
            <div className="font-medium mb-1">When a section is seen</div>
            <pre className="bg-background-100 rounded p-2 overflow-x-auto text-[11px]">{`<section data-cc-scroll="saw_coa"\n  data-cc-scroll-threshold="0.5">`}</pre>
            <p className="text-foreground-500 mt-1">Once per page view; optional -delay in ms.</p>
          </div>
        </div>
      </Card>
    </div>
  );
}
