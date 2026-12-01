"use client";

import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";

export function SearchChart({ data }: { data: { day: string; clicks: number; impressions: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={200}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="oklch(var(--background-200))" vertical={false} />
        <XAxis dataKey="day" tickFormatter={(d: string) => d.slice(5)} tick={{ fontSize: 11, fill: "oklch(var(--foreground-500))" }} axisLine={false} tickLine={false} minTickGap={20} />
        <YAxis yAxisId="c" allowDecimals={false} tick={{ fontSize: 11, fill: "oklch(var(--foreground-500))" }} axisLine={false} tickLine={false} />
        <YAxis yAxisId="i" orientation="right" allowDecimals={false} tick={{ fontSize: 11, fill: "oklch(var(--foreground-400))" }} axisLine={false} tickLine={false} />
        <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid oklch(var(--background-200))" }} />
        <Bar yAxisId="c" dataKey="clicks" name="Clicks" fill="oklch(var(--primary-500))" radius={[3, 3, 0, 0]} maxBarSize={18} />
        <Line yAxisId="i" type="monotone" dataKey="impressions" name="Impressions" stroke="oklch(var(--foreground-400))" dot={false} strokeWidth={1.5} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
