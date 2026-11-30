"use client";

import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";

export function VisitorsChart({ data }: { data: { day: string; visitors: number; sessions: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="oklch(var(--background-200))" vertical={false} />
        <XAxis dataKey="day" tickFormatter={(d: string) => d.slice(5)} tick={{ fontSize: 11, fill: "oklch(var(--foreground-500))" }} axisLine={false} tickLine={false} minTickGap={20} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "oklch(var(--foreground-500))" }} axisLine={false} tickLine={false} />
        <Tooltip
          contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid oklch(var(--background-200))" }}
          formatter={(value: number, name: string) => (name === "Revenue" ? value.toLocaleString(undefined, { maximumFractionDigits: 0 }) : value)}
        />
        <Area type="monotone" dataKey="visitors" name="Visitors" stroke="oklch(var(--primary-500))" fill="oklch(var(--primary-200))" strokeWidth={2} />
        <Area type="monotone" dataKey="sessions" name="Visits" stroke="oklch(var(--secondary-500))" fill="transparent" strokeWidth={1.5} strokeDasharray="4 3" />
      </AreaChart>
    </ResponsiveContainer>
  );
}
