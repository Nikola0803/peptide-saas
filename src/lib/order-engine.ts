import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { computeProductProfit } from "./order-profit";
import { brandAllowsSitewideEvents, brandCurrency, CAD_PER_USD, type StoreCurrency } from "./store-currency";
import { auBlackFridaySaleApplies, auBlackFridayUnitPriceCents, AU_BF_SALE_PROMOTION_CODE } from "./au-black-friday-sale";
import { DROPSHIP_ENABLED, WHOLESALE_ENABLED } from "@/lib/features";
import { createId } from "@/lib/id";
import { sendTemplate, escapeHtml } from "@/lib/email";
import { pushNotifyNewOrder } from "@/lib/push-notify";
import { pushCustomEventToOmnisend, pushOrderToOmnisend } from "@/lib/omnisend";
import { isEvlvBrandId } from "@/lib/omnisend-order-sync";
import { crmSkipsCustomerOrderEmail } from "@/lib/order-email-owner";
import { resolveCoupons, evaluateCoupons, getAutoApplyCodes, type CouponCartItem } from "@/lib/coupon-engine";
import { getDealRetailUnitPriceCents, getRetailUnitPriceCents, tenPackPercentForBrand } from "@/lib/quantity-pricing";
import {
  evaluateGlpPairPromotion,
  GLP_PAIR_PROMOTION_CODE,
  type GlpPairPromotionItem,
} from "@/lib/glp-pair-promotion";
import {
  evaluateResearchSetPromotion,
  RESEARCH_SET_PROMOTION_CODE,
} from "@/lib/research-set-promotion";
import { affiliateDiscountCents } from "@/lib/affiliate-program";
import { CUSTOMER_REFERRAL_REWARD_ENABLED, REFERRAL_REWARD_CENTS } from "@/lib/customer-referral";
import { JOIN25_PREFIX } from "@/lib/welcome-coupon";
import { evaluateHalloweenBogo, evlvHalloweenPromotionOptions, halloweenPromotionIsLive } from "@/lib/halloween-bogo-promotion";
import { evaluateKitTiers, isKitLine, KIT_TIER_PROMOTION_CODE, type KitTierItem } from "@/lib/kit-tier-promotion";
import { splitFreeBacGift, FREE_BAC_GIFT_PROMOTION_CODE } from "@/lib/free-bac-gift";
import { splitSantaGift, santaGiftMinCents, SantaGiftError, SANTA_GIFT_PROMOTION_CODE } from "@/lib/santa-gift";
import { dealDayString } from "@/lib/deal-day";
import { auDropSkipsMultiBuy } from "@/lib/au-stockup-offer";
import { couponMarginFloorPercent } from "@/lib/au-welcome-offer";

// "YYYY-MM-DD" in UTC -- the calendar day used to decide whether a
// StoreMapping's Deal of the Day is currently active and to bucket
// GiveawayEntry rows, so a deal/giveaway always flips over at the same
// instant everywhere regardless of server or visitor timezone.
export function utcDateString(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10);
}

const FLAT_SHIPPING_CENTS = 1500;
// EVLV US flat shipping (Nikola, Dec 2 2026). Other stores keep $15.
const EVLV_US_FLAT_SHIPPING_CENTS = 1790;
function flatShippingCents(brand: { slug: string; domain: string } | null | undefined): number {
  if (!brand) return FLAT_SHIPPING_CENTS;
  const evlvUs = brand.slug.toLowerCase() === "evlv" || brand.domain.toLowerCase().replace(/^www\./, "") === "evlvpeptides.com";
  return evlvUs ? EVLV_US_FLAT_SHIPPING_CENTS : FLAT_SHIPPING_CENTS;
}
const FREE_SHIPPING_THRESHOLD_CENTS = 30000;
const CAD_CHECKOUT_UPLIFT_CENTS = 500;

function isCanadianCheckout(input: CheckoutInput, brand: { slug: string; domain: string } | null): boolean {
  return input.storeCurrency === "CAD"
    && input.billing?.country === "CA"
    && (brand?.slug.toLowerCase() === "evlv" || brand?.domain.toLowerCase().replace(/^www\./, "") === "evlvpeptides.com");
}

function cadFromUsdCents(cents: number, includeOrderUplift = false): number {
  return Math.round(cents * CAD_PER_USD) + (includeOrderUplift ? CAD_CHECKOUT_UPLIFT_CENTS : 0);
}

export interface CheckoutItemInput {
  slug: string;
  quantity: number;
}

export interface CheckoutBillingInput {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  address1?: string;
  address2?: string;
  city?: string;
  state?: string;
  zip?: string;
  country?: string;
}

export interface CheckoutInput {
  items: CheckoutItemInput[];
  customerEmail: string;
  // Wholesale status alone must not force every purchase from this email
  // into 10-vial case pricing. The storefront sets this only when the cart
  // was built from the approved wholesale catalogue.
  wholesaleCheckout?: boolean;
  customerName?: string;
  freeRewardSlug?: string;
  couponCode?: string;
  // Real price-discount coupon code(s) -- separate from couponCode above,
  // which is an Affiliate attribution code and never changes price (see
  // the doc comment on Order.couponCode in schema.prisma). A single
  // string is normalized to a one-element array in runCheckout().
  discountCodes?: string[];
  // Which rail (cashapp/zelle/venmo/...) plus the reference the customer
  // says they'll pay with — there's no real-time card capture on this
  // path, so the order lands as ON_HOLD until staff reconciles the memo
  // against the payment rail.
  paymentMethod?: string;
  paymentMemo?: string;
  // Canada uses the US .com brand but a CAD/card checkout. The storefront
  // may request this only together with a Canadian shipping address.
  storeCurrency?: "CAD";
  // Set only by the authenticated store route. Account credit is USD-only
  // during the initial launch, and this contact id must match the resolved
  // checkout contact before any ledger entry is created.
  applyStoreCredit?: boolean;
  storeCreditContactId?: string;
  // Accepted for storefront API compatibility, but intentionally ignored.
  // Shipping is calculated from the server-authoritative discounted total.
  shippingCents?: number;
  customerNote?: string;
  // Santa's gift drop claim (src/lib/santa-gift.ts). Makes one BAC water
  // line $0 when valid and the product subtotal reaches the minimum.
  santaGiftToken?: string;
  // evlv-site's checkout sends the customer/shipping address as a flat
  // "billing" object (firstName/lastName/zip, no address book concept) —
  // this is the real shape, kept separate from the more general `shipTo`
  // below for anything that already sends that instead.
  billing?: CheckoutBillingInput;
  shipTo?: {
    name?: string;
    address1?: string;
    address2?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
  };
  // From the checkout request itself (see /api/store/checkout), for basic
  // fraud review — not sent by the storefront, captured server-side.
  ipAddress?: string;
  userAgent?: string;
}

const FRAUD_VELOCITY_WINDOW_HOURS = 24;
const FRAUD_VELOCITY_THRESHOLD = 3; // this many ON_HOLD/PROCESSING orders from one IP in the window auto-flags

export class CheckoutError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "EMPTY_CART"
      | "UNKNOWN_PRODUCT"
      | "OUT_OF_STOCK"
      | "WHOLESALE_CASE_QUANTITY"
      | "WHOLESALE_PRICE_UNAVAILABLE"
      | "SANTA_GIFT_EXPIRED"
      | "SANTA_GIFT_MIN_SPEND"
      | "FREE_VIAL_REWARD_INVALID",
    public readonly detail?: unknown
  ) {
    super(message);
  }
}

export interface CheckoutResult {
  // `id` / `number` are what evlv-site's checkout page actually reads off
  // the response (`data.number || data.id`) to know the order landed for
  // real instead of silently falling back to a local-only fake order —
  // orderId/externalOrderNumber are kept as aliases for any other caller.
  id: string;
  number: string;
  orderId: string;
  externalOrderNumber: string;
  grossCents: number;
  shippingCents: number;
  storeCreditCents: number;
  totalCents: number;
  currency: StoreCurrency;
  status: string;
}

/**
 * The storefront-facing counterpart to processOrder() in the WooCommerce
 * webhook route: same shape (resolve items → decrement stock/lots →
 * attribute affiliate → create Order+OrderItems in one transaction) but
 * items are resolved by StoreMapping.slug + brandId (what evlv-site's
 * static catalog references) instead of by SKU from a Woo payload, and
 * price comes from StoreMapping.storePriceCents (the CRM's source of
 * truth for a headless store) rather than a Woo line-item total.
 */
export async function runCheckout(
  organizationId: string,
  brandId: string,
  input: CheckoutInput
): Promise<CheckoutResult> {
  if (!input.items?.length) {
    throw new CheckoutError("Cart is empty", "EMPTY_CART");
  }

  const { result, contactEmail, contactName, resolvedItems, grossCentsTotal, shippingCents } = await prisma.$transaction(async (tx) => {
    const email = input.customerEmail.toLowerCase().trim();

    const contact = await tx.contact.upsert({
      where: { organizationId_email: { organizationId, email } },
      update: {
        ...(input.customerName ? { name: input.customerName } : {}),
        ...(input.billing?.phone ? { phone: input.billing.phone } : {}),
      },
      create: { organizationId, email, name: input.customerName, ...(input.billing?.phone ? { phone: input.billing.phone } : {}) },
    });
    await tx.contactBrandLink.upsert({
      where: { contactId_brandId: { contactId: contact.id, brandId } },
      update: {},
      create: { contactId: contact.id, brandId },
    });

    const [org, brand, wholesale, priorPromotionOrder, customerReferral, priorCustomerOrder, referralCodeOwner] = await Promise.all([
      tx.organization.findUnique({ where: { id: organizationId } }),
      tx.brand.findUnique({
        where: { id: brandId },
        select: { slug: true, domain: true, researchSetActive: true, researchSetStartsAt: true, researchSetEndsAt: true, glpPairActive: true, halloweenBogoActive: true, halloweenStartsAt: true, halloweenEndsAt: true, halloweenFreeShippingCents: true, multiBuyMode: true },
      }),
      tx.wholesalePartner.findUnique({ where: { contactId: contact.id }, select: { status: true } }),
      tx.order.findFirst({
        where: {
          organizationId,
          contactId: contact.id,
          appliedCouponCodes: { contains: GLP_PAIR_PROMOTION_CODE },
          status: { not: "REFUNDED" },
        },
        select: { id: true },
      }),
      tx.customerReferral.findUnique({
        where: { friendContactId: contact.id },
        select: { id: true, referrerContactId: true, referredOrderId: true },
      }),
      tx.order.findFirst({
        where: { organizationId, contactId: contact.id, status: { not: "REFUNDED" } },
        select: { id: true },
      }),
      input.couponCode
        ? tx.contact.findFirst({
            where: { organizationId, referralCode: { equals: input.couponCode, mode: "insensitive" } },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);

    let grossCentsTotal = 0;
    let cogsCentsTotal = 0;
    const resolvedItems: {
      productId: string;
      // Storefront slug -- also the product/variant ID in the Omnisend catalog.
      slug: string;
      sku: string;
      name: string;
      quantity: number;
      unitPriceCents: number;
      imageUrl?: string;
      lotId?: string;
      supplierId?: string;
    }[] = [];
    const couponCartItems: CouponCartItem[] = [];
    const promotionItems: GlpPairPromotionItem[] = [];
    // Parallel to couponCartItems: which lines are retail 10-vial kits.
    // Kits never take BOGO and get the kit-sale tier instead.
    const kitFlags: boolean[] = [];
    // AU: drop-priced vials stay out of Buy 2 Get 1 (au-stockup-offer.ts).
    const dropFlags: boolean[] = [];
    const dropSkipsMultiBuy = auDropSkipsMultiBuy(brand);
    const kitItems: KitTierItem[] = [];
    // ZOONETICS and both EVLV markets are fulfilled as always-available catalogs —
    // inventory counts must never block or be decremented by their orders.
    const bypassInventory =
      brand?.slug.toLowerCase() === "zoonetics" ||
      brand?.domain.toLowerCase().replace(/^www\./, "") === "zoonetics.co" ||
      brand?.slug.toLowerCase() === "evlv" ||
      brand?.domain.toLowerCase().replace(/^www\./, "") === "evlvpeptides.com" ||
      brand?.slug.toLowerCase() === "evlv-au" ||
      brand?.domain.toLowerCase().replace(/^www\./, "") === "evlvpeptides.com.au";
    // AUD on EVLV Australia: its mapping prices and costs are AUD, so the
    // order's money (and profit) is saved in AUD too.
    const canadianCheckout = isCanadianCheckout(input, brand);
    const currency: StoreCurrency = canadianCheckout ? "CAD" : brandCurrency(brand);

    const isWholesale = WHOLESALE_ENABLED && input.wholesaleCheckout === true && wholesale?.status === "APPROVED";
    // EVLV Australia Black Friday: regular AU price minus 20% (au-black-friday-sale.ts).
    const auSale = !isWholesale && auBlackFridaySaleApplies(brand);
    // EVLV US: a 10 Pack (10+ vials of one product) is 15% off (quantity-pricing.ts).
    const tenPackPercent = tenPackPercentForBrand(brand);

    // Today-only free BAC water: one unit is taken out before pricing and
    // added back below as a $0 line (src/lib/free-bac-gift.ts).
    const { items: afterBacGift, gift: freeBacGift } = splitFreeBacGift(input.items, { brand, isWholesale });
    // Santa's gift drop: a second free BAC unit, only with a valid claim
    // token and only if the paid products reach the minimum (checked below).
    let santaSplit: { items: CheckoutItemInput[]; gift: { slug: string; quantity: number } | null };
    try {
      santaSplit = splitSantaGift(afterBacGift, { token: input.santaGiftToken, brandId, brand, isWholesale });
    } catch (err) {
      if (err instanceof SantaGiftError) throw new CheckoutError(err.message, err.code);
      throw err;
    }
    const { items: pricedItems, gift: santaGift } = santaSplit;

    for (const item of pricedItems) {
      const quantity = Math.max(1, Math.floor(item.quantity));
      const mapping = await tx.storeMapping.findFirst({
        where: { brandId, slug: item.slug, active: true },
        include: { product: true },
      });
      if (!mapping || mapping.storePriceCents == null) {
        throw new CheckoutError(`Unknown or unpriced product: ${item.slug}`, "UNKNOWN_PRODUCT", { slug: item.slug });
      }
      const product = mapping.product;
      // This store's own cost (in its currency) wins over the shared USD cost.
      const unitCogsCents = mapping.cogsCents ?? product.cogsCents;

      if (isWholesale && quantity % 10 !== 0) {
        throw new CheckoutError(
          `Wholesale quantities must be ordered in 10-vial cases: ${item.slug}`,
          "WHOLESALE_CASE_QUANTITY",
          { slug: item.slug, caseSize: 10 },
        );
      }
      if (isWholesale && mapping.wholesaleCasePriceCents == null) {
        throw new CheckoutError(
          `Wholesale case pricing is not available for ${item.slug}`,
          "WHOLESALE_PRICE_UNAVAILABLE",
          { slug: item.slug },
        );
      }
      if (isWholesale && (mapping.wholesaleCasePriceCents as number) % 10 !== 0) {
        throw new CheckoutError(
          `Wholesale case pricing is invalid for ${item.slug}`,
          "WHOLESALE_PRICE_UNAVAILABLE",
          { slug: item.slug },
        );
      }

      // Dropshipping — if a supplier currently lists this product as
      // in-stock, this item is theirs to fulfill; sticks with the item
      // permanently even if the SupplierProduct row changes later (see
      // OrderItem.supplierId's doc comment in schema.prisma). Resolved
      // before the stock check because a dropshipped product's real
      // availability is HIS stock count, not Product.masterStock (which
      // is 0 for anything EVLV never physically holds — see
      // src/lib/supplier-import.ts) — checking masterStock here would
      // make every dropshipped item permanently "out of stock".
      const supplierProduct = await tx.supplierProduct.findFirst({
        where: { productId: product.id, active: true, supplier: { active: true } },
      });

      const availableStock = supplierProduct ? supplierProduct.stock : product.masterStock;
      if (!bypassInventory && availableStock < quantity) {
        throw new CheckoutError(`Insufficient stock for ${product.sku}`, "OUT_OF_STOCK", {
          slug: item.slug,
          available: availableStock,
        });
      }

      // Deal of the Day: if this mapping has a deal scheduled for today,
      // that IS the real price -- not just a display discount (see the
      // dealPriceCents/dealDate doc comment in schema.prisma).
      const dealActive = mapping.dealDate === dealDayString() && mapping.dealPriceCents != null;
      const retailUnitPriceCents = auSale
        ? auBlackFridayUnitPriceCents(mapping.storePriceCents)
        : dealActive ? (mapping.dealPriceCents as number) : mapping.storePriceCents;
      const unitPriceCents = isWholesale
        ? (mapping.wholesaleCasePriceCents as number) / 10
        : dealActive && !auSale
          ? getDealRetailUnitPriceCents(retailUnitPriceCents, quantity, mapping.retailCasePriceCents, tenPackPercent)
          : getRetailUnitPriceCents(retailUnitPriceCents, quantity, mapping.retailCasePriceCents, tenPackPercent);
      grossCentsTotal += unitPriceCents * quantity;
      cogsCentsTotal += unitCogsCents * quantity;

      // "Stock locked until payment confirmed": whichever pool actually
      // covers this item gets decremented now, at order time, not at
      // shipment time — released back by src/lib/stock-release-job.ts if
      // the order is never paid.
      if (!bypassInventory) {
        if (supplierProduct) {
          await tx.supplierProduct.update({ where: { id: supplierProduct.id }, data: { stock: { decrement: quantity } } });
        } else {
          await tx.product.update({ where: { id: product.id }, data: { masterStock: { decrement: quantity } } });
        }
      }

      // FIFO batch allocation, same as the WooCommerce ingestion path — see
      // that file's comment for why this is what makes a recall list
      // possible later. Dropshipped products typically have no lots
      // recorded (EVLV never receives the physical batch), so this is a
      // no-op for them.
      let lotId: string | undefined;
      if (!bypassInventory) {
        const lot = await tx.productLot.findFirst({
          where: { productId: product.id, status: "ACTIVE", quantityRemaining: { gt: 0 } },
          orderBy: { receivedAt: "asc" },
        });
        if (lot) {
          lotId = lot.id;
          const remaining = lot.quantityRemaining - quantity;
          await tx.productLot.update({
            where: { id: lot.id },
            data: { quantityRemaining: Math.max(remaining, 0), status: remaining <= 0 ? "DEPLETED" : "ACTIVE" },
          });
        }
      }

      resolvedItems.push({
        productId: product.id,
        slug: item.slug,
        sku: product.sku,
        name: product.chemicalName,
        quantity,
        unitPriceCents,
        imageUrl: product.imageUrl ?? undefined,
        lotId,
        supplierId: supplierProduct?.supplierId,
      });
      couponCartItems.push({ productId: product.id, quantity, unitPriceCents, cogsCents: unitCogsCents });
      const kitLine = !isWholesale && isKitLine(quantity, mapping.retailCasePriceCents);
      kitFlags.push(kitLine);
      dropFlags.push(dropSkipsMultiBuy && dealActive);
      if (kitLine) kitItems.push({ quantity, unitPriceCents, wholesaleCasePriceCents: mapping.wholesaleCasePriceCents });
      promotionItems.push({
        slug: item.slug,
        quantity,
        productId: product.id,
        regularUnitPriceCents: mapping.storePriceCents,
        cogsCents: unitCogsCents,
      });
    }

    // One selected reward vial is valid only when the paid product subtotal
    // reached $500. The storefront selector is convenience UI; this remains
    // the authoritative guard for every checkout channel.
    if (input.freeRewardSlug) {
      if (grossCentsTotal < 50_000) throw new CheckoutError("A free vial unlocks on orders of $500 or more.", "FREE_VIAL_REWARD_INVALID");
      const eligible = new Set(["bpc-157-10mg", "ghk-cu-50mg", "mots-c-10mg", "nad-500mg", "cjc-ipa-blend-10mg"]);
      if (!eligible.has(input.freeRewardSlug)) throw new CheckoutError("That vial is not eligible for the $500 reward.", "FREE_VIAL_REWARD_INVALID");
      const reward = await tx.storeMapping.findFirst({ where: { brandId, slug: input.freeRewardSlug, active: true }, include: { product: true } });
      if (!reward || reward.storePriceCents == null) throw new CheckoutError("That reward vial is unavailable.", "FREE_VIAL_REWARD_INVALID");
      cogsCentsTotal += reward.cogsCents ?? reward.product.cogsCents;
      resolvedItems.push({ productId: reward.product.id, slug: input.freeRewardSlug, sku: reward.product.sku, name: `${reward.product.chemicalName} (free $500 reward)`, quantity: 1, unitPriceCents: 0, imageUrl: reward.product.imageUrl ?? undefined });
    }

    if (santaGift) {
      const santaMinCents = santaGiftMinCents();
      if (grossCentsTotal < santaMinCents) {
        throw new CheckoutError(
          `Santa's free gift needs a $${(santaMinCents / 100).toFixed(0)} order. Add $${((santaMinCents - grossCentsTotal) / 100).toFixed(2)} more, or remove the gift to check out.`,
          "SANTA_GIFT_MIN_SPEND",
          { minSpendCents: santaMinCents, subtotalCents: grossCentsTotal },
        );
      }
    }

    for (const gift of [freeBacGift, santaGift]) {
      if (!gift) continue;
      const giftMapping = await tx.storeMapping.findFirst({
        where: { brandId, slug: gift.slug, active: true },
        include: { product: true },
      });
      if (giftMapping) {
        cogsCentsTotal += (giftMapping.cogsCents ?? giftMapping.product.cogsCents) * gift.quantity;
        if (!bypassInventory) {
          await tx.product.update({ where: { id: giftMapping.product.id }, data: { masterStock: { decrement: gift.quantity } } });
        }
        resolvedItems.push({
          productId: giftMapping.product.id,
          slug: gift.slug,
          sku: giftMapping.product.sku,
          name: gift === santaGift ? `${giftMapping.product.chemicalName} (Santa's free gift)` : `${giftMapping.product.chemicalName} (free gift)`,
          quantity: gift.quantity,
          unitPriceCents: 0,
          imageUrl: giftMapping.product.imageUrl ?? undefined,
        });
      }
    }
    const freeBacGiftApplied = Boolean(freeBacGift) && resolvedItems.some((item) => item.unitPriceCents === 0 && item.slug === freeBacGift?.slug && !item.name.endsWith("(Santa's free gift)"));
    const santaGiftApplied = Boolean(santaGift) && resolvedItems.some((item) => item.unitPriceCents === 0 && item.name.endsWith("(Santa's free gift)"));

    const marginPercent = org?.minMarginPercent ?? 30;
    const autoApplyCodes = await getAutoApplyCodes(organizationId, contact.id);
    const join25Codes = autoApplyCodes.filter((code) => code.toUpperCase().startsWith(JOIN25_PREFIX));
    // No BOGO / GLP pair / Research Set on EVLV Australia (store-currency.ts).
    const noSitewideEvents = !brandAllowsSitewideEvents(brand);
    const halloweenWindow = evlvHalloweenPromotionOptions({
      active: !noSitewideEvents && (brand?.halloweenBogoActive ?? false),
      startsAt: brand?.halloweenStartsAt,
      endsAt: brand?.halloweenEndsAt,
      brandDomain: brand?.domain,
      multiBuyMode: brand?.multiBuyMode,
    });
    // Kits never take BOGO or Buy 2 Get 1: only single-vial lines count.
    const halloweenPromotion = evaluateHalloweenBogo(couponCartItems.filter((_, i) => !kitFlags[i] && !dropFlags[i]), {
      ...halloweenWindow,
      isWholesale,
    });
    const kitTier = evaluateKitTiers(kitItems, { isWholesale, brandDomain: brand?.domain });
    const hasExclusiveJoin25 = join25Codes.length > 0 && !auSale && !halloweenPromotion.applies && !kitTier.ownsCart;

    const glpPromotion = !hasExclusiveJoin25 && !halloweenPromotion.applies && !kitTier.ownsCart && !noSitewideEvents && (brand?.glpPairActive ?? true)
      ? evaluateGlpPairPromotion(promotionItems, {
          alreadyRedeemed: Boolean(priorPromotionOrder),
          isWholesale,
          minimumMarginPercent: marginPercent,
        })
      : { applies: false as const };

    // This event is exclusive: regular unit prices replace Deal of the Day
    // and quantity-tier prices, so the third and later units stay full price.
    if (glpPromotion.applies && "subtotalCents" in glpPromotion) {
      grossCentsTotal = glpPromotion.subtotalCents;
      for (let i = 0; i < resolvedItems.length; i += 1) {
        resolvedItems[i].unitPriceCents = promotionItems[i].regularUnitPriceCents;
        couponCartItems[i].unitPriceCents = promotionItems[i].regularUnitPriceCents;
      }
    }

    // Research Set — choose 3+, save 30%. Evaluated after GLP so a qualifying
    // GLP pair cart never also triggers the set discount.
    const researchSetItems = couponCartItems.map((item) => ({
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      cogsCents: item.cogsCents,
    }));
    const researchSetPromotion = !hasExclusiveJoin25 && !halloweenPromotion.applies && !kitTier.ownsCart && !glpPromotion.applies
      ? evaluateResearchSetPromotion(researchSetItems, {
          active: !noSitewideEvents && (brand?.researchSetActive ?? false),
          startsAt: brand?.researchSetStartsAt ?? null,
          endsAt: brand?.researchSetEndsAt ?? null,
          isWholesale,
          minimumMarginPercent: marginPercent,
        })
      : { applies: false as const };

    const promotion = halloweenPromotion.applies ? halloweenPromotion : glpPromotion.applies ? glpPromotion : researchSetPromotion;
    // A sitewide event owns the discount slot: BOGO/GLP/Research Set, or the
    // kit sale whenever the cart holds a kit while it is live.
    // The AU Black Friday sale owns it too: its price is already lowered.
    const eventOwnsCart = promotion.applies || kitTier.ownsCart || auSale;

    let effectiveReferral = customerReferral;
    if (!hasExclusiveJoin25 && !effectiveReferral && referralCodeOwner && referralCodeOwner.id !== contact.id && !priorCustomerOrder) {
      effectiveReferral = await tx.customerReferral.create({
        data: { organizationId, brandId, referrerContactId: referralCodeOwner.id, friendContactId: contact.id },
        select: { id: true, referrerContactId: true, referredOrderId: true },
      });
    }
    const referralCodeMatches = Boolean(
      effectiveReferral && referralCodeOwner && effectiveReferral.referrerContactId === referralCodeOwner.id,
    );
    const maximumReferralDiscount = Math.max(0, grossCentsTotal - Math.ceil(cogsCentsTotal * (1 + marginPercent / 100)));
    const eligibleReferral = CUSTOMER_REFERRAL_REWARD_ENABLED && !hasExclusiveJoin25 && !eventOwnsCart && referralCodeMatches && !effectiveReferral?.referredOrderId && !priorCustomerOrder
      && maximumReferralDiscount >= REFERRAL_REWARD_CENTS
      ? effectiveReferral
      : null;

    // An approved affiliate link/code can attribute an order during a
    // sitewide event. The event remains the shopper's only discount; the
    // affiliate is paid from the final amount charged rather than adding a
    // second promotion.
    const affiliate = input.couponCode && !hasExclusiveJoin25 && !eligibleReferral
      ? await tx.affiliate.findFirst({
          where: {
            organizationId,
            status: "APPROVED",
            OR: [
              { couponCode: { equals: input.couponCode, mode: "insensitive" } },
              { slug: { equals: input.couponCode, mode: "insensitive" } },
            ],
          },
        })
      : null;
    const eligibleAffiliate = affiliate && affiliate.contactId !== contact.id ? affiliate : null;
    let commissionCents = 0;

    // Real price-discount coupons -- distinct from the Affiliate lookup
    // above, which only computes commission attribution and never
    // touches price. A code that doesn't exist, is expired, or can't be
    // combined with another one just doesn't apply (checkout never fails
    // over a bad promo code) -- evlv-site's checkout should call
    // /api/store/coupons/validate first so the customer sees why.
    let discountCents = (promotion.applies && "discountCents" in promotion
      ? promotion.discountCents
      : eligibleReferral
      ? REFERRAL_REWARD_CENTS
      : 0) + kitTier.discountCents;
    let couponId: string | undefined;
    // BOGOFRIDAY until Mon Nov 30 11:59 PM PT, B2G1STOCKUP after it.
    let appliedCouponCodes: string | undefined = halloweenPromotion.applies
      ? halloweenPromotion.code
      : glpPromotion.applies ? GLP_PAIR_PROMOTION_CODE
      : researchSetPromotion.applies
      ? RESEARCH_SET_PROMOTION_CODE
      : eligibleReferral
      ? input.couponCode?.trim().toUpperCase()
      : undefined;
    if (auSale) appliedCouponCodes = AU_BF_SALE_PROMOTION_CODE;
    if (kitTier.applies) {
      appliedCouponCodes = appliedCouponCodes ? `${appliedCouponCodes},${KIT_TIER_PROMOTION_CODE}` : KIT_TIER_PROMOTION_CODE;
    }
    // A partner's optional customer discount is never stacked on a sitewide
    // event. During BOGO or another event, their code is attribution only.
    if (eligibleAffiliate && !eventOwnsCart && eligibleAffiliate.customerDiscountPercent > 0) {
      const affiliateDiscount = affiliateDiscountCents(
        grossCentsTotal,
        cogsCentsTotal,
        eligibleAffiliate.customerDiscountPercent,
        org?.minMarginPercent ?? 30,
      );
      discountCents = affiliateDiscount.discountCents;
      appliedCouponCodes = eligibleAffiliate.couponCode;
    }
    // While a sitewide event (BOGO, GLP pair, Research Set) applies, no
    // coupon is evaluated at all -- this is what keeps the lifetime HEROES-
    // service discount from stacking on top of BOGO. Do not loosen this
    // without an explicit HEROES- exclusion.
    // Auto-apply codes (a personal/lifetime deal assigned to this exact
    // contact -- see Coupon.assignedContactId) go first, so a non-stackable
    // personal deal wins over a generic code the customer happens to also
    // type in, and is applied even if they never enter anything at all.
    const requestedCodes = hasExclusiveJoin25
      ? join25Codes
      : eventOwnsCart || eligibleAffiliate || eligibleReferral
      ? []
      : [...autoApplyCodes, ...(input.discountCodes?.filter(Boolean) ?? [])];
    if (!eventOwnsCart && !eligibleAffiliate && !eligibleReferral && requestedCodes.length > 0) {
      const maximumDiscountPercent = wholesale?.status === "APPROVED" ? 40 : 30;
      const { coupons } = await resolveCoupons(organizationId, requestedCodes, grossCentsTotal, contact.id);
      if (coupons.length > 0) {
        // AU welcome 10% keeps its full value at the new AU prices (au-welcome-offer.ts).
        const marginFloor = couponMarginFloorPercent(brand, coupons.map((c) => c.code), org?.minMarginPercent ?? 30);
        const evaluation = evaluateCoupons(coupons, couponCartItems, marginFloor, maximumDiscountPercent);
        discountCents = evaluation.discountCents;
        couponId = evaluation.appliedCoupons[0]?.id;
        appliedCouponCodes = evaluation.appliedCoupons.map((c) => c.code).join(",") || undefined;
        for (const applied of evaluation.appliedCoupons) {
          await tx.coupon.update({ where: { id: applied.id }, data: { redemptionCount: { increment: 1 } } });
        }
      }
    }

    if (freeBacGiftApplied) {
      appliedCouponCodes = appliedCouponCodes ? `${appliedCouponCodes},${FREE_BAC_GIFT_PROMOTION_CODE}` : FREE_BAC_GIFT_PROMOTION_CODE;
    }
    if (santaGiftApplied) {
      appliedCouponCodes = appliedCouponCodes ? `${appliedCouponCodes},${SANTA_GIFT_PROMOTION_CODE}` : SANTA_GIFT_PROMOTION_CODE;
    }

    // Everything downstream (netProfitCents, the merchant fee estimate,
    // giveaway thresholds, the order confirmation total) should reflect
    // what the customer is actually charged, i.e. after the coupon --
    // grossCentsTotal is reassigned here rather than threaded through as
    // a second variable so every existing use below picks it up for free.
    grossCentsTotal = Math.max(0, grossCentsTotal - discountCents);

    if (eligibleAffiliate) {
      // EVLV partner terms: a newly acquired researcher earns the referring
      // partner 30% on their first eligible paid order, followed by 15% on
      // eligible returning paid orders. `priorCustomerOrder` is resolved for
      // this contact earlier in the authoritative checkout transaction, so a
      // shopper cannot receive the first-order rate more than once.
      const baseRate = priorCustomerOrder ? 15 : 30;
      const effectiveRate = Math.max(0, baseRate - eligibleAffiliate.customerDiscountPercent);
      commissionCents = Math.round((grossCentsTotal * effectiveRate) / 100);
    }

    // Calculated after discounts so the free-shipping threshold matches the
    // amount the customer actually owes for products.
    const halloweenLive = halloweenPromotionIsLive(halloweenWindow);
    const freeShippingThresholdCents = halloweenLive
      ? (brand?.halloweenFreeShippingCents ?? FREE_SHIPPING_THRESHOLD_CENTS)
      : FREE_SHIPPING_THRESHOLD_CENTS;
    let shippingCents = grossCentsTotal >= freeShippingThresholdCents ? 0 : flatShippingCents(brand);

    // Card fee only for card payments; P2P orders get the storefront's 5%
    // P2P discount taken off instead (see src/lib/order-profit.ts).
    let { netProfitCents } = computeProductProfit({
      grossCents: grossCentsTotal,
      paymentMethod: input.paymentMethod,
      cogsCents: cogsCentsTotal,
      commissionCents,
    });

    // EVLV Canada is served from the .com catalog. Calculate every promotion
    // against the authoritative USD prices first, then persist and charge the
    // matching CAD amount. The C$5 handling uplift is once per order, never a
    // hidden multiplier on a discount or shipping charge.
    if (canadianCheckout) {
      for (const item of resolvedItems) {
        if (item.unitPriceCents > 0) item.unitPriceCents = cadFromUsdCents(item.unitPriceCents);
      }
      grossCentsTotal = cadFromUsdCents(grossCentsTotal, true);
      shippingCents = cadFromUsdCents(shippingCents);
      discountCents = cadFromUsdCents(discountCents);
      cogsCentsTotal = cadFromUsdCents(cogsCentsTotal);
      commissionCents = cadFromUsdCents(commissionCents);
      netProfitCents = cadFromUsdCents(netProfitCents, true);
    }

    const externalOrderNumber = `STORE-${createId()}`;

    const billingName = [input.billing?.firstName, input.billing?.lastName].filter(Boolean).join(" ") || undefined;

    // Simple velocity check, not a scoring model — several ON_HOLD/
    // PROCESSING orders from the same IP in a short window is exactly the
    // "large first order, mismatched details" kind of thing the existing
    // manual flaggedRisk field already exists for (see orders/actions.ts's
    // setFraudFlag). Staff can always clear it; this never blocks checkout.
    let flaggedRisk = false;
    let riskReason: string | undefined;
    if (input.ipAddress) {
      const windowStart = new Date(Date.now() - FRAUD_VELOCITY_WINDOW_HOURS * 60 * 60 * 1000);
      const recentCount = await tx.order.count({
        where: {
          organizationId,
          ipAddress: input.ipAddress,
          placedAt: { gte: windowStart },
          status: { in: ["ON_HOLD", "PROCESSING"] },
        },
      });
      if (recentCount + 1 >= FRAUD_VELOCITY_THRESHOLD) {
        flaggedRisk = true;
        riskReason = `${recentCount + 1} orders from IP ${input.ipAddress} within ${FRAUD_VELOCITY_WINDOW_HOURS}h`;
      }
    }

    let storeCreditCents = 0;
    if (input.applyStoreCredit && input.storeCreditContactId === contact.id && currency === "USD") {
      // Lock the customer row for the rest of this transaction before we
      // calculate a derived wallet balance. Without this, two tabs could
      // both read the same available amount and overspend it concurrently.
      await tx.$queryRaw(Prisma.sql`SELECT 1 FROM "Contact" WHERE "id" = ${contact.id} FOR UPDATE`);
      const wallet = await tx.storeCreditEntry.aggregate({
        where: { contactId: contact.id, currency: "USD" },
        _sum: { amountCents: true },
      });
      const available = Math.max(0, wallet._sum.amountCents ?? 0);
      storeCreditCents = Math.min(available, grossCentsTotal + shippingCents);
    }

    const order = await tx.order.create({
      data: {
        organizationId,
        brandId,
        contactId: contact.id,
        externalOrderNumber,
        status: "ON_HOLD",
        couponCode: input.couponCode,
        discountCents,
        couponId,
        appliedCouponCodes,
        grossCents: grossCentsTotal,
        currency,
        shippingCents,
        storeCreditCents,
        netProfitCents,
        paymentMethod: input.paymentMethod,
        paymentMemo: input.paymentMemo,
        placedAt: new Date(),
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        flaggedRisk,
        riskReason,
        shipToName: input.shipTo?.name ?? billingName,
        shipToAddress1: input.shipTo?.address1 ?? input.billing?.address1,
        shipToAddress2: input.shipTo?.address2 ?? input.billing?.address2,
        shipToCity: input.shipTo?.city ?? input.billing?.city,
        shipToState: input.shipTo?.state ?? input.billing?.state,
        shipToPostalCode: input.shipTo?.postalCode ?? input.billing?.zip,
        shipToCountry: input.shipTo?.country ?? input.billing?.country,
        // `slug` identifies the storefront variant for downstream Omnisend
        // events, but OrderItem intentionally stores the durable product ID,
        // SKU and name instead. Do not pass the transient storefront field to
        // Prisma because it is not part of the OrderItem schema.
        items: {
          createMany: {
            data: resolvedItems.map(({ slug: _slug, imageUrl: _imageUrl, ...item }) => item),
          },
        },
        notes: input.customerNote ? { create: { body: `Customer note: ${input.customerNote}` } } : undefined,
      },
    });

    if (eligibleReferral) {
      await tx.customerReferral.update({ where: { id: eligibleReferral.id }, data: { referredOrderId: order.id } });
    }

    if (storeCreditCents > 0) {
      await tx.storeCreditEntry.create({
        data: {
          organizationId,
          contactId: contact.id,
          orderId: order.id,
          amountCents: -storeCreditCents,
          currency: "USD",
          kind: "REDEMPTION",
          idempotencyKey: `evlv-credit-redemption:${order.id}`,
          note: `EVLV Credit applied to order ${externalOrderNumber}`,
        },
      });
    }

    // Record the referral for event orders too. commissionCents above is
    // calculated after the event discount, so partners earn only on the
    // product total the customer actually paid.
    if (eligibleAffiliate) {
      await tx.affiliateOrderAttribution.create({
        data: { orderId: order.id, affiliateId: eligibleAffiliate.id, commissionCents },
      });
    }

    return {
      result: {
        id: order.id,
        number: externalOrderNumber,
        orderId: order.id,
        externalOrderNumber,
        grossCents: grossCentsTotal,
        shippingCents,
        storeCreditCents,
        totalCents: grossCentsTotal + shippingCents - storeCreditCents,
        total: ((grossCentsTotal + shippingCents - storeCreditCents) / 100).toFixed(2),
        currency,
        status: order.status,
      },
      contactEmail: contact.email,
      contactName: contact.name ?? billingName,
      resolvedItems,
      grossCentsTotal,
      shippingCents,
    };
  });

  // Best-effort — a failed email should never fail a checkout that already
  // succeeded. Sent after the transaction commits, not inside it: this is a
  // slow network call and has no business holding the DB transaction open.
  sendOrderEmails(organizationId, {
    brandId,
    orderNumber: result.number,
    customerEmail: contactEmail,
    customerName: contactName || contactEmail,
    items: resolvedItems,
    grossCents: grossCentsTotal,
    shippingCents,
    storeCreditCents: result.storeCreditCents,
    currency: result.currency,
    paymentMethod: input.paymentMethod,
    paymentMemo: input.paymentMemo,
  }).catch((err) => console.error("Order confirmation email failed", err));

  if (DROPSHIP_ENABLED) notifySuppliers(organizationId, result.number, resolvedItems).catch((err) => console.error("Supplier notification email failed", err));

  // Report the order to Omnisend for revenue attribution / email flows.
  // Best-effort: a failed push never fails a completed checkout. Only EVLV
  // orders -- the Omnisend account is EVLV's, other storefronts share this
  // checkout. Later status changes are reported by omnisend-order-sync.ts.
  isEvlvBrandId(brandId).then((isEvlv) => isEvlv && pushOrderToOmnisend({
    orderID: result.number,
    email: contactEmail,
    createdAt: new Date().toISOString(),
    currency: result.currency,
    // Omnisend v3 money fields are integer cents. Sending decimal dollars
    // produces a 422 and prevents order/revenue automations from updating.
    orderSum: grossCentsTotal + shippingCents - result.storeCreditCents,
    subTotalSum: grossCentsTotal,
    shippingSum: shippingCents,
    paymentMethod: input.paymentMethod,
    paymentStatus: "awaitingPayment",
    fulfillmentStatus: "unfulfilled",
    // Omnisend rejects (422) any line without variantID. The storefront slug
    // is what the Omnisend product catalog is keyed by, so use it for both.
    products: resolvedItems.map((item) => ({
      productID: item.slug,
      variantID: item.slug,
      sku: item.sku,
      title: item.name,
      quantity: item.quantity,
      price: Math.round(item.unitPriceCents),
    })),
  })).catch((err) => console.error("Omnisend order push failed", err));

  // What Omnisend's Order Confirmation email needs that the order object
  // can't carry: how to pay and which memo to use. Omnisend templates read
  // these as event merge tags. Sent for every EVLV order; nothing in
  // Omnisend listens to it until the Order Confirmation flow is switched on.
  isEvlvBrandId(brandId).then((isEvlv) => isEvlv && pushCustomEventToOmnisend({
    eventName: "order-placed",
    email: contactEmail,
    properties: {
      orderNumber: result.number,
      orderTotal: `$${((grossCentsTotal + shippingCents - result.storeCreditCents) / 100).toFixed(2)}`,
      shippingTotal: shippingCents > 0 ? `$${(shippingCents / 100).toFixed(2)}` : "Free",
      paymentMethod: input.paymentMethod ?? "",
      paymentMemo: input.paymentMemo ?? "",
      itemsText: resolvedItems.map((item) => `${item.name} x${item.quantity}`).join(", "),
    },
  })).catch((err) => console.error("Omnisend order-placed event failed", err));

  enterGiveawayIfQualifying(brandId, contactEmail, grossCentsTotal, result.orderId).catch((err) =>
    console.error("Giveaway entry failed", err)
  );

  return result;
}

// Best-effort, same pattern as the email/push notifications above -- a
// giveaway isn't always running (see GiveawayConfig.enabled), and a failure
// here should never fail a checkout that already succeeded.
async function enterGiveawayIfQualifying(brandId: string, email: string, grossCentsTotal: number, orderId: string): Promise<void> {
  const config = await prisma.giveawayConfig.findUnique({ where: { brandId } });
  if (!config || !config.enabled) return;
  if (grossCentsTotal < config.minOrderCents) return;

  await prisma.giveawayEntry.create({
    data: { brandId, email, method: "PURCHASE", orderId, entryDate: utcDateString() },
  });
}

async function notifySuppliers(
  organizationId: string,
  orderNumber: string,
  items: { name: string; quantity: number; supplierId?: string }[]
): Promise<void> {
  const supplierIds = [...new Set(items.map((i) => i.supplierId).filter((id): id is string => Boolean(id)))];
  if (supplierIds.length === 0) return;

  const suppliers = await prisma.supplier.findMany({ where: { id: { in: supplierIds } } });

  for (const supplier of suppliers) {
    if (!supplier.contactEmail) continue;
    const itemsHtml = items
      .filter((i) => i.supplierId === supplier.id)
      .map((i) => `<li>${escapeHtml(i.name)} x${i.quantity}</li>`)
      .join("");
    await sendTemplate(organizationId, "supplier_new_order", supplier.contactEmail, {
      supplierName: supplier.name,
      orderNumber,
      itemsHtml,
    });
  }
}

interface OrderEmailInput {
  brandId: string;
  orderNumber: string;
  customerEmail: string;
  customerName: string;
  items: { sku: string; name: string; quantity: number; unitPriceCents: number; imageUrl?: string }[];
  grossCents: number;
  shippingCents: number;
  storeCreditCents?: number;
  currency: StoreCurrency;
  paymentMethod?: string;
  paymentMemo?: string;
}

async function sendOrderEmails(organizationId: string, input: OrderEmailInput): Promise<void> {
  const emailBrand = await prisma.brand.findUnique({ where: { id: input.brandId }, select: { slug: true, domain: true } });
  const warrior = emailBrand?.slug === "warrior";
  const itemsHtml = input.items
    .map((i) => {
      const total = `${input.currency === "CAD" ? "C$" : "$"}${((i.unitPriceCents * i.quantity) / 100).toFixed(2)}${input.currency === "CAD" ? " CAD" : ""}`;
      if (!warrior) return `<li>${escapeHtml(i.name)} x${i.quantity} — ${total}</li>`;
      const imageUrl = /^https:\/\//.test(i.imageUrl ?? "")
        ? i.imageUrl!
        : i.imageUrl?.startsWith("/") && emailBrand?.domain
          ? `https://${emailBrand.domain}${i.imageUrl}`
          : "";
      const image = imageUrl ? `<img src="${escapeHtml(imageUrl)}" width="56" alt="${escapeHtml(i.name)}" style="display:block;width:56px;height:56px;object-fit:contain;border:0;">` : "";
      return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 10px;border:1px solid #cbd5cf;border-radius:8px;background:#ffffff;"><tr><td style="width:68px;padding:9px;vertical-align:middle;">${image}</td><td style="padding:9px 8px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:13px;line-height:1.45;color:#26342e;"><strong>${escapeHtml(i.name)}</strong><br><span style="color:#6e7b74;">Qty ${i.quantity}</span></td><td align="right" style="padding:9px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:13px;font-weight:700;color:#203d31;white-space:nowrap;">${total}</td></tr></table>`;
    })
    .join("");
  // Customer-facing total = product revenue + shipping. grossCents itself
  // stays product-only (see the doc comment on Order.shippingCents) --
  // this is purely a display sum for emails/push, never written back.
  const totalCents = Math.max(0, input.grossCents + input.shippingCents - (input.storeCreditCents ?? 0));
  const currencyPrefix = input.currency === "CAD" ? "C$" : "$";
  const currencySuffix = input.currency === "CAD" ? " CAD" : "";
  const totalFormatted = `${currencyPrefix}${(totalCents / 100).toFixed(2)}${currencySuffix}`;
  const shippingFormatted = input.shippingCents > 0 ? `${currencyPrefix}${(input.shippingCents / 100).toFixed(2)}${currencySuffix}` : "Free";
  const vars = {
    customerName: input.customerName,
    customerEmail: input.customerEmail,
    orderNumber: input.orderNumber,
    itemsHtml,
    totalFormatted,
    shippingFormatted,
    paymentMethod: input.paymentMethod ?? "",
    paymentMemo: input.paymentMemo ?? "",
  };

  // With ORDER_EMAILS_VIA=omnisend, EVLV's customer confirmation comes from
  // Omnisend's Order Confirmation flow (the "order-placed" event pushed in
  // runCheckout carries the payment memo). Office copies below still send.
  if (!(await crmSkipsCustomerOrderEmail(input.brandId))) {
    await sendTemplate(organizationId, "order_confirmation_customer", input.customerEmail, vars, { brandId: input.brandId });
  }

  const organization = await prisma.organization.findUnique({ where: { id: organizationId } });
  if (organization?.notifyEmail) {
    await sendTemplate(organizationId, "order_confirmation_office", organization.notifyEmail, vars, { brandId: input.brandId });
  }

  // Fulfillment team notification — set FULFILLMENT_EMAIL in .env to enable
  if (process.env.FULFILLMENT_EMAIL) {
    await sendTemplate(organizationId, "order_confirmation_office", process.env.FULFILLMENT_EMAIL, vars, { brandId: input.brandId });
  }

  await pushNotifyNewOrder({
    orderNumber: input.orderNumber,
    customerName: input.customerName || input.customerEmail,
    totalFormatted,
    itemCount: input.items.reduce((sum, i) => sum + i.quantity, 0),
  });
}
