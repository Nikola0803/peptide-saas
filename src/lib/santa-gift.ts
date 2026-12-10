// Santa's gift drop (EVLV US + EVLV Australia, Christmas 2026).
//
// After a visitor has been on the site for a while, a Santa sled flies over
// the page and drops one free BAC water (10 ml) into the cart. Everyone gets
// the same gift, no purchase is needed to receive it, so this is a free gift
// with a minimum spend, not a sweepstakes. To keep it free at checkout:
//   - the order's product subtotal (after quantity / drop pricing, before
//     coupons) must reach SANTA_GIFT_MIN_CENTS (default $75), and
//   - the order must be placed before the claim clock runs out (10 minutes,
//     plus a short grace so a shopper already on the checkout page is not
//     punished for a slow payment step).
//
// The storefront asks POST /api/store/santa-gift for a signed claim token
// when the sled drops the gift and sends it back with the checkout as
// `santaGiftToken`. The token is what makes the $0 line real: without a
// valid one the gift is never free. Expired or under-minimum orders are
// refused with a clear error code (SANTA_GIFT_EXPIRED / SANTA_GIFT_MIN_SPEND)
// so the site can drop the gift line and let the shopper place the order.
//
// Env:
//   SANTA_GIFT_DISABLED=1        kill switch (config says live:false, tokens refused)
//   SANTA_GIFT_MIN_CENTS=7500    minimum product subtotal in cents
//   SANTA_GIFT_CLAIM_SECONDS=600 claim clock shown to the shopper
//   SANTA_GIFT_ENDS_AT=ISO       last moment a gift can be dropped (default Dec 24 11:59 PM PT)
//   SANTA_GIFT_SECRET            signing key (falls back to CUSTOMER_AUTH_SECRET / NEXTAUTH_SECRET)

import crypto from "node:crypto";
import { FREE_BAC_GIFT_SLUG, isChristmasGiftDay, type GiftCartItem } from "@/lib/free-bac-gift";

export const SANTA_GIFT_SLUG = FREE_BAC_GIFT_SLUG;
export const SANTA_GIFT_PROMOTION_CODE = "SANTAGIFT";
export const SANTA_GIFT_STARTS_AT = new Date("2026-12-02T00:00:00.000Z");
const DEFAULT_ENDS_AT = "2026-12-25T07:59:59.000Z"; // Thu Dec 24, 11:59:59 PM PT
const DEFAULT_MIN_CENTS = 7500;
const DEFAULT_CLAIM_SECONDS = 600;
/** Extra time the CRM still honours a claim after the shopper's clock hits 0. */
export const SANTA_GIFT_GRACE_MS = 15 * 60 * 1000;

type GiftBrand = { slug?: string | null; domain?: string | null } | null | undefined;

function intEnv(name: string, fallback: number, min: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= min ? Math.floor(raw) : fallback;
}

export function santaGiftMinCents(): number {
  return intEnv("SANTA_GIFT_MIN_CENTS", DEFAULT_MIN_CENTS, 0);
}

export function santaGiftClaimSeconds(): number {
  return intEnv("SANTA_GIFT_CLAIM_SECONDS", DEFAULT_CLAIM_SECONDS, 60);
}

export function santaGiftEndsAt(): Date {
  const raw = process.env.SANTA_GIFT_ENDS_AT?.trim();
  const parsed = raw ? new Date(raw) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date(DEFAULT_ENDS_AT);
}

function secret(): string | null {
  return process.env.SANTA_GIFT_SECRET || process.env.CUSTOMER_AUTH_SECRET || process.env.NEXTAUTH_SECRET || null;
}

function isUsEvlv(brand: GiftBrand): boolean {
  if (!brand) return false;
  const slug = brand.slug?.toLowerCase() ?? "";
  const domain = brand.domain?.toLowerCase().replace(/^www\./, "") ?? "";
  return slug === "evlv" || domain === "evlvpeptides.com";
}

/**
 * EVLV US and, since Dec 9 2026, EVLV Australia (Nikola). The minimum is in
 * the store's own currency (US$75 / A$75). AU used to get its BAC water from
 * the welcome kit instead; that kit ended with the Buy 2 Get 1 (#102), so the
 * AU sled now runs on the normal claim + minimum + clock. One BAC water costs
 * about A$10, well inside an A$75 order's margin at the new AU prices.
 */
export function brandGetsSantaGift(brand: GiftBrand): boolean {
  if (!brand) return false;
  if (isUsEvlv(brand)) return true;
  const slug = brand.slug?.toLowerCase() ?? "";
  const domain = brand.domain?.toLowerCase().replace(/^www\./, "") ?? "";
  return slug === "evlv-au" || domain === "evlvpeptides.com.au";
}

/**
 * Can Santa drop a gift right now? Off on Christmas gift days, when the
 * same BAC water is already free on every order.
 */
export function santaGiftIsLive(brand: GiftBrand, now = Date.now()): boolean {
  if (process.env.SANTA_GIFT_DISABLED === "1") return false;
  if (!brandGetsSantaGift(brand) || !secret()) return false;
  if (now < SANTA_GIFT_STARTS_AT.getTime() || now >= santaGiftEndsAt().getTime()) return false;
  // US gift days already make the BAC water free on every US order; AU has no gift days.
  return !(isUsEvlv(brand) && isChristmasGiftDay(now));
}

interface SantaTokenPayload {
  v: 1;
  b: string; // brandId
  x: number; // claim clock end (ms)
}

export function signSantaGiftToken(brandId: string, now = Date.now()): { token: string; expiresAt: Date } {
  const key = secret();
  if (!key) throw new Error("Santa gift signing key missing");
  const expiresAt = new Date(now + santaGiftClaimSeconds() * 1000);
  const payload: SantaTokenPayload = { v: 1, b: brandId, x: expiresAt.getTime() };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", `santa-gift:${key}`).update(body).digest("base64url");
  return { token: `${body}.${signature}`, expiresAt };
}

export type SantaTokenStatus = "valid" | "expired" | "invalid";

export function verifySantaGiftToken(token: string, brandId: string, now = Date.now()): SantaTokenStatus {
  const key = secret();
  if (!key || process.env.SANTA_GIFT_DISABLED === "1") return "invalid";
  const [body, signature] = token.split(".");
  if (!body || !signature) return "invalid";
  const expected = crypto.createHmac("sha256", `santa-gift:${key}`).update(body).digest("base64url");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return "invalid";
  let payload: SantaTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return "invalid";
  }
  if (payload?.v !== 1 || payload.b !== brandId || typeof payload.x !== "number") return "invalid";
  return now <= payload.x + SANTA_GIFT_GRACE_MS ? "valid" : "expired";
}

export class SantaGiftError extends Error {
  constructor(public readonly code: "SANTA_GIFT_EXPIRED", message: string) {
    super(message);
  }
}

/**
 * Takes Santa's free BAC water unit out of the cart when a claim token comes
 * with the order. Run it on the items left after splitFreeBacGift(), so a
 * cart can hold the gift-day vial and Santa's vial at once. A token that is
 * expired or forged throws: the shopper sees why and the site removes the
 * gift line. No token, wholesale, or no BAC line: nothing happens.
 */
export function splitSantaGift<T extends GiftCartItem>(
  items: T[],
  options: { token?: string | null; brandId: string; brand: GiftBrand; isWholesale?: boolean; now?: number },
): { items: T[]; gift: GiftCartItem | null } {
  const token = options.token?.trim();
  if (!token || options.isWholesale || !brandGetsSantaGift(options.brand)) return { items, gift: null };
  const index = items.findIndex((item) => {
    const qty = Math.floor(item.quantity);
    return item.slug === SANTA_GIFT_SLUG && qty > 0 && qty % 10 !== 0;
  });
  if (index < 0) return { items, gift: null };

  const status = verifySantaGiftToken(token, options.brandId, options.now);
  if (status !== "valid") {
    throw new SantaGiftError(
      "SANTA_GIFT_EXPIRED",
      "Santa's free gift has expired, so it was taken out of your cart. Place your order again to continue.",
    );
  }

  const next = items.map((item) => ({ ...item }));
  const qty = Math.floor(next[index].quantity) - 1;
  if (qty <= 0) next.splice(index, 1);
  else next[index].quantity = qty;
  return { items: next, gift: { slug: SANTA_GIFT_SLUG, quantity: 1 } };
}
