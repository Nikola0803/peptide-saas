"use client";

import { useState, useTransition } from "react";
import { updateColdCaller, resendCallerInvite } from "../actions";

type Brand = { id: string; name: string; slug: string };

export function CallerEditForm({
  callerId,
  brands,
  current,
}: {
  callerId: string;
  brands: Brand[];
  current: { brandId: string; phoneNumber: string; maxDiscountPercent: number; active: boolean };
}) {
  const [brandId, setBrandId] = useState(current.brandId);
  const [phone, setPhone] = useState(current.phoneNumber);
  const [maxDiscount, setMaxDiscount] = useState(String(current.maxDiscountPercent));
  const [active, setActive] = useState(current.active);
  const [isPending, startTransition] = useTransition();
  const [saved, setSaved] = useState(false);
  const [inviteResult, setInviteResult] = useState<{ password: string; delivered: boolean } | null>(null);

  const handleSave = () => {
    setSaved(false);
    startTransition(async () => {
      await updateColdCaller(callerId, {
        brandId,
        phoneNumber: phone || null,
        maxDiscountPercent: parseInt(maxDiscount, 10),
        active,
      });
      setSaved(true);
    });
  };

  const handleResend = () => {
    startTransition(async () => {
      const r = await resendCallerInvite(callerId);
      setInviteResult(r);
    });
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-foreground-600 mb-1">Site</label>
          <select
            className="w-full border border-background-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-white"
            value={brandId}
            onChange={(e) => setBrandId(e.target.value)}
          >
            {brands.map((b) => <option key={b.id} value={b.id}>{b.name || b.slug}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-foreground-600 mb-1">Phone number</label>
          <input
            className="w-full border border-background-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+1 555 000 0000"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-foreground-600 mb-1">Max discount %</label>
          <input
            type="number"
            min="0"
            max="100"
            className="w-full border border-background-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500"
            value={maxDiscount}
            onChange={(e) => setMaxDiscount(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2 mt-5">
          <input
            id="active-toggle"
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="rounded"
          />
          <label htmlFor="active-toggle" className="text-sm text-foreground-700">Active</label>
        </div>
      </div>

      <div className="flex gap-2">
        <button
          onClick={handleSave}
          disabled={isPending}
          className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
        >
          {isPending ? "Saving…" : saved ? "Saved ✓" : "Save Changes"}
        </button>
        <button
          onClick={handleResend}
          disabled={isPending}
          className="border border-background-300 hover:bg-background-50 disabled:opacity-50 text-foreground-700 text-sm px-4 py-2 rounded-lg transition-colors"
        >
          Resend Login
        </button>
      </div>

      {inviteResult && (
        <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-sm text-green-800">
          New password: <span className="font-mono font-semibold">{inviteResult.password}</span>
          {inviteResult.delivered ? " — emailed!" : " — email failed, save this!"}
        </div>
      )}
    </div>
  );
}
