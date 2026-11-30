import Link from "next/link";
import clsx from "clsx";
import { RANGES } from "@/lib/analytics/reports";

const TABS = [
  { href: "/analytics", label: "Overview", icon: "ri-line-chart-line" },
  { href: "/analytics/live", label: "Live", icon: "ri-pulse-line" },
  { href: "/analytics/sources", label: "Sources & revenue", icon: "ri-route-line" },
  { href: "/analytics/funnel", label: "Funnel & goals", icon: "ri-filter-3-line" },
];

export function AnalyticsTabs({
  current,
  range,
  extra,
  hideRange,
}: {
  current: string;
  range: string;
  extra?: Record<string, string | undefined>;
  hideRange?: boolean;
}) {
  const qs = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ range, ...extra, ...patch })) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `?${s}` : "";
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
      <div className="flex flex-wrap gap-1 rounded-lg border border-background-200 bg-background-50 p-1">
        {TABS.map((t) => (
          <Link
            key={t.href}
            href={`${t.href}${t.href === "/analytics/live" ? "" : `?range=${range}`}`}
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
        <div className="flex flex-wrap gap-1">
          {RANGES.map((r) => (
            <Link
              key={r.value}
              href={`${current}${qs({ range: r.value })}`}
              className={clsx(
                "rounded-md border px-2.5 py-1 text-xs",
                r.value === range
                  ? "border-primary-500 bg-primary-50 text-primary-700 font-medium"
                  : "border-background-200 text-foreground-600 hover:bg-background-100"
              )}
            >
              {r.label}
            </Link>
          ))}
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

export function BarCell({ value, max }: { value: number; max: number }) {
  const w = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-1.5 w-full rounded-full bg-background-200 overflow-hidden">
      <div className="h-full rounded-full bg-primary-500" style={{ width: `${w}%` }} />
    </div>
  );
}
