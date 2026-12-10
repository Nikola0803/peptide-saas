// Runs once when the Next.js server process boots (needs
// experimental.instrumentationHook in next.config.js on Next 14). This is
// where the stock-release background job starts — see
// src/lib/stock-release-job.ts for what it does and why a plain interval
// is enough given this app runs as a single long-lived pm2 process.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startStockReleaseJob } = await import("@/lib/stock-release-job");
    startStockReleaseJob();

    const { startAutomationJob } = await import("@/lib/automation-job");
    startAutomationJob();

    const { startOmnisendOrderSyncJob } = await import("@/lib/omnisend-order-sync");
    startOmnisendOrderSyncJob();

    const { startAnalyticsJob } = await import("@/lib/analytics/job");
    startAnalyticsJob();

    const { startInstagramTokenJob } = await import("@/lib/instagram-token-job");
    startInstagramTokenJob();

    const { startInvoiceReminderJob } = await import("@/lib/invoice-reminder-job");
    startInvoiceReminderJob();
  }
}
