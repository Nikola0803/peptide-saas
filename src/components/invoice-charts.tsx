"use client";

import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, PieChart, Pie, Cell } from "recharts";

export function InvoiceMonthlyChart({
  data,
}: {
  data: { month: string; invoiced: number; paid: number }[];
}) {
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={data} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="oklch(var(--background-200))" vertical={false} />
        <XAxis dataKey="month" tick={{ fontSize: 11, fill: "oklch(var(--foreground-500))" }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fontSize: 11, fill: "oklch(var(--foreground-500))" }} axisLine={false} tickLine={false} tickFormatter={(v) => `$${(v / 100).toLocaleString()}`} />
        <Tooltip
          formatter={(v: number) => `$${(v / 100).toLocaleString()}`}
          contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid oklch(var(--background-200))" }}
        />
        <Legend iconSize={10} wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="invoiced" name="Invoiced" fill="oklch(var(--secondary-400))" radius={[3, 3, 0, 0]} />
        <Bar dataKey="paid" name="Paid" fill="oklch(var(--primary-400))" radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

const STATUS_COLORS: Record<string, string> = {
  DRAFT: "oklch(var(--background-300))",
  SENT: "oklch(var(--secondary-400))",
  PAID: "oklch(var(--primary-400))",
  OVERDUE: "oklch(var(--accent-400))",
  VOID: "oklch(var(--background-200))",
};

export function InvoiceStatusChart({ data }: { data: { name: string; value: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={200}>
      <PieChart>
        <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={72} label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`} labelLine={false} fontSize={11}>
          {data.map((entry) => (
            <Cell key={entry.name} fill={STATUS_COLORS[entry.name] ?? "oklch(var(--background-200))"} />
          ))}
        </Pie>
        <Tooltip formatter={(v: number) => v} contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid oklch(var(--background-200))" }} />
      </PieChart>
    </ResponsiveContainer>
  );
}
