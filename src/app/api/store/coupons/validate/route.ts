import { NextRequest, NextResponse } from "next/server";
import { brandAllowsSitewideEvents } from "@/lib/store-currency";
import { auBlackFridaySaleApplies, auBlackFridayUnitPriceCents, AU_BF_SALE_LABEL, AU_BF_SALE_PROMOTION_CODE, AU_BF_SALE_PROMOTION_ID } from "@/lib/au-black-friday-sale";
import { WHOLESALE_ENABLED } from "@/lib/features";
import { CUSTOMER_REFERRAL_REWARD_ENABLED, REFERRAL_REWARD_CENTS } from "@/lib/customer-referral";
import { z } from "zod";
import { resolveHeaderOverride } from "@/lib/store-context";
import { prisma } from "@/lib/prisma";
import { dealDayString } from "@/lib/deal-day";
import { auDropSkipsMultiBuy } from "@/lib/au-stockup-offer";
import { splitFreeBacGift } from "@/lib/free-bac-gift";
import { splitSantaGift } from "@/lib/santa-gift";
import { resolveCoupons, evaluateCoupons, getAutoApplyCodes, type CouponCartItem } from "@/lib/coupon-engine";
import { getDealRetailUnitPriceCents, getRetailUnitPriceCents, tenPackPercentForBrand } from "@/lib/quantity-pricing";
import {
  evaluateGlpPairPromotion,
  GLP_PAIR_PROMOTION_CODE,
  GLP_PAIR_PROMOTION_ID,
  GLP_PAIR_PROMOTION_LABEL,
  type GlpPairPromotionItem,
} from "@/lib/glp-pair-promotion";
import {
  evaluateResearchSetPromotion,
  RESEARCH_SET_PROMOTION_CODE,
  RESEARCH_SET_PROMOTION_ID,
  RESEARCH_SET_PROMOTION_LABEL,
} from "@/lib/research-set-promotion";
import { affiliateDiscountCents } from "@/lib/affiliate-program";
import { JOIN25_PREFIX, JOIN25_PERCENT } from "@/lib/welcome-coupon";
import { evaluateHalloweenBogo, evlvHalloweenPromotionOptions, HALLOWEEN_BOGO_PROMOTION_ID } from "@/lib/halloween-bogo-promotion";
import { couponMarginFloorPercent } from "@/lib/au-welcome-offer";
import { evaluateKitTiers, isKitLine, KIT_TIER_PROMOTION_CODE, KIT_TIER_PROMOTION_ID, KIT_TIER_PROMOTION_LABEL, type KitTierItem } from "@/lib/kit-tier-promotion";

const bodySchema = z.object({
  items: z.array(z.object({ slug: z.string().min(1), quantity: z.number().int().positive() })).min(1),
  code: z.string().optional(),
  codes: z.array(z.string()).optional(),
  // When the storefront knows who's checking out (logged in, or entered
  // their email at checkout), pass it so a personal/lifetime-deal coupon
  // assigned to this exact customer (Coupon.assignedContactId) is detected
  // and previewed automatically -- no code needs to be typed for that one.
  customerEmail: z.string().email().optional(),
  wholesaleCheckout: z.boolean().optional(),
  // Santa's gift drop claim: its $0 BAC unit is never priced (santa-gift.ts).
  santaGiftToken: z.string().max(512).optional(),
});

// POST /api/store/coupons/validate — a dry-run preview for the storefront's
// checkout/cart page: given the cart and one or more coupon codes, returns
// exactly what runCheckout() in order-engine.ts would apply, without
// creating an order, touching stock, or bumping redemptionCount. Same
// resolveCoupons()/evaluateCoupons() calls as the real checkout path, so
// this can never show a discount that checkout then refuses to honor.
export async function POST(req: NextRequest) {
  const store = await resolveHeaderOverride(req);
  if (!store) {
    return NextResponse.json({ error: "Unknown or unauthorized store" }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", detail: parsed.error.flatten() }, { status: 400 });
  }

  let contactId: string | undefined;
  if (parsed.data.customerEmail) {
    const contact = await prisma.contact.findUnique({
      where: { organizationId_email: { organizationId: store.organizationId, email: parsed.data.customerEmail.toLowerCase().trim() } },
      select: { id: true },
    });
    contactId = contact?.id;
  }

  // EVLV Australia Black Friday: same lowered price runCheckout() charges.
  const saleBrand = await prisma.brand.findUnique({ where: { id: store.brandId }, select: { slug: true, domain: true } });
  const auSale = auBlackFridaySaleApplies(saleBrand);
  const tenPackPercent = tenPackPercentForBrand(saleBrand);

  const couponCartItems: CouponCartItem[] = [];
  const promotionItems: GlpPairPromotionItem[] = [];
  // Same kit rule as runCheckout(): retail 10-vial kits never take BOGO.
  const kitFlags: boolean[] = [];
  // AU: drop-priced vials stay out of Buy 2 Get 1 (au-stockup-offer.ts).
  const dropFlags: boolean[] = [];
  const kitItems: KitTierItem[] = [];
  let subtotalCents = 0;

  // Same as runCheckout(): the today-only free BAC water unit is never priced.
  const giftBrand = await prisma.brand.findUnique({ where: { id: store.brandId }, select: { slug: true, domain: true } });
  const { items: afterBacGift } = splitFreeBacGift(parsed.data.items, { brand: giftBrand, isWholesale: parsed.data.wholesaleCheckout === true });
  // Preview only: an expired claim just prices the vial (checkout refuses it).
  let pricedItems = afterBacGift;
  try {
    pricedItems = splitSantaGift(afterBacGift, {
      token: parsed.data.santaGiftToken,
      brandId: store.brandId,
      brand: giftBrand,
      isWholesale: parsed.data.wholesaleCheckout === true,
    }).items;
  } catch {
    pricedItems = afterBacGift;
  }

  for (const item of pricedItems) {
    const quantity = Math.max(1, Math.floor(item.quantity));
    const mapping = await prisma.storeMapping.findFirst({
      where: { brandId: store.brandId, slug: item.slug, active: true },
      include: { product: true },
    });
    if (!mapping || mapping.storePriceCents == null) continue; // ignore unknown lines, same tolerance as checkout would hit later

    const dealActive = mapping.dealDate === dealDayString() && mapping.dealPriceCents != null;
    const retailUnitPriceCents = auSale
      ? auBlackFridayUnitPriceCents(mapping.storePriceCents)
      : dealActive ? (mapping.dealPriceCents as number) : mapping.storePriceCents;
    const unitPriceCents = dealActive && !auSale
      ? getDealRetailUnitPriceCents(retailUnitPriceCents, quantity, mapping.retailCasePriceCents, tenPackPercent)
      : getRetailUnitPriceCents(retailUnitPriceCents, quantity, mapping.retailCasePriceCents, tenPackPercent);

    subtotalCents += unitPriceCents * quantity;
    couponCartItems.push({
      productId: mapping.product.id,
      quantity,
      unitPriceCents,
      cogsCents: mapping.cogsCents ?? mapping.product.cogsCents,
    });
    const kitLine = isKitLine(quantity, mapping.retailCasePriceCents);
    kitFlags.push(kitLine);
    dropFlags.push(auDropSkipsMultiBuy(saleBrand) && dealActive);
    if (kitLine) kitItems.push({ quantity, unitPriceCents, wholesaleCasePriceCents: mapping.wholesaleCasePriceCents });
    promotionItems.push({
      slug: item.slug,
      quantity,
      productId: mapping.product.id,
      regularUnitPriceCents: mapping.storePriceCents,
      cogsCents: mapping.cogsCents ?? mapping.product.cogsCents,
    });
  }

  if (couponCartItems.length === 0) {
    return NextResponse.json({ error: "No valid items in cart" }, { status: 422 });
  }

  const [org, brand, wholesale] = await Promise.all([
    prisma.organization.findUnique({ where: { id: store.organizationId } }),
    prisma.brand.findUnique({
      where: { id: store.brandId },
      select: { slug: true, domain: true, researchSetActive: true, researchSetStartsAt: true, researchSetEndsAt: true, glpPairActive: true, halloweenBogoActive: true, halloweenStartsAt: true, halloweenEndsAt: true, multiBuyMode: true },
    }),
    contactId
      ? prisma.wholesalePartner.findUnique({ where: { contactId }, select: { status: true } })
      : Promise.resolve(null),
  ]);
  const alreadyRedeemed = contactId
    ? Boolean(await prisma.order.findFirst({
        where: {
          organizationId: store.organizationId,
          contactId,
          appliedCouponCodes: { contains: GLP_PAIR_PROMOTION_CODE },
          status: { not: "REFUNDED" },
        },
        select: { id: true },
      }))
    : false;
  const isWholesale = WHOLESALE_ENABLED && parsed.data.wholesaleCheckout === true && wholesale?.status === "APPROVED";
  const marginPercent = org?.minMarginPercent ?? 30;

  const autoApplyCodes = await getAutoApplyCodes(store.organizationId, contactId);
  const join25Code = autoApplyCodes.find((code) => code.toUpperCase().startsWith(JOIN25_PREFIX));
  const halloweenPromotion = evaluateHalloweenBogo(couponCartItems.filter((_, i) => !kitFlags[i] && !dropFlags[i]), {
    ...evlvHalloweenPromotionOptions({
      active: brandAllowsSitewideEvents(brand) && (brand?.halloweenBogoActive ?? false),
      startsAt: brand?.halloweenStartsAt,
      endsAt: brand?.halloweenEndsAt,
      brandDomain: brand?.domain,
      multiBuyMode: brand?.multiBuyMode,
    }),
    isWholesale,
  });
  // Wholesale carts skip kit lines entirely (case pricing applies instead).
  const kitTier = evaluateKitTiers(isWholesale ? [] : kitItems, { isWholesale, brandDomain: brand?.domain });
  if (halloweenPromotion.applies || kitTier.ownsCart) {
    // The verified service (HEROES-) discount never stacks with BOGO: the
    // real checkout in order-engine.ts drops every coupon while a sitewide
    // event applies. Flag it here so the storefront can tell a verified
    // customer why their 25% is not on this order.
    const typedForBogo = [parsed.data.code, ...(parsed.data.codes ?? [])].filter(Boolean) as string[];
    const heroesDiscountPaused = [...autoApplyCodes, ...typedForBogo].some((c) => /^HEROES-/i.test(c.trim()));
    const discountCents = halloweenPromotion.discountCents + kitTier.discountCents;
    const appliedCoupons = [
      ...(halloweenPromotion.applies ? [{ code: halloweenPromotion.code, label: halloweenPromotion.label }] : []),
      ...(kitTier.ownsCart ? [{ code: KIT_TIER_PROMOTION_CODE, label: KIT_TIER_PROMOTION_LABEL }] : []),
    ];
    const labels = [
      ...(halloweenPromotion.applies ? [`${halloweenPromotion.label} · ${halloweenPromotion.freeUnits} free`] : []),
      ...(kitTier.ownsCart ? [`${kitTier.totalKits} kit${kitTier.totalKits === 1 ? "" : "s"} · ${kitTier.percent}% off each kit`] : []),
    ];
    return NextResponse.json({
      heroesDiscountPaused,
      valid: true,
      discountCents,
      subtotalCents,
      totalCents: Math.max(0, subtotalCents - discountCents),
      appliedCoupons,
      // BOGO keeps its id when it applies so existing storefront code keeps
      // working; a kits-only cart reports the kit sale.
      automaticPromotion: halloweenPromotion.applies ? HALLOWEEN_BOGO_PROMOTION_ID : KIT_TIER_PROMOTION_ID,
      // "bogo" until Mon Nov 30 11:59 PM PT, then "b2g1" (Buy 2, Get 1 Free).
      dealKind: halloweenPromotion.kind,
      promotionLabel: labels.join(" + "),
      kitTier: kitTier.ownsCart ? { kits: kitTier.totalKits, percent: kitTier.percent, discountCents: kitTier.discountCents } : null,
      bogoDiscountCents: halloweenPromotion.discountCents,
      flooredByMargin: false,
      maximumDiscountPercent: halloweenPromotion.applies ? (halloweenPromotion.kind === "b2g1" ? 40 : 50) : 40,
      stackingDisabled: true,
      errors: [],
    });
  }

  // AU Black Friday owns the discount slot: the price is already 20% lower,
  // so no code, JOIN25, referral or partner discount is previewed on top.
  if (auSale) {
    return NextResponse.json({
      valid: true,
      discountCents: 0,
      subtotalCents,
      totalCents: subtotalCents,
      appliedCoupons: [{ code: AU_BF_SALE_PROMOTION_CODE, label: AU_BF_SALE_LABEL }],
      automaticPromotion: AU_BF_SALE_PROMOTION_ID,
      promotionLabel: `${AU_BF_SALE_LABEL} applied`,
      flooredByMargin: false,
      maximumDiscountPercent: 0,
      stackingDisabled: true,
      errors: [],
    });
  }

  // Personal JOIN25 remains unused while the stronger seasonal BOGO is
  // active, then resumes auto-applying after the event.
  if (join25Code) {
    const { coupons } = await resolveCoupons(store.organizationId, [join25Code], subtotalCents, contactId);
    const evaluation = evaluateCoupons(coupons, couponCartItems, marginPercent, 30);
    return NextResponse.json({
      valid: true,
      discountCents: evaluation.discountCents,
      subtotalCents,
      totalCents: Math.max(0, subtotalCents - evaluation.discountCents),
      appliedCoupons: evaluation.appliedCoupons,
      automaticPromotion: "JOIN25_FIRST_ORDER",
      promotionLabel: `${JOIN25_PERCENT}% first-order flyer reward applied`,
      flooredByMargin: evaluation.flooredByMargin,
      maximumDiscountPercent: 30,
      stackingDisabled: true,
      errors: [],
    });
  }

  // GLP Pair event — second same-item 70% off. Overridden by glpPairActive flag.
  const glpPromotion = brandAllowsSitewideEvents(brand) && (brand?.glpPairActive ?? true)
    ? evaluateGlpPairPromotion(promotionItems, {
        alreadyRedeemed,
        isWholesale,
        minimumMarginPercent: marginPercent,
      })
    : { applies: false };

  if (glpPromotion.applies && "discountCents" in glpPromotion) {
    return NextResponse.json({
      valid: true,
      discountCents: glpPromotion.discountCents,
      subtotalCents: glpPromotion.subtotalCents,
      totalCents: glpPromotion.totalCents,
      appliedCoupons: [{ code: GLP_PAIR_PROMOTION_CODE, label: GLP_PAIR_PROMOTION_LABEL }],
      automaticPromotion: GLP_PAIR_PROMOTION_ID,
      promotionLabel: GLP_PAIR_PROMOTION_LABEL,
      flooredByMargin: glpPromotion.flooredByMargin,
      maximumDiscountPercent: 35,
      errors: [],
    });
  }

  // Research Set — choose 3+, save 30%.
  const researchSetItems = couponCartItems.map((item) => ({
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    cogsCents: item.cogsCents,
  }));
  const researchSetPromotion = evaluateResearchSetPromotion(researchSetItems, {
    active: brandAllowsSitewideEvents(brand) && (brand?.researchSetActive ?? false),
    startsAt: brand?.researchSetStartsAt ?? null,
    endsAt: brand?.researchSetEndsAt ?? null,
    isWholesale,
    minimumMarginPercent: marginPercent,
  });

  if (researchSetPromotion.applies) {
    return NextResponse.json({
      valid: true,
      discountCents: researchSetPromotion.discountCents,
      subtotalCents: researchSetPromotion.subtotalCents,
      totalCents: researchSetPromotion.totalCents,
      appliedCoupons: [{ code: RESEARCH_SET_PROMOTION_CODE, label: RESEARCH_SET_PROMOTION_LABEL }],
      automaticPromotion: RESEARCH_SET_PROMOTION_ID,
      promotionLabel: RESEARCH_SET_PROMOTION_LABEL,
      flooredByMargin: researchSetPromotion.flooredByMargin,
      maximumDiscountPercent: 30,
      errors: [],
    });
  }

  const typedCode = parsed.data.code?.trim();
  if (typedCode) {
    const customerReferral = contactId
      ? await prisma.customerReferral.findUnique({
          where: { friendContactId: contactId },
          include: { referrer: { select: { referralCode: true } } },
        })
      : null;
    const referralCodeOwner = await prisma.contact.findFirst({
      where: { organizationId: store.organizationId, referralCode: { equals: typedCode, mode: "insensitive" } },
      select: { id: true },
    });
    const priorOrder = contactId
      ? await prisma.order.findFirst({
          where: { organizationId: store.organizationId, contactId, status: { not: "REFUNDED" } },
          select: { id: true },
        })
      : null;
    const referralMatches = Boolean(
      contactId
      && referralCodeOwner
      && referralCodeOwner.id !== contactId
      && (!customerReferral || customerReferral.referrerContactId === referralCodeOwner.id),
    );
    const cogsCents = couponCartItems.reduce((sum, item) => sum + item.cogsCents * item.quantity, 0);
    const maximumReferralDiscount = Math.max(0, subtotalCents - Math.ceil(cogsCents * (1 + (org?.minMarginPercent ?? 30) / 100)));
    if (CUSTOMER_REFERRAL_REWARD_ENABLED && referralMatches && !customerReferral?.referredOrderId && !priorOrder && maximumReferralDiscount >= REFERRAL_REWARD_CENTS) {
      return NextResponse.json({
        valid: true,
        discountCents: REFERRAL_REWARD_CENTS,
        subtotalCents,
        totalCents: Math.max(0, subtotalCents - REFERRAL_REWARD_CENTS),
        appliedCoupons: [{ code: typedCode.toUpperCase(), label: "$15 friend referral" }],
        promotionLabel: "$15 friend referral",
        flooredByMargin: false,
        maximumDiscountPercent: 30,
        errors: [],
      });
    }

    const affiliate = await prisma.affiliate.findFirst({
      where: {
        organizationId: store.organizationId,
        status: "APPROVED",
        OR: [
          { couponCode: { equals: typedCode, mode: "insensitive" } },
          { slug: { equals: typedCode, mode: "insensitive" } },
        ],
      },
      select: { couponCode: true, customerDiscountPercent: true },
    });
    if (affiliate) {
      const cogsCents = couponCartItems.reduce((sum, item) => sum + item.cogsCents * item.quantity, 0);
      const result = affiliateDiscountCents(
        subtotalCents,
        cogsCents,
        affiliate.customerDiscountPercent,
        org?.minMarginPercent ?? 30,
      );
      return NextResponse.json({
        valid: true,
        discountCents: result.discountCents,
        subtotalCents,
        totalCents: Math.max(0, subtotalCents - result.discountCents),
        appliedCoupons: [{ code: affiliate.couponCode, label: "Partner reward" }],
        promotionLabel: affiliate.customerDiscountPercent > 0 ? `${affiliate.customerDiscountPercent}% partner reward` : "Partner code applied",
        flooredByMargin: result.flooredByMargin,
        maximumDiscountPercent: 30,
        errors: [],
      });
    }
  }

  const codes = [
    ...autoApplyCodes,
    ...(parsed.data.code ? [parsed.data.code] : []),
    ...(parsed.data.codes ?? []),
  ];
  if (codes.length === 0) {
    return NextResponse.json({ valid: false, discountCents: 0, subtotalCents, totalCents: subtotalCents, appliedCoupons: [], errors: [] });
  }

  const { coupons, errors: resolveErrors } = await resolveCoupons(store.organizationId, codes, subtotalCents, contactId);

  // Auto-apply codes that didn't resolve (e.g. already used up) shouldn't
  // surface as a visible "error" to the customer -- they never typed
  // anything for those, so there's nothing for them to fix. Only codes the
  // customer actually entered themselves get shown as an error.
  const typedCodes = new Set(
    [...(parsed.data.code ? [parsed.data.code] : []), ...(parsed.data.codes ?? [])].map((c) => c.trim().toUpperCase())
  );
  const visibleErrors = resolveErrors.filter((e) => typedCodes.has(e.code.trim().toUpperCase()));

  if (coupons.length === 0) {
    return NextResponse.json({
      valid: false,
      discountCents: 0,
      subtotalCents,
      totalCents: subtotalCents,
      appliedCoupons: [],
      errors: visibleErrors,
    });
  }

  const maximumDiscountPercent = wholesale?.status === "APPROVED" ? 40 : 30;
  // AU welcome 10% keeps its full value at the new AU prices (au-welcome-offer.ts).
  const marginFloor = couponMarginFloorPercent(brand, coupons.map((c) => c.code), org?.minMarginPercent ?? 30);
  const evaluation = evaluateCoupons(coupons, couponCartItems, marginFloor, maximumDiscountPercent);

  return NextResponse.json({
    valid: evaluation.discountCents > 0 || visibleErrors.length === 0,
    discountCents: evaluation.discountCents,
    subtotalCents,
    totalCents: Math.max(0, subtotalCents - evaluation.discountCents),
    appliedCoupons: evaluation.appliedCoupons,
    flooredByMargin: evaluation.flooredByMargin,
    maximumDiscountPercent,
    errors: visibleErrors,
  });
}
