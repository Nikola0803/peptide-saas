// Christmas daily drops + free gift days.
// Run: npm run test:drops
import assert from "node:assert/strict";
import { addDealDays, dealDayEnd, dealDayStart, dealDayString } from "../src/lib/deal-day";
import { christmasGiftDays, freeBacGiftIsLive, splitFreeBacGift } from "../src/lib/free-bac-gift";
import { getDealRetailUnitPriceCents, getRetailUnitPriceCents } from "../src/lib/quantity-pricing";

const at = (iso: string) => new Date(iso);
delete process.env.DEAL_DAY_TZ;
delete process.env.CHRISTMAS_GIFT_DAYS;
delete process.env.FREE_BAC_GIFT_DISABLED;

// Deal day flips at midnight US Eastern, not UTC.
assert.equal(dealDayString(at("2026-12-03T04:59:59Z")), "2026-12-02", "11:59 PM ET Dec 2 is still Dec 2");
assert.equal(dealDayString(at("2026-12-03T05:00:00Z")), "2026-12-03", "midnight ET starts Dec 3");
assert.equal(dealDayString(at("2026-12-03T23:30:00Z")), "2026-12-03", "6:30 PM ET is still Dec 3 (UTC is Dec 3 too)");
assert.equal(dealDayString(at("2026-12-04T02:00:00Z")), "2026-12-03", "9 PM ET Dec 3 stays Dec 3 although UTC is Dec 4");
assert.equal(dealDayStart("2026-12-03").toISOString(), "2026-12-03T05:00:00.000Z");
assert.equal(dealDayEnd("2026-12-24").toISOString(), "2026-12-25T05:00:00.000Z");
assert.equal(dealDayStart("2027-07-04").toISOString(), "2027-07-04T04:00:00.000Z", "summer time");
assert.equal(addDealDays("2026-12-31", 1), "2027-01-01");

const US = { slug: "evlv", domain: "evlvpeptides.com" };

// Gift days: whole ET days.
assert.deepEqual(christmasGiftDays(), ["2026-12-04", "2026-12-10"]);
assert.equal(freeBacGiftIsLive(at("2026-12-04T05:00:00Z").getTime(), US), true, "gift starts at midnight ET Dec 4");
assert.equal(freeBacGiftIsLive(at("2026-12-05T04:59:59Z").getTime(), US), true, "gift runs to 11:59 PM ET Dec 4");
assert.equal(freeBacGiftIsLive(at("2026-12-05T05:00:00Z").getTime(), US), false, "gift over Dec 5");
assert.equal(freeBacGiftIsLive(at("2026-12-03T15:00:00Z").getTime(), US), false, "no gift on a drop-only day");
assert.equal(freeBacGiftIsLive(at("2026-11-27T12:00:00Z").getTime(), US), true, "Black Friday window still works");
process.env.CHRISTMAS_GIFT_DAYS = "2026-12-05";
assert.equal(freeBacGiftIsLive(at("2026-12-05T15:00:00Z").getTime(), US), true, "env override adds a day");
assert.equal(freeBacGiftIsLive(at("2026-12-04T15:00:00Z").getTime(), US), false, "env override replaces the list");
process.env.CHRISTMAS_GIFT_DAYS = "off";
assert.equal(freeBacGiftIsLive(at("2026-12-04T15:00:00Z").getTime(), US), false, "off cancels gift days");
delete process.env.CHRISTMAS_GIFT_DAYS;
// AU has its own standing welcome-kit gift (au-stockup-offer.ts); with it off, gift days stay US only.
process.env.AU_STOCKUP_DISABLED = "1";
assert.equal(freeBacGiftIsLive(at("2026-12-04T15:00:00Z").getTime(), { slug: "evlv-au", domain: "evlvpeptides.com.au" }), false, "gift days are US only");
delete process.env.AU_STOCKUP_DISABLED;
assert.equal(freeBacGiftIsLive(at("2026-12-04T15:00:00Z").getTime()), false, "no brand: only the BF window counts");
process.env.FREE_BAC_GIFT_DISABLED = "1";
assert.equal(freeBacGiftIsLive(at("2026-12-04T15:00:00Z").getTime(), US), false, "kill switch");
delete process.env.FREE_BAC_GIFT_DISABLED;

// Gift split on a gift day: BAC + another paid product -> 1 BAC free.
const brand = US;
const giftDay = at("2026-12-10T18:00:00Z").getTime();
const cart = [
  { slug: "bpc-157-10mg", quantity: 1 },
  { slug: "bacteriostatic-water-10ml", quantity: 2 },
];
const split = splitFreeBacGift(cart, { brand, now: giftDay });
assert.deepEqual(split.gift, { slug: "bacteriostatic-water-10ml", quantity: 1 });
assert.equal(split.items.find((i) => i.slug === "bacteriostatic-water-10ml")?.quantity, 1);
assert.equal(splitFreeBacGift(cart, { brand, now: at("2026-12-09T18:00:00Z").getTime() }).gift, null, "no gift Dec 9");
assert.equal(splitFreeBacGift(cart, { brand, isWholesale: true, now: giftDay }).gift, null, "wholesale never");
assert.equal(splitFreeBacGift([{ slug: "bacteriostatic-water-10ml", quantity: 3 }], { brand, now: giftDay }).gift, null, "BAC alone gets no gift");

// Drop pricing: ladder on the drop price, and a 10-pack never costs more per vial than the drop ladder.
const regular = 5700; // $57.00
const drop = Math.round((regular * 75) / 100); // 25% off -> $42.75
const caseTotal = 48450; // $484.50 fixed 10-pack (= $48.45/vial)
assert.equal(getDealRetailUnitPriceCents(drop, 1, caseTotal), 4275);
assert.equal(getDealRetailUnitPriceCents(drop, 3, caseTotal), getRetailUnitPriceCents(drop, 3, caseTotal));
assert.equal(getDealRetailUnitPriceCents(drop, 10, caseTotal), Math.round(drop * 0.9), "10-pack takes the cheaper ladder price");
assert.equal(getDealRetailUnitPriceCents(drop, 10, 30000), 3000, "a cheaper case price still wins");
assert.ok(getDealRetailUnitPriceCents(drop, 10, caseTotal) <= getDealRetailUnitPriceCents(drop, 9, caseTotal));

console.log("Christmas drops: all checks passed");
