// EVLV US 10 Pack: 15% off the full-retail 10-pack price; other stores unchanged.
// Run: npx tsx scripts/test-ten-pack.ts
import assert from "node:assert/strict";
import { getRetailUnitPriceCents } from "../src/lib/quantity-pricing";
import { tenPackPercentForBrand } from "../src/lib/ten-pack-discount";

const us = tenPackPercentForBrand({ slug: "evlv", domain: "evlvpeptides.com" });
assert.equal(us, 15);
assert.equal(tenPackPercentForBrand({ slug: "evlv-au", domain: "evlvpeptides.com.au" }), 0);
assert.equal(tenPackPercentForBrand({ slug: "other", domain: "www.evlvpeptides.com" }), 15);

// BPC-157 10mg: $30 vial, $300 kit -> $25.50/vial, $255 pack.
assert.equal(getRetailUnitPriceCents(3000, 10, 30000, us) * 10, 25500);
assert.equal(getRetailUnitPriceCents(3000, 20, 30000, us) * 20, 51000);
// BAC water $99.90 kit -> $8.49/vial (rounded down), $84.90.
assert.equal(getRetailUnitPriceCents(999, 10, 9990, us), 849);
// 5-Amino 50mg $379.50 kit -> 3795 * 0.85 = 3225.75 -> 3225.
assert.equal(getRetailUnitPriceCents(3795, 10, 37950, us), 3225);
// Singles keep 3% / 7%; 11 vials on one line get 15% too.
assert.equal(getRetailUnitPriceCents(3000, 3, 30000, us), 2910);
assert.equal(getRetailUnitPriceCents(3000, 5, 30000, us), 2790);
assert.equal(getRetailUnitPriceCents(3000, 9, 30000, us), 2790);
assert.equal(getRetailUnitPriceCents(3000, 11, 30000, us), 2550);
// 10 Pack per vial always beats 5-9 singles.
assert.ok(getRetailUnitPriceCents(3000, 10, 30000, us) < getRetailUnitPriceCents(3000, 9, 30000, us));
// Other stores: unchanged (kit at full case price, 10% on 11+).
assert.equal(getRetailUnitPriceCents(3000, 10, 30000, 0), 3000);
assert.equal(getRetailUnitPriceCents(3000, 11, 30000, 0), 2700);
// Kill switch.
process.env.EVLV_TEN_PACK_PERCENT = "0";
assert.equal(tenPackPercentForBrand({ slug: "evlv" }), 0);
delete process.env.EVLV_TEN_PACK_PERCENT;
console.log("ten-pack tests passed");
