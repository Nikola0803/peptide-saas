"use client";

import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";

export function GoalChart({ data, hourly }: { data: { bucket: string; completions: number; visitors: number }[]; hourly: boolean }) {
  const label = (b: string) => (hourly ? `${b.slice(5, 10)} ${b.slice(11, 13)}:00` : b.slice(5));
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="oklch(var(--background-200))" vertical={false} />
        <XAxis dataKey="bucket" tickFormatter={label} tick={{ fontSize: 11, fill: "oklch(var(--foreground-500))" }} axisLine={false} tickLine={false} minTickGap={20} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "oklch(var(--foreground-500))" }} axisLine={false} tickLine={false} />
        <Tooltip labelFormatter={label} contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid oklch(var(--background-200))" }} />
        <Bar dataKey="visitors" name="Visitors" fill="oklch(var(--primary-500))" radius={[3, 3, 0, 0]} />
        <Bar dataKey="completions" name="Completions" fill="oklch(var(--secondary-300))" radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}
