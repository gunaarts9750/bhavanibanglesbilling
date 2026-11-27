import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma, hasDatabaseUrl } from "@/lib/prisma";
import { verifySessionToken, clearSessionCookie } from "@/lib/auth";

export async function POST() {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("bb_session")?.value;
    if (token && hasDatabaseUrl) {
      const payload = await verifySessionToken(token);
      if (payload?.sessionId && !payload.sessionId.startsWith("stateless-")) {
        await prisma.session
          .updateMany({
            where: { id: payload.sessionId },
            data: { isActive: false },
          })
          .catch(() => {});
      }
    }
    await clearSessionCookie();
    return NextResponse.json({ success: true });
  } catch {
    await clearSessionCookie();
    return NextResponse.json({ success: true });
  }
}
