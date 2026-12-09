// EVLV Australia standing offer: Buy 2 Get 1 Free + free BAC water welcome kit.
// Run: npx tsx scripts/test-au-stockup.ts
import assert from "node:assert/strict";
import { evaluateHalloweenBogo, evlvHalloweenPromotionOptions } from "../src/lib/halloween-bogo-promotion";
import { freeBacGiftIsLive, splitFreeBacGift } from "../src/lib/free-bac-gift";
import { auDropSkipsMultiBuy, auStockupOfferLive } from "../src/lib/au-stockup-offer";

const au = { slug: "evlv-au", domain: "evlvpeptides.com.au" };
const now = new Date("2026-12-05T00:00:00Z").getTime();

// Off by default since the Dec 9 Peptides Express price match.
delete process.env.AU_STOCKUP_ENABLED;
assert.equal(auStockupOfferLive(au, now), false);
assert.equal(evlvHalloweenPromotionOptions({ active: false, brandDomain: "evlvpeptides.com.au" }).mode, "off");
assert.equal(freeBacGiftIsLive(now, au), false);
console.log("ok - AU offer off by default");
process.env.AU_STOCKUP_ENABLED = "1";

// AU callers pass active:false (brandAllowsSitewideEvents) — B2G1 still on.
const opts = evlvHalloweenPromotionOptions({ active: false, brandDomain: "www.evlvpeptides.com.au" });
assert.equal(opts.mode, "b2g1");
const r = evaluateHalloweenBogo([{ unitPriceCents: 19900, quantity: 3 }], { ...opts, isWholesale: false, now });
assert.ok(r.applies && r.kind === "b2g1" && r.discountCents === 19900);
console.log("ok - AU 3 x $199: one free");
const mixed = evaluateHalloweenBogo([{ unitPriceCents: 19900, quantity: 2 }, { unitPriceCents: 10800, quantity: 1 }], { ...opts, isWholesale: false, now });
assert.equal(mixed.discountCents, 10800);
console.log("ok - AU mixed: cheapest free");
assert.equal(evaluateHalloweenBogo([{ unitPriceCents: 19900, quantity: 2 }], { ...opts, isWholesale: false, now }).applies, false);
console.log("ok - AU 2 vials: nothing free");
assert.equal(evaluateHalloweenBogo([{ unitPriceCents: 19900, quantity: 3 }], { ...opts, isWholesale: true, now }).applies, false);
console.log("ok - AU wholesale excluded");

// US switch untouched.
assert.equal(evlvHalloweenPromotionOptions({ active: false, brandDomain: "evlvpeptides.com", multiBuyMode: "off" }).mode, "off");
console.log("ok - US switch Off stays off");

// Welcome kit: free BAC water on AU orders with another product.
assert.ok(freeBacGiftIsLive(now, au));
const split = splitFreeBacGift([{ slug: "bpc-157-10mg", quantity: 1 }, { slug: "bacteriostatic-water-10ml", quantity: 1 }], { brand: au, now });
assert.deepEqual(split.gift, { slug: "bacteriostatic-water-10ml", quantity: 1 });
console.log("ok - AU welcome kit BAC water free");

process.env.AU_STOCKUP_DISABLED = "1";
assert.equal(auStockupOfferLive(au, now), false);
assert.equal(evlvHalloweenPromotionOptions({ active: false, brandDomain: "evlvpeptides.com.au" }).mode, "off");
console.log("ok - kill switch");
delete process.env.AU_STOCKUP_DISABLED;

// Christmas drops: AU drop vials stay out of Buy 2 Get 1 unless AU_DROPS_STACK_B2G1=1.
assert.equal(auDropSkipsMultiBuy(au), true);
assert.equal(auDropSkipsMultiBuy({ slug: "evlv", domain: "evlvpeptides.com" }), false, "US unchanged");
process.env.AU_DROPS_STACK_B2G1 = "1";
assert.equal(auDropSkipsMultiBuy(au), false);
delete process.env.AU_DROPS_STACK_B2G1;
console.log("ok - AU drop vials skip Buy 2 Get 1");
