"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getActiveBrand } from "@/lib/active-brand";
import { parseFunnelSteps } from "@/lib/analytics/reports";
import { clearExclusionCache } from "@/lib/analytics/ingest";
import { sendWeeklyReport } from "@/lib/analytics/weekly-report";

const lines = (v: FormDataEntryValue | null, max = 200) =>
  String(v ?? "")
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, max);

export async function createFunnel(formData: FormData) {
  const { organization } = await requireAdmin();
  const brand = await getActiveBrand(organization.id);
  const name = String(formData.get("name") ?? "").trim().slice(0, 80) || "Untitled funnel";
  const steps = parseFunnelSteps(String(formData.get("steps") ?? ""));
  if (steps.length < 2) redirect("/analytics/funnel?error=steps");
  const row = await prisma.analyticsFunnel.create({
    data: { organizationId: organization.id, brandId: brand?.id ?? null, name, steps },
  });
  revalidatePath("/analytics/funnel");
  redirect(`/analytics/funnel?funnel=${row.id}`);
}

export async function deleteFunnel(formData: FormData) {
  const { organization } = await requireAdmin();
  await prisma.analyticsFunnel.deleteMany({ where: { id: String(formData.get("id")), organizationId: organization.id } });
  revalidatePath("/analytics/funnel");
  redirect("/analytics/funnel");
}

export async function saveAnalyticsSettings(formData: FormData) {
  const { organization, allowedBrandIds } = await requireAdmin();
  const brandId = String(formData.get("brandId") ?? "");
  const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId: organization.id } });
  if (!brand || (allowedBrandIds && !allowedBrandIds.includes(brand.id))) redirect("/analytics/settings");
  const data = {
    excludedPaths: lines(formData.get("paths")).map((p) => (p.startsWith("/") ? p : `/${p}`)),
    excludedIps: lines(formData.get("ips")),
    excludedCountries: lines(formData.get("countries")).map((c) => c.toUpperCase().slice(0, 2)),
    excludedHosts: lines(formData.get("hosts")).map((h) => h.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")),
    reportEmails: lines(formData.get("reportEmails"), 10)
      .map((e) => e.toLowerCase())
      .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)),
    gscProperty: String(formData.get("gscProperty") ?? "").trim().slice(0, 200) || null,
  };
  await prisma.analyticsSettings.upsert({
    where: { brandId: brand!.id },
    create: { organizationId: organization.id, brandId: brand!.id, ...data },
    update: data,
  });
  clearExclusionCache(brand!.id);
  revalidatePath("/analytics/settings");
  redirect("/analytics/settings?saved=1");
}

export async function addNote(formData: FormData) {
  const { organization } = await requireAdmin();
  const brand = await getActiveBrand(organization.id);
  const dayRaw = String(formData.get("day") ?? "");
  const text = String(formData.get("text") ?? "").trim().slice(0, 140);
  const back = String(formData.get("back") ?? "/analytics");
  const safeBack = back.startsWith("/analytics") ? back : "/analytics";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayRaw) || !text) redirect(safeBack);
  await prisma.analyticsNote.create({
    data: { organizationId: organization.id, brandId: brand?.id ?? null, day: new Date(`${dayRaw}T00:00:00Z`), text },
  });
  revalidatePath("/analytics");
  redirect(safeBack);
}

export async function deleteNote(formData: FormData) {
  const { organization } = await requireAdmin();
  const back = String(formData.get("back") ?? "/analytics");
  await prisma.analyticsNote.deleteMany({ where: { id: String(formData.get("id")), organizationId: organization.id } });
  revalidatePath("/analytics");
  redirect(back.startsWith("/analytics") ? back : "/analytics");
}

export async function sendReportNow(formData: FormData) {
  const { organization, allowedBrandIds } = await requireAdmin();
  const brandId = String(formData.get("brandId") ?? "");
  const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId: organization.id } });
  if (!brand || (allowedBrandIds && !allowedBrandIds.includes(brand.id))) redirect("/analytics/settings");
  const s = await prisma.analyticsSettings.findUnique({ where: { brandId: brand!.id } });
  const sent = s?.reportEmails.length ? await sendWeeklyReport(brand!.id, s.reportEmails) : 0;
  redirect(`/analytics/settings?sent=${sent}`);
}
