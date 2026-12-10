"use client";

import { useState, useTransition } from "react";
import { markPaymentSent } from "./actions";

export function PayForm({ token, defaultName }: { token: string; defaultName: string }) {
  const [name, setName] = useState(defaultName);
  const [address1, setAddress1] = useState("");
  const [address2, setAddress2] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [country, setCountry] = useState("US");
  const [memo, setMemo] = useState("");
  const [isPending, startTransition] = useTransition();
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  if (submitted) {
    return (
      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 text-center">
        <i className="ri-checkbox-circle-fill text-emerald-500 text-3xl" />
        <p className="font-semibold text-emerald-800 mt-2">Payment submitted!</p>
        <p className="text-sm text-emerald-600 mt-1">Our team will confirm your payment shortly.</p>
      </div>
    );
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!name || !address1 || !city || !state || !postalCode) {
      setError("Please fill in all required address fields.");
      return;
    }
    startTransition(async () => {
      try {
        await markPaymentSent(token, memo, { name, address1, address2, city, state, postalCode, country });
        setSubmitted(true);
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : "Something went wrong");
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-2">Ship To</h2>
        <div className="space-y-2">
          <input
            required
            className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            placeholder="Full name *"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            required
            className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            placeholder="Address line 1 *"
            value={address1}
            onChange={(e) => setAddress1(e.target.value)}
          />
          <input
            className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            placeholder="Address line 2"
            value={address2}
            onChange={(e) => setAddress2(e.target.value)}
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              required
              className="border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              placeholder="City *"
              value={city}
              onChange={(e) => setCity(e.target.value)}
            />
            <input
              required
              className="border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              placeholder="State *"
              value={state}
              onChange={(e) => setState(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              required
              className="border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              placeholder="Postal code *"
              value={postalCode}
              onChange={(e) => setPostalCode(e.target.value)}
            />
            <select
              className="border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
            >
              <option value="US">United States</option>
              <option value="AU">Australia</option>
              <option value="GB">United Kingdom</option>
              <option value="CA">Canada</option>
            </select>
          </div>
        </div>
      </div>

      <div>
        <label className="text-sm font-semibold text-slate-500 uppercase tracking-wide block mb-1">
          Payment memo (optional)
        </label>
        <input
          className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          placeholder="e.g. last 4 digits, confirmation #"
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
        />
      </div>

      {error && <p className="text-red-500 text-sm">{error}</p>}

      <button
        type="submit"
        disabled={isPending}
        className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold py-3 rounded-xl transition-colors text-sm"
      >
        {isPending ? "Submitting…" : "I've Sent Payment"}
      </button>
    </form>
  );
}
