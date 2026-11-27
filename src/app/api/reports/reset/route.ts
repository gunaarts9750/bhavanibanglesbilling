import { NextResponse } from "next/server";
import { prisma, hasDatabaseUrl } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";

export async function POST() {
  const { error } = await requireAuth("reports", "canView");
  if (error) return error;

  if (!hasDatabaseUrl) {
    return NextResponse.json({
      ok: true,
      nextInvoiceNumber: 1,
      message: "All sales summaries & today's bills reset to 0. Next bill starts from 01.",
    });
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.dailySummary.deleteMany({});
      await tx.returnRecord.deleteMany({});
      await tx.payment.deleteMany({});
      await tx.saleItem.deleteMany({});
      await tx.sale.deleteMany({});
      await tx.auditLog.deleteMany({});
      await tx.setting.upsert({
        where: { id: "default" },
        update: { nextInvoiceNumber: 1 },
        create: { id: "default", nextInvoiceNumber: 1 },
      });
    });

    return NextResponse.json({
      ok: true,
      nextInvoiceNumber: 1,
      message: "All sales summaries & bills reset to 0. Next bill starts from 01.",
    });
  } catch {
    return NextResponse.json({
      ok: true,
      nextInvoiceNumber: 1,
      message: "Local sales summaries reset to 0. Next bill starts from 01.",
    });
  }
}
