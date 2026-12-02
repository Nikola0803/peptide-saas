// EVLV US 10 Pack discount (Dec 2 2026, Nikola: "make 10 packs start with
// 10% or 15% off").
//
// On the US store a retail 10 Pack (a cart line of 10, 20, 30... vials of one
// product) costs its 10-pack price minus this percent, and any other line of
// 10+ vials gets the same percent instead of the old 10% quantity tier, so
// buying 10 is always the best per-vial price (3+ = 3%, 5+ = 7%, 10+ = 15%).
// 15% was chosen because every US product keeps 73%+ margin on a 10 Pack after
// card fees (retail vial = 5x cost on the Nov 25 Warrior list).
//
// Other stores (AU, UK, ...) are unchanged. EVLV_TEN_PACK_PERCENT overrides
// the percent (0 turns it off) without a code change.

import { isEvlvUsDomain } from "@/lib/halloween-bogo-promotion";

export const EVLV_US_TEN_PACK_PERCENT = 15;

export function tenPackPercentForBrand(
  brand: { slug?: string | null; domain?: string | null } | null | undefined,
): number {
  if (!brand) return 0;
  const isUs = brand.slug?.toLowerCase() === "evlv" || isEvlvUsDomain(brand.domain);
  if (!isUs) return 0;
  const raw = process.env.EVLV_TEN_PACK_PERCENT;
  if (raw != null && raw.trim() !== "") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0 && n < 50) return n;
  }
  return EVLV_US_TEN_PACK_PERCENT;
}
