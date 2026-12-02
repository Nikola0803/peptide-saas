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

export function getRetailUnitPriceCents(
  retailPriceCents: number,
  quantity: number,
  retailCasePriceCents?: number | null,
): number {
  if (retailCasePriceCents != null && quantity >= 10 && quantity % 10 === 0) {
    if (retailCasePriceCents % 10 !== 0) {
      throw new Error("Retail 10-pack total must divide evenly into ten unit prices");
    }
    return retailCasePriceCents / 10;
  }
  return getQuantityUnitPriceCents(retailPriceCents, quantity);
}

/**
 * Unit price while a Deal of the Day (Christmas drop) is live on the line.
 * The 10-pack case price is a fixed total that ignores the deal, so on a
 * drop day a 10-pack could cost more per vial than single drop vials. Take
 * whichever is cheaper: the normal case/ladder price on the deal price, or
 * the plain quantity ladder on the deal price.
 */
export function getDealRetailUnitPriceCents(
  dealPriceCents: number,
  quantity: number,
  retailCasePriceCents?: number | null,
): number {
  return Math.min(
    getRetailUnitPriceCents(dealPriceCents, quantity, retailCasePriceCents),
    getQuantityUnitPriceCents(dealPriceCents, quantity),
  );
}
