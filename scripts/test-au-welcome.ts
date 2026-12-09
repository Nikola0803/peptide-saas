// EVLV Australia welcome offer: extra 10% off the first order keeps its full
// value at the new AU prices (src/lib/au-welcome-offer.ts).
// Run: npx tsx scripts/test-au-welcome.ts
import assert from "node:assert/strict";
import type { Coupon } from "@prisma/client";
import { evaluateCoupons } from "../src/lib/coupon-engine";
import { couponMarginFloorPercent } from "../src/lib/au-welcome-offer";

const au = { slug: "evlv-au", domain: "evlvpeptides.com.au" };
const us = { slug: "evlv", domain: "evlvpeptides.com" };
const welcome = { id: "c1", code: "WELCOME10-AB12CD34", type: "PERCENT", percentOff: 10, amountOffCents: null } as unknown as Coupon;

// KLOW 80mg at A$179.99, cost A$139.65: the normal cost+30% floor allows 0.
const klow = [{ productId: "klow", quantity: 1, unitPriceCents: 17999, cogsCents: 13965 }];
assert.equal(evaluateCoupons([welcome], klow, 30).discountCents, 0);
console.log("ok - old floor: KLOW gets no welcome discount");

const auFloor = couponMarginFloorPercent(au, [welcome.code], 30);
assert.equal(auFloor, 10);
const r = evaluateCoupons([welcome], klow, auFloor);
assert.equal(r.discountCents, 1800);
assert.ok(17999 - r.discountCents > 13965, "still above cost");
console.log("ok - AU welcome: KLOW gets the full 10% (A$18.00), still above cost");

// BPC-157 10mg A$99.99 / cost A$69.65
const bpc = [{ productId: "bpc", quantity: 1, unitPriceCents: 9999, cogsCents: 6965 }];
assert.equal(evaluateCoupons([welcome], bpc, auFloor).discountCents, 1000);
console.log("ok - AU welcome: BPC-157 10mg gets the full 10%");

assert.equal(couponMarginFloorPercent(us, [welcome.code], 30), 30);
console.log("ok - US keeps the normal floor");
assert.equal(couponMarginFloorPercent(au, [welcome.code, "PARTNER15"], 30), 30);
assert.equal(couponMarginFloorPercent(au, ["HEROES-1234"], 30), 30);
assert.equal(couponMarginFloorPercent(au, [], 30), 30);
console.log("ok - other AU codes keep the normal floor");

process.env.AU_WELCOME_MIN_MARGIN_PERCENT = "30";
assert.equal(couponMarginFloorPercent(au, [welcome.code], 30), 30);
console.log("ok - AU_WELCOME_MIN_MARGIN_PERCENT=30 restores the normal floor");
