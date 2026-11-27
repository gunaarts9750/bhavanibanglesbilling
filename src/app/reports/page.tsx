"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Download,
  FileSpreadsheet,
  RotateCcw,
  TrendingUp,
  IndianRupee,
  Calendar,
  BarChart3,
  Printer,
  Percent,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from "recharts";
import { AppShell } from "@/components/AppShell";
import { InvoiceModal } from "@/components/InvoiceModal";
import { formatCurrency } from "@/lib/format";
import { exportToExcel, exportTableToPDF, PrintableInvoiceData } from "@/lib/export";
import { useLanguage } from "@/lib/i18n";
import {
  DailySummaryRecord,
  TodayBillRecord,
  getIstDateKey,
  getTodayBills,
  mergeWithServerSummaries,
  resetAllLocalSales,
  getLocalShopSettings,
  saveLocalShopSettings,
} from "@/lib/localStore";

type ReportView = "today_history" | "daily" | "weekly" | "monthly" | "yearly" | "custom";

const REPORT_TABS: { id: ReportView; label: string }[] = [
  { id: "today_history", label: "Today's Sales History" },
  { id: "daily", label: "Day Sale" },
  { id: "weekly", label: "Weekly Sale" },
  { id: "monthly", label: "Monthly Sale" },
  { id: "yearly", label: "Yearly Sale" },
  { id: "custom", label: "Custom Date Sale" },
];

function getStartOfWeekKey(todayKey: string): string {
  const [y, m, d] = todayKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0 = Sun
  dt.setUTCDate(dt.getUTCDate() - day);
  return dt.toISOString().slice(0, 10);
}

function getIsoWeekLabel(dateStr: string): { sortKey: string; label: string } {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const weekStart = new Date(dt);
  weekStart.setUTCDate(dt.getUTCDate() - day);
  const weekEnd = new Date(weekStart);
  weekEnd.setUTCDate(weekStart.getUTCDate() + 6);
  const sKey = weekStart.toISOString().slice(0, 10);
  const fmt = (x: Date) =>
    x.toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" });
  return { sortKey: sKey, label: `${fmt(weekStart)} – ${fmt(weekEnd)}` };
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, 1));
  return dt.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
}

interface AggregatedRow {
  period: string;
  sortKey: string;
  bills: number;
  itemsSold: number;
  cash: number;
  upi: number;
  card: number;
  bank: number;
  totalSale: number;
  profit: number;
}

function aggregateSummaries(
  rows: DailySummaryRecord[],
  groupBy: "day" | "week" | "month" | "year"
): AggregatedRow[] {
  const map = new Map<string, AggregatedRow>();
  for (const r of rows) {
    let sortKey = r.date;
    let period = r.date;
    if (groupBy === "week") {
      const wk = getIsoWeekLabel(r.date);
      sortKey = wk.sortKey;
      period = wk.label;
    } else if (groupBy === "month") {
      sortKey = r.date.slice(0, 7);
      period = formatMonthLabel(sortKey);
    } else if (groupBy === "year") {
      sortKey = r.date.slice(0, 4);
      period = sortKey;
    }

    const cur = map.get(sortKey) || {
      period,
      sortKey,
      bills: 0,
      itemsSold: 0,
      cash: 0,
      upi: 0,
      card: 0,
      bank: 0,
      totalSale: 0,
      profit: 0,
    };

    cur.bills += r.billCount;
    cur.itemsSold += r.itemsSold;
    cur.cash = Number((cur.cash + r.cashSales).toFixed(2));
    cur.upi = Number((cur.upi + r.upiSales).toFixed(2));
    cur.card = Number((cur.card + r.cardSales).toFixed(2));
    cur.bank = Number((cur.bank + r.bankSales).toFixed(2));
    cur.totalSale = Number((cur.totalSale + r.grossSales).toFixed(2));
    cur.profit = Number((cur.profit + r.totalProfit).toFixed(2));
    map.set(sortKey, cur);
  }

  return Array.from(map.values()).sort((a, b) => b.sortKey.localeCompare(a.sortKey));
}

export default function ReportsPage() {
  const { t } = useLanguage();
  const todayKey = getIstDateKey();
  const [view, setView] = useState<ReportView>("daily");
  const [from, setFrom] = useState(todayKey.slice(0, 8) + "01");
  const [to, setTo] = useState(todayKey);
  const [summaries, setSummaries] = useState<DailySummaryRecord[]>([]);
  const [todayBills, setTodayBills] = useState<TodayBillRecord[]>([]);
  const [activeInvoice, setActiveInvoice] = useState<PrintableInvoiceData | null>(null);
  const [marginPct, setMarginPct] = useState<number>(30);
  const [loading, setLoading] = useState(true);
  const [resetting, setResetting] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const loadData = async () => {
    setLoading(true);
    setTodayBills(getTodayBills());
    setMarginPct(getLocalShopSettings().defaultProfitMargin ?? 30);
    try {
      const res = await fetch("/api/reports", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setSummaries(mergeWithServerSummaries(d.summaries || []));
      } else {
        setSummaries(mergeWithServerSummaries([]));
      }
    } catch {
      setSummaries(mergeWithServerSummaries([]));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Headline KPIs: Today, This Week, This Month, This Year
  const kpis = useMemo(() => {
    const weekStartKey = getStartOfWeekKey(todayKey);
    const monthPrefix = todayKey.slice(0, 7);
    const yearPrefix = todayKey.slice(0, 4);

    const sumRange = (pred: (r: DailySummaryRecord) => boolean) =>
      summaries.filter(pred).reduce(
        (acc, r) => ({
          sales: acc.sales + r.grossSales,
          profit: acc.profit + r.totalProfit,
          bills: acc.bills + r.billCount,
        }),
        { sales: 0, profit: 0, bills: 0 }
      );

    return {
      today: sumRange((r) => r.date === todayKey),
      week: sumRange((r) => r.date >= weekStartKey && r.date <= todayKey),
      month: sumRange((r) => r.date.startsWith(monthPrefix)),
      year: sumRange((r) => r.date.startsWith(yearPrefix)),
    };
  }, [summaries, todayKey]);

  const aggregatedRows = useMemo<AggregatedRow[]>(() => {
    if (view === "daily" || view === "today_history") {
      return aggregateSummaries(summaries, "day");
    }
    if (view === "weekly") {
      return aggregateSummaries(summaries, "week");
    }
    if (view === "monthly") {
      return aggregateSummaries(summaries, "month");
    }
    if (view === "yearly") {
      return aggregateSummaries(summaries, "year");
    }
    // custom date range
    const filtered = summaries.filter(
      (r) => (!from || r.date >= from) && (!to || r.date <= to)
    );
    return aggregateSummaries(filtered, "day");
  }, [summaries, view, from, to]);

  const customTotals = useMemo(() => {
    return aggregatedRows.reduce(
      (acc, r) => ({
        bills: acc.bills + r.bills,
        items: acc.items + r.itemsSold,
        sales: acc.sales + r.totalSale,
        profit: acc.profit + r.profit,
      }),
      { bills: 0, items: 0, sales: 0, profit: 0 }
    );
  }, [aggregatedRows]);

  const chartData = useMemo(() => {
    if (view === "today_history" && todayBills.length > 0) {
      return [...todayBills]
        .reverse()
        .slice(-20)
        .map((b) => ({
          label: b.invoiceNumber,
          Sales: Math.round(b.grandTotal),
          Profit: Math.round(b.profit),
        }));
    }
    return [...aggregatedRows]
      .slice(0, 14)
      .reverse()
      .map((r) => ({
        label: r.period.length > 12 ? r.period.slice(0, 12) : r.period,
        Sales: Math.round(r.totalSale),
        Profit: Math.round(r.profit),
      }));
  }, [view, aggregatedRows, todayBills]);

  const handleSaveMargin = () => {
    const clamped = Math.min(100, Math.max(0, Number(marginPct) || 0));
    setMarginPct(clamped);
    const updated = saveLocalShopSettings({ defaultProfitMargin: clamped });
    fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updated),
    }).catch(() => {});
    setStatusMsg(`Default profit margin updated to ${clamped}% for upcoming bills.`);
  };

  const handleExcel = () => {
    if (view === "today_history") {
      if (todayBills.length === 0) return;
      exportToExcel(
        todayBills.map((b) => ({
          Invoice: b.invoiceNumber,
          Time: new Date(b.saleDate).toLocaleTimeString("en-IN"),
          Items: b.summaryText,
          Mode: b.paymentMethod,
          Sale: b.grandTotal,
          Profit: b.profit,
        })),
        `bhavani-bangles-today-history-${todayKey}`,
        "TodayHistory"
      );
      return;
    }
    if (aggregatedRows.length === 0) return;
    exportToExcel(
      aggregatedRows.map(({ sortKey: _sk, ...rest }) => rest),
      `bhavani-bangles-${view}-report`,
      view
    );
  };

  const handlePDF = () => {
    if (view === "today_history") {
      if (todayBills.length === 0) return;
      exportTableToPDF({
        title: `Today's Sales History (${todayKey})`,
        subtitle: `Total Bills: ${todayBills.length}`,
        headers: ["INVOICE", "TIME", "ITEMS", "MODE", "SALE (Rs.)", "PROFIT (Rs.)"],
        rows: todayBills.map((b) => [
          b.invoiceNumber,
          new Date(b.saleDate).toLocaleTimeString("en-IN"),
          b.summaryText,
          b.paymentMethod,
          b.grandTotal.toFixed(2),
          b.profit.toFixed(2),
        ]),
        fileName: `bhavani-bangles-today-history-${todayKey}`,
      });
      return;
    }
    if (aggregatedRows.length === 0) return;
    const activeTab = REPORT_TABS.find((tab) => tab.id === view);
    exportTableToPDF({
      title: activeTab?.label || "Sales & Profit Report",
      subtitle:
        view === "custom"
          ? `Custom Range: ${from || "Start"} to ${to || "Today"}`
          : "Summary-Only Zero-Storage Analytics",
      headers: ["PERIOD", "BILLS", "ITEMS", "CASH", "UPI", "CARD", "TOTAL SALE", "PROFIT"],
      rows: aggregatedRows.map((r) => [
        r.period,
        String(r.bills),
        String(r.itemsSold),
        r.cash.toFixed(2),
        r.upi.toFixed(2),
        r.card.toFixed(2),
        r.totalSale.toFixed(2),
        r.profit.toFixed(2),
      ]),
      fileName: `bhavani-bangles-${view}-report`,
    });
  };

  const handleReset = async () => {
    const ok = window.confirm(
      "Reset all sales earnings, profit summaries & today's history to 0 and restart bill numbering from 01?"
    );
    if (!ok) return;
    setResetting(true);
    setStatusMsg("");
    try {
      resetAllLocalSales();
      await fetch("/api/reports/reset", { method: "POST" }).catch(() => null);
      setSummaries([]);
      setTodayBills([]);
      setStatusMsg("All sales & profit summaries reset to 0. Next bill starts from 01.");
    } finally {
      setResetting(false);
    }
  };

  return (
    <AppShell
      title={t("reports.title")}
      subtitle="Daily, Weekly, Monthly, Yearly & Custom Date Earnings, Profit & Sales Charts"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleReset}
            disabled={resetting}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition-colors disabled:opacity-50"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${resetting ? "animate-spin" : ""}`} />
            {resetting ? t("reports.resetting") : t("reports.resetBills")}
          </button>
          <button onClick={handleExcel} className="bb-btn-secondary py-2 px-3 text-xs">
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> {t("reports.exportExcel")}
          </button>
          <button onClick={handlePDF} className="bb-btn-primary py-2 px-3 text-xs">
            <Download className="w-3.5 h-3.5" /> {t("reports.exportPdf")}
          </button>
        </div>
      }
    >
      {statusMsg && (
        <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs text-emerald-800 font-medium flex items-center justify-between">
          <span>{statusMsg}</span>
          <button onClick={() => setStatusMsg("")} className="underline ml-3">
            Dismiss
          </button>
        </div>
      )}

      {/* 4 Headline Earnings & Profit Cards (Day / Week / Month / Year) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <SummaryCard
          title="Today's Sale (Day)"
          sales={kpis.today.sales}
          profit={kpis.today.profit}
          bills={kpis.today.bills}
          active={view === "daily" || view === "today_history"}
          onClick={() => setView("today_history")}
        />
        <SummaryCard
          title="Weekly Sale"
          sales={kpis.week.sales}
          profit={kpis.week.profit}
          bills={kpis.week.bills}
          active={view === "weekly"}
          onClick={() => setView("weekly")}
        />
        <SummaryCard
          title="Monthly Sale"
          sales={kpis.month.sales}
          profit={kpis.month.profit}
          bills={kpis.month.bills}
          active={view === "monthly"}
          onClick={() => setView("monthly")}
        />
        <SummaryCard
          title="Yearly Sale"
          sales={kpis.year.sales}
          profit={kpis.year.profit}
          bills={kpis.year.bills}
          active={view === "yearly"}
          onClick={() => setView("yearly")}
        />
      </div>

      {/* View Tabs + Profit Margin Control */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex flex-wrap gap-1.5">
          {REPORT_TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setView(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all ${
                view === tab.id
                  ? "bg-rosegold-500 text-white border-rosegold-500 shadow-xs"
                  : "bg-white border-ivory-300 text-espresso-600 hover:bg-ivory-100"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 bg-white border border-ivory-300 rounded-xl px-3 py-1.5 text-xs">
          <Percent className="w-3.5 h-3.5 text-rosegold-600" />
          <span className="text-espresso-600 font-medium">Profit %:</span>
          <input
            type="number"
            min={0}
            max={100}
            step="0.5"
            value={marginPct}
            onChange={(e) => setMarginPct(Number(e.target.value))}
            className="w-16 rounded-lg border border-ivory-300 px-2 py-1 text-xs font-bold text-right tabular-nums"
          />
          <button
            type="button"
            onClick={handleSaveMargin}
            className="text-xs font-semibold text-rosegold-700 hover:underline"
          >
            Save
          </button>
        </div>
      </div>

      {/* Custom Date Range Filter (Highlighted when Custom Date Sale is chosen) */}
      {view === "custom" && (
        <div className="bb-card p-4 mb-5 flex flex-wrap items-center justify-between gap-4 border-rosegold-300 bg-blush-50/40">
          <div className="flex flex-wrap items-center gap-2.5">
            <Calendar className="w-4 h-4 text-rosegold-600" />
            <span className="text-xs font-semibold text-espresso-700">Custom Date Range:</span>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="bb-input py-1.5 text-xs w-38 bg-white"
            />
            <span className="text-xs text-espresso-400">to</span>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="bb-input py-1.5 text-xs w-38 bg-white"
            />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div>
              <span className="text-espresso-500">Period Sale: </span>
              <strong className="text-espresso-900 text-sm tabular-nums">
                {formatCurrency(customTotals.sales)}
              </strong>
            </div>
            <div>
              <span className="text-espresso-500">Period Profit: </span>
              <strong className="text-emerald-700 text-sm tabular-nums">
                {formatCurrency(customTotals.profit)}
              </strong>
            </div>
            <div>
              <span className="text-espresso-500">Bills: </span>
              <strong className="text-espresso-900 tabular-nums">{customTotals.bills}</strong>
            </div>
          </div>
        </div>
      )}

      {/* Earnings vs Profit Visual Chart */}
      <div className="bb-card p-5 mb-6">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4.5 h-4.5 text-rosegold-600" />
            <div>
              <h3 className="font-serif text-lg font-bold text-espresso-900">
                {REPORT_TABS.find((tab) => tab.id === view)?.label} — Earnings &amp; Profit Chart
              </h3>
              <p className="text-xs text-espresso-400">
                Visual comparison of total sales revenue vs net profit earned
              </p>
            </div>
          </div>
        </div>

        {chartData.length === 0 ? (
          <div className="h-56 flex items-center justify-center text-xs text-espresso-400">
            No sales recorded yet — punch a bill in Billing POS to see live charts!
          </div>
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDE3D4" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: "#6E5A52" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: "#6E5A52" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  formatter={(v: number) => formatCurrency(v)}
                  contentStyle={{ borderRadius: 12, borderColor: "#EDE3D4", fontSize: 12 }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="Sales" name="Total Earnings (₹)" fill="#B76E79" radius={[6, 6, 0, 0]} />
                <Bar dataKey="Profit" name="Net Profit (₹)" fill="#10B981" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Table Section */}
      <div className="bb-card overflow-hidden">
        <div className="overflow-x-auto">
          {view === "today_history" ? (
            <table className="w-full text-xs">
              <thead className="bg-ivory-100 border-b border-ivory-300 text-[10px] uppercase text-espresso-500">
                <tr>
                  <th className="py-3 px-4 text-left">Bill #</th>
                  <th className="py-3 px-4 text-left">Time</th>
                  <th className="py-3 px-4 text-left">Items</th>
                  <th className="py-3 px-4 text-center">Mode</th>
                  <th className="py-3 px-4 text-right">Sale Amount</th>
                  <th className="py-3 px-4 text-right">Profit</th>
                  <th className="py-3 px-4 text-right">Reprint</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ivory-200">
                {todayBills.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-espresso-400">
                      No bills punched today ({todayKey}) yet.
                    </td>
                  </tr>
                ) : (
                  todayBills.map((b, idx) => (
                    <tr key={`${b.invoiceNumber}-${idx}`} className="hover:bg-ivory-50/70">
                      <td className="py-2.5 px-4 font-bold text-espresso-900">{b.invoiceNumber}</td>
                      <td className="py-2.5 px-4 text-espresso-500 whitespace-nowrap">
                        {new Date(b.saleDate).toLocaleTimeString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="py-2.5 px-4 text-espresso-700 truncate max-w-xs">
                        {b.summaryText || `${b.itemsCount} item(s)`}
                      </td>
                      <td className="py-2.5 px-4 text-center font-medium">{b.paymentMethod}</td>
                      <td className="py-2.5 px-4 text-right font-bold tabular-nums text-espresso-900">
                        {formatCurrency(b.grandTotal)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-bold tabular-nums text-emerald-700">
                        {formatCurrency(b.profit)}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setActiveInvoice(b.invoice)}
                          className="bb-btn-secondary py-1 px-2.5 text-xs"
                        >
                          <Printer className="w-3.5 h-3.5" /> Reprint
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-ivory-100 border-b border-ivory-300 text-[10px] uppercase text-espresso-500">
                <tr>
                  <th className="py-3 px-4 text-left">Period</th>
                  <th className="py-3 px-4 text-right">Bills</th>
                  <th className="py-3 px-4 text-right">Items Sold</th>
                  <th className="py-3 px-4 text-right">Cash</th>
                  <th className="py-3 px-4 text-right">UPI</th>
                  <th className="py-3 px-4 text-right">Card / Bank</th>
                  <th className="py-3 px-4 text-right">Total Sale</th>
                  <th className="py-3 px-4 text-right">Net Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ivory-200">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-espresso-400">
                      Loading summary...
                    </td>
                  </tr>
                ) : aggregatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-espresso-400">
                      No earnings recorded for this period yet.
                    </td>
                  </tr>
                ) : (
                  aggregatedRows.map((r) => (
                    <tr key={r.sortKey} className="hover:bg-ivory-50/70">
                      <td className="py-2.5 px-4 font-semibold text-espresso-900 whitespace-nowrap">
                        {r.period}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{r.bills}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">{r.itemsSold}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums">
                        {formatCurrency(r.cash)}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums">
                        {formatCurrency(r.upi)}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums">
                        {formatCurrency(r.card + r.bank)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-bold tabular-nums text-espresso-900">
                        {formatCurrency(r.totalSale)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-bold tabular-nums text-emerald-700">
                        {formatCurrency(r.profit)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {activeInvoice && (
        <InvoiceModal invoice={activeInvoice} onClose={() => setActiveInvoice(null)} />
      )}
    </AppShell>
  );
}

function SummaryCard({
  title,
  sales,
  profit,
  bills,
  active,
  onClick,
}: {
  title: string;
  sales: number;
  profit: number;
  bills: number;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`bb-card p-4 text-left transition-all w-full ${
        active ? "border-rosegold-500 ring-2 ring-rosegold-200 bg-blush-50/40" : "hover:bg-ivory-50"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-espresso-400">
          {title}
        </span>
        <span className="p-1.5 rounded-lg bg-blush-100 text-rosegold-700">
          <IndianRupee className="w-3.5 h-3.5" />
        </span>
      </div>
      <p className="text-xl font-bold text-espresso-900 mt-1.5 tabular-nums">
        {formatCurrency(sales)}
      </p>
      <div className="flex items-center justify-between mt-1.5 text-xs">
        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 tabular-nums">
          <TrendingUp className="w-3 h-3" /> Profit: {formatCurrency(profit)}
        </span>
        <span className="text-[11px] text-espresso-400 tabular-nums">{bills} bill(s)</span>
      </div>
    </button>
  );
}
