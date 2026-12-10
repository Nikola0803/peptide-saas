import Link from "next/link";
import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { PageHeader, Card } from "@/components/ui";
import { InvoiceEditor } from "@/components/invoice-editor";
import { LINE_KINDS, DEFAULT_PAYMENT_INSTRUCTIONS } from "@/lib/invoices";
import type { InvoiceEditorPrefill } from "@/components/invoice-editor";

export default async function NewInvoicePage({
  searchParams,
}: {
  searchParams: { orderId?: string };
}) {
  const { organization } = await requireAdmin();

  const brands = await prisma.brand.findMany({
    where: { organizationId: organization.id },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  const products = await prisma.product.findMany({
    where: { organizationId: organization.id },
    orderBy: { chemicalName: "asc" },
    select: {
      id: true,
      chemicalName: true,
      sku: true,
      retailPriceCents: true,
      storeMappings: {
        select: { storePriceCents: true, wholesaleCasePriceCents: true },
        take: 1,
      },
    },
  });

  const productOptions = products.map((p) => ({
    id: p.id,
    name: p.chemicalName,
    sku: p.sku,
    retailCents: p.storeMappings[0]?.storePriceCents ?? p.retailPriceCents ?? 0,
    wholesaleCents: p.storeMappings[0]?.wholesaleCasePriceCents
      ? Math.round(p.storeMappings[0].wholesaleCasePriceCents / 10)
      : Math.round((p.storeMappings[0]?.storePriceCents ?? p.retailPriceCents ?? 0) * 0.6),
  }));

  let prefill: InvoiceEditorPrefill = {};

  if (searchParams.orderId) {
    const order = await prisma.order.findFirst({
      where: { id: searchParams.orderId, organizationId: organization.id },
      include: {
        items: { select: { name: true, quantity: true, unitPriceCents: true } },
        contact: { select: { id: true, email: true, name: true, phone: true } },
        brand: { select: { id: true } },
      },
    });
    if (order) {
      prefill = {
        orderId: order.id,
        brandId: order.brandId,
        contactId: order.contact?.id ?? null,
        customerName: order.shipToName || order.contact?.name || order.contact?.email || "",
        customerEmail: order.contact?.email ?? "",
        customerPhone: order.contact?.phone ?? "",
        customerAddress: [order.shipToAddress1, order.shipToAddress2, order.shipToCity, order.shipToState, order.shipToPostalCode, order.shipToCountry]
          .filter(Boolean)
          .join(", "),
        lines: order.items.map((i) => ({
          kind: "PRODUCT",
          description: i.name,
          quantity: i.quantity,
          unitPrice: (i.unitPriceCents / 100).toFixed(2),
        })),
      };
    }
  }

  return (
    <div>
      <PageHeader
        title="New invoice"
        actions={
          <Link
            href="/invoices"
            className="text-sm border border-background-300 rounded-md px-3 py-1.5 text-foreground-700 hover:bg-background-100"
          >
            Cancel
          </Link>
        }
      />
      <InvoiceEditor
        prefill={prefill}
        brands={brands}
        products={productOptions}
        lineKinds={[...LINE_KINDS]}
        defaultPaymentInstructions={DEFAULT_PAYMENT_INSTRUCTIONS}
      />
    </div>
  );
}
