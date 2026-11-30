import { requireOrg } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getActiveBrand } from "@/lib/active-brand";
import { brandCurrency, type StoreCurrency } from "@/lib/store-currency";
import { resolveRange, type Scope } from "@/lib/analytics/reports";

// Shared by every Analytics page: which store(s) are in view (sidebar store
// switcher, limited to the brands this user may see), the date range, and
// the currency money is shown in (store's own; USD for All stores).
export async function loadAnalyticsScope(range: string | undefined) {
  const { organization, allowedBrandIds } = await requireOrg();
  const activeBrand = await getActiveBrand(organization.id);
  const allBrands = await prisma.brand.findMany({
    where: { organizationId: organization.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, slug: true, domain: true },
  });
  const brands = allowedBrandIds ? allBrands.filter((b) => allowedBrandIds.includes(b.id)) : allBrands;
  const scopedBrand = activeBrand && brands.some((b) => b.id === activeBrand.id) ? activeBrand : null;
  const currencyByBrand = new Map<string, StoreCurrency>(allBrands.map((b) => [b.id, brandCurrency(b)]));
  const display: StoreCurrency = scopedBrand ? (currencyByBrand.get(scopedBrand.id) ?? "USD") : "USD";
  const brandIds = scopedBrand ? [scopedBrand.id] : allowedBrandIds;
  const r = resolveRange(range);
  const scope: Scope = { organizationId: organization.id, brandIds, start: r.start, end: r.end, display, currencyByBrand };
  return { scope, range: r, storeLabel: scopedBrand ? scopedBrand.name : "All stores", organization };
}
