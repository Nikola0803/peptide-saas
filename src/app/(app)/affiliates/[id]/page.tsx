import Link from "next/link";
import { notFound } from "next/navigation";
import { requireOrg } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { PageHeader, StatCard, Card, Badge } from "@/components/ui";
import { money, dateTime } from "@/lib/format";
import { affiliateLevelForRevenue } from "@/lib/affiliate-program";
import { getActiveBrand } from "@/lib/active-brand";
import { AffiliateQrCode } from "../affiliate-qr-code";
import { approveAffiliate, assignAffiliateOwner, rejectAffiliate, resendAffiliateLoginDetails, showAffiliateLoginDetails, updateAffiliateProgram } from "../actions";
import { LoginDetailsPanel } from "../login-details-panel";

export default async function AffiliateDetailPage({ params, searchParams }: { params: { id: string }; searchParams?: { loginSent?: string } }) {
  const { organization } = await requireOrg();
  const affiliate = await prisma.affiliate.findFirst({
    where: { id: params.id, organizationId: organization.id },
    include: {
      clicks: { orderBy: { createdAt: "desc" }, take: 1 },
      attributions: {
        include: { order: { select: { orderSeq: true, status: true, grossCents: true, placedAt: true } } },
        orderBy: { order: { placedAt: "desc" } },
      },
      payoutRequests: { orderBy: { requestedAt: "desc" } },
      contact: { select: { email: true, passwordHash: true } },
    },
  });
  if (!affiliate) notFound();
  const storeBrand = await getActiveBrand(organization.id) ?? await prisma.brand.findFirst({ where: { organizationId: organization.id, verifiedAt: { not: null } } });

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [clicksTotal, clicks30d] = await Promise.all([
    prisma.affiliateClick.count({ where: { affiliateId: affiliate.id } }),
    prisma.affiliateClick.count({ where: { affiliateId: affiliate.id, createdAt: { gte: thirtyDaysAgo } } }),
  ]);
  const confirmed = affiliate.attributions.filter((row) => row.order.status === "COMPLETED");
  const pending = affiliate.attributions.filter((row) => row.order.status === "ON_HOLD" || row.order.status === "PROCESSING");
  const revenue = confirmed.reduce((sum, row) => sum + row.order.grossCents, 0);
  const earned = confirmed.reduce((sum, row) => sum + row.commissionCents, 0);
  const paid = affiliate.payoutRequests.filter((row) => row.status === "PAID").reduce((sum, row) => sum + row.amountCents, 0);
  const requested = affiliate.payoutRequests.filter((row) => row.status === "REQUESTED").reduce((sum, row) => sum + row.amountCents, 0);
  const available = Math.max(0, earned - paid - requested);
  const level = affiliateLevelForRevenue(revenue);
  const effectiveRate = Math.max(0, affiliate.ratePercent - affiliate.customerDiscountPercent);

  return <div>
    <PageHeader
      title={affiliate.name}
      subtitle={`Partner since ${dateTime(affiliate.createdAt)}`}
      actions={<Link href="/affiliates" className="text-sm border border-background-300 rounded-md px-3 py-1.5 text-foreground-700 hover:bg-background-100">Back to affiliates</Link>}
    />

    {searchParams?.loginSent === "1" && (
      <div className="mb-6 rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm text-foreground-800">
        Login details are on their way to <strong>{affiliate.contact?.email ?? affiliate.email}</strong>.
      </div>
    )}
    {searchParams?.loginSent === "0" && (
      <div className="mb-6 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-foreground-800">
        The login email could not be sent. Check the email settings, then try again.
      </div>
    )}

    {affiliate.status === "PENDING" && (
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
        <div className="text-sm text-foreground-800">
          <strong>Waiting for your approval.</strong> Approving gives them the partner command center at {affiliate.ratePercent}% right away and sends the approval email.
        </div>
        <div className="flex items-center gap-2">
          <form action={approveAffiliate.bind(null, affiliate.id)}>
            <button className="text-sm bg-primary-500 text-background-50 rounded-md px-3 py-1.5 font-medium hover:bg-primary-600">Approve</button>
          </form>
          <form action={rejectAffiliate.bind(null, affiliate.id)}>
            <button className="text-sm border border-background-300 rounded-md px-3 py-1.5 text-foreground-700 hover:bg-background-100">Reject</button>
          </form>
        </div>
      </div>
    )}

    <div className="mb-6 flex flex-wrap items-center gap-2">
      <Badge status={affiliate.status.toLowerCase()} />
      <span className="rounded-full bg-secondary-100 px-2.5 py-1 text-xs font-medium text-secondary-900">{level.current.name} level</span>
      <span className="rounded-full bg-background-100 px-2.5 py-1 text-xs font-mono text-foreground-700">{affiliate.couponCode}</span>
    </div>

    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
      <StatCard label="Confirmed revenue" value={money(revenue)} hint={`${confirmed.length} completed conversions`} />
      <StatCard label="Commission earned" value={money(earned)} hint={`${effectiveRate}% effective rate`} />
      <StatCard label="Available balance" value={money(available)} hint={`${money(requested)} requested`} />
      <StatCard label="Traffic" value={String(clicksTotal)} hint={`${clicks30d} clicks in 30 days`} />
    </div>

    <div className="grid gap-6 xl:grid-cols-[1.2fr_.8fr]">
      <div className="space-y-6">
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-foreground-950">Program controls</h2>
          <p className="mt-1 text-xs text-foreground-500">The assigned rate is split between the public customer reward and partner commission. Changes affect future orders only.</p>
          <form action={updateAffiliateProgram.bind(null, affiliate.id)} className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="text-xs text-foreground-600">Permanent public code
              <input name="couponCode" readOnly required defaultValue={affiliate.couponCode} className="mt-1 w-full cursor-not-allowed rounded border border-background-300 bg-background-100 px-3 py-2 font-mono uppercase text-foreground-600" />
              <span className="mt-1 block text-[10px] text-foreground-500">Locked so already-printed QR codes never break.</span>
            </label>
            <label className="text-xs text-foreground-600">Status
              <select name="status" defaultValue={affiliate.status} className="mt-1 w-full rounded border border-background-300 bg-background-50 px-3 py-2">
                <option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option>
              </select>
            </label>
            <label className="text-xs text-foreground-600">Total assigned rate (%)
              <input name="ratePercent" type="number" min="0" max="40" step="0.1" required defaultValue={affiliate.ratePercent} className="mt-1 w-full rounded border border-background-300 bg-background-50 px-3 py-2" />
            </label>
            <label className="text-xs text-foreground-600">Current customer discount (%)
              <input name="customerDiscountPercent" type="number" min="0" max={Math.min(30, Math.floor(affiliate.ratePercent))} step="1" required defaultValue={affiliate.customerDiscountPercent} className="mt-1 w-full rounded border border-background-300 bg-background-50 px-3 py-2" />
            </label>
            <div className="sm:col-span-2 rounded-md bg-background-100 p-3 text-xs text-foreground-600">
              Current split: <strong>{affiliate.customerDiscountPercent}% customer discount</strong> + <strong>{effectiveRate}% partner commission</strong>. Codes never stack and checkout still enforces the margin floor.
            </div>
            <button className="sm:col-span-2 justify-self-start rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-background-50 hover:bg-primary-600">Save partner controls</button>
          </form>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between gap-4"><div><h2 className="text-sm font-semibold text-foreground-950">Conversion ledger</h2><p className="mt-1 text-xs text-foreground-500">Newest attributed orders first</p></div><span className="text-xs text-foreground-500">{pending.length} pending</span></div>
          <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[620px] text-sm"><thead><tr className="border-b border-background-200 text-left text-xs text-foreground-500"><th className="pb-2">Order</th><th className="pb-2">Date</th><th className="pb-2">Status</th><th className="pb-2 text-right">Revenue</th><th className="pb-2 text-right">Commission</th></tr></thead><tbody>
            {affiliate.attributions.slice(0, 100).map((row) => <tr key={row.id} className="border-b border-background-100"><td className="py-2"><Link href={`/orders/${row.orderId}`} className="font-mono text-primary-700 hover:underline">#{row.order.orderSeq}</Link></td><td className="py-2 text-foreground-600">{dateTime(row.order.placedAt)}</td><td className="py-2"><Badge status={row.order.status.toLowerCase()} /></td><td className="py-2 text-right">{money(row.order.grossCents)}</td><td className="py-2 text-right font-medium">{money(row.commissionCents)}</td></tr>)}
          </tbody></table>{affiliate.attributions.length === 0 && <p className="py-8 text-center text-sm text-foreground-500">No attributed orders yet.</p>}</div>
        </Card>
      </div>

      <div className="space-y-6">
        {storeBrand && (
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-foreground-950">Printable referral QR</h2>
            <p className="mt-1 text-xs text-foreground-500">This URL and code remain permanent when an owner is assigned.</p>
            <AffiliateQrCode affiliateName={affiliate.name} affiliateCode={affiliate.couponCode} referralUrl={`https://${storeBrand.domain}/?ref=${encodeURIComponent(affiliate.couponCode)}`} />
          </Card>
        )}
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-foreground-950">Owner / placement assignment</h2>
          <p className="mt-1 text-xs text-foreground-500">Leave contact fields empty while this is a printed blank. Assign or replace the owner later without changing its QR.</p>
          <form action={assignAffiliateOwner.bind(null, affiliate.id)} className="mt-4 space-y-3">
            <label className="block text-xs text-foreground-600">Owner, shop, or placement name
              <input name="name" required defaultValue={affiliate.name} className="mt-1 w-full rounded border border-background-300 bg-background-50 px-3 py-2" />
            </label>
            <label className="block text-xs text-foreground-600">Owner email <span className="text-foreground-400">(optional, a new email gets login details)</span>
              <input name="email" type="email" defaultValue={affiliate.email ?? ""} className="mt-1 w-full rounded border border-background-300 bg-background-50 px-3 py-2" />
            </label>
            <label className="block text-xs text-foreground-600">Phone <span className="text-foreground-400">(optional)</span>
              <input name="phone" defaultValue={affiliate.phone ?? ""} className="mt-1 w-full rounded border border-background-300 bg-background-50 px-3 py-2" />
            </label>
            <label className="block text-xs text-foreground-600">Website or social link <span className="text-foreground-400">(optional)</span>
              <input name="socialLink" type="url" defaultValue={affiliate.socialLink ?? ""} className="mt-1 w-full rounded border border-background-300 bg-background-50 px-3 py-2" />
            </label>
            <button className="rounded-md bg-primary-500 px-3 py-2 text-xs font-medium text-background-50 hover:bg-primary-600">Save owner assignment</button>
          </form>
        </Card>
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-foreground-950">Partner dashboard login</h2>
          {affiliate.contact ? (
            <p className="mt-1 text-xs text-foreground-500">Signs in at the store with <strong>{affiliate.contact.email}</strong>{affiliate.contact.passwordHash ? "." : " (no password set yet)."} Sending login details again keeps their password if they have one and includes a 7-day link to choose a new one.</p>
          ) : affiliate.email ? (
            <p className="mt-1 text-xs text-foreground-500">No login yet. Sending login details creates a store account for {affiliate.email}.</p>
          ) : (
            <p className="mt-1 text-xs text-foreground-500">Add an owner email above to give this affiliate a login.</p>
          )}
          {(affiliate.contact || affiliate.email) && (
            <form action={resendAffiliateLoginDetails.bind(null, affiliate.id)} className="mt-3">
              <button className="rounded-md border border-background-300 px-3 py-2 text-xs font-medium text-foreground-700 hover:bg-background-100">Email login details</button>
            </form>
          )}
          {(affiliate.contact || affiliate.email) && <LoginDetailsPanel action={showAffiliateLoginDetails.bind(null, affiliate.id)} />}
        </Card>
        <Card className="p-5"><h2 className="text-sm font-semibold text-foreground-950">Level progress</h2><div className="mt-4 flex items-end justify-between"><div><p className="text-2xl font-semibold">{level.current.name}</p><p className="text-xs text-foreground-500">Current program level</p></div><span className="text-xs font-medium text-primary-700">{level.progressPercent}%</span></div><div className="mt-3 h-2 overflow-hidden rounded-full bg-background-200"><div className="h-full rounded-full bg-primary-500" style={{ width: `${level.progressPercent}%` }} /></div><p className="mt-3 text-xs text-foreground-500">{level.next ? `${money(level.revenueToNextCents)} confirmed revenue until ${level.next.name}` : "Top level reached"}</p></Card>
        <Card className="p-5"><h2 className="text-sm font-semibold text-foreground-950">Partner profile</h2><dl className="mt-4 space-y-3 text-xs">
          <Info label="Email" value={affiliate.email} /><Info label="Phone" value={affiliate.phone} /><Info label="Country" value={affiliate.country} /><Info label="Referred by" value={affiliate.referredBy} />
          {affiliate.socialLink && <div><dt className="text-foreground-500">Primary channel</dt><dd className="mt-0.5 break-all"><a className="text-primary-700 hover:underline" href={affiliate.socialLink} target="_blank" rel="noreferrer">{affiliate.socialLink}</a></dd></div>}
          <Info label="Last click" value={affiliate.clicks[0] ? dateTime(affiliate.clicks[0].createdAt) : "No clicks yet"} />
        </dl></Card>
        <Card className="p-5"><h2 className="text-sm font-semibold text-foreground-950">Payouts</h2><div className="mt-4 grid grid-cols-2 gap-3"><Mini label="Paid" value={money(paid)} /><Mini label="Requested" value={money(requested)} /></div><div className="mt-4 space-y-2">{affiliate.payoutRequests.slice(0, 8).map((row) => <div key={row.id} className="flex items-center justify-between rounded bg-background-100 px-3 py-2 text-xs"><span>{money(row.amountCents)}</span><Badge status={row.status.toLowerCase()} /></div>)}{affiliate.payoutRequests.length === 0 && <p className="text-xs text-foreground-500">No payout history.</p>}</div></Card>
      </div>
    </div>
  </div>;
}

function Info({ label, value }: { label: string; value?: string | null }) { return <div><dt className="text-foreground-500">{label}</dt><dd className="mt-0.5 text-foreground-800">{value || "—"}</dd></div>; }
function Mini({ label, value }: { label: string; value: string }) { return <div className="rounded bg-background-100 p-3"><p className="text-[10px] uppercase tracking-wide text-foreground-500">{label}</p><p className="mt-1 font-semibold">{value}</p></div>; }
