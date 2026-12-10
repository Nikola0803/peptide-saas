// Client-safe constants and types for the POS (Cold Caller) feature.
// Split out of pos.ts so the client component PosApp can import
// CALL_RESULTS / PosProduct without pulling the server-only Prisma
// module into the browser bundle.

export const CALL_RESULTS = [
  { value: "ORDER_PLACED", label: "Order placed" },
  { value: "INTERESTED", label: "Interested" },
  { value: "CALL_BACK", label: "Call back" },
  { value: "NOT_INTERESTED", label: "Not interested" },
  { value: "NO_ANSWER", label: "No answer" },
  { value: "VOICEMAIL", label: "Voicemail" },
  { value: "WRONG_NUMBER", label: "Wrong number" },
] as const;

export type CallResult = (typeof CALL_RESULTS)[number]["value"];

export function callResultLabel(value: string): string {
  return CALL_RESULTS.find((r) => r.value === value)?.label ?? value.replace(/_/g, " ").toLowerCase();
}

export type PosProduct = {
  mappingId: string;
  productId: string;
  name: string;
  sku: string;
  priceCents: number;
  cogsCents: number;
};

