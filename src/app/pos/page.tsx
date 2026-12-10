import { requirePos } from "@/lib/session";
import { posCatalog, posStaff, currencyOf } from "@/lib/pos";
import { prisma } from "@/lib/prisma";
import { PosApp } from "./pos-app";

export default async function PosPage() {
  const ctx = await requirePos();

  // Callers are locked to their own brand; managers can pick, default to first brand.
  let brandId = ctx.caller?.brandId ?? null;
  let brands: { id: string; name: string; slug: string }[] = [];

  if (!ctx.caller) {
    brands = await prisma.brand.findMany({
      where: { organizationId: ctx.organization.id },
      select: { id: true, name: true, slug: true },
      orderBy: { name: "asc" },
    });
    if (!brandId && brands.length > 0) brandId = brands[0].id;
  }

  if (!brandId) {
    return <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center">No brand configured.</div>;
  }

  const brand = await prisma.brand.findUniqueOrThrow({
    where: { id: brandId },
    select: { id: true, slug: true, name: true, domain: true },
  });

  const [catalog, staff] = await Promise.all([
    posCatalog(ctx.organization.id, brandId),
    posStaff(ctx.organization.id),
  ]);

  const currency = currencyOf(brand);

  return (
    <PosApp
      ctx={{
        userId: ctx.userId,
        userName: ctx.userName,
        role: ctx.role,
        isManager: ctx.isManager,
        organizationId: ctx.organization.id,
        caller: ctx.caller,
      }}
      initialBrandId={brandId}
      brands={brands}
      catalog={catalog}
      staff={staff}
      currency={currency}
    />
  );
}
