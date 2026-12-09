// EVLV Australia standing offer (Nikola, Dec 3 2026), matching what the AU
// supplier offers on its own store:
//   - Buy 2 vials, get 1 free: out of N eligible single vials the floor(N/3)
//     cheapest are free (same rule as the US "b2g1" mode, halloween-bogo-promotion.ts).
//     Kits/10 Packs and wholesale are excluded; no coupons stack on top.
//   - Free welcome kit: one 10 ml bacteriostatic water free on every AU order
//     with another paid product (free-bac-gift.ts).
// Open-ended: runs from AU_STOCKUP_STARTS_AT until switched off.
// Kill switch: AU_STOCKUP_DISABLED=1 (B2G1 + welcome kit both off).
// Dec 9 2026: OFF by default. AU prices now match Peptides Express, which is
// close to our cost, so a free third vial (and a free BAC water) would sell at
// a loss. AU_STOCKUP_ENABLED=1 turns it back on (set the site's
// NEXT_PUBLIC_AU_STOCKUP_ENABLED=1 too).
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
  if (process.env.AU_STOCKUP_ENABLED !== "1") return false;
  return isEvlvAuBrand(brand) && now >= AU_STOCKUP_STARTS_AT.getTime();
}

// AU Christmas drops (Dec 4-16 2026): a vial at its Deal of the Day price is
// its own deal and is left out of Buy 2 Get 1, so a 25%-off drop vial is never
// also the free one. AU_DROPS_STACK_B2G1=1 lets them stack instead.
export function auDropSkipsMultiBuy(brand: OfferBrand): boolean {
  return isEvlvAuBrand(brand) && process.env.AU_DROPS_STACK_B2G1 !== "1";
}
