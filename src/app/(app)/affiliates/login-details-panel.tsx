"use client";

import { useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import type { LoginDetailsState } from "./actions";

function Button({ children, confirmText }: { children: React.ReactNode; confirmText?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      onClick={(e) => { if (confirmText && !window.confirm(confirmText)) e.preventDefault(); }}
      className="rounded-md border border-background-300 px-3 py-2 text-xs font-medium text-foreground-700 hover:bg-background-100 disabled:opacity-60"
    >
      {pending ? "Working…" : children}
    </button>
  );
}

export function LoginDetailsPanel({ action }: { action: (prev: LoginDetailsState, formData: FormData) => Promise<LoginDetailsState> }) {
  const [state, formAction] = useFormState(action, { error: null, details: null });
  const [copied, setCopied] = useState(false);
  const d = state.details;
  const message = d
    ? [
        `Hi ${d.name}, your partner account is ready.`,
        `Sign in at: ${d.loginUrl}`,
        `Email: ${d.email}`,
        d.temporaryPassword ? `Temporary password: ${d.temporaryPassword}` : "Password: the one you already use on our store",
        `Partner dashboard: ${d.dashboardUrl}`,
        `Your code: ${d.couponCode} (${d.ratePercent}%)`,
        `Choose your own password (link works 7 days): ${d.setPasswordUrl}`,
      ].join("\n")
    : "";

  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        <form action={formAction}>
          <input type="hidden" name="mode" value="auto" />
          <Button>Show login details</Button>
        </form>
        <form action={formAction}>
          <input type="hidden" name="mode" value="reset" />
          <Button confirmText="This replaces their current password with a new temporary one. Continue?">New temporary password</Button>
        </form>
      </div>
      {state.error && <p className="mt-2 text-xs text-accent-700">{state.error}</p>}
      {d && (
        <div className="mt-3 space-y-2">
          {!d.temporaryPassword && (
            <p className="text-xs text-foreground-500">They already have a password, so none is shown. Send the "choose your own password" link, or press New temporary password.</p>
          )}
          <textarea readOnly value={message} rows={8} className="w-full rounded border border-background-300 bg-background-50 px-3 py-2 font-mono text-[11px]" />
          <button
            type="button"
            onClick={() => navigator.clipboard.writeText(message).then(() => setCopied(true))}
            className="rounded-md bg-primary-500 px-3 py-2 text-xs font-medium text-background-50 hover:bg-primary-600"
          >
            {copied ? "Copied" : "Copy message"}
          </button>
        </div>
      )}
    </div>
  );
}
