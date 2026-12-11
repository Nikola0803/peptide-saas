"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOrg } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { slugify } from "@/lib/slugify";
import { sendTemplate } from "@/lib/email";
import { AFFILIATE_CODE_RE, normalizeAffiliateCode } from "@/lib/affiliate-program";
import { createId } from "@/lib/id";
import { sendAffiliateWelcome } from "@/lib/affiliate-welcome";
import { getActiveBrand } from "@/lib/active-brand";
import { linkAffiliateLogin, prepareAffiliateLoginDetails, sendAffiliateLoginDetails, type AffiliateLoginDetails } from "@/lib/affiliate-login";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The email can't already be another affiliate's email or another
// affiliate's login Contact (Affiliate.email and contactId are unique).
async function assertAffiliateEmailFree(organizationId: string, email: string, affiliateId?: string) {
  const notSelf = affiliateId ? { id: { not: affiliateId } } : {};
  const byEmail = await prisma.affiliate.findFirst({ where: { email, ...notSelf }, select: { id: true } });
  if (byEmail) throw new Error("That email already belongs to another affiliate");
  const byContact = await prisma.affiliate.findFirst({
    where: { organizationId, contact: { email }, ...notSelf },
    select: { id: true },
  });
  if (byContact) throw new Error("That email is already the login for another affiliate");
}

function sendLoginDetailsInBackground(organizationId: string, affiliateId: string) {
  sendAffiliateLoginDetails(organizationId, affiliateId)
    .then((sent) => { if (!sent) console.warn(`[affiliates] login details email not delivered for affiliate ${affiliateId}`); })
    .catch((err) => console.error("Affiliate login details email failed", err));
}

export async function createAffiliate(formData: FormData) {
  const { organization } = await requireOrg();
  let affiliateId = "";
  try {
    const name = String(formData.get("name") ?? "").trim();
    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    const couponCode = normalizeAffiliateCode(String(formData.get("couponCode") ?? ""));
    const ratePercent = Number(formData.get("ratePercent") ?? 0);

    if (!name || !AFFILIATE_CODE_RE.test(couponCode)) throw new Error("Name and a valid 4-24 character code are required");
    if (!EMAIL_RE.test(email)) throw new Error("A valid email is required so the affiliate can log in");
    if (!Number.isFinite(ratePercent) || ratePercent < 0 || ratePercent > 40) throw new Error("Rate must be between 0% and 40%");
    const collision = await prisma.coupon.findFirst({ where: { organizationId: organization.id, code: couponCode } });
    if (collision) throw new Error("That code is already used by a store coupon");
    const codeCollision = await prisma.affiliate.findFirst({ where: { organizationId: organization.id, couponCode }, select: { id: true } });
    if (codeCollision) throw new Error("That code is already used by another affiliate");
    const slug = slugify(name);
    const nameCollision = await prisma.affiliate.findFirst({ where: { organizationId: organization.id, slug }, select: { id: true } });
    if (nameCollision) throw new Error("An affiliate with that name already exists");
    await assertAffiliateEmailFree(organization.id, email);

    const activeBrand = await getActiveBrand(organization.id);
    const affiliate = await prisma.affiliate.create({
      data: { organizationId: organization.id, sourceBrandId: activeBrand?.id, name, slug, couponCode, ratePercent, status: "APPROVED" },
    });

    await linkAffiliateLogin({ organizationId: organization.id, affiliateId: affiliate.id, email, name, brandId: activeBrand?.id });
    sendLoginDetailsInBackground(organization.id, affiliate.id);
    affiliateId = affiliate.id;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create the affiliate";
    redirect(`/affiliates/new?error=${encodeURIComponent(message)}`);
  }

  revalidatePath("/affiliates");
  redirect(`/affiliates/${affiliateId}?loginSent=1`);
}

// "Send login details" on the affiliate page: for affiliates added before
// this existed, or someone who lost the email. Links a login first if the
// affiliate only has an email on file.
export async function resendAffiliateLoginDetails(affiliateId: string) {
  const { organization } = await requireOrg();
  const affiliate = await prisma.affiliate.findFirst({ where: { id: affiliateId, organizationId: organization.id } });
  if (!affiliate) throw new Error("Affiliate not found");
  if (!affiliate.contactId) {
    if (!affiliate.email) throw new Error("Add an owner email for this affiliate first");
    await assertAffiliateEmailFree(organization.id, affiliate.email, affiliate.id);
    await linkAffiliateLogin({ organizationId: organization.id, affiliateId, email: affiliate.email, name: affiliate.name, brandId: affiliate.sourceBrandId });
  }
  const sent = await sendAffiliateLoginDetails(organization.id, affiliateId);
  revalidatePath(`/affiliates/${affiliateId}`);
  redirect(`/affiliates/${affiliateId}?loginSent=${sent ? "1" : "0"}`);
}

export async function createBlankAffiliateQr(formData: FormData) {
  const { organization } = await requireOrg();
  const label = String(formData.get("label") ?? "").trim();
  const ratePercent = Number(formData.get("ratePercent") ?? 0);
  const customerDiscountPercent = Number(formData.get("customerDiscountPercent") ?? 0);

  if (!Number.isFinite(ratePercent) || ratePercent < 0 || ratePercent > 40) throw new Error("Rate must be between 0% and 40%");
  if (!Number.isInteger(customerDiscountPercent) || customerDiscountPercent < 0 || customerDiscountPercent > Math.min(30, Math.floor(ratePercent))) {
    throw new Error("Customer discount must be a whole number no greater than the total assigned rate or 30%");
  }

  const activeBrand = await getActiveBrand(organization.id);
  let couponCode = "";
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = `SHOP-${createId().slice(0, 8).toUpperCase()}`;
    const [affiliateCollision, couponCollision] = await Promise.all([
      prisma.affiliate.findFirst({ where: { organizationId: organization.id, couponCode: candidate }, select: { id: true } }),
      prisma.coupon.findFirst({ where: { organizationId: organization.id, code: candidate }, select: { id: true } }),
    ]);
    if (!affiliateCollision && !couponCollision) {
      couponCode = candidate;
      break;
    }
  }
  if (!couponCode) throw new Error("Could not generate a unique QR code");

  const affiliate = await prisma.affiliate.create({
    data: {
      organizationId: organization.id,
      sourceBrandId: activeBrand?.id,
      name: label ? `Unassigned QR · ${label}` : `Unassigned QR · ${couponCode}`,
      slug: `unassigned-${couponCode.toLowerCase()}`,
      couponCode,
      ratePercent,
      customerDiscountPercent,
      status: "APPROVED",
    },
  });

  revalidatePath("/affiliates");
  redirect(`/affiliates/${affiliate.id}`);
}

export type LoginDetailsState = { error: string | null; details: Omit<AffiliateLoginDetails, "brandId"> | null };

// "Show login details" on the affiliate page: shows the details on screen
// so staff can send them by text/DM themselves. Sends no email.
// mode "reset" sets a NEW temporary password (replaces their current one).
export async function showAffiliateLoginDetails(affiliateId: string, _prev: LoginDetailsState, formData: FormData): Promise<LoginDetailsState> {
  try {
    const { organization } = await requireOrg();
    const affiliate = await prisma.affiliate.findFirst({ where: { id: affiliateId, organizationId: organization.id } });
    if (!affiliate) return { error: "Affiliate not found", details: null };
    if (!affiliate.contactId) {
      if (!affiliate.email) return { error: "Add an owner email for this affiliate first", details: null };
      await assertAffiliateEmailFree(organization.id, affiliate.email, affiliate.id);
      await linkAffiliateLogin({ organizationId: organization.id, affiliateId, email: affiliate.email, name: affiliate.name, brandId: affiliate.sourceBrandId });
    }
    const mode = formData.get("mode") === "reset" ? "reset" : "auto";
    const { brandId: _brandId, ...details } = await prepareAffiliateLoginDetails(organization.id, affiliateId, mode);
    revalidatePath(`/affiliates/${affiliateId}`);
    return { error: null, details };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not load login details", details: null };
  }
}

export async function assignAffiliateOwner(affiliateId: string, formData: FormData) {
  const { organization } = await requireOrg();
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase() || null;
  const phone = String(formData.get("phone") ?? "").trim() || null;
  const socialLink = String(formData.get("socialLink") ?? "").trim() || null;

  if (!name) throw new Error("Owner or placement name is required");
  if (email && !EMAIL_RE.test(email)) throw new Error("Enter a valid owner email");
  if (email) await assertAffiliateEmailFree(organization.id, email, affiliateId);

  const before = await prisma.affiliate.findFirst({
    where: { id: affiliateId, organizationId: organization.id },
    include: { contact: { select: { email: true } } },
  });
  if (!before) throw new Error("Affiliate not found");

  await prisma.affiliate.update({
    where: { id: affiliateId, organizationId: organization.id },
    data: { name, email, phone, socialLink },
  });

  // A new owner email means a new person who needs their own login. The
  // same email as before changes nothing (no repeat email on every save).
  if (email && before.contact?.email !== email) {
    await linkAffiliateLogin({ organizationId: organization.id, affiliateId, email, name, brandId: before.sourceBrandId });
    sendLoginDetailsInBackground(organization.id, affiliateId);
  }
  revalidatePath("/affiliates");
  revalidatePath(`/affiliates/${affiliateId}`);
}

export async function updateAffiliateProgram(affiliateId: string, formData: FormData) {
  const { organization } = await requireOrg();
  const ratePercent = Number(formData.get("ratePercent"));
  const customerDiscountPercent = Number(formData.get("customerDiscountPercent"));
  const couponCode = normalizeAffiliateCode(String(formData.get("couponCode") ?? ""));
  const status = String(formData.get("status") ?? "APPROVED");

  if (!Number.isFinite(ratePercent) || ratePercent < 0 || ratePercent > 40) throw new Error("Rate must be between 0% and 40%");
  if (!Number.isInteger(customerDiscountPercent) || customerDiscountPercent < 0 || customerDiscountPercent > Math.min(30, Math.floor(ratePercent))) {
    throw new Error("Customer discount must be a whole number no greater than the partner rate or 30%");
  }
  if (!AFFILIATE_CODE_RE.test(couponCode)) throw new Error("Use 4-24 letters, numbers, hyphens, or underscores for the code");
  if (!["PENDING", "APPROVED", "REJECTED"].includes(status)) throw new Error("Invalid status");

  const [affiliateCollision, couponCollision] = await Promise.all([
    prisma.affiliate.findFirst({ where: { organizationId: organization.id, couponCode, id: { not: affiliateId } }, select: { id: true } }),
    prisma.coupon.findFirst({ where: { organizationId: organization.id, code: couponCode }, select: { id: true } }),
  ]);
  if (affiliateCollision || couponCollision) throw new Error("That code is already in use");

  await prisma.affiliate.update({
    where: { id: affiliateId, organizationId: organization.id },
    data: { ratePercent, customerDiscountPercent, couponCode, status: status as "PENDING" | "APPROVED" | "REJECTED" },
  });
  revalidatePath("/affiliates");
  revalidatePath(`/affiliates/${affiliateId}`);
}

export async function approveAffiliate(affiliateId: string) {
  const { organization } = await requireOrg();
  const affiliate = await prisma.affiliate.update({
    where: { id: affiliateId, organizationId: organization.id },
    data: { status: "APPROVED" },
  });
  sendAffiliateWelcome(affiliate).catch((err) => console.error("Affiliate approval email failed", err));
  revalidatePath("/affiliates");
  revalidatePath(`/affiliates/${affiliateId}`);
}

export async function rejectAffiliate(affiliateId: string) {
  const { organization } = await requireOrg();
  const affiliate = await prisma.affiliate.update({
    where: { id: affiliateId, organizationId: organization.id },
    data: { status: "REJECTED" },
  });
  if (affiliate.email) {
    sendTemplate(organization.id, "affiliate_rejected", affiliate.email, { affiliateName: affiliate.name }).catch((err) =>
      console.error("Affiliate rejection email failed", err)
    );
  }
  revalidatePath("/affiliates");
  revalidatePath(`/affiliates/${affiliateId}`);
}

export async function markPayoutPaid(payoutRequestId: string) {
  const { organization } = await requireOrg();
  const payout = await prisma.affiliatePayoutRequest.findFirst({
    where: { id: payoutRequestId, affiliate: { organizationId: organization.id } },
    include: { affiliate: true },
  });
  if (!payout) throw new Error("Not found");

  await prisma.affiliatePayoutRequest.update({
    where: { id: payoutRequestId },
    data: { status: "PAID", paidAt: new Date() },
  });

  if (payout.affiliate.email) {
    sendTemplate(organization.id, "affiliate_payout_paid", payout.affiliate.email, {
      affiliateName: payout.affiliate.name,
      amountFormatted: `$${(payout.amountCents / 100).toFixed(2)}`,
    }).catch((err) => console.error("Affiliate payout email failed", err));
  }

  revalidatePath("/affiliates");
}

export async function rejectPayout(payoutRequestId: string) {
  const { organization } = await requireOrg();
  const payout = await prisma.affiliatePayoutRequest.findFirst({
    where: { id: payoutRequestId, affiliate: { organizationId: organization.id } },
  });
  if (!payout) throw new Error("Not found");
  await prisma.affiliatePayoutRequest.update({ where: { id: payoutRequestId }, data: { status: "REJECTED" } });
  revalidatePath("/affiliates");
}
