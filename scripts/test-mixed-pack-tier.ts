// npx tsx scripts/test-mixed-pack-tier.ts — EVLV UK/AU mixed vials share one 3/5/10 tier.
import assert from "node:assert/strict";
import { getRetailUnitPriceCents, sharesQuantityTier, tierQuantityFor } from "../src/lib/quantity-pricing";

assert.equal(sharesQuantityTier({ slug: "evlv-au", domain: "evlvpeptides.com.au" }), true);
assert.equal(sharesQuantityTier({ slug: "whatever", domain: "www.evlvpeptides.co.uk" }), true);
assert.equal(sharesQuantityTier({ slug: "evlv", domain: "evlvpeptides.com" }), false);
assert.equal(sharesQuantityTier(null), false);

// AU: 2 x BPC-157 10mg (A$199) + 1 x BPC-157 5mg (A$108) = 3 vials -> 3% off every vial.
const items = [{ slug: "bpc-157-10mg", quantity: 2 }, { slug: "bpc-157-5mg", quantity: 1 }];
const shared = tierQuantityFor(items, true);
assert.equal(getRetailUnitPriceCents(19900, 2, null, shared(2)), 19303);
assert.equal(getRetailUnitPriceCents(10800, 1, null, shared(1)), 10476);
// Per-line (US and anything else): no tier for 2 + 1.
const perLine = tierQuantityFor(items, false);
assert.equal(getRetailUnitPriceCents(19900, 2, null, perLine(2)), 19900);
// 10 mixed vials -> 10%.
const ten = tierQuantityFor([{ quantity: 6 }, { quantity: 4 }], true);
assert.equal(getRetailUnitPriceCents(10800, 4, null, ten(4)), 9720);
// A fixed 10-pack case price still wins for a 10-multiple line.
assert.equal(getRetailUnitPriceCents(19900, 10, 150000, 13), 15000);
process.env.QUANTITY_SHARED_TIER_DISABLED = "1";
assert.equal(sharesQuantityTier({ slug: "evlv-au" }), false);
console.log("mixed pack tier: ok");
