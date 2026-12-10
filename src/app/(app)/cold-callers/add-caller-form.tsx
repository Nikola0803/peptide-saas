"use client";

import { useState, useTransition } from "react";
import { addColdCaller } from "./actions";

type Brand = { id: string; name: string; slug: string };

export function AddCallerForm({ brands }: { brands: Brand[] }) {
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<{ email: string; password: string | null; delivered: boolean; note?: string } | null>(null);
  const [error, setError] = useState("");

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    setResult(null);
    const form = e.currentTarget;
    const data = new FormData(form);
    startTransition(async () => {
      try {
        const r = await addColdCaller(data);
        setResult(r);
        form.reset();
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Failed to add caller");
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-foreground-600 mb-1">Full name</label>
          <input name="name" className="w-full border border-background-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500" placeholder="Jane Doe" />
        </div>
        <div>
          <label className="block text-xs font-medium text-foreground-600 mb-1">Email *</label>
          <input name="email" type="email" required className="w-full border border-background-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500" placeholder="jane@example.com" />
        </div>
        <div>
          <label className="block text-xs font-medium text-foreground-600 mb-1">Site *</label>
          <select name="brandId" required className="w-full border border-background-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-white">
            <option value="">Select site…</option>
            {brands.map((b) => <option key={b.id} value={b.id}>{b.name || b.slug}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-foreground-600 mb-1">Phone number</label>
          <input name="phoneNumber" className="w-full border border-background-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500" placeholder="+1 555 000 0000" />
        </div>
        <div>
          <label className="block text-xs font-medium text-foreground-600 mb-1">Max discount %</label>
          <input name="maxDiscountPercent" type="number" min="0" max="100" defaultValue="20" className="w-full border border-background-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500" />
        </div>
      </div>

      {error && <p className="text-red-500 text-sm">{error}</p>}

      {result && (
        <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-sm">
          <p className="font-medium text-green-800">Caller added: {result.email}</p>
          {result.note && <p className="text-green-700 mt-0.5">{result.note}</p>}
          {result.password && (
            <p className="text-green-700 mt-0.5">
              Temp password: <span className="font-mono font-semibold">{result.password}</span>
              {result.delivered ? " (emailed)" : " (email failed — save this!)"}
            </p>
          )}
        </div>
      )}

      <button
        type="submit"
        disabled={isPending}
        className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
      >
        {isPending ? "Adding…" : "Add Cold Caller"}
      </button>
    </form>
  );
}
