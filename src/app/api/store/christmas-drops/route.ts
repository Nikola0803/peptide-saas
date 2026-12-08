import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveHeaderOverride } from "@/lib/store-context";
import { addDealDays, dealDayEnd, dealDayStart, dealDayString } from "@/lib/deal-day";
import { isEvlvAuBrand } from "@/lib/au-stockup-offer";
import { brandGetsFreeBacGift, christmasGiftDays, freeBacGiftIsLive, FREE_BAC_GIFT_SLUG } from "@/lib/free-bac-gift";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/store/christmas-drops -- the storefront's Christmas drop calendar.
//
// A "drop" is just a scheduled Deal of the Day (StoreMapping.dealDate +
// dealPriceCents), so checkout already charges it on its day. This endpoint
// only describes the calendar for display:
//   today  -- today's drop (same data as /api/store/deal-of-the-day) or null
//   days   -- every day of the brand's calendar with its state.
//             Past days show what dropped. US future days stay hidden (only
//             "a drop is coming" + whether it's a free gift day); AU names
//             every day's compound up front.
//   gift   -- whether the free BAC water gift is live today and its end.
// Returns { live: false } outside the window or when CHRISTMAS_DROPS=0.

const CALENDAR_START = "2026-12-02";
const CALENDAR_END = "2026-12-10"; // Nikola Dec 2: drops start today, run to Dec 10
// EVLV Australia (Nikola Dec 8): a 9-day calendar Dec 8-16 that names every
// day's compound up front (no "Surprise" days). Prices still only apply on
// their own day, because each drop is that day's Deal of the Day.
const AU_CALENDAR_START = "2026-12-08";
const AU_CALENDAR_END = "2026-12-16";

type DayState = "past" | "today" | "upcoming";

export async function GET(req: NextRequest) {
  const store = await resolveHeaderOverride(req);
  if (!store) {
    return NextResponse.json({ error: "Unknown or unauthorized store" }, { status: 401 });
  }

  const today = dealDayString();
  if (process.env.CHRISTMAS_DROPS === "0") {
    return NextResponse.json({ live: false });
  }

  const brand = await prisma.brand.findUnique({ where: { id: store.brandId }, select: { slug: true, domain: true } });
  const au = isEvlvAuBrand(brand);
  const calendarStart = au ? AU_CALENDAR_START : CALENDAR_START;
  const calendarEnd = au ? AU_CALENDAR_END : CALENDAR_END;
  if (today > calendarEnd) return NextResponse.json({ live: false });
  // AU shows every day's compound; US keeps future days a surprise.
  const revealUpcoming = au;
  const dayList: string[] = [];
  for (let d = calendarStart; d <= calendarEnd; d = addDealDays(d, 1)) dayList.push(d);

  const mappings = await prisma.storeMapping.findMany({
    where: { brandId: store.brandId, active: true, dealDate: { in: dayList }, dealPriceCents: { not: null } },
    include: { product: true },
  });
  const byDay = new Map(mappings.map((m) => [m.dealDate as string, m]));

  const giftBrand = brandGetsFreeBacGift(brand) && (brand?.slug === "evlv" || brand?.domain?.replace(/^www\./, "") === "evlvpeptides.com");
  const giftDays = giftBrand ? new Set(christmasGiftDays()) : new Set<string>();

  const describe = (m: (typeof mappings)[number]) => {
    const regular = m.storePriceCents ?? 0;
    const deal = m.dealPriceCents as number;
    return {
      slug: m.slug as string,
      name: m.product.chemicalName,
      imageUrl: m.product.imageUrl ?? undefined,
      dealPriceCents: deal,
      regularPriceCents: regular,
      percentOff: regular > 0 ? Math.round((1 - deal / regular) * 100) : 0,
    };
  };

  const days = dayList.map((date) => {
    const state: DayState = date < today ? "past" : date === today ? "today" : "upcoming";
    const m = byDay.get(date);
    return {
      date,
      state,
      hasDrop: Boolean(m && m.slug && m.storePriceCents != null),
      giftDay: giftDays.has(date),
      drop: m && m.slug && m.storePriceCents != null && (state !== "upcoming" || revealUpcoming) ? describe(m) : null,
    };
  });

  const todayMapping = byDay.get(today);
  const todayDrop =
    todayMapping && todayMapping.slug && todayMapping.storePriceCents != null
      ? { ...describe(todayMapping), endsAt: dealDayEnd(today).toISOString() }
      : null;
  const giftLive = giftBrand && freeBacGiftIsLive(Date.now(), brand);
  const nextGiftDay = [...giftDays].find((d) => d > today) ?? null;

  return NextResponse.json({
    live: true,
    startDate: calendarStart,
    endDate: calendarEnd,
    today: todayDrop,
    dayStartsAt: dealDayStart(today).toISOString(),
    endsAt: dealDayEnd(today).toISOString(),
    days,
    gift: {
      live: giftLive,
      slug: FREE_BAC_GIFT_SLUG,
      endsAt: giftLive ? dealDayEnd(today).toISOString() : null,
      nextDay: nextGiftDay,
    },
  });
}
