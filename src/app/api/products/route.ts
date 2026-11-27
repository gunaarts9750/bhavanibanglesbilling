import { NextRequest, NextResponse } from "next/server";
import { prisma, hasDatabaseUrl } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const { error } = await requireAuth();
  if (error) return error;

  if (!hasDatabaseUrl) {
    return NextResponse.json({ products: [] });
  }

  try {
    const q = req.nextUrl.searchParams.get("q")?.trim() || "";
    const categoryId = req.nextUrl.searchParams.get("categoryId") || "";
    const stockFilter = req.nextUrl.searchParams.get("stock") || "";
    const barcode = req.nextUrl.searchParams.get("barcode")?.trim() || "";

    const where: Record<string, unknown> = { isActive: true };
    if (barcode) {
      where.OR = [{ barcode }, { code: barcode }];
    } else if (q) {
      where.OR = [
        { name: { contains: q } },
        { code: { contains: q } },
        { barcode: { contains: q } },
        { designName: { contains: q } },
        { color: { contains: q } },
      ];
    }
    if (categoryId) where.categoryId = categoryId;
    if (stockFilter === "out") where.currentStock = { lte: 0 };

    let products = await prisma.product.findMany({
      where,
      include: { category: true, supplier: true, variants: true },
      orderBy: { createdAt: "desc" },
    });

    if (stockFilter === "low") {
      products = products.filter((p) => p.currentStock > 0 && p.currentStock <= p.minStockAlert);
    }

    return NextResponse.json({ products });
  } catch {
    return NextResponse.json({ products: [] });
  }
}
