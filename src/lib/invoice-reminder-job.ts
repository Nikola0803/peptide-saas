import { prisma } from "@/lib/prisma";
import { emailInvoice, effectiveStatus, startOfUtcDay, daysBetween } from "@/lib/invoices";
import { pushNotifyInvoiceOverdue } from "@/lib/push-notify";

async function runInvoiceReminderJob() {
  const now = new Date();
  const today = startOfUtcDay(now);

  // 1. Flip SENT past due → OVERDUE
  await prisma.invoice.updateMany({
    where: { status: "SENT", dueDate: { lt: today } },
    data: { status: "OVERDUE" },
  });

  // 2. Auto-remind: overdue invoices with auto-remind ON that haven't reached their limit
  const autoRemindInvoices = await prisma.invoice.findMany({
    where: {
      status: "OVERDUE",
      autoRemind: true,
    },
    select: {
      id: true,
      reminderCount: true,
      maxReminders: true,
      reminderEveryDays: true,
      lastReminderAt: true,
      dueDate: true,
      customerEmail: true,
    },
  });

  for (const inv of autoRemindInvoices) {
    if (!inv.customerEmail) continue;
    if (inv.reminderCount >= inv.maxReminders) continue;
    const refDate = inv.lastReminderAt ?? inv.dueDate ?? today;
    const daysSince = daysBetween(refDate, now);
    if (daysSince < inv.reminderEveryDays) continue;
    await emailInvoice(inv.id, "reminder", "system", {});
  }

  // 3. Push notification for overdue, non-auto invoices that haven't been notified yet
  const manualOverdue = await prisma.invoice.findMany({
    where: {
      status: "OVERDUE",
      autoRemind: false,
      overdueNotifiedAt: null,
    },
    select: {
      id: true,
      invoiceNumber: true,
      customerName: true,
      dueDate: true,
    },
    take: 10,
  });

  for (const inv of manualOverdue) {
    const daysOverdue = inv.dueDate ? daysBetween(inv.dueDate, now) : 0;
    try {
      await pushNotifyInvoiceOverdue({
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        customerName: inv.customerName,
        daysOverdue,
      });
      await prisma.invoice.update({
        where: { id: inv.id },
        data: { overdueNotifiedAt: now },
      });
    } catch {
      // Push notification is best-effort; don't fail the job
    }
  }
}

export function startInvoiceReminderJob() {
  // Run once shortly after boot, then every hour
  setTimeout(() => {
    runInvoiceReminderJob().catch(console.error);
    setInterval(() => {
      runInvoiceReminderJob().catch(console.error);
    }, 60 * 60 * 1000);
  }, 30_000);
}
