export function getQuantityDiscountPercent(quantity: number, tenPackPercent = 0): number {
  if (quantity >= 10) return Math.max(10, tenPackPercent);
  if (quantity >= 5) return 7;
  if (quantity >= 3) return 3;
  return 0;
}

export function getQuantityUnitPriceCents(retailPriceCents: number, quantity: number, tenPackPercent = 0): number {
  const savePercent = getQuantityDiscountPercent(quantity, tenPackPercent);
  return Math.round((retailPriceCents * (100 - savePercent)) / 100);
}

/**
 * Per-vial price of one retail cart line.
 *
 * A line of 10, 20, 30... vials with a retail 10-pack price is a 10 Pack:
 * it costs the 10-pack price, minus `tenPackPercent` (EVLV US, see
 * ten-pack-discount.ts) rounded down to a whole cent per vial. Any other line
 * takes the quantity tier.
 */
export function getRetailUnitPriceCents(
  retailPriceCents: number,
  quantity: number,
  retailCasePriceCents?: number | null,
  tenPackPercent = 0,
): number {
  if (retailCasePriceCents != null && quantity >= 10 && quantity % 10 === 0) {
    if (retailCasePriceCents % 10 !== 0) {
      throw new Error("Retail 10-pack total must divide evenly into ten unit prices");
    }
    const caseUnitCents = retailCasePriceCents / 10;
    if (tenPackPercent <= 0) return caseUnitCents;
    return Math.floor((caseUnitCents * (100 - tenPackPercent)) / 100);
  }
  return getQuantityUnitPriceCents(retailPriceCents, quantity, tenPackPercent);
}
