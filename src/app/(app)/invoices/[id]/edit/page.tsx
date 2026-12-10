import { notFound } from "next/navigation";
import Link from "next/link";
import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui";
import { InvoiceEditor } from "@/components/invoice-editor";
import { LINE_KINDS, DEFAULT_PAYMENT_INSTRUCTIONS } from "@/lib/invoices";
import type { InvoiceEditorPrefill } from "@/components/invoice-editor";

export default async function EditInvoicePage({ params }: { params: { id: string } }) {
  const { organization } = await requireAdmin();

  const invoice = await prisma.invoice.findFirst({
    where: { id: params.id, organizationId: organization.id },
    include: {
      lineItems: { orderBy: { position: "asc" } },
    },
  });
  if (!invoice) notFound();
  if (invoice.status === "PAID" || invoice.status === "VOID") {
    return (
      <div className="p-8 text-sm text-foreground-600">
        A {invoice.status.toLowerCase()} invoice cannot be edited.{" "}
        <Link href={`/invoices/${invoice.id}`} className="underline">
          Back
        </Link>
      </div>
    );
  }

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

  const prefill: InvoiceEditorPrefill = {
    id: invoice.id,
    orderId: invoice.orderId,
    brandId: invoice.brandId,
    contactId: invoice.contactId,
    customerName: invoice.customerName,
    customerEmail: invoice.customerEmail ?? "",
    customerCompany: invoice.customerCompany ?? "",
    customerPhone: invoice.customerPhone ?? "",
    customerAddress: invoice.customerAddress ?? "",
    poNumber: invoice.poNumber ?? "",
    issueDate: invoice.issueDate.toISOString().slice(0, 10),
    dueDate: invoice.dueDate?.toISOString().slice(0, 10) ?? "",
    notes: invoice.notes ?? "",
    paymentInstructions: invoice.paymentInstructions ?? DEFAULT_PAYMENT_INSTRUCTIONS,
    discount: invoice.discountCents > 0 ? (invoice.discountCents / 100).toFixed(2) : "",
    shipping: invoice.shippingCents > 0 ? (invoice.shippingCents / 100).toFixed(2) : "",
    tax: invoice.taxCents > 0 ? (invoice.taxCents / 100).toFixed(2) : "",
    autoRemind: invoice.autoRemind,
    reminderEveryDays: invoice.reminderEveryDays,
    maxReminders: invoice.maxReminders,
    lines: invoice.lineItems.map((l) => ({
      kind: l.kind,
      productId: l.productId,
      sku: l.sku,
      description: l.description,
      quantity: l.quantity,
      unitPrice: (l.unitPriceCents / 100).toFixed(2),
    })),
  };

  return (
    <div>
      <PageHeader
        title={`Edit ${invoice.invoiceNumber}`}
        subtitle={invoice.customerName}
        actions={
          <Link
            href={`/invoices/${invoice.id}`}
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
