import { prisma } from "@/lib/prisma";
import { refreshLongLivedToken } from "@/lib/instagram";

// Instagram Login tokens expire after 60 days and DMs silently stop when
// they do. Once a day, refresh every active account whose token was last
// saved more than 7 days ago (updatedAt moves on every save), which keeps
// each token far from expiry.
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export async function refreshInstagramTokens(): Promise<void> {
  const cutoff = new Date(Date.now() - REFRESH_AFTER_MS);
  const accounts = await prisma.instagramAccount.findMany({
    where: { active: true, updatedAt: { lt: cutoff }, accessToken: { startsWith: "IGAA" } },
    select: { id: true, username: true, accessToken: true },
  });
  for (const account of accounts) {
    try {
      const accessToken = await refreshLongLivedToken(account.accessToken);
      await prisma.instagramAccount.update({ where: { id: account.id }, data: { accessToken } });
      console.log("[ig-token] Refreshed token for", account.username);
    } catch (err) {
      console.error("[ig-token] Refresh failed for", account.username, err instanceof Error ? err.message : err);
    }
  }
}

let started = false;
export function startInstagramTokenJob() {
  if (started) return;
  started = true;
  const run = () => refreshInstagramTokens().catch((err) => console.error("[ig-token] job error:", err));
  setTimeout(run, 60_000);
  setInterval(run, CHECK_INTERVAL_MS);
}
