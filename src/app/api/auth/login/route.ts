import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma, hasDatabaseUrl } from "@/lib/prisma";
import { signSessionToken, setSessionCookie, FULL_PERMISSIONS } from "@/lib/auth";
import { ensureDefaultAdminSeeded } from "@/lib/bootstrap";
import { z } from "zod";

const loginSchema = z.object({
  username: z.string().min(1, "Username is required"),
  password: z.string().min(1, "Password is required"),
});

const BUILTIN_ACCOUNTS: Record<
  string,
  {
    id: string;
    username: string;
    password: string;
    fullName: string;
    email: string;
    roleName: string;
    roleDisplayName: string;
  }
> = {
  admin: {
    id: "builtin-admin",
    username: "admin",
    password: process.env.INITIAL_ADMIN_PASSWORD || "bhavani@2026",
    fullName: "BHAVANI BANGLES Admin",
    email: "admin@bhavanibangles.in",
    roleName: "SUPER_ADMIN",
    roleDisplayName: "Super Admin / Owner",
  },
  owner: {
    id: "builtin-owner",
    username: "owner",
    password: process.env.INITIAL_OWNER_PASSWORD || "Owner@123",
    fullName: "BHAVANI BANGLES Owner",
    email: "owner@bhavanibangles.in",
    roleName: "SUPER_ADMIN",
    roleDisplayName: "Super Admin / Owner",
  },
  cashier: {
    id: "builtin-cashier",
    username: "cashier",
    password: "Cashier@123",
    fullName: "Billing Counter Staff",
    email: "cashier@bhavanibangles.in",
    roleName: "BILLING_STAFF",
    roleDisplayName: "Billing Staff",
  },
};

async function issueStatelessLogin(
  req: NextRequest,
  acct: {
    id: string;
    username: string;
    fullName: string;
    email: string | null;
    roleName: string;
    roleDisplayName: string;
  }
) {
  const jwt = await signSessionToken({
    userId: acct.id,
    sessionId: `stateless-${crypto.randomUUID()}`,
    username: acct.username,
    fullName: acct.fullName,
    email: acct.email,
    roleName: acct.roleName,
    roleDisplayName: acct.roleDisplayName,
  });

  const protoHeader = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const isHttps = protoHeader ? protoHeader === "https" : req.nextUrl.protocol === "https:";
  await setSessionCookie(jwt, isHttps);

  const isBillingOnly = acct.roleName === "BILLING_STAFF";
  const permissions = isBillingOnly
    ? {
        pos: { canView: true, canCreate: true, canEdit: false, canDelete: false },
        reports: { canView: true, canCreate: false, canEdit: false, canDelete: false },
      }
    : FULL_PERMISSIONS;

  return NextResponse.json({
    user: {
      id: acct.id,
      username: acct.username,
      fullName: acct.fullName,
      email: acct.email,
      roleId: acct.roleName,
      roleName: acct.roleName,
      roleDisplayName: acct.roleDisplayName,
      permissions,
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors[0].message }, { status: 400 });
    }

    const { username, password } = parsed.data;
    const normalizedUsername = username.trim().toLowerCase();

    // 1. Database-free mode when no DATABASE_URL is configured
    if (!hasDatabaseUrl) {
      const builtin = BUILTIN_ACCOUNTS[normalizedUsername];
      if (!builtin) {
        return NextResponse.json({ error: "Invalid username or account disabled" }, { status: 401 });
      }
      if (password !== builtin.password) {
        return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
      }
      return await issueStatelessLogin(req, builtin);
    }

    // 2. Database mode with automatic fallback to stateless auth if DB connection fails
    try {
      let user = await prisma.user.findUnique({
        where: { username: normalizedUsername },
        include: { role: { include: { permissions: true } } },
      });

      if (!user) {
        const totalUsers = await prisma.user.count();
        if (totalUsers === 0) {
          await ensureDefaultAdminSeeded();
          user = await prisma.user.findUnique({
            where: { username: normalizedUsername },
            include: { role: { include: { permissions: true } } },
          });
        }
      }

      if (!user || !user.isActive) {
        return NextResponse.json({ error: "Invalid username or account disabled" }, { status: 401 });
      }

      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) {
        return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
      }

      // Clean up expired sessions to prevent database growth
      await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {});

      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const ipAddress = req.headers.get("x-forwarded-for") || "127.0.0.1";
      const userAgent = req.headers.get("user-agent") || "Unknown";

      const session = await prisma.session.create({
        data: {
          userId: user.id,
          token: crypto.randomUUID(),
          ipAddress,
          userAgent,
          expiresAt,
        },
      });

      const jwt = await signSessionToken({
        userId: user.id,
        sessionId: session.id,
        username: user.username,
        fullName: user.fullName,
        email: user.email,
        roleName: user.role.name,
        roleDisplayName: user.role.displayName,
      });

      const isHttps =
        req.headers.get("x-forwarded-proto") === "https" ||
        req.nextUrl.protocol === "https:";
      await setSessionCookie(jwt, isHttps);

      await prisma.user
        .update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        })
        .catch(() => {});

      return NextResponse.json({
        user: {
          id: user.id,
          username: user.username,
          fullName: user.fullName,
          email: user.email,
          roleName: user.role.name,
          roleDisplayName: user.role.displayName,
        },
      });
    } catch (dbErr) {
      console.warn("Database unreachable during login — falling back to built-in stateless auth:", dbErr);
      const builtin = BUILTIN_ACCOUNTS[normalizedUsername];
      if (!builtin) {
        return NextResponse.json({ error: "Invalid username or account disabled" }, { status: 401 });
      }
      if (password !== builtin.password) {
        return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
      }
      return await issueStatelessLogin(req, builtin);
    }
  } catch (err) {
    console.error("Login error:", err);
    return NextResponse.json({ error: "Login failed. Please check your credentials." }, { status: 400 });
  }
}
