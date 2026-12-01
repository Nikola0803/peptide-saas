"use client";

import { useState } from "react";
import clsx from "clsx";
import { ComposedChart, Area, Line, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from "recharts";

type Point = { bucket: string; visitors: number; sessions: number; converted: number; bounces: number; seconds: number; revenue: number; profit: number };

const METRICS = [
  { key: "visitors", label: "Visitors" },
  { key: "revenue", label: "Revenue" },
  { key: "profit", label: "Net profit" },
  { key: "conversion", label: "Conversion rate" },
  { key: "rpv", label: "Revenue / visitor" },
  { key: "bounce", label: "Bounce rate" },
  { key: "time", label: "Visit time" },
] as const;
type MetricKey = (typeof METRICS)[number]["key"];

function value(p: Point | undefined, m: MetricKey): number {
  if (!p) return 0;
  switch (m) {
    case "visitors":
      return p.visitors;
    case "revenue":
      return p.revenue / 100;
    case "profit":
      return p.profit / 100;
    case "conversion":
      return p.visitors ? (p.converted / p.visitors) * 100 : 0;
    case "rpv":
      return p.visitors ? p.revenue / 100 / p.visitors : 0;
    case "bounce":
      return p.sessions ? (p.bounces / p.sessions) * 100 : 0;
    case "time":
      return p.sessions ? p.seconds / p.sessions : 0;
  }
}

function fmt(v: number, m: MetricKey, currency: string) {
  if (m === "revenue" || m === "profit" || m === "rpv") return v.toLocaleString("en-US", { style: "currency", currency, maximumFractionDigits: m === "rpv" ? 2 : 0 });
  if (m === "conversion" || m === "bounce") return `${v.toFixed(1)}%`;
  if (m === "time") return `${Math.floor(v / 60)}m ${String(Math.round(v % 60)).padStart(2, "0")}s`;
  return Math.round(v).toLocaleString();
}

export type ChartNote = { day: string; text: string };

export function MainChart({
  current,
  previous,
  currency,
  hourly,
  notes = [],
}: {
  current: Point[];
  previous: Point[];
  currency: string;
  hourly: boolean;
  notes?: ChartNote[];
}) {
  const [metric, setMetric] = useState<MetricKey>("visitors");
  const [compare, setCompare] = useState(true);
  // A note sits on its day (daily chart) or on that day's first hour.
  const noteBuckets = new Map<string, string[]>();
  for (const n of notes) {
    const b = current.find((p) => p.bucket.startsWith(n.day))?.bucket;
    if (b) noteBuckets.set(b, [...(noteBuckets.get(b) ?? []), n.text]);
  }
  function notesFor(bucket: string) {
    return noteBuckets.get(bucket)?.join(" · ");
  }
  const data = current.map((p, i) => ({
    bucket: p.bucket,
    value: value(p, metric),
    previous: value(previous[i], metric),
    revenue: p.revenue / 100,
  }));
  const label = (b: string) => (hourly ? `${b.slice(5, 10)} ${b.slice(11, 13)}:00` : b.slice(5));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1 mb-3">
        {METRICS.map((m) => (
          <button
            key={m.key}
            type="button"
            onClick={() => setMetric(m.key)}
            className={clsx(
              "rounded-md border px-2.5 py-1 text-xs",
              metric === m.key ? "border-primary-500 bg-primary-50 text-primary-700 font-medium" : "border-background-200 text-foreground-600 hover:bg-background-100"
            )}
          >
            {m.label}
          </button>
        ))}
        <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-foreground-600">
          <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
          Compare to previous period
        </label>
      </div>
      <ResponsiveContainer width="100%" height={260}>
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="oklch(var(--background-200))" vertical={false} />
          <XAxis dataKey="bucket" tickFormatter={label} tick={{ fontSize: 11, fill: "oklch(var(--foreground-500))" }} axisLine={false} tickLine={false} minTickGap={24} />
          <YAxis yAxisId="v" width={56} tickFormatter={(v: number) => fmt(v, metric, currency)} tick={{ fontSize: 11, fill: "oklch(var(--foreground-500))" }} axisLine={false} tickLine={false} />
          {metric === "visitors" && <YAxis yAxisId="r" orientation="right" hide />}
          <Tooltip
            labelFormatter={(b: string) => {
              const n = notesFor(b);
              return n ? `${label(b)} · ✎ ${n}` : label(b);
            }}
            contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid oklch(var(--background-200))" }}
            formatter={(v: number, name: string) => [name === "Revenue" ? fmt(v, "revenue", currency) : fmt(v, metric, currency), name]}
            labelStyle={{ fontWeight: 600 }}
          />
          {[...noteBuckets.keys()].map((b) => (
            <ReferenceLine
              key={b}
              yAxisId="v"
              x={b}
              stroke="oklch(0.72 0.15 70)"
              strokeWidth={1.5}
              strokeDasharray="2 3"
              label={{ value: "✎", position: "insideTopRight", fontSize: 14, fill: "oklch(0.62 0.15 70)" }}
            />
          ))}
          {metric === "visitors" && <Bar yAxisId="r" dataKey="revenue" name="Revenue" fill="oklch(var(--secondary-300))" radius={[3, 3, 0, 0]} maxBarSize={18} />}
          <Area yAxisId="v" type="monotone" dataKey="value" name={METRICS.find((m) => m.key === metric)!.label} stroke="oklch(var(--primary-500))" fill="oklch(var(--primary-200))" fillOpacity={0.5} strokeWidth={2} />
          {compare && <Line yAxisId="v" type="monotone" dataKey="previous" name="Previous period" stroke="oklch(var(--foreground-400))" strokeDasharray="4 3" dot={false} strokeWidth={1.5} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
