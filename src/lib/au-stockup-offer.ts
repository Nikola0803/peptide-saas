// EVLV Australia standing offer (Nikola, Dec 3 2026), matching what the AU
// supplier offers on its own store:
//   - Buy 2 vials, get 1 free: out of N eligible single vials the floor(N/3)
//     cheapest are free (same rule as the US "b2g1" mode, halloween-bogo-promotion.ts).
//     Kits/10 Packs and wholesale are excluded; no coupons stack on top.
//   - Free welcome kit: one 10 ml bacteriostatic water free on every AU order
//     with another paid product (free-bac-gift.ts).
// Open-ended: runs from AU_STOCKUP_STARTS_AT until switched off.
// Kill switch: AU_STOCKUP_DISABLED=1 (B2G1 + welcome kit both off).
// Must match evlv-site src/lib/au-stockup-offer.ts.

export const AU_STOCKUP_STARTS_AT = new Date("2026-12-03T00:00:00.000Z");

type OfferBrand = { slug?: string | null; domain?: string | null } | null | undefined;

export function isEvlvAuBrand(brand: OfferBrand): boolean {
  if (!brand) return false;
  const slug = brand.slug?.toLowerCase() ?? "";
  const domain = brand.domain?.toLowerCase().replace(/^www\./, "") ?? "";
  return slug === "evlv-au" || domain === "evlvpeptides.com.au";
}

export function auStockupOfferLive(brand: OfferBrand, now = Date.now()): boolean {
  if (process.env.AU_STOCKUP_DISABLED === "1") return false;
  return isEvlvAuBrand(brand) && now >= AU_STOCKUP_STARTS_AT.getTime();
}
