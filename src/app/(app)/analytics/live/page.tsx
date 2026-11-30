import { PageHeader, Card, EmptyState } from "@/components/ui";
import { liveSessions } from "@/lib/analytics/reports";
import { loadAnalyticsScope } from "../scope";
import { AnalyticsTabs, duration } from "../tabs";
import { LiveRefresher } from "./refresher";

export const dynamic = "force-dynamic";

const DEVICE_ICON: Record<string, string> = { mobile: "ri-smartphone-line", tablet: "ri-tablet-line", desktop: "ri-computer-line" };

function flag(country: string | null) {
  if (!country || country.length !== 2) return "🌐";
  return String.fromCodePoint(...[...country.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

function ago(d: Date) {
  const s = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  return s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ago`;
}

export default async function AnalyticsLivePage() {
  const { scope, storeLabel } = await loadAnalyticsScope("today");
  const sessions = await liveSessions(scope.organizationId, scope.brandIds);
  const visitors = new Set(sessions.map((s) => s.visitorId)).size;
  const byPage = new Map<string, number>();
  for (const s of sessions) byPage.set(s.lastPath ?? s.landingPath, (byPage.get(s.lastPath ?? s.landingPath) ?? 0) + 1);
  const inCheckout = sessions.filter((s) => s.eventNames.includes("begin_checkout")).length;
  const withCart = sessions.filter((s) => s.eventNames.includes("add_to_cart")).length;

  return (
    <div>
      <LiveRefresher seconds={15} />
      <PageHeader title="Analytics" subtitle={`${storeLabel} · active in the last 5 minutes, refreshes every 15s`} />
      <AnalyticsTabs current="/analytics/live" range="today" hideRange />

      <div className="grid grid-cols-3 gap-4 mb-6">
        <Card className="p-4">
          <div className="text-xs text-foreground-500 mb-1 flex items-center gap-1.5">
            <span className="relative flex h-2 w-2">
              {visitors > 0 && <span className="absolute inline-flex h-full w-full rounded-full bg-primary-400 opacity-75 animate-ping" />}
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary-500" />
            </span>
            Visitors now
          </div>
          <div className="text-3xl font-semibold tabular-nums">{visitors}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-foreground-500 mb-1">With a cart</div>
          <div className="text-3xl font-semibold tabular-nums">{withCart}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-foreground-500 mb-1">In checkout</div>
          <div className="text-3xl font-semibold tabular-nums">{inCheckout}</div>
        </Card>
      </div>

      {sessions.length === 0 ? (
        <EmptyState icon="ri-pulse-line" title="Nobody on the site right now" body="Visitors show up here within a few seconds of opening a page." />
      ) : (
        <div className="grid lg:grid-cols-3 gap-4">
          <Card className="lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs min-w-[600px]">
              <thead className="bg-background-100 text-foreground-500">
                <tr>
                  <th className="text-left font-medium px-3 py-2">Visitor</th>
                  <th className="text-left font-medium px-2 py-2">Now on</th>
                  <th className="text-left font-medium px-2 py-2">Came from</th>
                  <th className="text-right font-medium px-2 py-2">Pages</th>
                  <th className="text-right font-medium px-3 py-2">On site</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id} className="border-t border-background-200">
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="mr-1.5">{flag(s.country)}</span>
                      <i className={`${DEVICE_ICON[s.device ?? "desktop"] ?? "ri-computer-line"} text-foreground-500 mr-1`} />
                      <span className="text-foreground-500">{s.browser}</span>
                    </td>
                    <td className="px-2 py-2 truncate max-w-[220px]" title={s.lastPath ?? ""}>
                      {s.lastPath ?? s.landingPath}
                      {s.eventNames.includes("begin_checkout") ? <span className="ml-1.5 text-accent-700 font-medium">checkout</span> : s.eventNames.includes("add_to_cart") ? <span className="ml-1.5 text-primary-700 font-medium">cart</span> : null}
                    </td>
                    <td className="px-2 py-2 truncate max-w-[200px]">
                      {s.channel}
                      {s.source !== "direct" && <span className="text-foreground-500"> · {s.campaign ?? s.source}</span>}
                    </td>
                    <td className="text-right tabular-nums px-2">{s.pageviews}</td>
                    <td className="text-right tabular-nums px-3 whitespace-nowrap text-foreground-500">
                      {duration((s.lastSeenAt.getTime() - s.startedAt.getTime()) / 1000)} · {ago(s.lastSeenAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-foreground-950 mb-2">Pages right now</h2>
            <table className="w-full text-xs">
              <tbody>
                {[...byPage.entries()].sort((a, b) => b[1] - a[1]).map(([path, n]) => (
                  <tr key={path} className="border-t border-background-200">
                    <td className="py-1.5 truncate max-w-[220px]" title={path}>{path}</td>
                    <td className="py-1.5 text-right tabular-nums">{n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  );
}
