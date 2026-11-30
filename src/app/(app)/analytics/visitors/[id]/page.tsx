import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, Card, StatCard, Badge } from "@/components/ui";
import { money } from "@/lib/format";
import { brandCurrency } from "@/lib/store-currency";
import { prisma } from "@/lib/prisma";
import { visitorProfile } from "@/lib/analytics/reports";
import { loadAnalyticsScope } from "../../scope";
import { AnalyticsTabs, duration, flag } from "../../tabs";
import { EVENT_LABELS } from "../../labels";

export const dynamic = "force-dynamic";

const ICON: Record<string, string> = {
  page_view: "ri-file-list-line",
  view_content: "ri-flask-line",
  add_to_cart: "ri-shopping-cart-2-line",
  begin_checkout: "ri-bank-card-line",
  order_created: "ri-checkbox-circle-line",
  order_submitted: "ri-checkbox-circle-line",
  research_gate_view: "ri-lock-line",
  research_gate_accept: "ri-lock-unlock-line",
  outbound_click: "ri-external-link-line",
};

export default async function VisitorProfilePage({ params }: { params: { id: string } }) {
  const visitorId = decodeURIComponent(params.id);
  const { scope, q, range } = await loadAnalyticsScope({});
  const p = await visitorProfile(scope.organizationId, scope.brandIds, visitorId);
  if (!p) notFound();
  const brands = await prisma.brand.findMany({ where: { organizationId: scope.organizationId }, select: { id: true, name: true, slug: true, domain: true } });
  const brandById = new Map(brands.map((b) => [b.id, b]));
  const eventsBySession = new Map<string, typeof p.events>();
  for (const e of p.events) {
    const k = e.sessionKey ?? "";
    eventsBySession.set(k, [...(eventsBySession.get(k) ?? []), e]);
  }
  const paid = p.attributions.filter((a) => a.order.status === "COMPLETED" || a.order.status === "PROCESSING");
  const cur = (brandId: string) => brandCurrency(brandById.get(brandId));
  const v = p.visitor;

  return (
    <div>
      <PageHeader
        title={p.contact?.name || p.contact?.email || `Visitor ${visitorId.slice(0, 8)}`}
        subtitle={`${v.excluded ? "Excluded (own traffic) · " : ""}first seen ${v.firstSeenAt.toISOString().slice(0, 10)} · ${brandById.get(v.brandId)?.name ?? ""}`}
        actions={
          p.contact ? (
            <Link href={`/contacts/${p.contact.id}`} className="text-xs text-primary-600 font-medium hover:underline">Open contact</Link>
          ) : undefined
        }
      />
      <AnalyticsTabs current="/analytics/visitors" q={q} range={range} hideRange />
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
        <StatCard label="First came from" value={v.firstChannel} hint={[v.firstSource, v.firstCampaign].filter(Boolean).join(" · ")} />
        <StatCard label="First page" value={v.firstLandingPath} />
        <StatCard label="Location" value={`${flag(v.country)} ${v.country ?? "?"}`} hint={[p.sessions[0]?.city, p.sessions[0]?.region].filter(Boolean).join(", ") || undefined} />
        <StatCard label="Visits" value={String(p.sessions.length)} hint={`${p.sessions[0]?.device ?? ""} · ${p.sessions[0]?.browser ?? ""} · ${p.sessions[0]?.os ?? ""}`} />
        <StatCard label="Paid revenue" value={paid.length ? money(paid.reduce((s, a) => s + a.order.grossCents, 0), cur(v.brandId)) : "–"} hint={`${p.attributions.length} order${p.attributions.length === 1 ? "" : "s"}`} />
      </div>

      {p.attributions.length > 0 && (
        <Card className="p-4 mb-6">
          <h2 className="text-sm font-semibold text-foreground-950 mb-2">Orders</h2>
          <table className="w-full text-xs">
            <tbody>
              {p.attributions.map((a) => (
                <tr key={a.id} className="border-t border-background-200">
                  <td className="py-1.5"><Link href={`/orders/${a.order.id}`} className="font-medium hover:text-primary-700">#{a.order.orderSeq}</Link></td>
                  <td className="py-1.5"><Badge status={a.order.status} /></td>
                  <td className="py-1.5 tabular-nums">{money(a.order.grossCents, cur(a.order.brandId))}</td>
                  <td className="py-1.5 tabular-nums text-foreground-500">profit {money(a.order.netProfitCents ?? 0, cur(a.order.brandId))}</td>
                  <td className="py-1.5">first: {a.firstChannel}{a.firstCampaign ? ` · ${a.firstCampaign}` : ""}</td>
                  <td className="py-1.5">last: {a.lastChannel}{a.lastCampaign ? ` · ${a.lastCampaign}` : ""}</td>
                  <td className="py-1.5 text-foreground-500">{a.sessionsToConvert} visit{a.sessionsToConvert === 1 ? "" : "s"} to buy · linked by {a.linkedVia}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <h2 className="text-sm font-semibold text-foreground-950 mb-2">Journey</h2>
      <div className="space-y-4">
        {p.sessions.map((s) => {
          const evs = (eventsBySession.get(s.sessionKey) ?? []).filter((e) => e.eventName !== "identify");
          return (
            <Card key={s.id} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
                <div className="font-medium text-foreground-900">
                  {s.startedAt.toISOString().slice(0, 16).replace("T", " ")} UTC · {s.channel}
                  {s.source !== "direct" && <span className="text-foreground-500"> · {s.campaign ?? s.source}</span>}
                  {s.referrer && <span className="text-foreground-500"> · via {s.referrer}</span>}
                </div>
                <div className="text-foreground-500">
                  {flag(s.country)} {s.device} · {s.browser} · {s.pageviews} pages · {duration((s.lastSeenAt.getTime() - s.startedAt.getTime()) / 1000)}
                  {s.visitNumber === 1 ? " · new visitor" : ` · visit #${s.visitNumber}`}
                </div>
              </div>
              <ol className="relative border-l border-background-300 ml-2 space-y-1.5">
                {evs.map((e, i) => (
                  <li key={i} className="ml-4 text-xs flex items-center gap-2">
                    <span className="absolute -left-[7px] mt-0.5 w-3 h-3 rounded-full bg-background-50 border border-background-300 flex items-center justify-center">
                      <i className={`${ICON[e.eventName] ?? "ri-flag-2-line"} text-[8px] text-foreground-500`} />
                    </span>
                    <span className="tabular-nums text-foreground-500 w-12">{e.createdAt.toISOString().slice(11, 16)}</span>
                    <span className={e.eventName === "page_view" ? "text-foreground-700" : "font-medium text-primary-700"}>
                      {e.eventName === "page_view" ? e.path : (EVENT_LABELS[e.eventName] ?? e.eventName)}
                    </span>
                    {e.eventName !== "page_view" && e.path && <span className="text-foreground-500">on {e.path}</span>}
                    {typeof e.valueCents === "number" && e.valueCents > 0 && <span className="text-foreground-500">{money(e.valueCents, cur(s.brandId))}</span>}
                  </li>
                ))}
                {evs.length === 0 && <li className="ml-4 text-xs text-foreground-500">Landed on {s.landingPath}</li>}
              </ol>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
