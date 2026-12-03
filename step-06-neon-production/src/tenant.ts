import { createLocalJWKSet, jwtVerify } from "jose";

export interface CallerContext {
  userId: string;
  orgId: string;
  orgName: string;
  role: string;
}

export type AuthResult =
  | { ok: true; caller: CallerContext }
  | { ok: false; status: number; error: string; wwwAuthenticate?: string };

/**
 * Verifies the Bearer token against local D1 JWKS (for JWTs) or D1 oauthAccessToken (for opaque tokens)
 * so Cloudflare Workers never need to self-fetch their own /api/auth/jwks URL.
 */
async function verifyBearerTokenInD1(
  token: string,
  db: D1Database,
  issuer: string,
): Promise<string | null> {
  if (token.split(".").length === 3) {
    const rows = await db
      .prepare(`SELECT id, publicKey, alg, crv FROM jwks`)
      .all<{ id: string; publicKey: string; alg: string | null; crv: string | null }>();

    const keys = (rows.results ?? []).map((row) => {
      const jwk = JSON.parse(row.publicKey) as Record<string, unknown>;
      return {
        ...jwk,
        kid: (jwk.kid as string | undefined) ?? row.id,
        ...(row.alg ? { alg: row.alg } : {}),
        ...(row.crv ? { crv: row.crv } : {}),
      };
    });

    if (keys.length === 0) return null;
    const jwks = createLocalJWKSet({ keys });
    const { payload } = await jwtVerify(token, jwks, {
      issuer: [issuer, `${issuer}/api/auth`],
    });
    return typeof payload.sub === "string" && payload.sub.length > 0
      ? payload.sub
      : null;
  }

  // Opaque token fallback: check D1 oauthAccessToken directly (hashed or raw token).
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  const hashed = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const row = await db
    .prepare(
      `SELECT userId, expiresAt, revoked FROM oauthAccessToken WHERE token IN (?, ?) LIMIT 1`,
    )
    .bind(token, hashed)
    .first<{ userId: string | null; expiresAt: number | string; revoked: number | string | null }>();

  if (!row || !row.userId || row.revoked) return null;
  const expiresMs =
    typeof row.expiresAt === "number"
      ? row.expiresAt
      : Date.parse(String(row.expiresAt));
  if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) return null;

  return row.userId;
}

/**
 * Authenticates an incoming /mcp request and resolves the caller's company (orgId)
 * and live membership role from D1 on every request.
 */
export async function authenticateMcpRequest(
  request: Request,
  db: D1Database,
  baseUrl: string,
): Promise<AuthResult> {
  const challenge = `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`;
  const authHeader = request.headers.get("authorization");

  if (!authHeader || !authHeader.toLowerCase().startsWith("bearer ")) {
    return {
      ok: false,
      status: 401,
      error: "Missing or invalid Authorization: Bearer token.",
      wwwAuthenticate: challenge,
    };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: "Empty Bearer token.",
      wwwAuthenticate: challenge,
    };
  }

  let userId: string | null = null;
  try {
    userId = await verifyBearerTokenInD1(token, db, baseUrl);
  } catch {
    return {
      ok: false,
      status: 401,
      error: "Invalid or expired Bearer token.",
      wwwAuthenticate: challenge,
    };
  }

  if (!userId) {
    return {
      ok: false,
      status: 401,
      error: "Token could not be verified.",
      wwwAuthenticate: challenge,
    };
  }

  // Look up active company and current role in D1 on every request.
  const membership = await db
    .prepare(
      `SELECT m.organizationId AS orgId, m.role AS role, o.name AS orgName
       FROM member m
       JOIN organization o ON o.id = m.organizationId
       WHERE m.userId = ?
       ORDER BY m.createdAt ASC
       LIMIT 1`,
    )
    .bind(userId)
    .first<{ orgId: string; role: string; orgName: string }>();

  if (!membership) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: User does not belong to any active company.",
    };
  }

  return {
    ok: true,
    caller: {
      userId,
      orgId: membership.orgId,
      orgName: membership.orgName,
      role: membership.role,
    },
  };
}

