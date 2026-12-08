import "server-only";
import { randomInt } from "crypto";
import { prisma } from "@/lib/prisma";
import { hashPassword, signResetToken } from "@/lib/customer-auth";
import { escapeHtml, sendTemplate } from "@/lib/email";
import { getStorefrontUrl } from "@/lib/storefront-url";

// Affiliates sign in to the partner dashboard (evlv-site /partner) with
// their normal storefront customer account: /api/store/affiliate/dashboard
// finds the Affiliate through Affiliate.contactId. Self-serve applicants
// already have that Contact. Affiliates added by staff in the CRM did not,
// so they had no way to log in. This file gives a staff-added affiliate a
// Contact login and emails them how to sign in.

// 7 days: a welcome email is often opened days later, unlike a reset the
// person asked for themselves (1 hour, see signResetToken).
const SET_PASSWORD_TTL_SECONDS = 60 * 60 * 24 * 7;

// No 0/O/1/l/I so it can be typed from a phone screen without mistakes.
const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

export function generateTemporaryPassword(length = 12): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  return out;
}

async function loginBrand(organizationId: string, brandId?: string | null) {
  if (brandId) {
    const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId } });
    if (brand) return brand;
  }
  return (
    (await prisma.brand.findFirst({ where: { organizationId, slug: "evlv" } })) ??
    (await prisma.brand.findFirst({ where: { organizationId }, orderBy: { createdAt: "asc" } }))
  );
}

/**
 * Finds or creates the storefront Contact for `email` and links it to the
 * affiliate, so the affiliate can sign in to the partner dashboard.
 * Throws if that Contact already belongs to a different affiliate.
 */
export async function linkAffiliateLogin(params: {
  organizationId: string;
  affiliateId: string;
  email: string;
  name: string;
  brandId?: string | null;
}) {
  const email = params.email.trim().toLowerCase();
  const contact = await prisma.contact.upsert({
    where: { organizationId_email: { organizationId: params.organizationId, email } },
    update: {},
    create: { organizationId: params.organizationId, email, name: params.name },
  });
  const other = await prisma.affiliate.findFirst({
    where: { contactId: contact.id, id: { not: params.affiliateId } },
    select: { id: true, name: true },
  });
  if (other) throw new Error(`${email} is already the login for affiliate "${other.name}"`);

  const brand = await loginBrand(params.organizationId, params.brandId);
  if (brand) {
    await prisma.contactBrandLink.upsert({
      where: { contactId_brandId: { contactId: contact.id, brandId: brand.id } },
      update: {},
      create: { contactId: contact.id, brandId: brand.id },
    });
  }
  await prisma.affiliate.update({
    where: { id: params.affiliateId },
    data: { contactId: contact.id, email },
  });
  return contact;
}

/**
 * Emails a staff-added affiliate their login details for the partner
 * dashboard. A Contact with no password yet gets a temporary one in the
 * email. A Contact that already has a password (an existing shopper) keeps
 * it, so we never lock a customer out of their own account; they get a
 * 7-day "choose a password" link instead. Returns false if the email
 * could not be sent.
 */
export async function sendAffiliateLoginDetails(organizationId: string, affiliateId: string): Promise<boolean> {
  const affiliate = await prisma.affiliate.findFirst({
    where: { id: affiliateId, organizationId },
    include: { contact: true },
  });
  if (!affiliate?.contact) throw new Error("Add an email for this affiliate first");
  const contact = affiliate.contact;
  const email = contact.email;

  const brand = await loginBrand(organizationId, affiliate.sourceBrandId);
  const domain = brand?.domain || "www.evlvpeptides.com";
  const loginUrl = getStorefrontUrl(domain, "/account");
  const dashboardUrl = getStorefrontUrl(domain, "/partner");
  const setPasswordUrl = getStorefrontUrl(
    domain,
    `/account/reset?token=${encodeURIComponent(signResetToken(email, SET_PASSWORD_TTL_SECONDS))}&email=${encodeURIComponent(email)}`,
  );

  let passwordLine: string;
  if (!contact.passwordHash) {
    const temporaryPassword = generateTemporaryPassword();
    await prisma.contact.update({ where: { id: contact.id }, data: { passwordHash: await hashPassword(temporaryPassword) } });
    passwordLine = `Temporary password: <strong style="font-family:monospace;font-size:16px;letter-spacing:1px;">${escapeHtml(temporaryPassword)}</strong>`;
  } else {
    passwordLine = "Password: the one you already use for your account on our store";
  }

  const firstName = (affiliate.firstName || affiliate.name || email).split(" ")[0];
  return sendTemplate(
    organizationId,
    "affiliate_account_created",
    email,
    {
      affiliateName: firstName,
      email,
      passwordLineHtml: passwordLine,
      loginUrl,
      dashboardUrl,
      setPasswordUrl,
      couponCode: affiliate.couponCode,
      ratePercent: String(affiliate.ratePercent),
    },
    { brandId: brand?.id },
  );
}
