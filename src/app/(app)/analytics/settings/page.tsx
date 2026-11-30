import { PageHeader, Card, EmptyState } from "@/components/ui";
import { prisma } from "@/lib/prisma";
import { getBaseUrl } from "@/lib/base-url";
import { loadAnalyticsScope } from "../scope";
import { AnalyticsTabs } from "../tabs";
import { saveAnalyticsSettings } from "../actions";

export const dynamic = "force-dynamic";

export default async function AnalyticsSettingsPage({ searchParams }: { searchParams: { saved?: string } }) {
  const { q, range, scopedBrand, brands } = await loadAnalyticsScope({});
  const list = scopedBrand ? brands.filter((b) => b.id === scopedBrand.id) : brands;
  const [settings, configs] = await Promise.all([
    prisma.analyticsSettings.findMany({ where: { brandId: { in: list.map((b) => b.id) } } }),
    prisma.trackingConfig.findMany({ where: { brandId: { in: list.map((b) => b.id) } }, select: { brandId: true, publicKey: true } }),
  ]);
  const area = "w-full rounded-md border border-background-200 bg-background-50 px-3 py-2 text-xs font-mono";

  return (
    <div>
      <PageHeader title="Analytics" subtitle="Exclusions and install, per store" />
      <AnalyticsTabs current="/analytics/settings" q={q} range={range} hideRange />
      {searchParams.saved && <p className="mb-4 text-xs text-primary-700 font-medium">Saved. New rules apply within a minute, to new visits only.</p>}
      {list.length === 0 && <EmptyState icon="ri-store-2-line" title="No stores" body="Connect a store first." />}
      <div className="space-y-6">
        {list.map((b) => {
          const s = settings.find((x) => x.brandId === b.id);
          const key = configs.find((c) => c.brandId === b.id)?.publicKey;
          return (
            <Card key={b.id} className="p-4">
              <h2 className="text-sm font-semibold text-foreground-950">{b.name}</h2>
              <p className="text-xs text-foreground-500 mb-4">{b.domain}</p>
              <form action={saveAnalyticsSettings} className="grid md:grid-cols-2 gap-4">
                <input type="hidden" name="brandId" value={b.id} />
                <label className="text-xs text-foreground-700 space-y-1">
                  <span className="font-medium">Exclude paths</span>
                  <textarea name="paths" rows={3} defaultValue={(s?.excludedPaths ?? []).join("\n")} placeholder={"/admin/*\n/account"} className={area} />
                  <span className="block text-foreground-500">One per line. Exact, or * as a wildcard.</span>
                </label>
                <label className="text-xs text-foreground-700 space-y-1">
                  <span className="font-medium">Exclude IP addresses</span>
                  <textarea name="ips" rows={3} defaultValue={(s?.excludedIps ?? []).join("\n")} placeholder={"203.0.113.7\n198.51.100."} className={area} />
                  <span className="block text-foreground-500">Exact, or a prefix ending in a dot.</span>
                </label>
                <label className="text-xs text-foreground-700 space-y-1">
                  <span className="font-medium">Exclude countries</span>
                  <textarea name="countries" rows={2} defaultValue={(s?.excludedCountries ?? []).join("\n")} placeholder="RS" className={area} />
                  <span className="block text-foreground-500">Two-letter codes, e.g. RS to drop all traffic from Serbia.</span>
                </label>
                <label className="text-xs text-foreground-700 space-y-1">
                  <span className="font-medium">Exclude hostnames</span>
                  <textarea name="hosts" rows={2} defaultValue={(s?.excludedHosts ?? []).join("\n")} placeholder={"evlv-git-preview.vercel.app"} className={area} />
                  <span className="block text-foreground-500">Exact hostnames, e.g. preview deploys.</span>
                </label>
                <div className="md:col-span-2 flex items-center justify-between gap-3">
                  <p className="text-xs text-foreground-500">
                    Excluded hits never count in Analytics (they still feed the ad pixels and abandonment emails). To leave your own browser out, open the store once with{" "}
                    <code>?cc_ignore=1</code>.
                  </p>
                  <button type="submit" className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600">Save</button>
                </div>
              </form>
              <div className="mt-4 border-t border-background-200 pt-3 text-xs text-foreground-700">
                <div className="font-medium mb-1">Install</div>
                <pre className="bg-background-100 rounded p-2 overflow-x-auto text-[11px]">{`<script>window.cc=window.cc||function(){(window.cc.q=window.cc.q||[]).push(arguments)}</script>
<script src="${getBaseUrl()}/pixel.js" data-key="${key ?? "(create a key on Tracking & Pixels)"}" async></script>`}</pre>
                <p className="text-foreground-500 mt-1">Add data-hash=&quot;true&quot; for sites that route with #. The EVLV sites already load it.</p>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
