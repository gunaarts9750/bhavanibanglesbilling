import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { prisma, hasDatabaseUrl } from "./prisma";
import { NextResponse } from "next/server";

const COOKIE_NAME = "bb_session";
const SECRET = new TextEncoder().encode(
  process.env.JWT_SECRET || "bhavani-bangles-super-secret-jwt-key-change-in-production-2026"
);

const ALL_MODULES = [
  "dashboard",
  "pos",
  "products",
  "inventory",
  "purchases",
  "customers",
  "invoices",
  "quotations",
  "returns",
  "expenses",
  "staff",
  "reports",
  "settings",
];

export const FULL_PERMISSIONS: SessionUser["permissions"] = Object.fromEntries(
  ALL_MODULES.map((m) => [m, { canView: true, canCreate: true, canEdit: true, canDelete: true }])
);

export interface SessionUser {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  roleId: string;
  roleName: string;
  roleDisplayName: string;
  permissions: Record<
    string,
    { canView: boolean; canCreate: boolean; canEdit: boolean; canDelete: boolean }
  >;
}

export interface SessionTokenPayload {
  userId: string;
  sessionId: string;
  username?: string;
  fullName?: string;
  email?: string | null;
  roleName?: string;
  roleDisplayName?: string;
}

export async function signSessionToken(payload: SessionTokenPayload) {
  return await new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(SECRET);
}

export async function verifySessionToken(token: string): Promise<SessionTokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, SECRET);
    return payload as unknown as SessionTokenPayload;
  } catch {
    return null;
  }
}

export async function setSessionCookie(token: string, isHttps = false) {
  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    path: "/",
    maxAge: 60 * 60 * 24 * 30, // 30 days persistent login
  });
}

export async function clearSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
}

function buildStatelessSessionUser(payload: SessionTokenPayload): SessionUser {
  const roleName = payload.roleName || "SUPER_ADMIN";
  const isBillingOnly = roleName === "BILLING_STAFF";
  const permissions: SessionUser["permissions"] = isBillingOnly
    ? {
        ...Object.fromEntries(
          ALL_MODULES.map((m) => [m, { canView: false, canCreate: false, canEdit: false, canDelete: false }])
        ),
        pos: { canView: true, canCreate: true, canEdit: false, canDelete: false },
        reports: { canView: true, canCreate: false, canEdit: false, canDelete: false },
      }
    : FULL_PERMISSIONS;

  return {
    id: payload.userId || "stateless-admin",
    username: payload.username || "admin",
    fullName: payload.fullName || "BHAVANI BANGLES Admin",
    email: payload.email ?? "admin@bhavanibangles.in",
    roleId: roleName,
    roleName,
    roleDisplayName: payload.roleDisplayName || "Super Admin / Owner",
    permissions,
  };
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(COOKIE_NAME)?.value;
    if (!token) return null;

    const payload = await verifySessionToken(token);
    if (!payload?.userId) return null;

    // Database-free mode (or stateless token): authenticate straight from verified JWT
    if (!hasDatabaseUrl || payload.sessionId.startsWith("stateless-")) {
      return buildStatelessSessionUser(payload);
    }

    try {
      const session = await prisma.session.findUnique({
        where: { id: payload.sessionId },
      });

      if (!session || !session.isActive || session.expiresAt < new Date()) {
        return null;
      }

      const user = await prisma.user.findUnique({
        where: { id: payload.userId },
        include: {
          role: {
            include: {
              permissions: true,
            },
          },
        },
      });

      if (!user || !user.isActive) return null;

      const permissions: SessionUser["permissions"] = {};
      for (const p of user.role.permissions) {
        permissions[p.module] = {
          canView: p.canView,
          canCreate: p.canCreate,
          canEdit: p.canEdit,
          canDelete: p.canDelete,
        };
      }

      return {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        email: user.email,
        roleId: user.roleId,
        roleName: user.role.name,
        roleDisplayName: user.role.displayName,
        permissions,
      };
    } catch {
      // If DB is temporarily unreachable, fall back to verified JWT claims
      if (payload.username) {
        return buildStatelessSessionUser(payload);
      }
      return null;
    }
  } catch {
    return null;
  }
}

export function hasPermission(
  user: SessionUser | null,
  module: string,
  action: "canView" | "canCreate" | "canEdit" | "canDelete" = "canView"
): boolean {
  if (!user) return false;
  if (user.roleName === "SUPER_ADMIN") return true;
  return Boolean(user.permissions[module]?.[action]);
}

export async function requireAuth(
  module?: string,
  action: "canView" | "canCreate" | "canEdit" | "canDelete" = "canView"
): Promise<{ user: SessionUser; error: null } | { user: null; error: NextResponse }> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      user: null,
      error: NextResponse.json({ error: "Authentication required" }, { status: 401 }),
    };
  }
  if (module && !hasPermission(user, module, action)) {
    return {
      user: null,
      error: NextResponse.json(
        { error: `Access denied: missing ${action} permission on ${module}` },
        { status: 403 }
      ),
    };
  }
  return { user, error: null };
}

export async function createAuditLog(_params: {
  userId?: string | null;
  username?: string | null;
  action: string;
  module: string;
  entityId?: string | null;
  details?: string | null;
  ipAddress?: string | null;
}) {
  // Intentionally no-op in lightweight billing mode to save storage
}
