import Link from "next/link";
import clsx from "clsx";
import { Card } from "@/components/ui";
import { BarCell, FilterLink, pct } from "./tabs";

export type PanelRow = { key: string; label?: string; visitors: number; extra?: string; filterHref?: string | null; detailHref?: string };

/** Breakdown card with its own tab row (e.g. Channel | Referrer | Campaign). */
export function Panel({
  title,
  tabs,
  rows,
  total,
  extraLabel,
  footerHref,
  empty,
}: {
  title: string;
  tabs?: { label: string; href: string; active: boolean }[];
  rows: PanelRow[];
  total: number;
  extraLabel?: string;
  footerHref?: string;
  empty?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.visitors));
  return (
    <Card className="p-4 flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h2 className="text-sm font-semibold text-foreground-950">{title}</h2>
        {tabs && (
          <div className="flex flex-wrap gap-0.5">
            {tabs.map((t) => (
              <Link
                key={t.label}
                href={t.href}
                scroll={false}
                className={clsx(
                  "rounded px-2 py-0.5 text-[11px]",
                  t.active ? "bg-background-200 text-foreground-900 font-medium" : "text-foreground-500 hover:bg-background-100"
                )}
              >
                {t.label}
              </Link>
            ))}
          </div>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-foreground-500 py-6 text-center">{empty ?? "Nothing in this range."}</p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-foreground-500">
              <th className="text-left font-normal pb-1.5">&nbsp;</th>
              <th className="text-right font-normal pb-1.5 w-16">Visitors</th>
              <th className="text-right font-normal pb-1.5 w-12">Share</th>
              {extraLabel && <th className="text-right font-normal pb-1.5 w-20">{extraLabel}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 10).map((r) => (
              <tr key={r.key} className="border-t border-background-200">
                <td className="py-1.5 pr-2">
                  {r.detailHref ? (
                    <Link href={r.detailHref} className="truncate block max-w-[260px] text-foreground-800 hover:text-primary-700">{r.label ?? r.key}</Link>
                  ) : (
                    <FilterLink href={r.filterHref ?? null} label={r.label ?? r.key} />
                  )}
                  <BarCell value={r.visitors} max={max} />
                </td>
                <td className="text-right tabular-nums">{r.visitors.toLocaleString()}</td>
                <td className="text-right tabular-nums text-foreground-500">{pct(r.visitors, total)}</td>
                {extraLabel && <td className="text-right tabular-nums">{r.extra ?? ""}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {footerHref && (
        <Link href={footerHref} className="mt-auto pt-3 text-xs text-primary-600 font-medium hover:underline">
          See all
        </Link>
      )}
    </Card>
  );
}
