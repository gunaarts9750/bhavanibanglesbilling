import { prisma } from "./prisma";

/**
 * Formats any Date as "YYYY-MM-DD" in Indian Standard Time (Asia/Kolkata)
 * so daily summaries align with local shop hours even on UTC cloud servers.
 */
export function getIstDateString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

let legacyPurgeChecked = false;

/**
 * One-time safety migration: if any legacy individual Sale rows exist in the DB,
 * rolls their revenue & profit into DailySummary and deletes all individual bill,
 * item, payment, movement, and audit rows to free database storage immediately.
 */
export async function rollupAndPurgeLegacyBills(defaultMarginPercent = 30) {
  if (legacyPurgeChecked) return;
  try {
    const existingCount = await prisma.sale.count();
    if (existingCount === 0) {
      legacyPurgeChecked = true;
      return;
    }

    const legacySales = await prisma.sale.findMany({
      where: { isCancelled: false },
      include: { items: true, payments: true },
    });

    const byDate = new Map<
      string,
      {
        billCount: number;
        itemsSold: number;
        grossSales: number;
        netSales: number;
        totalDiscount: number;
        totalGst: number;
        totalCost: number;
        totalProfit: number;
        cashSales: number;
        upiSales: number;
        cardSales: number;
        bankSales: number;
        creditSales: number;
      }
    >();

    for (const s of legacySales) {
      const dateKey = getIstDateString(new Date(s.saleDate));
      const bucket = byDate.get(dateKey) || {
        billCount: 0,
        itemsSold: 0,
        grossSales: 0,
        netSales: 0,
        totalDiscount: 0,
        totalGst: 0,
        totalCost: 0,
        totalProfit: 0,
        cashSales: 0,
        upiSales: 0,
        cardSales: 0,
        bankSales: 0,
        creditSales: 0,
      };

      bucket.billCount += 1;
      const netSale = Math.max(0, s.grandTotal - s.totalGst);
      bucket.grossSales += s.grandTotal;
      bucket.netSales += netSale;
      bucket.totalDiscount += (s.itemDiscount || 0) + (s.billDiscount || 0);
      bucket.totalGst += s.totalGst || 0;

      let saleCost = 0;
      let qtySum = 0;
      for (const it of s.items) {
        qtySum += it.quantity;
        if (it.costPrice > 0) {
          saleCost += it.costPrice * it.quantity;
        } else {
          const itemNet = Math.max(0, it.total - it.gstAmount);
          saleCost += itemNet * (1 - Math.min(100, Math.max(0, defaultMarginPercent)) / 100);
        }
      }
      bucket.itemsSold += qtySum;
      bucket.totalCost += saleCost;
      bucket.totalProfit += netSale - saleCost;

      if (s.payments.length > 0) {
        for (const p of s.payments) {
          if (p.method === "CASH") bucket.cashSales += p.amount;
          else if (p.method === "UPI") bucket.upiSales += p.amount;
          else if (p.method === "CARD") bucket.cardSales += p.amount;
          else if (p.method === "BANK_TRANSFER") bucket.bankSales += p.amount;
        }
      } else {
        if (s.paymentMethod === "CASH") bucket.cashSales += s.paidAmount;
        else if (s.paymentMethod === "UPI") bucket.upiSales += s.paidAmount;
        else if (s.paymentMethod === "CARD") bucket.cardSales += s.paidAmount;
        else if (s.paymentMethod === "BANK_TRANSFER") bucket.bankSales += s.paidAmount;
      }
      bucket.creditSales += s.balanceDue || 0;

      byDate.set(dateKey, bucket);
    }

    await prisma.$transaction(async (tx) => {
      for (const [date, b] of byDate.entries()) {
        await tx.dailySummary.upsert({
          where: { date },
          update: {
            billCount: { increment: b.billCount },
            itemsSold: { increment: b.itemsSold },
            grossSales: { increment: Number(b.grossSales.toFixed(2)) },
            netSales: { increment: Number(b.netSales.toFixed(2)) },
            totalDiscount: { increment: Number(b.totalDiscount.toFixed(2)) },
            totalGst: { increment: Number(b.totalGst.toFixed(2)) },
            totalCost: { increment: Number(b.totalCost.toFixed(2)) },
            totalProfit: { increment: Number(b.totalProfit.toFixed(2)) },
            cashSales: { increment: Number(b.cashSales.toFixed(2)) },
            upiSales: { increment: Number(b.upiSales.toFixed(2)) },
            cardSales: { increment: Number(b.cardSales.toFixed(2)) },
            bankSales: { increment: Number(b.bankSales.toFixed(2)) },
            creditSales: { increment: Number(b.creditSales.toFixed(2)) },
          },
          create: {
            date,
            billCount: b.billCount,
            itemsSold: b.itemsSold,
            grossSales: Number(b.grossSales.toFixed(2)),
            netSales: Number(b.netSales.toFixed(2)),
            totalDiscount: Number(b.totalDiscount.toFixed(2)),
            totalGst: Number(b.totalGst.toFixed(2)),
            totalCost: Number(b.totalCost.toFixed(2)),
            totalProfit: Number(b.totalProfit.toFixed(2)),
            cashSales: Number(b.cashSales.toFixed(2)),
            upiSales: Number(b.upiSales.toFixed(2)),
            cardSales: Number(b.cardSales.toFixed(2)),
            bankSales: Number(b.bankSales.toFixed(2)),
            creditSales: Number(b.creditSales.toFixed(2)),
          },
        });
      }

      // Purge all stored individual bills & per-bill logs to free DB storage
      await tx.returnRecord.deleteMany({});
      await tx.payment.deleteMany({});
      await tx.saleItem.deleteMany({});
      await tx.sale.deleteMany({});
      await tx.stockMovement.deleteMany({ where: { type: "SALE" } });
      await tx.auditLog.deleteMany({});
    });

    legacyPurgeChecked = true;
  } catch (err) {
    console.error("Legacy bill rollup/purge warning:", err);
  }
}
