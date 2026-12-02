import { isEvlvUsDomain } from "@/lib/halloween-bogo-promotion";

// Dec 2 2026 (Nikola): on the EVLV US site a 10 Pack (any line of 10+
// vials of one product) is 15% off the single-vial price, so it is always
// the best per-vial deal (3+ = 3%, 5+ = 7%, 10+ = 15%). Before, a US 10 Pack
// was exactly 10 x vial while 5-9 single vials already got 7% off.
// Every other brand keeps 10% at 10+ and its 10-pack case price as is.
// Must match evlv-site src/lib/quantity-pricing.ts (US_TEN_PACK_PERCENT).
// Override without a deploy of code: EVLV_US_TEN_PACK_PERCENT=10 (0 turns it off).
export const EVLV_US_TEN_PACK_PERCENT = 15;

export function tenPackPercentForBrand(brand: { domain?: string | null } | null | undefined): number | undefined {
  if (!isEvlvUsDomain(brand?.domain)) return undefined;
  const raw = process.env.EVLV_US_TEN_PACK_PERCENT;
  if (raw != null && raw.trim() !== "") {
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0 && value < 50) return value;
  }
  return EVLV_US_TEN_PACK_PERCENT;
}

export function getQuantityDiscountPercent(quantity: number, tenPackPercent?: number): number {
  if (quantity >= 10) return tenPackPercent ?? 10;
  if (quantity >= 5) return 7;
  if (quantity >= 3) return 3;
  return 0;
}

export function getQuantityUnitPriceCents(retailPriceCents: number, quantity: number, tenPackPercent?: number): number {
  const savePercent = getQuantityDiscountPercent(quantity, tenPackPercent);
  return Math.round((retailPriceCents * (100 - savePercent)) / 100);
}

/**
 * Per-vial price for a retail line. `tenPackPercent` is set only for brands
 * whose 10 Pack carries a real discount (EVLV US, see tenPackPercentForBrand):
 * then every 10+ line is that percent off the single-vial price, with whole
 * 10-packs taking it off the 10-pack price / 10 when that is lower.
 */
export function getRetailUnitPriceCents(
  retailPriceCents: number,
  quantity: number,
  retailCasePriceCents?: number | null,
  tenPackPercent?: number,
): number {
  if (retailCasePriceCents != null && quantity >= 10 && quantity % 10 === 0) {
    if (retailCasePriceCents % 10 !== 0) {
      throw new Error("Retail 10-pack total must divide evenly into ten unit prices");
    }
    const caseUnitCents = retailCasePriceCents / 10;
    if (tenPackPercent != null) {
      return Math.round((Math.min(caseUnitCents, retailPriceCents) * (100 - tenPackPercent)) / 100);
    }
    return caseUnitCents;
  }
  return getQuantityUnitPriceCents(retailPriceCents, quantity, tenPackPercent);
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
  tenPackPercent?: number,
): number {
  return Math.min(
    getRetailUnitPriceCents(dealPriceCents, quantity, retailCasePriceCents, tenPackPercent),
    getQuantityUnitPriceCents(dealPriceCents, quantity, tenPackPercent),
  );
}
