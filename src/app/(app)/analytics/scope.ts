import { requireOrg } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getActiveBrand } from "@/lib/active-brand";
import { brandCurrency, type StoreCurrency } from "@/lib/store-currency";
import { FILTER_KEYS, parseFilters, resolveRange, type Filters, type Scope } from "@/lib/analytics/reports";

export type SP = Record<string, string | undefined>;

// Shared by every Analytics page: which store(s) are in view (sidebar store
// switcher, limited to the brands this user may see), the date range, the
// active filters, and the currency money is shown in (store's own; USD for
// All stores).
export async function loadAnalyticsScope(sp: SP) {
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
  const range = resolveRange(sp);
  const filters = parseFilters(sp);
  const scope: Scope = { organizationId: organization.id, brandIds, start: range.start, end: range.end, display, currencyByBrand, filters };
  return { scope, range, filters, storeLabel: scopedBrand ? scopedBrand.name : "All stores", scopedBrand, brands, organization, q: new Q(sp) };
}

/** Query-string state shared across Analytics links: range + filters (+ page-specific extras). */
export class Q {
  constructor(private sp: SP) {}
  /** Range and filter params only. */
  base(): SP {
    const out: SP = {};
    for (const k of ["range", "from", "to"]) if (this.sp[k]) out[k] = this.sp[k];
    for (const k of Object.keys(FILTER_KEYS)) if (this.sp[`f_${k}`]) out[`f_${k}`] = this.sp[`f_${k}`];
    return out;
  }
  href(path: string, patch: SP = {}, keepExtras = false): string {
    const merged: SP = { ...(keepExtras ? this.sp : this.base()), ...patch };
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `${path}?${s}` : path;
  }
  withFilter(path: string, key: keyof typeof FILTER_KEYS, value: string, keepExtras = true): string {
    return this.href(path, { [`f_${key}`]: value }, keepExtras);
  }
  get(k: string) {
    return this.sp[k];
  }
}

export type { Filters };
