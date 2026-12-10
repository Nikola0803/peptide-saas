import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { money, dateTime } from "@/lib/format";
import { PageHeader, Card, Badge } from "@/components/ui";
import { getCallerStats } from "./actions";
import { AddCallerForm } from "./add-caller-form";
import { PaymentInstructionsForm } from "./payment-instructions-form";
import Link from "next/link";

export default async function ColdCallersPage() {
  const { organization } = await requireAdmin();

  const [callers, brands] = await Promise.all([
    prisma.coldCaller.findMany({
      where: { organizationId: organization.id },
      include: {
        user: { select: { id: true, name: true, email: true, credentialInviteSentAt: true } },
        brand: { select: { id: true, name: true, slug: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.brand.findMany({
      where: { organizationId: organization.id },
      select: { id: true, name: true, slug: true, posPaymentInstructions: true },
    }),
  ]);

  const stats = await getCallerStats(organization.id);

  const callsMap = new Map(stats.callsToday.map((r) => [r.userId, r._count._all]));
  const ordersMap = new Map(stats.ordersToday.map((r) => [r.posCreatedById, { count: r._count._all, revenue: r._sum.grossCents ?? 0 }]));

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <PageHeader title="Cold Callers" subtitle="Manage POS calling agents and payment instructions" />

      {/* Callers list */}
      <Card>
        <div className="p-4 border-b border-background-200 flex items-center justify-between">
          <h2 className="font-semibold text-foreground-800">Callers</h2>
          <span className="text-sm text-foreground-500">{callers.length} total</span>
        </div>
        {callers.length === 0 ? (
          <div className="p-8 text-center text-foreground-500 text-sm">No cold callers yet — add one below.</div>
        ) : (
          <div className="divide-y divide-background-100">
            {callers.map((caller) => {
              const calls = callsMap.get(caller.userId) ?? 0;
              const orders = ordersMap.get(caller.userId);
              return (
                <div key={caller.id} className="p-4 flex items-center gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/cold-callers/${caller.userId}`}
                        className="font-medium text-foreground-800 hover:text-indigo-600"
                      >
                        {caller.user.name || caller.user.email}
                      </Link>
                      <Badge status={caller.active ? "active" : "inactive"} />
                    </div>
                    <p className="text-sm text-foreground-500 mt-0.5">
                      {caller.user.email} · {caller.brand.name || caller.brand.slug}
                      {caller.phoneNumber && ` · ${caller.phoneNumber}`}
                      {caller.maxDiscountPercent != null && ` · max ${caller.maxDiscountPercent}% discount`}
                    </p>
                  </div>
                  <div className="text-right text-sm shrink-0">
                    <p className="text-foreground-700">
                      {calls} call{calls !== 1 ? "s" : ""} · {orders?.count ?? 0} order{(orders?.count ?? 0) !== 1 ? "s" : ""} today
                    </p>
                    {orders?.revenue ? (
                      <p className="text-foreground-500">{money(orders.revenue)} today</p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/cold-callers/${caller.userId}`}
                      className="text-xs border border-background-300 rounded px-2 py-1 text-foreground-600 hover:bg-background-50"
                    >
                      View
                    </Link>
                    <a
                      href={`/pos?as=${caller.userId}`}
                      target="_blank"
                      className="text-xs border border-background-300 rounded px-2 py-1 text-foreground-600 hover:bg-background-50"
                    >
                      Open POS
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Add caller form */}
      <Card>
        <div className="p-4 border-b border-background-200">
          <h2 className="font-semibold text-foreground-800">Add Cold Caller</h2>
        </div>
        <div className="p-4">
          <AddCallerForm brands={brands} />
        </div>
      </Card>

      {/* Payment instructions per brand */}
      <Card>
        <div className="p-4 border-b border-background-200">
          <h2 className="font-semibold text-foreground-800">Payment Instructions</h2>
          <p className="text-sm text-foreground-500 mt-1">
            Shown on the customer payment page. Use <code>{`{{orderNumber}}`}</code> and <code>{`{{total}}`}</code>.
          </p>
        </div>
        <div className="divide-y divide-background-100">
          {brands.map((brand) => (
            <div key={brand.id} className="p-4">
              <p className="text-sm font-medium text-foreground-700 mb-2">{brand.name || brand.slug}</p>
              <PaymentInstructionsForm brandId={brand.id} initial={brand.posPaymentInstructions ?? ""} />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
