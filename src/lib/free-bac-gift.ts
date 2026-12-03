// Black Friday "free BAC water today" gift (EVLV US + AU, Nov 27 2026).
//
// While the gift is live, one 10 ml bacteriostatic water vial is free on any
// EVLV retail order that also contains at least one other paid product.
// The free unit is split off the cart BEFORE any pricing runs, so it never
// counts toward the subtotal, BOGO pairs, kit tiers, coupons, the free
// shipping threshold or the max-discount guard. It is still saved on the
// order as a $0 line, so it ships and its cost lands in the order profit.
//
// One free vial per order. Wholesale checkouts never get it. Kill switch:
// FREE_BAC_GIFT_DISABLED=1. Ends Fri Nov 27, 11:59:59 PM PT.
//
// Christmas gift days (Dec 2026): the same gift runs again for whole deal
// days (midnight to midnight US Eastern, see deal-day.ts) listed in
// CHRISTMAS_GIFT_DAYS. Override the list with the env CHRISTMAS_GIFT_DAYS
// ("2026-12-04,2026-12-11"), or set it to "off" to cancel them.

import { dealDayString } from "@/lib/deal-day";
import { auStockupOfferLive } from "@/lib/au-stockup-offer";

export const FREE_BAC_GIFT_SLUG = "bacteriostatic-water-10ml";
export const FREE_BAC_GIFT_PROMOTION_CODE = "FREEBAC";
export const FREE_BAC_GIFT_STARTS_AT = new Date("2026-11-27T00:00:00.000Z");
export const FREE_BAC_GIFT_ENDS_AT = new Date("2026-11-28T07:59:59.000Z");

const EVLV_SLUGS = new Set(["evlv", "evlv-au"]);
const EVLV_DOMAINS = new Set(["evlvpeptides.com", "evlvpeptides.com.au"]);

export const DEFAULT_CHRISTMAS_GIFT_DAYS = ["2026-12-04", "2026-12-10"];

/** Christmas free-gift deal days ("YYYY-MM-DD", US Eastern), sorted. */
export function christmasGiftDays(): string[] {
  const raw = process.env.CHRISTMAS_GIFT_DAYS?.trim();
  if (raw && /^(off|0|none)$/i.test(raw)) return [];
  const list = raw ? raw.split(",").map((d) => d.trim()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : DEFAULT_CHRISTMAS_GIFT_DAYS;
  return [...new Set(list)].sort();
}

export function isChristmasGiftDay(now = Date.now()): boolean {
  return christmasGiftDays().includes(dealDayString(new Date(now)));
}

type GiftBrand = { slug?: string | null; domain?: string | null } | null | undefined;

/** Christmas gift days are EVLV US only (the drops calendar is US). */
function isUsEvlvBrand(brand: GiftBrand): boolean {
  if (!brand) return false;
  const slug = brand.slug?.toLowerCase() ?? "";
  const domain = brand.domain?.toLowerCase().replace(/^www\./, "") ?? "";
  return slug === "evlv" || domain === "evlvpeptides.com";
}

/**
 * Is the gift live? Pass the brand: Christmas gift days only count for EVLV
 * US. Without a brand only the Black Friday window counts.
 */
export function freeBacGiftIsLive(now = Date.now(), brand?: GiftBrand): boolean {
  if (process.env.FREE_BAC_GIFT_DISABLED === "1") return false;
  if (now >= FREE_BAC_GIFT_STARTS_AT.getTime() && now < FREE_BAC_GIFT_ENDS_AT.getTime()) return true;
  // EVLV Australia welcome kit: free BAC water on every order (au-stockup-offer.ts).
  if (auStockupOfferLive(brand, now)) return true;
  return isUsEvlvBrand(brand) && isChristmasGiftDay(now);
}

export function brandGetsFreeBacGift(brand: { slug?: string | null; domain?: string | null } | null | undefined): boolean {
  if (!brand) return false;
  const slug = brand.slug?.toLowerCase() ?? "";
  const domain = brand.domain?.toLowerCase().replace(/^www\./, "") ?? "";
  return EVLV_SLUGS.has(slug) || EVLV_DOMAINS.has(domain);
}

export interface GiftCartItem {
  slug: string;
  quantity: number;
}

/**
 * Takes one BAC water unit out of the cart when the gift applies. Returns the
 * items to price normally and the gift line (or null). A line that is a whole
 * 10-pack is never split, so a BAC kit stays a kit.
 */
export function splitFreeBacGift<T extends GiftCartItem>(
  items: T[],
  options: { brand: { slug?: string | null; domain?: string | null } | null | undefined; isWholesale?: boolean; now?: number },
): { items: T[]; gift: GiftCartItem | null } {
  if (options.isWholesale || !brandGetsFreeBacGift(options.brand) || !freeBacGiftIsLive(options.now, options.brand)) {
    return { items, gift: null };
  }
  const hasOtherPaidItem = items.some((item) => item.slug !== FREE_BAC_GIFT_SLUG && Math.floor(item.quantity) > 0);
  if (!hasOtherPaidItem) return { items, gift: null };

  const index = items.findIndex((item) => {
    const qty = Math.floor(item.quantity);
    return item.slug === FREE_BAC_GIFT_SLUG && qty > 0 && qty % 10 !== 0;
  });
  if (index < 0) return { items, gift: null };

  const next = items.map((item) => ({ ...item }));
  const qty = Math.floor(next[index].quantity) - 1;
  if (qty <= 0) next.splice(index, 1);
  else next[index].quantity = qty;
  return { items: next, gift: { slug: FREE_BAC_GIFT_SLUG, quantity: 1 } };
}
