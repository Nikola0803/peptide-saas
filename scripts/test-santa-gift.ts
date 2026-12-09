// Santa's gift drop: claim tokens, live window, cart split.
// Run: npm run test:santa
import assert from "node:assert/strict";
import {
  santaGiftIsLive,
  signSantaGiftToken,
  splitSantaGift,
  SantaGiftError,
  verifySantaGiftToken,
  SANTA_GIFT_GRACE_MS,
  santaGiftMinCents,
} from "../src/lib/santa-gift";

process.env.SANTA_GIFT_SECRET = "test-secret";
delete process.env.SANTA_GIFT_DISABLED;
delete process.env.SANTA_GIFT_MIN_CENTS;
delete process.env.SANTA_GIFT_ENDS_AT;
delete process.env.CHRISTMAS_GIFT_DAYS;

const US = { slug: "evlv", domain: "evlvpeptides.com" };
const AU = { slug: "evlv-au", domain: "evlvpeptides.com.au" };
const at = (iso: string) => new Date(iso).getTime();

// Live window: EVLV US + AU (Dec 9), US off on its Christmas gift days.
assert.equal(santaGiftIsLive(US, at("2026-12-03T15:00:00Z")), true, "live on a normal December day");
assert.equal(santaGiftIsLive(AU, at("2026-12-03T15:00:00Z")), true, "AU live too");
assert.equal(santaGiftIsLive(AU, at("2026-12-04T15:00:00Z")), true, "US gift days don't switch AU off");
assert.equal(santaGiftIsLive({ slug: "zoonetics", domain: "zoonetics.co" }, at("2026-12-03T15:00:00Z")), false, "other brands never");
assert.equal(santaGiftIsLive(US, at("2026-12-04T15:00:00Z")), false, "off on the Dec 4 gift day (BAC already free)");
assert.equal(santaGiftIsLive(US, at("2026-12-25T08:00:00Z")), false, "ends Dec 24 11:59 PM PT");
process.env.SANTA_GIFT_DISABLED = "1";
assert.equal(santaGiftIsLive(US, at("2026-12-03T15:00:00Z")), false, "kill switch");
delete process.env.SANTA_GIFT_DISABLED;
assert.equal(santaGiftMinCents(), 7500, "default $75 minimum");

// Tokens: 10 min clock + grace, bound to the brand.
const now = at("2026-12-03T15:00:00Z");
const { token, expiresAt } = signSantaGiftToken("brand-us", now);
assert.equal(expiresAt.getTime() - now, 600_000, "10 minute clock");
assert.equal(verifySantaGiftToken(token, "brand-us", now + 599_000), "valid");
assert.equal(verifySantaGiftToken(token, "brand-us", now + 600_000 + SANTA_GIFT_GRACE_MS - 1), "valid", "grace for a slow checkout");
assert.equal(verifySantaGiftToken(token, "brand-us", now + 600_000 + SANTA_GIFT_GRACE_MS + 1), "expired");
assert.equal(verifySantaGiftToken(token, "brand-au", now), "invalid", "other brand");
assert.equal(verifySantaGiftToken(token.slice(0, -2) + "xx", "brand-us", now), "invalid", "tampered");

// Split: one BAC unit comes out, kits never split, no token = nothing.
const cart = [{ slug: "bpc-157-10mg", quantity: 2 }, { slug: "bacteriostatic-water-10ml", quantity: 1 }];
const opts = { token, brandId: "brand-us", brand: US, now: now + 60_000 };
const split = splitSantaGift(cart, opts);
assert.deepEqual(split.items, [{ slug: "bpc-157-10mg", quantity: 2 }]);
assert.deepEqual(split.gift, { slug: "bacteriostatic-water-10ml", quantity: 1 });
assert.equal(splitSantaGift(cart, { ...opts, token: undefined }).gift, null, "no token");
assert.equal(splitSantaGift(cart, { ...opts, isWholesale: true }).gift, null, "wholesale");
assert.equal(splitSantaGift([{ slug: "bacteriostatic-water-10ml", quantity: 10 }], opts).gift, null, "a BAC kit stays a kit");
const two = splitSantaGift([{ slug: "bacteriostatic-water-10ml", quantity: 3 }], opts);
assert.deepEqual(two.items, [{ slug: "bacteriostatic-water-10ml", quantity: 2 }], "only one free unit");
assert.throws(
  () => splitSantaGift(cart, { ...opts, now: now + 600_000 + SANTA_GIFT_GRACE_MS + 1 }),
  (err: unknown) => err instanceof SantaGiftError && err.code === "SANTA_GIFT_EXPIRED",
  "expired claim is refused, not silently charged",
);

console.log("santa gift: all checks passed");
