"use client";

import { useState, useTransition } from "react";
import { updatePaymentInstructions } from "./actions";

export function PaymentInstructionsForm({ brandId, initial }: { brandId: string; initial: string }) {
  const [value, setValue] = useState(initial);
  const [isPending, startTransition] = useTransition();
  const [saved, setSaved] = useState(false);

  const handleSave = () => {
    setSaved(false);
    startTransition(async () => {
      await updatePaymentInstructions(brandId, value);
      setSaved(true);
    });
  };

  return (
    <div className="flex gap-2 items-start">
      <textarea
        className="flex-1 border border-background-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
        rows={3}
        placeholder="Send ${{total}} via Zelle to payments@example.com — put Order #{{orderNumber}} in the memo."
        value={value}
        onChange={(e) => { setValue(e.target.value); setSaved(false); }}
      />
      <button
        onClick={handleSave}
        disabled={isPending}
        className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm px-3 py-2 rounded-lg transition-colors whitespace-nowrap"
      >
        {isPending ? "Saving…" : saved ? "Saved ✓" : "Save"}
      </button>
    </div>
  );
}
