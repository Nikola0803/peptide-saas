import "server-only";
import { prisma } from "@/lib/prisma";
import { getBaseUrl } from "@/lib/base-url";
import { brandCurrency, type StoreCurrency } from "@/lib/store-currency";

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

function productName(p: { chemicalName: string; variantGroup: string | null; variantLabel: string | null }): string {
  if (p.variantGroup && p.variantLabel) return `${p.variantGroup} ${p.variantLabel}`.toUpperCase();
  return p.chemicalName;
}

// Everything the site sells at a price: active store mappings with a price.
export async function posCatalog(organizationId: string, brandId: string): Promise<PosProduct[]> {
  const mappings = await prisma.storeMapping.findMany({
    where: { brandId, active: true, storePriceCents: { gt: 0 }, product: { organizationId } },
    include: { product: { select: { id: true, sku: true, chemicalName: true, variantGroup: true, variantLabel: true, cogsCents: true } } },
  });
  return mappings
    .map((m) => ({
      mappingId: m.id,
      productId: m.product.id,
      name: productName(m.product),
      sku: m.product.sku,
      priceCents: m.storePriceCents ?? 0,
      cogsCents: m.cogsCents ?? m.product.cogsCents,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function payUrl(token: string): string {
  return `${getBaseUrl()}/pay/${token}`;
}

export function posOrderNumber(order: { orderSeq: number }): string {
  return `#${order.orderSeq}`;
}

export function currencyOf(brand: { slug: string; domain: string }): StoreCurrency {
  return brandCurrency(brand);
}

// The people a cart or order can be handed to: active cold callers plus
// owners and admins.
export async function posStaff(organizationId: string) {
  const [callers, managers] = await Promise.all([
    prisma.coldCaller.findMany({
      where: { organizationId, active: true },
      include: { user: { select: { id: true, name: true, email: true } } },
    }),
    prisma.membership.findMany({
      where: { organizationId, role: { in: ["OWNER", "ADMIN"] } },
      include: { user: { select: { id: true, name: true, email: true } } },
    }),
  ]);
  const staff = new Map<string, { id: string; name: string; role: string }>();
  for (const m of managers) staff.set(m.user.id, { id: m.user.id, name: m.user.name || m.user.email, role: m.role === "OWNER" ? "owner" : "admin" });
  for (const c of callers) staff.set(c.user.id, { id: c.user.id, name: c.user.name || c.user.email, role: "cold caller" });
  return [...staff.values()].sort((a, b) => a.name.localeCompare(b.name));
}
