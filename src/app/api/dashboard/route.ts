import { NextRequest, NextResponse } from "next/server";
import { prisma, hasDatabaseUrl } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";
import { getIstDateString, rollupAndPurgeLegacyBills } from "@/lib/summary";

export async function GET(req: NextRequest) {
  const { error } = await requireAuth("dashboard", "canView");
  if (error) return error;

  if (!hasDatabaseUrl) {
    return NextResponse.json({
      kpis: {
        todayTotalSales: 0,
        todayTotalBills: 0,
        monthlySales: 0,
        totalRevenue: 0,
        totalPurchases: 0,
        totalExpenses: 0,
        totalProfitEstimate: 0,
        totalProducts: 0,
        totalStockQuantity: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
        customerCount: 0,
        pendingCustomerPayments: 0,
      },
      charts: {
        daily: [],
        weekly: [],
        monthly: [],
        yearly: [],
        categorySales: [],
        paymentBreakdown: [],
      },
      topProducts: [],
      lowStockList: [],
      recentSales: [],
      aiInsights: [],
      dbFree: true,
    });
  }

  try {
    await rollupAndPurgeLegacyBills();

    const range = req.nextUrl.searchParams.get("range") || "this_month";
    const fromParam = req.nextUrl.searchParams.get("from");
    const toParam = req.nextUrl.searchParams.get("to");

    const todayStr = getIstDateString();
    const [yrStr, moStr] = todayStr.split("-");
    const startOfMonthStr = `${yrStr}-${moStr}-01`;
    const startOfYearStr = `${yrStr}-01-01`;

    let filterStartStr = startOfMonthStr;
    let filterEndStr = todayStr;

    const now = new Date();
    if (range === "today") {
      filterStartStr = todayStr;
      filterEndStr = todayStr;
    } else if (range === "yesterday") {
      const y = getIstDateString(new Date(now.getTime() - 86400000));
      filterStartStr = y;
      filterEndStr = y;
    } else if (range === "this_week") {
      filterStartStr = getIstDateString(new Date(now.getTime() - 6 * 86400000));
    } else if (range === "custom" && fromParam && toParam) {
      filterStartStr = fromParam;
      filterEndStr = toParam;
    }

    const summaries = await prisma.dailySummary.findMany({
      where: { date: { gte: startOfYearStr <= filterStartStr ? startOfYearStr : filterStartStr } },
      orderBy: { date: "asc" },
    });

    const todayRow = summaries.find((s) => s.date === todayStr);
    const monthRows = summaries.filter((s) => s.date >= startOfMonthStr && s.date <= todayStr);
    const filteredRows = summaries.filter((s) => s.date >= filterStartStr && s.date <= filterEndStr);

    const totalRevenue = filteredRows.reduce((s, r) => s + r.grossSales, 0);
    const totalProfitEstimate = filteredRows.reduce((s, r) => s + r.totalProfit, 0);

    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthlyTotals = new Array(12).fill(0);
    for (const s of summaries) {
      if (s.date.startsWith(yrStr)) {
        const mIdx = Number(s.date.slice(5, 7)) - 1;
        if (mIdx >= 0 && mIdx < 12) monthlyTotals[mIdx] += s.grossSales;
      }
    }

    return NextResponse.json({
      kpis: {
        todayTotalSales: todayRow?.grossSales ?? 0,
        todayTotalBills: todayRow?.billCount ?? 0,
        monthlySales: monthRows.reduce((s, r) => s + r.grossSales, 0),
        totalRevenue,
        totalPurchases: 0,
        totalExpenses: 0,
        totalProfitEstimate,
        totalProducts: 0,
        totalStockQuantity: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
        customerCount: 0,
        pendingCustomerPayments: 0,
      },
      charts: {
        daily: filteredRows.slice(-14).map((r) => ({ label: r.date.slice(5), sales: Math.round(r.grossSales) })),
        weekly: [],
        monthly: months.map((label, idx) => ({ label, sales: Math.round(monthlyTotals[idx]) })),
        yearly: [{ label: yrStr, sales: Math.round(summaries.reduce((s, r) => s + r.grossSales, 0)) }],
        categorySales: [],
        paymentBreakdown: [
          { method: "CASH", amount: Math.round(filteredRows.reduce((s, r) => s + r.cashSales, 0)) },
          { method: "UPI", amount: Math.round(filteredRows.reduce((s, r) => s + r.upiSales, 0)) },
          { method: "CARD", amount: Math.round(filteredRows.reduce((s, r) => s + r.cardSales, 0)) },
          { method: "BANK", amount: Math.round(filteredRows.reduce((s, r) => s + r.bankSales, 0)) },
        ].filter((p) => p.amount > 0),
      },
      topProducts: [],
      lowStockList: [],
      recentSales: [],
      aiInsights: [],
    });
  } catch {
    return NextResponse.json({ error: "Failed to load dashboard" }, { status: 200 });
  }
}
