"use server";

import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { createId } from "@/lib/id";
import { sendEmail } from "@/lib/email";
import { revalidatePath } from "next/cache";

export async function addColdCaller(formData: FormData) {
  const { organization } = await requireAdmin();

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const name = String(formData.get("name") ?? "").trim();
  const brandId = String(formData.get("brandId") ?? "").trim();
  const phoneNumber = String(formData.get("phoneNumber") ?? "").trim() || null;
  const maxDiscount = parseInt(String(formData.get("maxDiscountPercent") ?? "20"), 10);

  if (!email) throw new Error("Email is required");
  if (!brandId) throw new Error("Site is required");

  const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId: organization.id } });
  if (!brand) throw new Error("Brand not found");

  const password = createId().slice(0, 8) + createId().slice(-8).toUpperCase();
  const passwordHash = await bcrypt.hash(password, 10);

  const user = await prisma.user.upsert({
    where: { email },
    update: {},
    create: { email, name: name || null, passwordHash },
  });

  const existing = await prisma.membership.findUnique({
    where: { userId_organizationId: { userId: user.id, organizationId: organization.id } },
  });
  if (existing) {
    // If already a member, just ensure ColdCaller row exists
    const existingCaller = await prisma.coldCaller.findUnique({ where: { userId: user.id } });
    if (existingCaller) throw new Error("This user is already a cold caller");
    await prisma.coldCaller.create({
      data: { organizationId: organization.id, userId: user.id, brandId, phoneNumber, maxDiscountPercent: maxDiscount },
    });
    revalidatePath("/cold-callers");
    return { email, password: null, delivered: false, note: "Existing member upgraded to cold caller." };
  }

  const membership = await prisma.membership.create({
    data: { userId: user.id, organizationId: organization.id, role: "COLD_CALLER" },
  });

  await prisma.membershipBrandAccess.create({
    data: { membershipId: membership.id, brandId },
  });

  await prisma.coldCaller.create({
    data: { organizationId: organization.id, userId: user.id, brandId, phoneNumber, maxDiscountPercent: maxDiscount },
  });

  const delivered = await sendEmail(
    email,
    `You've been added as a Cold Caller — ${organization.name}`,
    `<p>Hi ${name || "there"},</p><p>You've been added to <strong>${organization.name}</strong> as a Cold Caller.</p><p>Sign in at the CRM with:<br/>Email: <strong>${email}</strong><br/>Password: <strong>${password}</strong></p><p>You'll be taken straight to the calling interface when you log in.</p>`
  ).catch(() => false);

  if (delivered) await prisma.user.update({ where: { id: user.id }, data: { credentialInviteSentAt: new Date() } });

  revalidatePath("/cold-callers");
  return { email, password, delivered };
}

export async function updateColdCaller(callerId: string, patch: {
  phoneNumber?: string | null;
  maxDiscountPercent?: number;
  brandId?: string;
  active?: boolean;
}) {
  const { organization } = await requireAdmin();

  const caller = await prisma.coldCaller.findUniqueOrThrow({ where: { id: callerId } });
  if (caller.organizationId !== organization.id) throw new Error("Not found");

  if (patch.brandId) {
    const brand = await prisma.brand.findFirst({ where: { id: patch.brandId, organizationId: organization.id } });
    if (!brand) throw new Error("Brand not found");
  }

  await prisma.coldCaller.update({
    where: { id: callerId },
    data: {
      ...(patch.phoneNumber !== undefined ? { phoneNumber: patch.phoneNumber } : {}),
      ...(patch.maxDiscountPercent !== undefined ? { maxDiscountPercent: patch.maxDiscountPercent } : {}),
      ...(patch.brandId ? { brandId: patch.brandId } : {}),
      ...(patch.active !== undefined ? { active: patch.active } : {}),
    },
  });

  revalidatePath("/cold-callers");
  return { ok: true };
}

export async function resendCallerInvite(callerId: string) {
  const { organization } = await requireAdmin();

  const caller = await prisma.coldCaller.findUniqueOrThrow({
    where: { id: callerId },
    include: { user: { select: { email: true, name: true } } },
  });
  if (caller.organizationId !== organization.id) throw new Error("Not found");

  const password = createId().slice(0, 8) + createId().slice(-8).toUpperCase();
  const passwordHash = await bcrypt.hash(password, 10);
  await prisma.user.update({
    where: { id: caller.userId },
    data: { passwordHash, credentialInviteSentAt: new Date() },
  });

  const delivered = await sendEmail(
    caller.user.email,
    `Your Cold Caller login — ${organization.name}`,
    `<p>Hi ${caller.user.name || "there"},</p><p>Your new login for <strong>${organization.name}</strong> CRM:<br/>Email: <strong>${caller.user.email}</strong><br/>Password: <strong>${password}</strong></p>`
  ).catch(() => false);

  revalidatePath("/cold-callers");
  return { password, delivered };
}

export async function updatePaymentInstructions(brandId: string, instructions: string) {
  const { organization } = await requireAdmin();

  const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId: organization.id } });
  if (!brand) throw new Error("Brand not found");

  await prisma.brand.update({ where: { id: brandId }, data: { posPaymentInstructions: instructions || null } });
  revalidatePath("/cold-callers");
  return { ok: true };
}

export async function getCallerStats(organizationId: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const [callsToday, ordersToday] = await Promise.all([
    prisma.callLog.groupBy({
      by: ["userId"],
      where: { organizationId, createdAt: { gte: today } },
      _count: { _all: true },
    }),
    prisma.order.groupBy({
      by: ["posCreatedById"],
      where: { organizationId, createdAt: { gte: today }, status: { in: ["ON_HOLD", "PROCESSING", "COMPLETED"] } },
      _count: { _all: true },
      _sum: { grossCents: true },
    }),
  ]);

  return { callsToday, ordersToday };
}
