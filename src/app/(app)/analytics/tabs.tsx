import Link from "next/link";
import clsx from "clsx";
import { FILTER_KEYS, RANGES, type FilterKey, type Filters } from "@/lib/analytics/reports";
import type { Q } from "./scope";

const TABS = [
  { href: "/analytics", label: "Overview", icon: "ri-line-chart-line" },
  { href: "/analytics/live", label: "Live", icon: "ri-pulse-line" },
  { href: "/analytics/sources", label: "Sources & revenue", icon: "ri-route-line" },
  { href: "/analytics/map", label: "Sales map", icon: "ri-map-pin-line" },
  { href: "/analytics/search", label: "Search", icon: "ri-google-line" },
  { href: "/analytics/funnel", label: "Funnels", icon: "ri-filter-3-line" },
  { href: "/analytics/goals", label: "Goals", icon: "ri-flag-2-line" },
  { href: "/analytics/visitors", label: "Journeys", icon: "ri-user-search-line" },
  { href: "/analytics/settings", label: "Settings", icon: "ri-settings-3-line" },
];

export function AnalyticsTabs({
  current,
  q,
  range,
  filters,
  hideRange,
}: {
  current: string;
  q: Q;
  range: { value: string; label: string; start: Date; end: Date };
  filters?: Filters;
  hideRange?: boolean;
}) {
  const active = (Object.entries(filters ?? {}) as [FilterKey, string][]).filter(([, v]) => v);
  const fromVal = range.value === "custom" ? q.get("from") : range.start.toISOString().slice(0, 10);
  const toVal = range.value === "custom" ? (q.get("to") ?? "") : new Date(range.end.getTime() - 60000).toISOString().slice(0, 10);
  return (
    <div className="mb-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-lg border border-background-200 bg-background-50 p-1">
          {TABS.map((t) => (
            <Link
              key={t.href}
              href={t.href === "/analytics/live" || t.href === "/analytics/settings" ? t.href : q.href(t.href)}
              className={clsx(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium",
                current === t.href ? "bg-primary-500 text-white" : "text-foreground-600 hover:bg-background-100"
              )}
            >
              <i className={t.icon} />
              {t.label}
            </Link>
          ))}
        </div>
        {!hideRange && (
          <div className="flex flex-wrap items-center gap-1">
            {RANGES.map((r) => (
              <Link
                key={r.value}
                href={q.href(current, { range: r.value, from: undefined, to: undefined }, true)}
                className={clsx(
                  "rounded-md border px-2.5 py-1 text-xs",
                  r.value === range.value
                    ? "border-primary-500 bg-primary-50 text-primary-700 font-medium"
                    : "border-background-200 text-foreground-600 hover:bg-background-100"
                )}
              >
                {r.label}
              </Link>
            ))}
            <form method="get" action={current} className="flex items-center gap-1 ml-1">
              {Object.entries(q.base()).map(([k, v]) =>
                k === "range" || k === "from" || k === "to" ? null : <input key={k} type="hidden" name={k} value={v} />
              )}
              <input
                type="date"
                name="from"
                defaultValue={fromVal}
                className={clsx(
                  "rounded-md border px-1.5 py-0.5 text-xs bg-background-50",
                  range.value === "custom" ? "border-primary-500" : "border-background-200"
                )}
              />
              <span className="text-xs text-foreground-500">to</span>
              <input type="date" name="to" defaultValue={toVal} className="rounded-md border border-background-200 px-1.5 py-0.5 text-xs bg-background-50" />
              <button type="submit" className="rounded-md border border-background-200 px-2 py-1 text-xs text-foreground-600 hover:bg-background-100">
                Go
              </button>
            </form>
          </div>
        )}
      </div>
      {active.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-foreground-500">Filtered by</span>
          {active.map(([k, v]) => (
            <Link
              key={k}
              href={q.href(current, { [`f_${k}`]: undefined }, true)}
              title="Remove filter"
              className="inline-flex items-center gap-1 rounded-full bg-primary-50 border border-primary-200 px-2.5 py-0.5 text-xs text-primary-800 hover:bg-primary-100"
            >
              {FILTER_KEYS[k].label} {v.startsWith("!") ? "is not" : "is"} <span className="font-medium">{v.replace(/^!/, "")}</span>
              <i className="ri-close-line" />
            </Link>
          ))}
          <Link
            href={q.href(current, Object.fromEntries(active.map(([k]) => [`f_${k}`, undefined])), true)}
            className="text-xs text-foreground-500 hover:underline ml-1"
          >
            Clear all
          </Link>
        </div>
      )}
    </div>
  );
}

export function pct(n: number, d: number): string {
  if (!d) return "–";
  const v = (n / d) * 100;
  return `${v >= 10 || v === 0 ? v.toFixed(0) : v.toFixed(1)}%`;
}

export function duration(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${String(s % 60).padStart(2, "0")}s`;
}

/** "+12%" / "−5%" vs the previous period; good-direction aware. */
export function Delta({ now, prev, invert }: { now: number; prev: number; invert?: boolean }) {
  if (!prev && !now) return null;
  if (!prev) return <span className="text-xs text-primary-700">new</span>;
  const change = (now - prev) / Math.abs(prev);
  if (Math.abs(change) < 0.005) return <span className="text-xs text-foreground-500">±0%</span>;
  const good = invert ? change < 0 : change > 0;
  return (
    <span className={clsx("text-xs font-medium", good ? "text-primary-700" : "text-accent-700")}>
      {change > 0 ? "+" : "−"}
      {Math.abs(change * 100) >= 10 ? Math.abs(change * 100).toFixed(0) : Math.abs(change * 100).toFixed(1)}%
    </span>
  );
}

export function BarCell({ value, max }: { value: number; max: number }) {
  const w = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-1.5 w-full rounded-full bg-background-200 overflow-hidden">
      <div className="h-full rounded-full bg-primary-500" style={{ width: `${w}%` }} />
    </div>
  );
}

/** A row label that adds a filter when clicked (hover shows the filter icon). */
export function FilterLink({ href, label }: { href: string | null; label: string }) {
  if (!href) return <span className="truncate block max-w-[260px] text-foreground-800" title={label}>{label}</span>;
  return (
    <Link href={href} title={`Filter by ${label}`} className="group inline-flex items-center gap-1 max-w-[260px] text-foreground-800 hover:text-primary-700">
      <span className="truncate">{label}</span>
      <i className="ri-filter-3-line text-[11px] opacity-0 group-hover:opacity-100" />
    </Link>
  );
}

export function flag(country: string | null | undefined) {
  if (!country || country.length !== 2 || !/^[A-Za-z]{2}$/.test(country)) return "🌐";
  return String.fromCodePoint(...[...country.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}
