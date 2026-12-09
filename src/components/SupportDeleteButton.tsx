"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { deleteMessage, deleteConversation } from "@/app/(app)/support/actions";

type Props =
  | { kind: "message"; id: string; tone?: "light" | "dark" }
  | { kind: "conversation"; id: string };

// Two-step delete: first click asks "Delete?", second click deletes.
// Inline confirm instead of window.confirm so it works the same on phone.
export function SupportDeleteButton(props: Props) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function run() {
    setError(null);
    startTransition(async () => {
      try {
        if (props.kind === "message") {
          await deleteMessage(props.id);
          setConfirming(false);
        } else {
          await deleteConversation(props.id);
          router.push("/support");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Couldn't delete");
      }
    });
  }

  if (props.kind === "conversation") {
    return confirming ? (
      <span className="inline-flex items-center gap-1.5">
        <span className="text-xs text-foreground-600">Delete whole conversation?</span>
        <button
          type="button"
          onClick={run}
          disabled={isPending}
          className="text-sm rounded-md px-3 py-1.5 bg-red-600 text-white hover:bg-red-700 disabled:opacity-60"
        >
          {isPending ? "Deleting…" : "Yes, delete"}
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="text-sm border border-background-300 rounded-md px-3 py-1.5 text-foreground-700 hover:bg-background-100"
        >
          Cancel
        </button>
        {error && <span className="text-xs text-red-500">{error}</span>}
      </span>
    ) : (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="text-sm border border-red-200 rounded-md px-3 py-1.5 text-red-600 hover:bg-red-50"
      >
        <i className="ri-delete-bin-line mr-1" />
        Delete conversation
      </button>
    );
  }

  const dark = props.tone === "dark";
  return (
    <span className="inline-flex items-center gap-1.5">
      {confirming ? (
        <>
          <span className={clsx("text-[10px]", dark ? "text-primary-100" : "text-foreground-500")}>Delete?</span>
          <button
            type="button"
            onClick={run}
            disabled={isPending}
            className="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-red-600 text-white hover:bg-red-700 disabled:opacity-60"
          >
            {isPending ? "…" : "Yes"}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className={clsx("text-[10px] underline", dark ? "text-primary-100" : "text-foreground-500")}
          >
            No
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          title="Delete message"
          aria-label="Delete message"
          className={clsx(
            "text-xs leading-none opacity-60 hover:opacity-100",
            dark ? "text-primary-100" : "text-foreground-500 hover:text-red-600"
          )}
        >
          <i className="ri-delete-bin-line" />
        </button>
      )}
      {error && <span className="text-[10px] text-red-500">{error}</span>}
    </span>
  );
}
