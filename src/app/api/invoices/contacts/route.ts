import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/prisma";

// Contact search for the invoice editor's "Bill to" picker. Returns the
// contact plus the best address we know (latest order's ship-to) so the
// invoice can be pre-filled.
export async function GET(req: NextRequest) {
  const { organization } = await requireAdmin();
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();

  const where = q
    ? {
        organizationId: organization.id,
        OR: [
          { email: { contains: q, mode: "insensitive" as const } },
          { name: { contains: q, mode: "insensitive" as const } },
          { company: { contains: q, mode: "insensitive" as const } },
          { phone: { contains: q } },
          { wholesalePartner: { businessName: { contains: q, mode: "insensitive" as const } } },
        ],
      }
    : {
        organizationId: organization.id,
        OR: [{ wholesalePartner: { isNot: null } }, { invoices: { some: {} } }],
      };

  const contacts = await prisma.contact.findMany({
    where,
    take: 15,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      email: true,
      name: true,
      company: true,
      phone: true,
      wholesalePartner: { select: { businessName: true, status: true } },
      invoices: { take: 1, orderBy: { issueDate: "desc" }, select: { customerAddress: true, customerCompany: true } },
      orders: {
        take: 1,
        orderBy: { placedAt: "desc" },
        select: {
          shipToName: true,
          shipToAddress1: true,
          shipToAddress2: true,
          shipToCity: true,
          shipToState: true,
          shipToPostalCode: true,
          shipToCountry: true,
        },
      },
    },
  });

  return NextResponse.json({
    contacts: contacts.map((c) => {
      const o = c.orders[0];
      const orderAddress = o
        ? [o.shipToAddress1, o.shipToAddress2, [o.shipToCity, o.shipToState, o.shipToPostalCode].filter(Boolean).join(" "), o.shipToCountry]
            .filter(Boolean)
            .join("\n")
        : "";
      return {
        id: c.id,
        email: c.email,
        name: c.name || o?.shipToName || "",
        company: c.wholesalePartner?.businessName || c.company || c.invoices[0]?.customerCompany || "",
        phone: c.phone || "",
        address: c.invoices[0]?.customerAddress || orderAddress,
        wholesale: c.wholesalePartner?.status ?? null,
      };
    }),
  });
}
