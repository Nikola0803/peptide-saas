import "server-only";
import { prisma } from "@/lib/prisma";
import { sendTemplate } from "@/lib/email";
import { pushCustomEventToOmnisend } from "@/lib/omnisend";
import { isEvlvBrandId } from "@/lib/omnisend-order-sync";
import { getStorefrontUrl } from "@/lib/storefront-url";

// Welcome email for an approved affiliate. Two senders:
// - CRM template "affiliate_approved" (Resend), the old one.
// - Omnisend flow "EVLV | Affiliate Welcome (transactional)", triggered by
//   the custom event "affiliate-approved" pushed below. The flow is created
//   OFF in Omnisend; it sends nothing until someone enables it.
//
// The event is always pushed for EVLV affiliates (harmless while the flow is
// off). Set AFFILIATE_EMAILS_VIA=omnisend after enabling the flow, and the
// CRM stops sending its own copy so nobody gets two welcome emails.
// Other brands (no Omnisend account) always keep the CRM email.

type ApprovedAffiliate = {
  id: string;
  organizationId: string;
  sourceBrandId: string | null;
  email: string | null;
  name: string;
  firstName?: string | null;
  couponCode: string;
  ratePercent: number;
  customerDiscountPercent: number;
};

export function omnisendOwnsAffiliateWelcome(): boolean {
  return (process.env.AFFILIATE_EMAILS_VIA ?? "").trim().toLowerCase() === "omnisend";
}

async function resolveBrand(organizationId: string, brandId: string | null) {
  if (brandId) {
    const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId } });
    if (brand) return brand;
  }
  return prisma.brand.findFirst({ where: { organizationId, slug: "evlv" } });
}

function formatPercent(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function formatDollars(cents: number): string {
  return `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
}

export async function sendAffiliateWelcome(affiliate: ApprovedAffiliate): Promise<void> {
  if (!affiliate.email) return;

  const brand = await resolveBrand(affiliate.organizationId, affiliate.sourceBrandId);
  const isEvlv = brand ? await isEvlvBrandId(brand.id) : false;

  let pushed = false;
  if (isEvlv && brand) {
    const organization = await prisma.organization.findUnique({
      where: { id: affiliate.organizationId },
      select: { affiliateMinPayoutCents: true },
    });
    pushed = await pushCustomEventToOmnisend({
      eventName: "affiliate-approved",
      email: affiliate.email,
      properties: {
        firstName: (affiliate.firstName || affiliate.name || "").split(" ")[0] || "there",
        affiliateName: affiliate.name,
        couponCode: affiliate.couponCode,
        affiliateLink: getStorefrontUrl(brand.domain, `/?ref=${encodeURIComponent(affiliate.couponCode)}`),
        dashboardURL: getStorefrontUrl(brand.domain, "/partner"),
        ratePercent: formatPercent(affiliate.ratePercent),
        customerDiscountPercent: formatPercent(affiliate.customerDiscountPercent),
        minPayout: formatDollars(organization?.affiliateMinPayoutCents ?? 5000),
      },
    });
  }

  // Omnisend owns it and got the event: skip the CRM copy. If the push
  // failed, fall through so the affiliate still gets an email.
  if (isEvlv && omnisendOwnsAffiliateWelcome() && pushed) return;

  await sendTemplate(affiliate.organizationId, "affiliate_approved", affiliate.email, { affiliateName: affiliate.name });
}
