import { prisma } from "@/lib/prisma";
import { backfillOrderAttribution } from "@/lib/analytics/attribution";
import { runWeeklyReports } from "@/lib/analytics/weekly-report";

// Background upkeep for Analytics, started from instrumentation.ts:
//  - every 10 min, link recent orders the checkout/browser paths missed
//    (buyer's Contact.lastVisitorId);
//  - once a day, if ANALYTICS_RAW_RETENTION_DAYS is set, delete raw
//    TrackingEvent rows older than that.
//  - Mondays from 07:00 UTC, each store's weekly email report (once). Sessions, visitors and order
//    attribution are small and kept. Off by default (deleting is final).

const TICK_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
let started = false;
let lastPurge = 0;

async function tick() {
  const linked = await backfillOrderAttribution();
  if (linked > 0) console.log(`[analytics] linked ${linked} orders by email`);

  await runWeeklyReports().catch((err) => console.error("[analytics] weekly reports failed", err));

  const days = Number(process.env.ANALYTICS_RAW_RETENTION_DAYS ?? "");
  if (Number.isFinite(days) && days >= 30 && Date.now() - lastPurge > DAY_MS) {
    lastPurge = Date.now();
    const { count } = await prisma.trackingEvent.deleteMany({
      where: { createdAt: { lt: new Date(Date.now() - days * DAY_MS) } },
    });
    if (count > 0) console.log(`[analytics] purged ${count} raw events older than ${days} days`);
  }
}

export function startAnalyticsJob(): void {
  if (started) return;
  started = true;
  setTimeout(() => tick().catch((err) => console.error("[analytics] initial run failed", err)), 60_000);
  setInterval(() => tick().catch((err) => console.error("[analytics] tick failed", err)), TICK_MS);
}
