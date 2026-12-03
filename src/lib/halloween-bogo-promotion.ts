export const HALLOWEEN_BOGO_PROMOTION_ID = "HALLOWEEN_BOGO_2026";
export const HALLOWEEN_BOGO_PROMOTION_CODE = "BOGOFRIDAY";
export const HALLOWEEN_BOGO_PROMOTION_LABEL = "Black Friday BOGO applied";
// Black Friday BOGO, then the EVLV rebrand BOGO: Nov 6 through Thu Dec 10,
// 11:59:59 PM PT (Nikola, Dec 1: keep Buy 1 Get 1 Free, not Buy 2 Get 1).
export const EVLV_HALLOWEEN_STARTS_AT = new Date("2026-11-06T06:00:00.000Z");
// Dec 1 2026 (Nikola): BOGO removed, US store back to normal pricing.
// Ended at 12:00 PM PT Dec 1 (was Thu Dec 10). Must match evlv-site
// src/lib/promo-offer.ts US_NORMAL_PRICING_FROM.
export const EVLV_HALLOWEEN_ENDS_AT = new Date("2026-12-01T20:00:00.000Z");

// After Cyber Monday the same automatic slot switches by itself to
// "Buy 2, Get 1 Free": out of N eligible single vials/pens, the floor(N/3)
// cheapest are free. It starts the instant BOGO ends (Mon Nov 30, 11:59:59 PM
// PT) and runs to Sun Dec 6, 11:59:59 PM PT. Same id, same exclusions
// (kits, wholesale, AU, no stacking with codes/HEROES/JOIN25/referrals).
// Must match evlv-site src/lib/promo-offer.ts. Kill switch: EVLV_B2G1_DISABLED=1.
// Buy 2 Get 1 is OFF: its window is empty (starts and ends when BOGO ends), so
// the slot never switches. To bring it back, set a later EVLV_B2G1_ENDS_AT.
export const EVLV_B2G1_STARTS_AT = EVLV_HALLOWEEN_ENDS_AT;
export const EVLV_B2G1_ENDS_AT = EVLV_HALLOWEEN_ENDS_AT;
export const B2G1_PROMOTION_CODE = "B2G1STOCKUP";
export const B2G1_PROMOTION_LABEL = "Buy 2, Get 1 Free applied";
// Optional second tier "Buy 3, Get 2 Free" (5 for the price of 3, the 2
// cheapest free). Off until Nikola says yes; must match the site constant.
export const B3G2_TIER_ENABLED = false;

import { auStockupOfferLive } from "./au-stockup-offer";

export type MultiBuyKind = "bogo" | "b2g1";

function b2g1Disabled() {
  return process.env.EVLV_B2G1_DISABLED === "1";
}

/** Free units for N eligible units under each rule (cheapest units are free). */
export function multiBuyFreeUnits(units: number, kind: MultiBuyKind, b3g2 = B3G2_TIER_ENABLED) {
  const n = Math.max(0, Math.floor(units));
  if (kind === "bogo") return Math.floor(n / 2);
  const b2g1 = Math.floor(n / 3);
  if (!b3g2) return b2g1;
  const b3g2Free = Math.floor(n / 5) * 2 + (n % 5 >= 3 ? 1 : 0);
  return Math.max(b2g1, b3g2Free);
}

export type MultiBuyMode = "off" | MultiBuyKind;

export function parseMultiBuyMode(value: unknown): MultiBuyMode {
  return value === "bogo" || value === "b2g1" ? value : "off";
}

export function isEvlvUsDomain(brandDomain?: string | null) {
  return brandDomain?.toLowerCase().replace(/^www\./, "") === "evlvpeptides.com";
}

export function evlvHalloweenPromotionOptions(options: {
  active: boolean;
  startsAt?: Date | null;
  endsAt?: Date | null;
  brandDomain?: string | null;
  /** EVLV US only: the deal picked on the Promotions page (Brand.multiBuyMode). */
  multiBuyMode?: string | null;
}) {
  // EVLV Australia: standing Buy 2 Get 1 Free (au-stockup-offer.ts). Checked
  // before the US switch; ignores `active`, which callers turn off for AUD
  // brands (brandAllowsSitewideEvents) to keep BOGO/GLP/Research Set off AU.
  if (auStockupOfferLive({ domain: options.brandDomain })) {
    return {
      active: true,
      startsAt: null,
      endsAt: null,
      b2g1From: new Date(0),
      forceLiveFromCode: false,
      mode: "b2g1" as MultiBuyMode,
    };
  }
  // Dec 1 2026 (Nikola): the EVLV US deal is a switch in the CRM, not dates in
  // code. Off = normal prices; BOGO or Buy 2 Get 1 run from the moment it is
  // saved until it is switched again. EVLV_MULTIBUY_DISABLED=1 forces off.
  if (isEvlvUsDomain(options.brandDomain)) {
    const mode = process.env.EVLV_MULTIBUY_DISABLED === "1" ? "off" : parseMultiBuyMode(options.multiBuyMode);
    return {
      active: mode !== "off",
      startsAt: null,
      endsAt: null,
      b2g1From: mode === "b2g1" ? new Date(0) : null,
      forceLiveFromCode: false,
      mode,
    };
  }
  const domain = options.brandDomain?.toLowerCase().replace(/^www\./, "");
  const forceLiveFromCode = domain === "evlvpeptides.com";
  return {
    active: forceLiveFromCode || options.active,
    startsAt: forceLiveFromCode ? EVLV_HALLOWEEN_STARTS_AT : options.startsAt,
    endsAt: forceLiveFromCode ? (b2g1Disabled() ? EVLV_HALLOWEEN_ENDS_AT : EVLV_B2G1_ENDS_AT) : options.endsAt,
    // From this instant the rule is Buy 2, Get 1 Free (EVLV only).
    b2g1From: forceLiveFromCode && !b2g1Disabled() ? EVLV_B2G1_STARTS_AT : null,
    forceLiveFromCode,
    mode: (options.active ? "bogo" : "off") as MultiBuyMode,
  };
}

export interface HalloweenBogoItem {
  quantity: number;
  unitPriceCents: number;
}

export function halloweenPromotionIsLive(options: {
  active: boolean;
  startsAt?: Date | null;
  endsAt?: Date | null;
  now?: number;
}) {
  const now = options.now ?? Date.now();
  if (!options.active) return false;
  if (options.startsAt && now < options.startsAt.getTime()) return false;
  if (options.endsAt && now >= options.endsAt.getTime()) return false;
  return true;
}

/** Which rule the live window is on right now ("bogo" before b2g1From). */
export function multiBuyKind(options: { b2g1From?: Date | null; now?: number }): MultiBuyKind {
  const now = options.now ?? Date.now();
  return options.b2g1From && now >= options.b2g1From.getTime() ? "b2g1" : "bogo";
}

export function multiBuyCode(kind: MultiBuyKind) {
  return kind === "b2g1" ? B2G1_PROMOTION_CODE : HALLOWEEN_BOGO_PROMOTION_CODE;
}

export function multiBuyLabel(kind: MultiBuyKind) {
  return kind === "b2g1" ? B2G1_PROMOTION_LABEL : HALLOWEEN_BOGO_PROMOTION_LABEL;
}

export function evaluateHalloweenBogo(
  items: HalloweenBogoItem[],
  options: { active: boolean; startsAt?: Date | null; endsAt?: Date | null; b2g1From?: Date | null; isWholesale: boolean; now?: number; b3g2?: boolean },
) {
  const kind = multiBuyKind(options);
  const subtotalCents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
  const empty = (reason: string) => ({ applies: false as const, kind, discountCents: 0, subtotalCents, totalCents: subtotalCents, reason });
  if (!halloweenPromotionIsLive(options)) return empty("Promotion is not active");
  if (options.isWholesale) return empty("Wholesale pricing cannot be combined with this promotion");

  // Expand every unit across all products and make the cheapest ones free.
  // BOGO: out of N eligible units, the floor(N/2) lowest-priced cost $0.
  // e.g. 4 vials [$96, $84, $28, $14.50] -> the 2 cheapest ($28 + $14.50)
  // are free. 2 vials -> the cheaper one is free; 10 vials -> the 5 cheapest.
  // B2G1: floor(N/3) cheapest are free (3 -> 1, 6 -> 2, 22 -> 7).
  const allPrices: number[] = [];
  for (const item of items) {
    for (let i = 0; i < Math.max(0, item.quantity); i++) {
      allPrices.push(item.unitPriceCents);
    }
  }
  allPrices.sort((a, b) => a - b);
  const freeUnits = multiBuyFreeUnits(allPrices.length, kind, options.b3g2 ?? B3G2_TIER_ENABLED);
  const discountCents = allPrices.slice(0, freeUnits).reduce((sum, price) => sum + price, 0);
  if (discountCents <= 0) return empty(kind === "b2g1" ? "Add 3 items to get 1 free" : "Add at least 2 items to unlock BOGO");

  return {
    applies: true as const,
    kind,
    code: multiBuyCode(kind),
    label: multiBuyLabel(kind),
    discountCents,
    subtotalCents,
    totalCents: Math.max(0, subtotalCents - discountCents),
    freeUnits,
  };
}
