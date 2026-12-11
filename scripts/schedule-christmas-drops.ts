import { PrismaClient } from "@prisma/client";
import usPlan from "../prisma/christmas-drops.json";
import auPlan from "../prisma/christmas-drops-au.json";

// Schedules the Christmas daily drops from prisma/christmas-drops.json
// (EVLV US), or prisma/christmas-drops-au.json with --plan=au (EVLV Australia).
// Each drop is a normal Deal of the Day (StoreMapping.dealDate +
// dealPriceCents), so checkout charges it only on its day (US Eastern, see
// src/lib/deal-day.ts) and the storefront reads it from
// /api/store/christmas-drops.
//
// Safety:
//  - Dry run by default. Prints every day, price, cost and margin.
//  - A day whose drop price is below cost * (1 + org minMarginPercent) is
//    refused and left unscheduled.
//  - Any other product already holding one of these dates is cleared first,
//    the same as the Promotions page does.
//
//   npm run db:drops:christmas             -> dry run
//   npm run db:drops:christmas -- --apply  -> writes the schedule
//   npm run db:drops:christmas -- --plan=au [--apply]  -> same for EVLV Australia
//   npm run db:drops:christmas -- --clear  -> lists (with --apply removes) every drop on the plan's dates

type PlanDay = { date: string; slug: string; percentOff: number };
const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");
const clear = process.argv.includes("--clear");
const plan = process.argv.includes("--plan=au") ? auPlan : usPlan;
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

async function main() {
  const { brand: brandSlug, days } = plan as { brand: string; days: PlanDay[] };

  const seen = new Set<string>();
  for (const d of days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) throw new Error(`Bad date ${d.date}`);
    if (seen.has(d.slug)) throw new Error(`${d.slug} is in the plan twice; a product can hold only one drop date`);
    if (!(d.percentOff > 0 && d.percentOff < 60)) throw new Error(`${d.date}: percentOff must be between 1 and 59`);
    seen.add(d.slug);
  }

  const org = await prisma.organization.findUnique({ where: { slug: "evlv" } });
  if (!org) throw new Error("EVLV organization is missing");
  const brand = await prisma.brand.findUnique({
    where: { organizationId_slug: { organizationId: org.id, slug: brandSlug } },
  });
  if (!brand) throw new Error(`Brand ${brandSlug} is missing`);
  const dates = days.map((d) => d.date);

  if (clear) {
    const holders = await prisma.storeMapping.findMany({ where: { brandId: brand.id, dealDate: { in: dates } } });
    for (const h of holders) console.log(`${apply ? "CLEAR" : "would clear"}  ${h.dealDate}  ${h.slug}`);
    if (apply) {
      await prisma.storeMapping.updateMany({
        where: { brandId: brand.id, dealDate: { in: dates } },
        data: { dealDate: null, dealPriceCents: null },
      });
    }
    console.log(apply ? `Cleared ${holders.length}.` : "Dry run only. Add --apply to clear.");
    return;
  }

  const mappings = await prisma.storeMapping.findMany({
    where: { brandId: brand.id, slug: { in: days.map((d) => d.slug) } },
    include: { product: true },
  });
  const bySlug = new Map(mappings.map((m) => [m.slug, m]));
  const minMargin = org.minMarginPercent;

  let ok = 0;
  const problems: string[] = [];
  const ready: Array<{ day: PlanDay; mappingId: string; drop: number }> = [];
  console.log(`Brand ${brand.name} (${brandSlug}), floor = cost + ${minMargin}%\n`);
  console.log("date        product                       regular     drop  off      cost  margin  10-pack/vial");
  for (const d of days) {
    const m = bySlug.get(d.slug);
    if (!m || m.storePriceCents == null) {
      problems.push(`${d.date} ${d.slug}: not on this brand or has no price`);
      continue;
    }
    if (!m.active) problems.push(`${d.date} ${d.slug}: mapping is inactive (the drop would not show)`);
    const regular = m.storePriceCents;
    const drop = Math.round((regular * (100 - d.percentOff)) / 100);
    const cost = m.cogsCents ?? m.product.cogsCents;
    const floor = Math.ceil(cost * (1 + minMargin / 100));
    const margin = drop > 0 ? Math.round(((drop - cost) / drop) * 100) : 0;
    // Same rule as getDealRetailUnitPriceCents in src/lib/quantity-pricing.ts.
    const packVial = Math.min(
      m.retailCasePriceCents != null ? m.retailCasePriceCents / 10 : Infinity,
      Math.round((drop * 90) / 100),
    );
    const flag = drop < floor ? "  REFUSED: below cost floor" : packVial < floor ? "  note: 10-pack below floor" : "";
    console.log(
      `${d.date}  ${d.slug.padEnd(28)} ${money(regular).padStart(8)} ${money(drop).padStart(8)} ${String(d.percentOff).padStart(3)}% ${money(cost).padStart(9)} ${String(margin).padStart(5)}%  ${money(packVial).padStart(10)}${flag}`,
    );
    if (drop < floor) {
      problems.push(`${d.date} ${d.slug}: ${money(drop)} is below the floor ${money(floor)}`);
      continue;
    }
    ok += 1;
    ready.push({ day: d, mappingId: m.id, drop });
  }

  // A partially written calendar is worse than no calendar. Validate every
  // day first, then write only when the complete plan is safe to publish.
  if (apply && problems.length > 0) {
    throw new Error(`Refusing to apply an incomplete Christmas plan (${problems.length} problem(s)). Fix the plan and run the dry run again.`);
  }

  if (apply) {
    for (const { day, mappingId, drop } of ready) {
      await prisma.$transaction([
        prisma.storeMapping.updateMany({
          where: { brandId: brand.id, dealDate: day.date, NOT: { id: mappingId } },
          data: { dealDate: null, dealPriceCents: null },
        }),
        prisma.storeMapping.update({ where: { id: mappingId }, data: { dealDate: day.date, dealPriceCents: drop } }),
      ]);
    }
  }

  console.log(`\n${ok} ${apply ? "scheduled" : "ready to schedule"}, ${problems.length} problem(s).`);
  for (const p of problems) console.log(`  - ${p}`);
  if (!apply) console.log("Dry run only. Re-run with --apply to save.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
