import { prisma } from "@/lib/prisma";
import { sendEmail, escapeHtml } from "@/lib/email";
import { money } from "@/lib/format";
import { brandCurrency, type StoreCurrency } from "@/lib/store-currency";
import { funnel, notesInRange, revenueSummary, salesGeo, trafficBy, trafficTotals, type Scope } from "@/lib/analytics/reports";
import { stateName } from "@/lib/analytics/geo-names";

// Monday email per store: last week (Mon–Sun, UTC) against the week before.
// Recipients live on AnalyticsSettings.reportEmails (Analytics → Settings).

const DAY = 86400000;

/** Monday 00:00 UTC of the week containing `d`. */
export function weekStart(d: Date): Date {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (day.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(day.getTime() - dow * DAY);
}

async function scopeFor(brandId: string, start: Date, end: Date): Promise<Scope | null> {
  const brand = await prisma.brand.findUnique({ where: { id: brandId } });
  if (!brand) return null;
  const all = await prisma.brand.findMany({ where: { organizationId: brand.organizationId } });
  const currencyByBrand = new Map<string, StoreCurrency>(all.map((b) => [b.id, brandCurrency(b)]));
  return {
    organizationId: brand.organizationId,
    brandIds: [brand.id],
    start,
    end,
    display: currencyByBrand.get(brand.id) ?? "USD",
    currencyByBrand,
    filters: {},
  };
}

const pctText = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "–");
function delta(now: number, prev: number): string {
  if (!prev) return now ? `<span style="color:#15803d">new</span>` : "";
  const ch = ((now - prev) / Math.abs(prev)) * 100;
  const color = ch >= 0 ? "#15803d" : "#b91c1c";
  return `<span style="color:${color}">${ch >= 0 ? "▲" : "▼"} ${Math.abs(ch).toFixed(0)}%</span>`;
}

export async function buildWeeklyReport(brandId: string, now = new Date()) {
  const end = weekStart(now);
  const start = new Date(end.getTime() - 7 * DAY);
  const scope = await scopeFor(brandId, start, end);
  if (!scope) return null;
  const prev: Scope = { ...scope, start: new Date(start.getTime() - 7 * DAY), end: start };
  const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { name: true } });
  const cur = scope.display;
  const home = cur === "AUD" ? "AU" : "US";

  const [t, pt, m, pm, chanMoney, chanTraffic, campMoney, landMoney, geo, f, notes] = await Promise.all([
    trafficTotals(scope),
    trafficTotals(prev),
    revenueSummary(scope, null, "last"),
    revenueSummary(prev, null, "last"),
    revenueSummary(scope, "channel", "last"),
    trafficBy(scope, "channel", 20),
    revenueSummary(scope, "campaign", "last"),
    revenueSummary(scope, "landing", "last"),
    salesGeo(scope, home),
    funnel(scope, null),
    notesInRange(scope),
  ]);

  const conv = t.visitors ? t.convertedVisitors / t.visitors : 0;
  const pconv = pt.visitors ? pt.convertedVisitors / pt.visitors : 0;
  const rpv = t.visitors ? m.total.revenue / t.visitors : 0;
  const prpv = pt.visitors ? pm.total.revenue / pt.visitors : 0;

  const fmtDay = (d: Date) => d.toISOString().slice(0, 10);
  const period = `${fmtDay(start)} → ${fmtDay(new Date(end.getTime() - DAY))}`;
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  const link = `${base}/analytics?from=${fmtDay(start)}&to=${fmtDay(new Date(end.getTime() - DAY))}`;

  const card = (label: string, value: string, d: string) =>
    `<td style="padding:10px 12px;border:1px solid #e5e7eb;border-radius:8px;vertical-align:top;width:33%">
       <div style="font-size:11px;color:#6b7280">${label}</div>
       <div style="font-size:18px;font-weight:600;margin-top:2px">${value}</div>
       <div style="font-size:11px;margin-top:2px">${d}</div></td>`;

  const table = (title: string, head: string[], rows: string[][]) =>
    rows.length === 0
      ? ""
      : `<h3 style="font-size:13px;margin:20px 0 6px">${title}</h3>
         <table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:12px">
           <tr>${head.map((h, i) => `<th style="text-align:${i ? "right" : "left"};color:#6b7280;font-weight:500;padding:4px 6px;border-bottom:1px solid #e5e7eb">${h}</th>`).join("")}</tr>
           ${rows
             .map((r) => `<tr>${r.map((c, i) => `<td style="text-align:${i ? "right" : "left"};padding:4px 6px;border-bottom:1px solid #f3f4f6">${c}</td>`).join("")}</tr>`)
             .join("")}
         </table>`;

  const top = (byKey: Map<string, { paidOrders: number; revenue: number; profit: number }>, n = 5) =>
    [...byKey.entries()].filter(([, v]) => v.paidOrders > 0).sort((a, b) => b[1].revenue - a[1].revenue).slice(0, n);

  const visitorsByChannel = new Map(chanTraffic.map((r) => [r.key, r.visitors]));
  const channelRows = [...new Set([...chanTraffic.map((r) => r.key), ...chanMoney.byKey.keys()])]
    .map((k) => ({ k, v: visitorsByChannel.get(k) ?? 0, m: chanMoney.byKey.get(k) }))
    .sort((a, b) => (b.m?.revenue ?? 0) - (a.m?.revenue ?? 0) || b.v - a.v)
    .slice(0, 6)
    .map((r) => [escapeHtml(r.k), r.v.toLocaleString(), String(r.m?.paidOrders ?? 0), money(r.m?.revenue ?? 0, cur), money(r.m?.profit ?? 0, cur)]);

  const html = `<!doctype html><html><body style="margin:0;background:#f9fafb;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827">
  <div style="max-width:640px;margin:0 auto;padding:24px 16px">
    <div style="font-size:12px;color:#6b7280">${escapeHtml(brand?.name ?? "Store")} · weekly analytics</div>
    <h2 style="font-size:20px;margin:4px 0 16px">${period}</h2>
    <table cellpadding="0" cellspacing="6" style="width:100%;border-collapse:separate;background:#fff">
      <tr>${card("Revenue", money(m.total.revenue, cur), delta(m.total.revenue, pm.total.revenue))}${card("Net profit", money(m.total.profit, cur), delta(m.total.profit, pm.total.profit))}${card("Paid orders", String(m.total.paidOrders), delta(m.total.paidOrders, pm.total.paidOrders))}</tr>
      <tr>${card("Visitors", t.visitors.toLocaleString(), delta(t.visitors, pt.visitors))}${card("Conversion", pctText(t.convertedVisitors, t.visitors), delta(conv, pconv))}${card("Revenue / visitor", money(Math.round(rpv), cur), delta(rpv, prpv))}</tr>
    </table>
    ${table("Channels (orders credited to last touch)", ["Channel", "Visitors", "Orders", "Revenue", "Profit"], channelRows)}
    ${table("Top campaigns", ["Campaign", "Orders", "Revenue", "Profit"], top(campMoney.byKey).map(([k, v]) => [escapeHtml(k), String(v.paidOrders), money(v.revenue, cur), money(v.profit, cur)]))}
    ${table("Top landing pages", ["Page", "Orders", "Revenue", "Profit"], top(landMoney.byKey).map(([k, v]) => [escapeHtml(k), String(v.paidOrders), money(v.revenue, cur), money(v.profit, cur)]))}
    ${table("Top states", ["State", "Visitors", "Orders", "Revenue"], geo.states.filter((s) => s.paidOrders > 0).slice(0, 5).map((s) => [escapeHtml(stateName(home, s.key)), s.visitors.toLocaleString(), String(s.paidOrders), money(s.revenue, cur)]))}
    ${table("Top cities", ["City", "Orders", "Revenue"], geo.cities.filter((c) => c.paidOrders > 0).slice(0, 5).map((c) => [escapeHtml(c.key.split("|").filter(Boolean).join(", ")), String(c.paidOrders), money(c.revenue, cur)]))}
    ${table("Store funnel (visitors)", ["Step", "Visitors", "From previous"], [
      ["Visited", f.visit.toLocaleString(), ""],
      ["Viewed a product", f.product.toLocaleString(), pctText(f.product, f.visit)],
      ["Added to cart", f.cart.toLocaleString(), pctText(f.cart, f.product)],
      ["Started checkout", f.checkout.toLocaleString(), pctText(f.checkout, f.cart)],
      ["Ordered", f.order.toLocaleString(), pctText(f.order, f.checkout)],
    ])}
    ${notes.length ? table("Notes this week", ["Day", ""], notes.map((n) => [fmtDay(n.day), escapeHtml(n.text)])) : ""}
    ${base ? `<p style="margin:24px 0 0"><a href="${link}" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:8px 14px;border-radius:6px;font-size:13px">Open in Analytics</a></p>` : ""}
    <p style="font-size:11px;color:#9ca3af;margin-top:20px">Weeks run Monday to Sunday (UTC). Revenue is products paid, shipping excluded; profit is each order's saved net profit. Change recipients under Analytics → Settings.</p>
  </div></body></html>`;

  const subject = `${brand?.name ?? "Store"} weekly: ${money(m.total.revenue, cur)} revenue, ${m.total.paidOrders} orders (${period})`;
  return { subject, html };
}

export async function sendWeeklyReport(brandId: string, to: string[], now = new Date()): Promise<number> {
  const report = await buildWeeklyReport(brandId, now);
  if (!report) return 0;
  let sent = 0;
  for (const email of to) if (await sendEmail(email, report.subject, report.html)) sent++;
  return sent;
}

/**
 * Called by the analytics job: from Monday 07:00 UTC, each store with
 * recipients gets last week's report once. The conditional update claims the
 * week first so two app instances can't both send it.
 */
export async function runWeeklyReports(now = new Date()): Promise<void> {
  const monday = weekStart(now);
  if (now.getTime() < monday.getTime() + 7 * 3600_000) return;
  const due = await prisma.analyticsSettings.findMany({
    where: { reportEmails: { isEmpty: false }, OR: [{ lastReportAt: null }, { lastReportAt: { lt: monday } }] },
    select: { brandId: true, reportEmails: true },
  });
  for (const s of due) {
    const claimed = await prisma.analyticsSettings.updateMany({
      where: { brandId: s.brandId, OR: [{ lastReportAt: null }, { lastReportAt: { lt: monday } }] },
      data: { lastReportAt: now },
    });
    if (claimed.count === 0) continue;
    const sent = await sendWeeklyReport(s.brandId, s.reportEmails, now).catch((err) => {
      console.error("[analytics] weekly report failed", s.brandId, err);
      return 0;
    });
    console.log(`[analytics] weekly report for ${s.brandId}: sent to ${sent}/${s.reportEmails.length}`);
  }
}
