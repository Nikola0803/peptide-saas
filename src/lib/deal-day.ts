// The "day" a Deal of the Day belongs to.
//
// Deals used to flip at midnight UTC (7 PM Eastern), which cut a US drop
// short in the evening. They now flip at midnight in DEAL_DAY_TZ
// (default America/New_York), the same instant for every visitor. Every
// place that decides whether a deal is live (checkout pricing, coupon
// preview, product feed, deal-of-the-day endpoint, Promotions page) uses
// dealDayString(), so the storefront badge and the charged price always
// agree.

export const DEFAULT_DEAL_DAY_TZ = "America/New_York";

function dealTimeZone(): string {
  const tz = process.env.DEAL_DAY_TZ?.trim();
  if (!tz) return DEFAULT_DEAL_DAY_TZ;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_DEAL_DAY_TZ;
  }
}

/** "YYYY-MM-DD" of the deal day that contains `d`. */
export function dealDayString(d: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: dealTimeZone(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Minutes the deal time zone is ahead of UTC at instant `d` (negative for the US). */
function tzOffsetMinutes(d: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: dealTimeZone(),
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(d);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
}

/** The instant a deal day ("YYYY-MM-DD") starts, in the deal time zone. */
export function dealDayStart(day: string): Date {
  const [y, m, dd] = day.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, dd, 12));
  const offset = tzOffsetMinutes(guess);
  return new Date(Date.UTC(y, m - 1, dd) - offset * 60000);
}

/** The instant a deal day ends (start of the next day). */
export function dealDayEnd(day: string): Date {
  const [y, m, dd] = day.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, dd + 1)).toISOString().slice(0, 10);
  return dealDayStart(next);
}

/** The deal day `offset` days after `day`. */
export function addDealDays(day: string, offset: number): string {
  const [y, m, dd] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, dd + offset)).toISOString().slice(0, 10);
}
