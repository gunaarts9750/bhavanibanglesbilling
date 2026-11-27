import { NextRequest, NextResponse } from "next/server";
import { prisma, hasDatabaseUrl } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";

const DEFAULT_SETTINGS = {
  id: "default",
  shopName: "BHAVANI BANGLES",
  shopTagline: "Exquisite Bangles & Bridal Jewellery",
  shopLogoUrl: null,
  address: "",
  phone: "",
  email: "contact@bhavanibangles.in",
  gstin: "",
  invoicePrefix: "BB",
  nextInvoiceNumber: 1,
  quotationPrefix: "QT",
  nextQuotationNumber: 501,
  defaultGstPercent: 3,
  defaultHsnCode: "7117",
  currency: "INR",
  currencySymbol: "₹",
  dateFormat: "DD/MM/YYYY",
  defaultPrintFormat: "THERMAL_80",
  allowNegativeStock: true,
  enableLoyaltyPoints: true,
  loyaltyPointRate: 100,
  defaultProfitMargin: 30,
  invoiceTerms:
    "1. Goods once sold will be exchanged within 7 days with original bill & intact tag.\n2. No cash refund on bridal & customized bangle sets.",
  thankYouMessage: "Thank you for shopping at BHAVANI BANGLES! Visit again.",
  upiId: "bhavanibangles@upi",
};

export async function GET() {
  const { error } = await requireAuth();
  if (error) return error;

  if (!hasDatabaseUrl) {
    return NextResponse.json({ settings: DEFAULT_SETTINGS, dbFree: true });
  }

  try {
    const settings = await prisma.setting.upsert({
      where: { id: "default" },
      update: {},
      create: { id: "default" },
    });
    return NextResponse.json({ settings });
  } catch {
    return NextResponse.json({ settings: DEFAULT_SETTINGS, dbFree: true });
  }
}

export async function PUT(req: NextRequest) {
  const { error } = await requireAuth("settings", "canEdit");
  if (error) return error;

  try {
    const body = await req.json();
    const merged = {
      ...DEFAULT_SETTINGS,
      ...body,
      nextInvoiceNumber: body.nextInvoiceNumber ? Number(body.nextInvoiceNumber) : DEFAULT_SETTINGS.nextInvoiceNumber,
      defaultProfitMargin:
        body.defaultProfitMargin !== undefined
          ? Math.min(100, Math.max(0, Number(body.defaultProfitMargin)))
          : DEFAULT_SETTINGS.defaultProfitMargin,
    };

    if (!hasDatabaseUrl) {
      return NextResponse.json({ settings: merged, dbFree: true });
    }

    try {
      const settings = await prisma.setting.upsert({
        where: { id: "default" },
        update: {
          shopName: body.shopName,
          shopTagline: body.shopTagline,
          shopLogoUrl: body.shopLogoUrl ?? undefined,
          address: body.address,
          phone: body.phone,
          email: body.email,
          gstin: body.gstin,
          invoicePrefix: body.invoicePrefix,
          nextInvoiceNumber: body.nextInvoiceNumber ? Number(body.nextInvoiceNumber) : undefined,
          quotationPrefix: body.quotationPrefix,
          defaultGstPercent: body.defaultGstPercent !== undefined ? Number(body.defaultGstPercent) : undefined,
          defaultHsnCode: body.defaultHsnCode,
          currency: body.currency,
          currencySymbol: body.currencySymbol,
          dateFormat: body.dateFormat,
          defaultPrintFormat: body.defaultPrintFormat,
          allowNegativeStock: body.allowNegativeStock !== undefined ? Boolean(body.allowNegativeStock) : undefined,
          enableLoyaltyPoints: body.enableLoyaltyPoints !== undefined ? Boolean(body.enableLoyaltyPoints) : undefined,
          loyaltyPointRate: body.loyaltyPointRate !== undefined ? Number(body.loyaltyPointRate) : undefined,
          defaultProfitMargin:
            body.defaultProfitMargin !== undefined
              ? Math.min(100, Math.max(0, Number(body.defaultProfitMargin)))
              : undefined,
          invoiceTerms: body.invoiceTerms,
          thankYouMessage: body.thankYouMessage,
          upiId: body.upiId,
        },
        create: { id: "default" },
      });
      return NextResponse.json({ settings });
    } catch {
      return NextResponse.json({ settings: merged, dbFree: true });
    }
  } catch {
    return NextResponse.json({ error: "Failed to save settings" }, { status: 400 });
  }
}
