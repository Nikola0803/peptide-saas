import Link from "next/link";
import { PageHeader, Card } from "@/components/ui";
import { createAffiliate } from "../actions";

export default function NewAffiliatePage({ searchParams }: { searchParams?: { error?: string } }) {
  return (
    <div>
      <PageHeader
        title="New affiliate"
        subtitle="Attribution runs off the coupon code"
        actions={
          <Link href="/affiliates" className="text-sm border border-background-300 rounded-md px-3 py-1.5 text-foreground-700 hover:bg-background-100">
            Cancel
          </Link>
        }
      />
      {searchParams?.error && <p role="alert" className="mb-4 max-w-lg rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{searchParams.error}</p>}
      <Card className="p-4 max-w-lg">
        <form action={createAffiliate} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-foreground-600 mb-1">Name</label>
            <input
              name="name"
              required
              placeholder="Atlas Fitness Blog"
              className="w-full text-sm border border-background-300 rounded px-2.5 py-1.5 bg-background-50"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-600 mb-1">Email</label>
            <input
              name="email"
              type="email"
              required
              placeholder="jordan@example.com"
              className="w-full text-sm border border-background-300 rounded px-2.5 py-1.5 bg-background-50"
            />
            <p className="text-[11px] text-foreground-500 mt-1">
              We email their login details for the partner dashboard. If this email already has a store account, they keep their current password.
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-600 mb-1">Coupon code</label>
            <input
              name="couponCode"
              required
              placeholder="ATLAS20"
              className="w-full text-sm border border-background-300 rounded px-2.5 py-1.5 bg-background-50 font-mono uppercase"
            />
            <p className="text-[11px] text-foreground-500 mt-1">
              Orders that use this coupon code get attributed to this affiliate automatically.
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-600 mb-1">Commission rate (%)</label>
            <input
              name="ratePercent"
              type="number"
              step="0.1"
              defaultValue="15"
              required
              className="w-full text-sm border border-background-300 rounded px-2.5 py-1.5 bg-background-50"
            />
          </div>
          <button className="text-sm bg-primary-500 text-background-50 rounded-md px-3 py-1.5 font-medium hover:bg-primary-600">
            Create affiliate
          </button>
        </form>
      </Card>
    </div>
  );
}
