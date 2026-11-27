import { NextRequest, NextResponse } from "next/server";
import { prisma, hasDatabaseUrl } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";
import { getIstDateString, rollupAndPurgeLegacyBills } from "@/lib/summary";

export async function GET() {
  const { error } = await requireAuth("invoices", "canView");
  if (error) return error;

  // Individual bills are intentionally not stored in the database to keep storage near zero
  return NextResponse.json({ sales: [], summaryOnlyMode: true });
}

export async function POST(req: NextRequest) {
  const { error } = await requireAuth("pos", "canCreate");
  if (error) return error;

  try {
    const body = await req.json();
    const {
      clientInvoiceNumber,
      customerName,
      customerPhone,
      items,
      billDiscount = 0,
      gstType = "NONE",
      enableRoundOff = true,
      paymentMethod = "CASH",
      payments = [],
      paidAmount,
      advanceUsed = 0,
      defaultProfitMargin = 30,
      notes,
    } = body;

    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "Cart cannot be empty" }, { status: 400 });
    }

    // Helper to build response & summary metrics without requiring a database
    const computeBillWithoutDb = (invNumber: string, marginPercent: number) => {
      let subtotal = 0;
      let totalItemDiscount = 0;
      let totalGst = 0;
      let totalQty = 0;

      const preparedItems = items.map((item: Record<string, unknown>, idx: number) => {
        const qty = Number(item.quantity);
        if (!qty || qty <= 0) throw new Error("Invalid item quantity");
        const unitPrice = Number(item.unitPrice ?? 0);
        if (unitPrice < 0) throw new Error("Invalid item price");

        const lineDisc = Math.max(0, Number(item.discount || 0));
        const lineSub = unitPrice * qty;
        const taxable = Math.max(0, lineSub - lineDisc);
        const gstPct = gstType === "NONE" ? 0 : Number(item.gstPercent ?? 0);
        const gstAmt = Number(((taxable * gstPct) / 100).toFixed(2));
        const lineTotal = Number((taxable + gstAmt).toFixed(2));

        subtotal += lineSub;
        totalItemDiscount += lineDisc;
        totalGst += gstAmt;
        totalQty += qty;

        const codeLabel = String(item.productCode || idx + 1).trim();
        const nameLabel = String(item.productName || `Item #${codeLabel}`).trim();

        return {
          productId: (item.productId as string) || null,
          productName: nameLabel,
          productCode: codeLabel,
          hsnCode: null as string | null,
          unit: String(item.unit || "Pcs"),
          quantity: qty,
          unitPrice,
          costPrice: 0,
          discount: lineDisc,
          gstPercent: gstPct,
          gstAmount: gstAmt,
          total: lineTotal,
        };
      });

      const billDiscNum = Math.max(0, Number(billDiscount || 0));
      const rawTotal = Math.max(0, subtotal - totalItemDiscount - billDiscNum + totalGst);
      const grandTotal = enableRoundOff ? Math.round(rawTotal) : Number(rawTotal.toFixed(2));
      const roundOff = Number((grandTotal - rawTotal).toFixed(2));

      const paymentRecords: { amount: number; method: string }[] = [];
      if (Array.isArray(payments) && payments.length > 0) {
        for (const p of payments) {
          if (Number(p.amount) > 0) {
            paymentRecords.push({ amount: Number(p.amount), method: p.method || "CASH" });
          }
        }
      } else {
        const amt =
          paidAmount !== undefined ? Number(paidAmount) : paymentMethod === "CREDIT" ? 0 : grandTotal;
        if (amt > 0) {
          paymentRecords.push({
            amount: amt,
            method: paymentMethod === "CREDIT" ? "CASH" : paymentMethod,
          });
        }
      }
      if (Number(advanceUsed) > 0) {
        paymentRecords.push({ amount: Number(advanceUsed), method: "ADVANCE" });
      }

      const totalPaid = Number(paymentRecords.reduce((s, p) => s + p.amount, 0).toFixed(2));
      const balanceDue = Math.max(0, Number((grandTotal - totalPaid).toFixed(2)));
      const paymentStatus = balanceDue <= 0 ? "PAID" : totalPaid > 0 ? "PARTIAL" : "DUE";

      const cgstAmount = gstType === "CGST_SGST" ? Number((totalGst / 2).toFixed(2)) : 0;
      const sgstAmount = gstType === "CGST_SGST" ? Number((totalGst / 2).toFixed(2)) : 0;
      const igstAmount = gstType === "IGST" ? Number(totalGst.toFixed(2)) : 0;

      const netSale = Math.max(0, Number((grandTotal - totalGst).toFixed(2)));
      const clampedMargin = Math.min(100, Math.max(0, Number(marginPercent)));
      const profitTotal = Number(((netSale * clampedMargin) / 100).toFixed(2));
      const costTotal = Math.max(0, Number((netSale - profitTotal).toFixed(2)));

      return {
        sale: {
          id: `ephemeral-${Date.now()}`,
          invoiceNumber: invNumber,
          saleDate: new Date().toISOString(),
          customerName: customerName?.trim() || "Walk-in Customer",
          customerPhone: customerPhone?.trim() || null,
          subtotal: Number(subtotal.toFixed(2)),
          itemDiscount: Number(totalItemDiscount.toFixed(2)),
          billDiscount: Number(billDiscNum.toFixed(2)),
          gstType,
          cgstAmount,
          sgstAmount,
          igstAmount,
          totalGst: Number(totalGst.toFixed(2)),
          roundOff,
          grandTotal,
          paidAmount: totalPaid,
          balanceDue,
          paymentStatus,
          paymentMethod: paymentRecords.length > 1 ? "SPLIT" : paymentMethod,
          notes: notes || null,
          items: preparedItems,
          payments: paymentRecords,
        },
        totalQty,
        netSale,
        costTotal,
        profitTotal,
        paymentRecords,
      };
    };

    // 1. Pure Database-Free Mode (no DATABASE_URL needed at all!)
    if (!hasDatabaseUrl) {
      const invNo =
        typeof clientInvoiceNumber === "string" && clientInvoiceNumber.trim()
          ? clientInvoiceNumber.trim()
          : `BB-${String(Date.now()).slice(-4)}`;
      const result = computeBillWithoutDb(invNo, Number(defaultProfitMargin ?? 30));
      return NextResponse.json(
        { sale: result.sale, costTotal: result.costTotal, profitTotal: result.profitTotal, dbFree: true },
        { status: 201 }
      );
    }

    // 2. Database Connected Mode — stores ONLY 1 compact DailySummary row per day (no individual bills!)
    try {
      await rollupAndPurgeLegacyBills(Number(defaultProfitMargin ?? 30));

      const dbResult = await prisma.$transaction(async (tx) => {
        const settings = await tx.setting.findUnique({ where: { id: "default" } });
        const allowNegative = settings?.allowNegativeStock ?? true;
        const prefix = settings?.invoicePrefix || "BB";
        const nextNum = settings?.nextInvoiceNumber ?? 1;
        const marginPct = settings?.defaultProfitMargin ?? Number(defaultProfitMargin ?? 30);
        const invoiceNumber = `${prefix}-${String(nextNum).padStart(2, "0")}`;

        await tx.setting.upsert({
          where: { id: "default" },
          update: { nextInvoiceNumber: nextNum + 1 },
          create: { id: "default", nextInvoiceNumber: nextNum + 1 },
        });

        const base = computeBillWithoutDb(invoiceNumber, marginPct);
        let exactCost = 0;

        // Deduct product stock if catalog products are used & compute exact cost from purchasePrice
        for (const pi of base.sale.items) {
          if (pi.productId) {
            const prod = await tx.product.findUnique({ where: { id: pi.productId } });
            if (prod) {
              if (!allowNegative && prod.currentStock < pi.quantity) {
                throw new Error(
                  `Insufficient stock for "${prod.name}" (Available: ${prod.currentStock}, Requested: ${pi.quantity})`
                );
              }
              await tx.product.update({
                where: { id: prod.id },
                data: { currentStock: prod.currentStock - pi.quantity },
              });
              if (prod.purchasePrice > 0) {
                exactCost += prod.purchasePrice * pi.quantity;
                continue;
              }
            }
          }
          const lineNet = Math.max(0, pi.total - pi.gstAmount);
          exactCost += lineNet * (1 - Math.min(100, Math.max(0, marginPct)) / 100);
        }

        const finalCost = Number(exactCost.toFixed(2));
        const finalProfit = Number((base.netSale - finalCost).toFixed(2));

        let cashAdd = 0;
        let upiAdd = 0;
        let cardAdd = 0;
        let bankAdd = 0;
        for (const pr of base.paymentRecords) {
          if (pr.method === "CASH") cashAdd += pr.amount;
          else if (pr.method === "UPI") upiAdd += pr.amount;
          else if (pr.method === "CARD") cardAdd += pr.amount;
          else if (pr.method === "BANK_TRANSFER") bankAdd += pr.amount;
        }

        const todayStr = getIstDateString();
        await tx.dailySummary.upsert({
          where: { date: todayStr },
          update: {
            billCount: { increment: 1 },
            itemsSold: { increment: base.totalQty },
            grossSales: { increment: base.sale.grandTotal },
            netSales: { increment: base.netSale },
            totalDiscount: {
              increment: Number((base.sale.itemDiscount + base.sale.billDiscount).toFixed(2)),
            },
            totalGst: { increment: base.sale.totalGst },
            totalCost: { increment: finalCost },
            totalProfit: { increment: finalProfit },
            cashSales: { increment: Number(cashAdd.toFixed(2)) },
            upiSales: { increment: Number(upiAdd.toFixed(2)) },
            cardSales: { increment: Number(cardAdd.toFixed(2)) },
            bankSales: { increment: Number(bankAdd.toFixed(2)) },
            creditSales: { increment: base.sale.balanceDue },
          },
          create: {
            date: todayStr,
            billCount: 1,
            itemsSold: base.totalQty,
            grossSales: base.sale.grandTotal,
            netSales: base.netSale,
            totalDiscount: Number((base.sale.itemDiscount + base.sale.billDiscount).toFixed(2)),
            totalGst: base.sale.totalGst,
            totalCost: finalCost,
            totalProfit: finalProfit,
            cashSales: Number(cashAdd.toFixed(2)),
            upiSales: Number(upiAdd.toFixed(2)),
            cardSales: Number(cardAdd.toFixed(2)),
            bankSales: Number(bankAdd.toFixed(2)),
            creditSales: base.sale.balanceDue,
          },
        });

        return { sale: base.sale, costTotal: finalCost, profitTotal: finalProfit };
      });

      return NextResponse.json(dbResult, { status: 201 });
    } catch (dbErr) {
      // If DB fails/unreachable, still allow immediate POS billing & printing!
      if (dbErr instanceof Error && dbErr.message.startsWith("Insufficient stock")) {
        return NextResponse.json({ error: dbErr.message }, { status: 400 });
      }
      const invNo =
        typeof clientInvoiceNumber === "string" && clientInvoiceNumber.trim()
          ? clientInvoiceNumber.trim()
          : `BB-${String(Date.now()).slice(-4)}`;
      const fallback = computeBillWithoutDb(invNo, Number(defaultProfitMargin ?? 30));
      return NextResponse.json(
        { sale: fallback.sale, costTotal: fallback.costTotal, profitTotal: fallback.profitTotal, dbFree: true },
        { status: 201 }
      );
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Billing failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
