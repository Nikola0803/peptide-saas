import { requireOrg } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { PageHeader, EmptyState, StatCard } from "@/components/ui";
import { OrdersFilters } from "@/components/orders-filters";
import { getActiveBrand } from "@/lib/active-brand";
import { OrdersTable, type OrderRow } from "./orders-table";

const STATUS_MAP: Record<string, "COMPLETED" | "PROCESSING" | "ON_HOLD" | "REFUNDED"> = {
  completed: "COMPLETED",
  processing: "PROCESSING",
  "on-hold": "ON_HOLD",
  refunded: "REFUNDED",
};

// Storefront events that mean "this order was placed". The store pixel sends
// order_created / order_submitted with order_number; a purchase event may or
// may not carry it, so those are also matched by visitor + time below.
const ORDER_EVENT_NAMES = ["purchase", "order_created", "order_submitted"];

type Sort = "date" | "total";

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: { brand?: string; status?: string; sort?: string; dir?: string };
}) {
  const { organization, allowedBrandIds } = await requireOrg();
  const activeBrand = await getActiveBrand(organization.id);

  // Intersect selectedBrand with allowedBrandIds to prevent URL-param bypass
  const selectedBrandIdRaw = searchParams.brand || activeBrand?.id;
  const selectedBrandId = selectedBrandIdRaw && allowedBrandIds && !allowedBrandIds.includes(selectedBrandIdRaw)
    ? undefined
    : selectedBrandIdRaw;

  // Brand filter: use selectedBrandId if set; otherwise restrict to allowed brands
  const brandFilter = selectedBrandId
    ? { brandId: selectedBrandId }
    : allowedBrandIds
      ? { brandId: { in: allowedBrandIds } }
      : {};

  const sort: Sort = searchParams.sort === "total" ? "total" : "date";
  const dir: "asc" | "desc" = searchParams.dir === "asc" ? "asc" : "desc";
  const orderBy =
    sort === "total"
      ? [{ grossCents: dir }, { placedAt: "desc" as const }]
      : [{ placedAt: dir }];

  const [brands, orders, totalOrderCount, chargebackCount] = await Promise.all([
    prisma.brand.findMany({
      where: {
        organizationId: organization.id,
        ...(allowedBrandIds ? { id: { in: allowedBrandIds } } : {}),
      },
      orderBy: { name: "asc" },
    }),
    prisma.order.findMany({
      where: {
        organizationId: organization.id,
        ...brandFilter,
        ...(searchParams.status ? { status: STATUS_MAP[searchParams.status] } : {}),
      },
      orderBy,
      include: {
        brand: { select: { name: true } },
        contact: { select: { email: true, name: true, phone: true } },
        touchAttribution: true,
        items: { select: { name: true, sku: true, quantity: true, unitPriceCents: true } },
      },
      take: 100,
    }),
    prisma.order.count({ where: { organizationId: organization.id, ...brandFilter } }),
    prisma.refund.count({ where: { type: "CHARGEBACK", order: { organizationId: organization.id, ...brandFilter } } }),
  ]);

  const chargebackRate = totalOrderCount > 0 ? ((chargebackCount / totalOrderCount) * 100).toFixed(2) : "0.00";
  const events = await purchaseEventsFor(orders);

  const rows: OrderRow[] = orders.map((o) => {
    const t = o.touchAttribution;
    const numbers = new Set([o.externalOrderNumber, String(o.orderSeq)]);
    const placed = o.placedAt.getTime();
    const matched = events.filter(
      (e) =>
        e.brandId === o.brandId &&
        ((e.orderNumber && numbers.has(e.orderNumber)) ||
          (t && e.visitorId === t.visitorId && Math.abs(e.createdAt.getTime() - placed) < 3 * 3600_000))
    );
    const shipLines = [
      o.shipToName,
      [o.shipToAddress1, o.shipToAddress2].filter(Boolean).join(", "),
      [o.shipToCity, o.shipToState, o.shipToPostalCode].filter(Boolean).join(" "),
      o.shipToCountry,
    ].filter((s): s is string => !!s && s.trim().length > 0);

    return {
      id: o.id,
      number: o.externalOrderNumber,
      seq: o.orderSeq,
      brand: o.brand.name,
      customerName: o.contact?.name || o.shipToName || o.contact?.email || "Guest",
      email: o.contact?.email ?? null,
      phone: o.contact?.phone ?? null,
      placedAt: o.placedAt.toISOString(),
      status: o.status,
      flaggedRisk: o.flaggedRisk,
      attribution: attributionLabel(t?.lastChannel, t?.lastSource, o.couponCode),
      channel: t?.lastChannel ?? null,
      source: t?.lastSource ?? null,
      campaign: t?.lastCampaign ?? null,
      origin: t ? { source: t.firstSource, channel: t.firstChannel, landing: t.firstLandingPath } : null,
      sessionsToConvert: t?.sessionsToConvert ?? null,
      affiliateCode: o.couponCode,
      paymentMethod: o.paymentMethod,
      paymentMemo: o.paymentMemo,
      paymentConfirmed: !!o.paymentConfirmedAt,
      couponCodes: o.appliedCouponCodes,
      discountCents: o.discountCents,
      shipLines,
      shippingCents: o.shippingCents,
      grossCents: o.grossCents,
      totalCents: o.grossCents + o.shippingCents,
      netProfitCents: o.netProfitCents,
      tracking: {
        purchaseEvent: matched.length > 0,
        eventName: matched[0]?.eventName ?? null,
        meta: matched.some((e) => e.relayedMeta),
        tiktok: matched.some((e) => e.relayedTiktok),
        ga4: matched.some((e) => e.relayedGa4),
        error: matched.find((e) => e.relayError)?.relayError ?? null,
      },
      shipment: {
        shipstationOrderId: o.shipstationOrderId,
        trackingNumber: o.trackingNumber,
        carrier: o.carrierCode,
        shippedAt: o.shippedAt?.toISOString() ?? null,
      },
      items: o.items,
    };
  });

  return (
    <div>
      <PageHeader
        title="Orders"
        subtitle={`${orders.length} orders · ${activeBrand?.name ?? "all stores"}`}
        actions={
          <>
            <OrdersFilters brands={brands} />
            <button className="text-sm bg-primary-500 text-background-50 rounded-md px-3 py-1.5 font-medium hover:bg-primary-600 whitespace-nowrap">
              Sync all brands
            </button>
          </>
        }
      />

      <div className="mb-4 max-w-xs">
        <StatCard
          label="Chargeback rate"
          value={`${chargebackRate}%`}
          hint={`${chargebackCount} of ${totalOrderCount} orders, all-time`}
        />
      </div>

      {orders.length === 0 ? (
        <EmptyState
          icon="ri-shopping-bag-3-line"
          title="No orders match these filters"
          body="Try a different brand or status, or connect a store from the Webhooks page."
        />
      ) : (
        <OrdersTable rows={rows} sort={sort} dir={dir} />
      )}
    </div>
  );
}

// "META ADS"-style label for the Attribution column, from the last non-direct
// touch the Analytics pixel linked to this order.
function attributionLabel(channel?: string | null, source?: string | null, affiliateCode?: string | null): string | null {
  if (!channel) return affiliateCode ? "AFFILIATE" : null;
  const s = (source ?? "").toLowerCase();
  const isMeta = /facebook|instagram|^fb|^ig|meta/.test(s);
  if (channel === "Paid Social") {
    if (isMeta) return "META ADS";
    if (/tiktok|^tt/.test(s)) return "TIKTOK ADS";
    return "PAID SOCIAL";
  }
  if (channel === "Paid Search") {
    if (/google/.test(s)) return "GOOGLE ADS";
    if (/bing|microsoft/.test(s)) return "BING ADS";
    return "PAID SEARCH";
  }
  if (channel === "Social" && isMeta) return "META ORGANIC";
  return channel.toUpperCase();
}

type PurchaseEvent = {
  brandId: string;
  eventName: string;
  visitorId: string;
  createdAt: Date;
  orderNumber: string | null;
  relayedMeta: boolean;
  relayedTiktok: boolean;
  relayedGa4: boolean;
  relayError: string | null;
};

// Purchase / order events the store pixel sent around these orders, so the
// list can show whether each order reached Meta/TikTok/GA4 server-side.
async function purchaseEventsFor(
  orders: { brandId: string; placedAt: Date; touchAttribution: { visitorId: string } | null }[]
): Promise<PurchaseEvent[]> {
  if (orders.length === 0) return [];
  const brandIds = Array.from(new Set(orders.map((o) => o.brandId)));
  const times = orders.map((o) => o.placedAt.getTime());
  const from = new Date(Math.min(...times) - 86400_000);
  const to = new Date(Math.max(...times) + 86400_000);
  const rows = await prisma.trackingEvent
    .findMany({
      where: { brandId: { in: brandIds }, eventName: { in: ORDER_EVENT_NAMES }, createdAt: { gte: from, lte: to } },
      select: {
        brandId: true,
        eventName: true,
        visitorId: true,
        createdAt: true,
        properties: true,
        relayedMeta: true,
        relayedTiktok: true,
        relayedGa4: true,
        relayError: true,
      },
      orderBy: { createdAt: "desc" },
      take: 5000,
    })
    .catch(() => []);
  return rows.map((r) => {
    const p = (r.properties && typeof r.properties === "object" ? r.properties : {}) as Record<string, unknown>;
    const n = p.order_number ?? p.orderNumber ?? p.order_id ?? p.orderId;
    return {
      brandId: r.brandId,
      eventName: r.eventName,
      visitorId: r.visitorId,
      createdAt: r.createdAt,
      orderNumber: n != null && n !== "" ? String(n).replace(/^#/, "").trim() : null,
      relayedMeta: r.relayedMeta,
      relayedTiktok: r.relayedTiktok,
      relayedGa4: r.relayedGa4,
      relayError: r.relayError,
    };
  });
}
