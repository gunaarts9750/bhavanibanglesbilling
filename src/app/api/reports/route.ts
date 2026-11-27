import { NextRequest, NextResponse } from "next/server";
import { prisma, hasDatabaseUrl } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";
import { rollupAndPurgeLegacyBills } from "@/lib/summary";

export async function GET(req: NextRequest) {
  const { error } = await requireAuth("reports", "canView");
  if (error) return error;

  if (!hasDatabaseUrl) {
    return NextResponse.json({ summaries: [], dbFree: true });
  }

  try {
    await rollupAndPurgeLegacyBills();

    const from = req.nextUrl.searchParams.get("from");
    const to = req.nextUrl.searchParams.get("to");

    const where: Record<string, unknown> = {};
    if (from || to) {
      where.date = {
        ...(from ? { gte: from } : {}),
        ...(to ? { lte: to } : {}),
      };
    }

    const summaries = await prisma.dailySummary.findMany({
      where,
      orderBy: { date: "desc" },
    });

    return NextResponse.json({ summaries, dbFree: false });
  } catch {
    return NextResponse.json({ summaries: [], dbFree: true });
  }
}
