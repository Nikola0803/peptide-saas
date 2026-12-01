export function getQuantityDiscountPercent(quantity: number): number {
  if (quantity >= 10) return 10;
  if (quantity >= 5) return 7;
  if (quantity >= 3) return 3;
  return 0;
}

export function getQuantityUnitPriceCents(retailPriceCents: number, quantity: number): number {
  const savePercent = getQuantityDiscountPercent(quantity);
  return Math.round((retailPriceCents * (100 - savePercent)) / 100);
}

/**
 * @param quantity     vials on this line (decides the fixed 10-pack case price)
 * @param tierQuantity vials that set the 3/5/10 discount tier; defaults to this
 *                     line alone. EVLV UK/AU pass the whole order's vial count
 *                     (see sharesQuantityTier).
 */
export function getRetailUnitPriceCents(
  retailPriceCents: number,
  quantity: number,
  retailCasePriceCents?: number | null,
  tierQuantity: number = quantity,
): number {
  if (retailCasePriceCents != null && quantity >= 10 && quantity % 10 === 0) {
    if (retailCasePriceCents % 10 !== 0) {
      throw new Error("Retail 10-pack total must divide evenly into ten unit prices");
    }
    return retailCasePriceCents / 10;
  }
  return getQuantityUnitPriceCents(retailPriceCents, tierQuantity);
}

/**
 * EVLV UK and EVLV Australia: "mix & match" packs. Every retail vial in the
 * order counts toward one 3/5/10 discount tier, across strengths and products
 * (2 BPC-157 + 1 TB-500 = 3 vials = 3% off all three). Other stores keep the
 * per-line tier. Kill switch: QUANTITY_SHARED_TIER_DISABLED=1.
 * Must match the storefront's src/lib/mix-pricing.ts (evlv repo).
 */
export function sharesQuantityTier(brand: { slug?: string | null; domain?: string | null } | null | undefined): boolean {
  if (!brand || process.env.QUANTITY_SHARED_TIER_DISABLED === "1") return false;
  const slug = brand.slug?.toLowerCase() ?? "";
  const domain = brand.domain?.toLowerCase().replace(/^www\./, "") ?? "";
  return slug === "evlv-au" || slug === "evlv-uk" || slug === "evlv-gb"
    || domain === "evlvpeptides.com.au" || domain === "evlvpeptides.co.uk";
}

/** Vials that set the tier for each line: the whole order's count when shared, else the line's own. */
export function tierQuantityFor(items: Array<{ quantity: number }>, shared: boolean): (lineQuantity: number) => number {
  const total = items.reduce((sum, item) => sum + Math.max(1, Math.floor(item.quantity)), 0);
  return (lineQuantity) => (shared ? total : lineQuantity);
}
