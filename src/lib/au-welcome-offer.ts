// EVLV Australia welcome offer (Dec 9 2026, Nikola): AU prices are already
// cut (matched to Peptides Express, ~30-55% under the old AU list), and a new
// researcher who registers or joins the email list gets an extra 10% off
// their first order. That reward is the existing personal, single-use
// WELCOME10-xxxx coupon (welcome-coupon.ts), issued by /api/store/auth/register
// and /api/store/newsletter and auto-applied at checkout.
//
// At the new AU prices the organization's normal coupon floor (cost + 30%)
// would cut the "10%" to 0-9% on 13 of 37 AU products (KLOW, GLOW, AOD,
// Ipamorelin, ...). So on AU only, a cart whose only coupon is a welcome
// reward uses a lower floor: cost + AU_WELCOME_MIN_MARGIN_PERCENT (default
// 10). Every AU product still sells above cost with the full 10% off (lowest:
// KLOW at about cost + 16%). Set AU_WELCOME_MIN_MARGIN_PERCENT=30 to go back
// to the normal floor. US/UK/Warrior are unchanged.
import { brandCurrency } from "@/lib/store-currency";

const WELCOME_CODE = /^WELCOME(10|20)-/i;
const DEFAULT_AU_WELCOME_MIN_MARGIN_PERCENT = 10;

export function auWelcomeMinMarginPercent(): number {
  const raw = Number(process.env.AU_WELCOME_MIN_MARGIN_PERCENT);
  return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_AU_WELCOME_MIN_MARGIN_PERCENT;
}

/**
 * The margin floor to evaluate these coupon codes with. Lower than the
 * organization's floor only on EVLV Australia when every code is a welcome
 * reward; never higher than the organization's own floor.
 */
export function couponMarginFloorPercent(
  brand: { slug?: string | null; domain?: string | null } | null | undefined,
  codes: string[],
  organizationFloorPercent: number,
): number {
  if (brandCurrency(brand) !== "AUD" || codes.length === 0) return organizationFloorPercent;
  if (!codes.every((code) => WELCOME_CODE.test(code.trim()))) return organizationFloorPercent;
  return Math.min(organizationFloorPercent, auWelcomeMinMarginPercent());
}
