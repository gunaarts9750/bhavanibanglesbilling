import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma, hasDatabaseUrl } from "@/lib/prisma";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ user: null }, { status: 401 });
  }

  if (
    !hasDatabaseUrl ||
    user.id.startsWith("builtin-") ||
    user.id.startsWith("stateless-")
  ) {
    return NextResponse.json({ user, sessions: [] });
  }

  try {
    const sessions = await prisma.session.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        isActive: true,
        createdAt: true,
        expiresAt: true,
      },
    });
    return NextResponse.json({ user, sessions });
  } catch {
    return NextResponse.json({ user, sessions: [] });
  }
}
