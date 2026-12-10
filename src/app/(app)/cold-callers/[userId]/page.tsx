import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { money, dateTime } from "@/lib/format";
import { PageHeader, Card, Badge } from "@/components/ui";
import { CALL_RESULTS } from "@/lib/pos";
import { CallerEditForm } from "./caller-edit-form";
import Link from "next/link";

export default async function CallerDetailPage({ params }: { params: { userId: string } }) {
  const { organization } = await requireAdmin();

  const caller = await prisma.coldCaller.findFirst({
    where: { userId: params.userId, organizationId: organization.id },
    include: {
      user: { select: { id: true, name: true, email: true } },
      brand: { select: { id: true, name: true, slug: true } },
    },
  });

  if (!caller) return <div className="p-6 text-foreground-500">Caller not found.</div>;

  const brands = await prisma.brand.findMany({
    where: { organizationId: organization.id },
    select: { id: true, name: true, slug: true },
  });

  const [orders, calls] = await Promise.all([
    prisma.order.findMany({
      where: { organizationId: organization.id, posCreatedById: caller.userId },
      include: { contact: { select: { name: true, email: true } }, brand: { select: { name: true, slug: true } } },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    prisma.callLog.findMany({
      where: { organizationId: organization.id, userId: caller.userId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  const totalRevenue = orders.filter((o) => o.status !== "REFUNDED").reduce((s, o) => s + o.grossCents, 0);

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      <div className="flex items-center gap-2">
        <Link href="/cold-callers" className="text-sm text-foreground-500 hover:text-foreground-800">← Cold Callers</Link>
      </div>
      <PageHeader
        title={caller.user.name || caller.user.email}
        subtitle={`${caller.user.email} · ${caller.brand.name || caller.brand.slug}`}
      />

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-background-50 border border-background-200 rounded-xl p-4">
          <p className="text-xs text-foreground-500">Total orders</p>
          <p className="text-2xl font-bold text-foreground-900 mt-1">{orders.length}</p>
        </div>
        <div className="bg-background-50 border border-background-200 rounded-xl p-4">
          <p className="text-xs text-foreground-500">Total revenue</p>
          <p className="text-2xl font-bold text-foreground-900 mt-1">{money(totalRevenue)}</p>
        </div>
        <div className="bg-background-50 border border-background-200 rounded-xl p-4">
          <p className="text-xs text-foreground-500">Calls logged</p>
          <p className="text-2xl font-bold text-foreground-900 mt-1">{calls.length}</p>
        </div>
      </div>

      {/* Edit form */}
      <Card>
        <div className="p-4 border-b border-background-200">
          <h2 className="font-semibold text-foreground-800">Settings</h2>
        </div>
        <div className="p-4">
          <CallerEditForm
            callerId={caller.id}
            brands={brands}
            current={{
              brandId: caller.brandId,
              phoneNumber: caller.phoneNumber ?? "",
              maxDiscountPercent: caller.maxDiscountPercent ?? 20,
              active: caller.active,
            }}
          />
        </div>
      </Card>

      {/* Orders */}
      <Card>
        <div className="p-4 border-b border-background-200">
          <h2 className="font-semibold text-foreground-800">Orders</h2>
        </div>
        {orders.length === 0 ? (
          <div className="p-6 text-center text-foreground-500 text-sm">No orders yet</div>
        ) : (
          <div className="divide-y divide-background-100">
            {orders.map((order) => (
              <div key={order.id} className="p-3 flex items-center gap-3">
                <div className="flex-1">
                  <div className="flex items-center gap-2 text-sm">
                    <Link href={`/orders/${order.id}`} className="font-medium text-foreground-800 hover:text-indigo-600">
                      #{order.orderSeq}
                    </Link>
                    <Badge status={order.status.toLowerCase()} />
                    <span className="text-foreground-500">{order.contact?.name || order.contact?.email}</span>
                  </div>
                  <p className="text-xs text-foreground-500 mt-0.5">
                    {order.brand.name || order.brand.slug} · {dateTime(order.createdAt)}
                  </p>
                </div>
                <span className="text-sm font-medium text-foreground-700">{money(order.grossCents + order.shippingCents)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Call log */}
      <Card>
        <div className="p-4 border-b border-background-200">
          <h2 className="font-semibold text-foreground-800">Call Log</h2>
        </div>
        {calls.length === 0 ? (
          <div className="p-6 text-center text-foreground-500 text-sm">No calls logged yet</div>
        ) : (
          <div className="divide-y divide-background-100">
            {calls.map((call) => (
              <div key={call.id} className="p-3 flex items-center gap-3">
                <div className="flex-1">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-medium text-foreground-800">{call.contactName}</span>
                    {call.phone && <span className="text-foreground-500 text-xs">{call.phone}</span>}
                  </div>
                  {call.notes && <p className="text-xs text-foreground-500 mt-0.5">{call.notes}</p>}
                </div>
                <div className="text-right text-sm shrink-0">
                  <span className="text-foreground-600">
                    {CALL_RESULTS.find((r) => r.value === call.result)?.label ?? call.result}
                  </span>
                  <p className="text-xs text-foreground-500 mt-0.5">{dateTime(call.createdAt)}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
