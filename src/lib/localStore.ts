import { PrintableInvoiceData, ShopSettingData } from "./export";

export interface DailySummaryRecord {
  date: string; // YYYY-MM-DD in Asia/Kolkata (IST)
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

export interface TodayBillRecord {
  invoiceNumber: string;
  saleDate: string;
  itemsCount: number;
  summaryText: string;
  paymentMethod: string;
  grandTotal: number;
  profit: number;
  invoice: PrintableInvoiceData;
}

export interface LocalShopSettings extends ShopSettingData {
  shopName: string;
  shopTagline: string;
  address: string;
  phone: string;
  email: string;
  gstin: string;
  invoicePrefix: string;
  nextInvoiceNumber: number;
  defaultPrintFormat: string;
  defaultProfitMargin: number;
  invoiceTerms: string;
  thankYouMessage: string;
}

const SETTINGS_KEY = "bb_shop_settings_v2";
const SUMMARIES_KEY = "bb_daily_summaries_v1";
const TODAY_BILLS_KEY = "bb_today_bills_v1";

export const DEFAULT_LOCAL_SETTINGS: LocalShopSettings = {
  shopName: "BHAVANI BANGLES",
  shopTagline: "Exquisite Bangles & Bridal Jewellery",
  address: "",
  phone: "",
  email: "",
  gstin: "",
  invoicePrefix: "BB",
  nextInvoiceNumber: 1,
  defaultPrintFormat: "THERMAL_80",
  defaultProfitMargin: 30,
  invoiceTerms: "",
  thankYouMessage: "Thank you for shopping at BHAVANI BANGLES! Visit again.",
};

export function getIstDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function getLocalShopSettings(): LocalShopSettings {
  if (typeof window === "undefined") return DEFAULT_LOCAL_SETTINGS;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_LOCAL_SETTINGS;
    return { ...DEFAULT_LOCAL_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_LOCAL_SETTINGS;
  }
}

export function saveLocalShopSettings(patch: Partial<LocalShopSettings>): LocalShopSettings {
  const prev = getLocalShopSettings();
  const raw = { ...prev, ...patch };
  const merged: LocalShopSettings = {
    shopName: raw.shopName || "BHAVANI BANGLES",
    shopTagline: raw.shopTagline ?? "",
    address: raw.address ?? "",
    phone: raw.phone ?? "",
    email: raw.email ?? "",
    gstin: raw.gstin ?? "",
    invoicePrefix: raw.invoicePrefix || "BB",
    nextInvoiceNumber: Number(raw.nextInvoiceNumber || 1),
    defaultPrintFormat: raw.defaultPrintFormat || "THERMAL_80",
    defaultProfitMargin:
      patch.defaultProfitMargin !== undefined
        ? Math.min(100, Math.max(0, Number(patch.defaultProfitMargin)))
        : prev.defaultProfitMargin,
    invoiceTerms: raw.invoiceTerms ?? "",
    thankYouMessage: raw.thankYouMessage ?? "Thank you for shopping at BHAVANI BANGLES! Visit again.",
  };
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
      sessionStorage.setItem("bb_pos_shop_v1", JSON.stringify(merged));
    } catch {
      // ignore quota errors
    }
  }
  return merged;
}

export function allocateNextInvoiceNumber(prefixOverride?: string): string {
  const current = getLocalShopSettings();
  const prefix = (prefixOverride || current.invoicePrefix || "BB").trim() || "BB";
  const num = Math.max(1, Number(current.nextInvoiceNumber || 1));
  saveLocalShopSettings({ nextInvoiceNumber: num + 1 });
  return `${prefix}-${String(num).padStart(2, "0")}`;
}

export function getLocalDailySummariesMap(): Record<string, DailySummaryRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(SUMMARIES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, DailySummaryRecord>) : {};
  } catch {
    return {};
  }
}

export function saveLocalDailySummariesMap(map: Record<string, DailySummaryRecord>) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SUMMARIES_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function getTodayBills(): TodayBillRecord[] {
  if (typeof window === "undefined") return [];
  const todayKey = getIstDateKey();
  try {
    const raw = localStorage.getItem(TODAY_BILLS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { date: string; bills: TodayBillRecord[] };
    // Auto-clear previous days' individual bills so storage stays tiny forever
    if (!parsed || parsed.date !== todayKey || !Array.isArray(parsed.bills)) {
      localStorage.setItem(TODAY_BILLS_KEY, JSON.stringify({ date: todayKey, bills: [] }));
      return [];
    }
    return parsed.bills;
  } catch {
    return [];
  }
}

export function recordBillLocally(
  invoice: PrintableInvoiceData,
  opts?: {
    costTotal?: number;
    profitTotal?: number;
    payments?: { method: string; amount: number }[];
    defaultMarginPercent?: number;
  }
) {
  if (typeof window === "undefined") return;

  const dateKey = getIstDateKey(new Date(invoice.saleDate || Date.now()));
  const marginPct = Math.min(
    100,
    Math.max(0, opts?.defaultMarginPercent ?? getLocalShopSettings().defaultProfitMargin ?? 30)
  );

  const itemsSold = invoice.items.reduce((s, it) => s + Number(it.quantity || 0), 0);
  const netSale = Math.max(0, Number((invoice.grandTotal - (invoice.totalGst || 0)).toFixed(2)));
  const profit =
    opts?.profitTotal !== undefined
      ? Number(opts.profitTotal.toFixed(2))
      : Number(((netSale * marginPct) / 100).toFixed(2));
  const cost =
    opts?.costTotal !== undefined
      ? Number(opts.costTotal.toFixed(2))
      : Math.max(0, Number((netSale - profit).toFixed(2)));

  let cashAdd = 0;
  let upiAdd = 0;
  let cardAdd = 0;
  let bankAdd = 0;

  if (opts?.payments && opts.payments.length > 0) {
    for (const p of opts.payments) {
      const amt = Number(p.amount || 0);
      if (p.method === "CASH") cashAdd += amt;
      else if (p.method === "UPI") upiAdd += amt;
      else if (p.method === "CARD") cardAdd += amt;
      else if (p.method === "BANK_TRANSFER") bankAdd += amt;
    }
  } else {
    const paid = Number(invoice.paidAmount ?? invoice.grandTotal);
    if (invoice.paymentMethod === "CASH") cashAdd += paid;
    else if (invoice.paymentMethod === "UPI") upiAdd += paid;
    else if (invoice.paymentMethod === "CARD") cardAdd += paid;
    else if (invoice.paymentMethod === "BANK_TRANSFER") bankAdd += paid;
  }
  const creditAdd = Math.max(0, Number(invoice.balanceDue || 0));

  // 1. Update permanent compact DailySummary (1 row per date)
  const map = getLocalDailySummariesMap();
  const prev = map[dateKey] || {
    date: dateKey,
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

  map[dateKey] = {
    date: dateKey,
    billCount: prev.billCount + 1,
    itemsSold: prev.itemsSold + itemsSold,
    grossSales: Number((prev.grossSales + invoice.grandTotal).toFixed(2)),
    netSales: Number((prev.netSales + netSale).toFixed(2)),
    totalDiscount: Number(
      (prev.totalDiscount + (invoice.itemDiscount || 0) + (invoice.billDiscount || 0)).toFixed(2)
    ),
    totalGst: Number((prev.totalGst + (invoice.totalGst || 0)).toFixed(2)),
    totalCost: Number((prev.totalCost + cost).toFixed(2)),
    totalProfit: Number((prev.totalProfit + profit).toFixed(2)),
    cashSales: Number((prev.cashSales + cashAdd).toFixed(2)),
    upiSales: Number((prev.upiSales + upiAdd).toFixed(2)),
    cardSales: Number((prev.cardSales + cardAdd).toFixed(2)),
    bankSales: Number((prev.bankSales + bankAdd).toFixed(2)),
    creditSales: Number((prev.creditSales + creditAdd).toFixed(2)),
  };
  saveLocalDailySummariesMap(map);

  // 2. Append to Today's Sales History ONLY (auto-pruned daily)
  if (dateKey === getIstDateKey()) {
    const currentBills = getTodayBills();
    const summaryText = invoice.items
      .map((i) => `${i.productName} ×${i.quantity}`)
      .slice(0, 3)
      .join(", ");
    const record: TodayBillRecord = {
      invoiceNumber: invoice.invoiceNumber,
      saleDate: invoice.saleDate,
      itemsCount: itemsSold,
      summaryText,
      paymentMethod: invoice.paymentMethod,
      grandTotal: invoice.grandTotal,
      profit,
      invoice,
    };
    const nextBills = [record, ...currentBills].slice(0, 300);
    try {
      localStorage.setItem(TODAY_BILLS_KEY, JSON.stringify({ date: dateKey, bills: nextBills }));
    } catch {
      // If storage tight, keep latest 50 bills for today
      localStorage.setItem(
        TODAY_BILLS_KEY,
        JSON.stringify({ date: dateKey, bills: nextBills.slice(0, 50) })
      );
    }
  }
}

export function mergeWithServerSummaries(serverRows: DailySummaryRecord[]): DailySummaryRecord[] {
  const localMap = getLocalDailySummariesMap();
  const merged = new Map<string, DailySummaryRecord>();

  for (const row of Object.values(localMap)) {
    merged.set(row.date, { ...row });
  }

  for (const s of serverRows) {
    const existing = merged.get(s.date);
    if (!existing || s.billCount > existing.billCount || s.grossSales > existing.grossSales) {
      merged.set(s.date, {
        date: s.date,
        billCount: Math.max(existing?.billCount ?? 0, s.billCount),
        itemsSold: Math.max(existing?.itemsSold ?? 0, s.itemsSold),
        grossSales: Math.max(existing?.grossSales ?? 0, s.grossSales),
        netSales: Math.max(existing?.netSales ?? 0, s.netSales),
        totalDiscount: Math.max(existing?.totalDiscount ?? 0, s.totalDiscount),
        totalGst: Math.max(existing?.totalGst ?? 0, s.totalGst),
        totalCost: Math.max(existing?.totalCost ?? 0, s.totalCost),
        totalProfit: Math.max(existing?.totalProfit ?? 0, s.totalProfit),
        cashSales: Math.max(existing?.cashSales ?? 0, s.cashSales),
        upiSales: Math.max(existing?.upiSales ?? 0, s.upiSales),
        cardSales: Math.max(existing?.cardSales ?? 0, s.cardSales),
        bankSales: Math.max(existing?.bankSales ?? 0, s.bankSales),
        creditSales: Math.max(existing?.creditSales ?? 0, s.creditSales),
      });
    }
  }

  // Persist merged back locally so offline/DB-free always stays synced
  const nextObj: Record<string, DailySummaryRecord> = {};
  for (const [k, v] of merged.entries()) nextObj[k] = v;
  saveLocalDailySummariesMap(nextObj);

  return Array.from(merged.values()).sort((a, b) => b.date.localeCompare(a.date));
}

export function resetAllLocalSales() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(SUMMARIES_KEY);
  localStorage.removeItem(TODAY_BILLS_KEY);
  localStorage.removeItem("bb_pos_offline_queue_v1");
  saveLocalShopSettings({ nextInvoiceNumber: 1 });
}
