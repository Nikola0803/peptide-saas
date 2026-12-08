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

export interface AffiliateLoginDetails {
  name: string;
  email: string;
  loginUrl: string;
  dashboardUrl: string;
  setPasswordUrl: string;
  couponCode: string;
  ratePercent: number;
  // Only set when this call created a new temporary password. Null means
  // the account keeps the password it already had.
  temporaryPassword: string | null;
  brandId: string | null;
}

/**
 * Builds the login details for an affiliate's partner dashboard account.
 * mode "auto": a Contact with no password gets a temporary one; a Contact
 * that already has a password (an existing shopper) keeps it, so we never
 * lock a customer out of their own account.
 * mode "reset": staff explicitly asked for a new temporary password, which
 * replaces the current one.
 * Every result has a 7-day "choose a password" link.
 */
export async function prepareAffiliateLoginDetails(
  organizationId: string,
  affiliateId: string,
  mode: "auto" | "reset" = "auto",
): Promise<AffiliateLoginDetails> {
  const affiliate = await prisma.affiliate.findFirst({
    where: { id: affiliateId, organizationId },
    include: { contact: true },
  });
  if (!affiliate?.contact) throw new Error("Add an email for this affiliate first");
  const contact = affiliate.contact;
  const email = contact.email;

  const brand = await loginBrand(organizationId, affiliate.sourceBrandId);
  const domain = brand?.domain || "www.evlvpeptides.com";

  let temporaryPassword: string | null = null;
  if (mode === "reset" || !contact.passwordHash) {
    temporaryPassword = generateTemporaryPassword();
    await prisma.contact.update({ where: { id: contact.id }, data: { passwordHash: await hashPassword(temporaryPassword) } });
  }

  return {
    name: (affiliate.firstName || affiliate.name || email).split(" ")[0],
    email,
    loginUrl: getStorefrontUrl(domain, "/account"),
    dashboardUrl: getStorefrontUrl(domain, "/partner"),
    setPasswordUrl: getStorefrontUrl(
      domain,
      `/account/reset?token=${encodeURIComponent(signResetToken(email, SET_PASSWORD_TTL_SECONDS))}&email=${encodeURIComponent(email)}`,
    ),
    couponCode: affiliate.couponCode,
    ratePercent: affiliate.ratePercent,
    temporaryPassword,
    brandId: brand?.id ?? null,
  };
}

/** Emails the affiliate their login details (mode "auto"). Returns false if not sent. */
export async function sendAffiliateLoginDetails(organizationId: string, affiliateId: string): Promise<boolean> {
  const d = await prepareAffiliateLoginDetails(organizationId, affiliateId, "auto");
  const passwordLine = d.temporaryPassword
    ? `Temporary password: <strong style="font-family:monospace;font-size:16px;letter-spacing:1px;">${escapeHtml(d.temporaryPassword)}</strong>`
    : "Password: the one you already use for your account on our store";
  return sendTemplate(
    organizationId,
    "affiliate_account_created",
    d.email,
    {
      affiliateName: d.name,
      email: d.email,
      passwordLineHtml: passwordLine,
      loginUrl: d.loginUrl,
      dashboardUrl: d.dashboardUrl,
      setPasswordUrl: d.setPasswordUrl,
      couponCode: d.couponCode,
      ratePercent: String(d.ratePercent),
    },
    { brandId: d.brandId ?? undefined },
  );
}
