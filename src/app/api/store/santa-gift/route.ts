import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveHeaderOverride } from "@/lib/store-context";
import {
  santaGiftClaimSeconds,
  santaGiftEndsAt,
  santaGiftIsLive,
  santaGiftMinCents,
  SANTA_GIFT_SLUG,
  signSantaGiftToken,
} from "@/lib/santa-gift";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Santa's gift drop (src/lib/santa-gift.ts).
// GET  -> { live, minSpendCents, claimSeconds, endsAt, gift } for the storefront.
// POST -> { token, expiresAt } signed claim the storefront sends back with
//         the checkout as santaGiftToken. 409 when the drop is not live.

async function loadGift(brandId: string) {
  const mapping = await prisma.storeMapping.findFirst({
    where: { brandId, slug: SANTA_GIFT_SLUG, active: true, storePriceCents: { not: null } },
    include: { product: true },
  });
  if (!mapping) return null;
  return {
    slug: SANTA_GIFT_SLUG,
    name: mapping.product.chemicalName,
    regularPriceCents: mapping.storePriceCents as number,
  };
}

async function liveContext(req: NextRequest) {
  const store = await resolveHeaderOverride(req);
  if (!store) return { store: null, live: false, gift: null };
  const brand = await prisma.brand.findUnique({ where: { id: store.brandId }, select: { slug: true, domain: true } });
  if (!santaGiftIsLive(brand)) return { store, live: false, gift: null };
  const gift = await loadGift(store.brandId);
  return { store, live: Boolean(gift), gift };
}

export async function GET(req: NextRequest) {
  const { store, live, gift } = await liveContext(req);
  if (!store) return NextResponse.json({ error: "Unknown or unauthorized store" }, { status: 401 });
  if (!live) return NextResponse.json({ live: false });
  return NextResponse.json({
    live: true,
    minSpendCents: santaGiftMinCents(),
    claimSeconds: santaGiftClaimSeconds(),
    endsAt: santaGiftEndsAt().toISOString(),
    gift,
  });
}

export async function POST(req: NextRequest) {
  const { store, live } = await liveContext(req);
  if (!store) return NextResponse.json({ error: "Unknown or unauthorized store" }, { status: 401 });
  if (!live) return NextResponse.json({ error: "Santa's gift is not running right now" }, { status: 409 });
  const { token, expiresAt } = signSantaGiftToken(store.brandId);
  return NextResponse.json({ token, expiresAt: expiresAt.toISOString(), minSpendCents: santaGiftMinCents() });
}
