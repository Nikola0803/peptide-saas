import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Warrior Distributions reuses EVLV's catalog and pricing exactly -- it's a
// reskin, not a separate product line (see evlv-site's src/lib/brand.ts).
// So unlike seed-evlv-au.ts/seed-zoonetics.ts there's no separate price list
// here: every active US StoreMapping is cloned onto the new Warrior brand
// with identical storePriceCents/retailCasePriceCents/wholesaleCasePriceCents/
// cogsCents. Deal-of-the-day fields are intentionally NOT copied -- those are
// EVLV's own time-boxed campaigns (e.g. Christmas drops) and Warrior should
// not silently inherit whatever flash price happens to be running on EVLV
// the day this is run.
async function main() {
  const organization = await prisma.organization.findUnique({ where: { slug: "evlv" } });
  if (!organization) throw new Error('EVLV organization is missing. Run "npm run db:seed:evlv" first.');

  const usBrand = await prisma.brand.findUnique({
    where: { organizationId_slug: { organizationId: organization.id, slug: "evlv" } },
  });
  if (!usBrand) throw new Error('EVLV US brand is missing. Run "npm run db:seed:evlv" first.');

  const brand = await prisma.brand.upsert({
    where: { organizationId_slug: { organizationId: organization.id, slug: "warrior" } },
    update: {
      name: "Warrior Distributions",
      domain: "warriordistributions.com",
      supportEmail: "warriordistributions@gmail.com",
      senderName: "Warrior Distributions",
      emailFrom: "warriordistributions@gmail.com",
      emailAccentColor: "#324f76",
      status: "CONNECTED",
    },
    create: {
      organizationId: organization.id,
      slug: "warrior",
      name: "Warrior Distributions",
      domain: "warriordistributions.com",
      supportEmail: "warriordistributions@gmail.com",
      senderName: "Warrior Distributions",
      emailFrom: "warriordistributions@gmail.com",
      emailAccentColor: "#324f76",
      status: "CONNECTED",
      verifiedAt: new Date(),
      lastSyncedAt: new Date(),
    },
  });

  await prisma.trackingConfig.upsert({ where: { brandId: brand.id }, update: {}, create: { brandId: brand.id } });

  const sourceMappings = await prisma.storeMapping.findMany({ where: { brandId: usBrand.id, active: true } });

  let created = 0;
  let updated = 0;
  const skipped: string[] = [];

  for (const source of sourceMappings) {
    if (!source.slug) {
      skipped.push(source.externalProductId);
      continue;
    }
    const existedBefore = await prisma.storeMapping.findUnique({
      where: { brandId_slug: { brandId: brand.id, slug: source.slug } },
    });
    await prisma.storeMapping.upsert({
      where: { brandId_slug: { brandId: brand.id, slug: source.slug } },
      update: {
        productId: source.productId,
        storePriceCents: source.storePriceCents,
        retailCasePriceCents: source.retailCasePriceCents,
        wholesaleCasePriceCents: source.wholesaleCasePriceCents,
        cogsCents: source.cogsCents,
        active: true,
      },
      create: {
        brandId: brand.id,
        productId: source.productId,
        externalProductId: `warrior-${source.slug}`,
        slug: source.slug,
        storePriceCents: source.storePriceCents,
        retailCasePriceCents: source.retailCasePriceCents,
        wholesaleCasePriceCents: source.wholesaleCasePriceCents,
        cogsCents: source.cogsCents,
        active: true,
      },
    });
    if (existedBefore) updated += 1;
    else created += 1;
  }

  const tracking = await prisma.trackingConfig.findUniqueOrThrow({ where: { brandId: brand.id } });

  console.log("Warrior Distributions CRM brand ready.");
  console.log(`Cloned ${sourceMappings.length} product mappings from EVLV (same prices).`);
  if (skipped.length) console.log(`Skipped (no slug on US mapping): ${skipped.join(", ")}`);
  console.log("\nSet these on the Warrior Vercel project:");
  console.log(`CRM_API_URL=https://crm.evlvpeptides.com`);
  console.log(`CRM_ORG_API_KEY=${organization.apiKey}`);
  console.log(`CRM_STORE_DOMAIN=${brand.domain}`);
  console.log(`CRM_BOOKING_FORM_KEY=${brand.bookingPublicKey}`);
  console.log(`CRM_CONTACT_FORM_KEY=${tracking.publicKey}`);
  console.log(`NEXT_PUBLIC_CRM_TRACKING_KEY=${tracking.publicKey}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
