import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { invoicePdf } from "@/lib/invoices";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const { organization } = await requireAdmin();

  const invoice = await prisma.invoice.findFirst({
    where: { id: params.id, organizationId: organization.id },
    include: { lineItems: true, brand: true },
  });
  if (!invoice) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const buffer = await invoicePdf(invoice, organization.name);
  const download = req.nextUrl.searchParams.get("download") === "1";

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${invoice.invoiceNumber}.pdf"`,
    },
  });
}
