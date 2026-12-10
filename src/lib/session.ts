import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAdminIpAllowed } from "@/lib/geo";
import { DROPSHIP_ENABLED } from "@/lib/features";

// Every dashboard page calls this first. Centralizing it here means the
// day multi-org switching or invitations land, only this file changes.
export async function requireOrg() {
  // Geo-lock: admin dashboard is Serbia-only.
  if (!isAdminIpAllowed()) {
    redirect("/login?blocked=1");
  }

  const session = await getServerSession(authOptions);
  const organizationId = (session?.user as any)?.organizationId as string | undefined;
  const role = (session?.user as any)?.role as string | undefined;
  const userId = (session?.user as any)?.id as string | undefined;
  const totpEnabled = (session?.user as any)?.totpEnabled as boolean | undefined;

  if (!session || !organizationId) {
    redirect("/login");
  }

  // Suppliers have their own restricted area.
  if (role === "DROPSHIP_AGENT") {
    redirect(DROPSHIP_ENABLED ? "/dropship" : "/blocked");
  }

  // Cold callers only ever see the POS. This also covers every server
  // action, since they all start with requireOrg()/requireAdmin().
  if (role === "COLD_CALLER") {
    redirect("/pos");
  }

  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
  });

  if (!organization) {
    redirect("/login");
  }

  // 2FA enforcement: until 2FA is set up, send the user to the security
  // page. That page lives in the (setup) route group, outside the (app)
  // layout that calls this, so it can never redirect to itself.
  if (!totpEnabled) {
    redirect("/settings/security?setup=required");
  }

  // Brand-scoped access: OWNER always sees all. Other roles see only the
  // brands explicitly granted via MembershipBrandAccess, or all brands if
  // no rows exist for their membership (backwards-compatible default for
  // existing admins who predate this feature).
  let allowedBrandIds: string[] | null = null;
  if (role !== "OWNER" && userId) {
    const membership = await prisma.membership.findUnique({
      where: { userId_organizationId: { userId, organizationId } },
      include: { brandAccess: { select: { brandId: true } } },
    });
    if (membership && membership.brandAccess.length > 0) {
      allowedBrandIds = membership.brandAccess.map((a) => a.brandId);
    }
  }

  return { session, organization: organization!, allowedBrandIds };
}

// Lighter gate used only by pages that must be accessible during 2FA setup
// (e.g. /settings/security). Still requires a valid session and geo check,
// but does NOT enforce 2FA enrollment.
export async function requireSession() {
  if (!isAdminIpAllowed()) {
    redirect("/login?blocked=1");
  }

  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role as string | undefined;

  if (!session) {
    redirect("/login");
  }

  if (role === "DROPSHIP_AGENT") {
    redirect(DROPSHIP_ENABLED ? "/dropship" : "/blocked");
  }

  if (role === "COLD_CALLER") {
    redirect("/pos");
  }

  return { session };
}

export async function requireAdmin() {
  const context = await requireOrg();
  const role = (context.session.user as any)?.role as string | undefined;
  if (role !== "OWNER" && role !== "ADMIN") redirect("/dashboard");
  return context;
}

export async function requireSupplier() {
  if (!DROPSHIP_ENABLED) redirect("/blocked");

  if (!isAdminIpAllowed()) {
    redirect("/login?blocked=1");
  }

  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role as string | undefined;
  const userId = (session?.user as any)?.id as string | undefined;

  if (!session || !userId || role !== "DROPSHIP_AGENT") {
    redirect("/login");
  }

  const membership = await prisma.membership.findFirst({
    where: { userId, role: "DROPSHIP_AGENT" },
    include: { supplier: true, organization: true },
  });

  if (!membership?.supplier) {
    redirect("/login");
  }

  return { session, supplier: membership!.supplier!, organization: membership!.organization };
}

export type PosContext = {
  userId: string;
  userName: string;
  role: "OWNER" | "ADMIN" | "COLD_CALLER";
  isManager: boolean;
  organization: { id: string; name: string };
  // The caller's own record; null for owners/admins using the POS.
  caller: { id: string; brandId: string; phoneNumber: string | null; maxDiscountPercent: number | null } | null;
};

// Gate for the Cold Caller POS (/pos and its server actions). Cold callers
// get in with their ColdCaller row (no Serbia geo-lock and no forced 2FA:
// they can see only products, their own orders and their own calls).
// Owners and admins get in through the full requireOrg() checks.
// Everyone else is sent back to the dashboard.
export async function requirePos(): Promise<PosContext> {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role as string | undefined;
  const userId = (session?.user as any)?.id as string | undefined;
  const organizationId = (session?.user as any)?.organizationId as string | undefined;

  if (!session || !userId || !organizationId) redirect("/login");

  if (role === "COLD_CALLER") {
    const caller = await prisma.coldCaller.findUnique({
      where: { userId: userId! },
      include: { organization: { select: { id: true, name: true } }, user: { select: { name: true, email: true } } },
    });
    if (!caller || !caller.active || caller.organizationId !== organizationId) redirect("/blocked");
    return {
      userId: userId!,
      userName: caller!.user.name || caller!.user.email,
      role: "COLD_CALLER",
      isManager: false,
      organization: caller!.organization,
      caller: { id: caller!.id, brandId: caller!.brandId, phoneNumber: caller!.phoneNumber, maxDiscountPercent: caller!.maxDiscountPercent },
    };
  }

  const { organization } = await requireOrg();
  if (role !== "OWNER" && role !== "ADMIN") redirect("/dashboard");
  return {
    userId: userId!,
    userName: (session!.user as any)?.name || (session!.user as any)?.email || "Admin",
    role: role as "OWNER" | "ADMIN",
    isManager: true,
    organization: { id: organization.id, name: organization.name },
    caller: null,
  };
}
