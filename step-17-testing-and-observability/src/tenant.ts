import { createLocalJWKSet, jwtVerify } from "jose";
import type { Env } from "./env";

export type IsolationTier = "shared" | "enterprise";

export interface TenantContext {
  userId: string;
  orgId: string;
  orgName: string;
  role: string;
  tier: IsolationTier;
  requestId: string;
  scopes?: string[];
}

export interface TenantEnvelope {
  orgId: string;
  userId: string;
  requestId: string;
}

export type AuthResult =
  | { ok: true; tenant: TenantContext }
  | { ok: false; status: number; error: string; wwwAuthenticate?: string };

/**
 * Builds a tenant-scoped KV key: org:<orgId>:<part1>:<part2>...
 */
export function tenantKey(
  ctx: Pick<TenantContext, "orgId">,
  ...parts: string[]
): string {
  const clean = parts
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !p.includes(".."));
  if (clean.length === 0) {
    throw new Error("tenantKey requires at least one non-empty key segment.");
  }
  return `org:${ctx.orgId}:${clean.join(":")}`;
}

/**
 * Builds a tenant-scoped Durable Object name: org:<orgId>:<objectKind>
 */
export function tenantObjectName(
  ctx: Pick<TenantContext, "orgId">,
  objectKind = "default",
): string {
  const clean = objectKind.trim() || "default";
  return `org:${ctx.orgId}:${clean}`;
}

/**
 * Wraps background work (queues, workflows, tasks, events) with verified tenant identity.
 */
export function createTenantEnvelope(
  ctx: Pick<TenantContext, "orgId" | "userId" | "requestId">,
): TenantEnvelope {
  return {
    orgId: ctx.orgId,
    userId: ctx.userId,
    requestId: ctx.requestId,
  };
}

async function verifyBearerTokenInD1(
  token: string,
  db: D1Database,
  issuer: string,
): Promise<{ userId: string; scopes: string[] } | null> {
  const validAudiences = [issuer, `${issuer}/mcp`];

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
    if (payload.aud !== undefined) {
      const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
      if (!audList.some((a) => validAudiences.includes(a))) {
        return null;
      }
    }
    if (typeof payload.sub !== "string" || payload.sub.length === 0) {
      return null;
    }
    const scopes =
      typeof payload.scope === "string"
        ? payload.scope.split(/\s+/).filter(Boolean)
        : [];
    return { userId: payload.sub, scopes };
  }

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
      `SELECT userId, expiresAt, revoked, resources, scopes FROM oauthAccessToken WHERE token IN (?, ?) LIMIT 1`,
    )
    .bind(token, hashed)
    .first<{
      userId: string | null;
      expiresAt: number | string;
      revoked: number | string | null;
      resources?: string | null;
      scopes?: string | null;
    }>();

  if (!row || !row.userId || row.revoked) return null;
  const expiresMs =
    typeof row.expiresAt === "number"
      ? row.expiresAt
      : Date.parse(String(row.expiresAt));
  if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) return null;

  if (row.resources) {
    const resStr = String(row.resources).trim();
    if (resStr.startsWith("[")) {
      const resList = JSON.parse(resStr) as string[];
      if (resList.length > 0 && !resList.some((r) => validAudiences.includes(r))) {
        return null;
      }
    } else if (resStr.length > 0 && !validAudiences.includes(resStr)) {
      return null;
    }
  }

  const scopes =
    typeof row.scopes === "string"
      ? row.scopes.split(/[\s,]+/).filter(Boolean)
      : [];
  return { userId: row.userId, scopes };
}

export async function resolveTenantTier(
  kv: KVNamespace | undefined,
  orgId: string,
): Promise<IsolationTier> {
  if (!kv) return "shared";
  const raw = await kv.get(`tenant:${orgId}:tier`);
  return raw === "enterprise" ? "enterprise" : "shared";
}

/**
 * Resolves TenantContext once per request from the verified token and live D1 membership.
 * Always re-checks membership and role against D1 so removed/demoted users lose access immediately.
 */
export async function authenticateMcpRequest(
  request: Request,
  env: Pick<Env, "AUTH_DB" | "SETTINGS_KV">,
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

  const token = authHeader.slice("bearer ".length).trim();
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: "Empty Bearer token.",
      wwwAuthenticate: challenge,
    };
  }

  let verified: { userId: string; scopes: string[] } | null = null;
  try {
    verified = await verifyBearerTokenInD1(token, env.AUTH_DB, baseUrl);
  } catch {
    return {
      ok: false,
      status: 401,
      error: "Invalid or expired access token.",
      wwwAuthenticate: challenge,
    };
  }

  if (!verified) {
    return {
      ok: false,
      status: 401,
      error: "Invalid or expired access token.",
      wwwAuthenticate: challenge,
    };
  }
  const { userId, scopes } = verified;

  const activeSession = await env.AUTH_DB.prepare(
    `SELECT activeOrganizationId FROM session WHERE userId = ? ORDER BY updatedAt DESC LIMIT 1`,
  )
    .bind(userId)
    .first<{ activeOrganizationId: string | null }>();

  let membership: {
    organizationId: string;
    orgName: string;
    role: string;
  } | null = null;

  if (activeSession?.activeOrganizationId) {
    membership = await env.AUTH_DB.prepare(
      `SELECT m.organizationId, o.name AS orgName, m.role
       FROM member m
       JOIN organization o ON o.id = m.organizationId
       WHERE m.userId = ? AND m.organizationId = ?
       LIMIT 1`,
    )
      .bind(userId, activeSession.activeOrganizationId)
      .first();
  }

  if (!membership) {
    membership = await env.AUTH_DB.prepare(
      `SELECT m.organizationId, o.name AS orgName, m.role
       FROM member m
       JOIN organization o ON o.id = m.organizationId
       WHERE m.userId = ?
       ORDER BY m.createdAt ASC
       LIMIT 1`,
    )
      .bind(userId)
      .first();
  }

  if (!membership) {
    return {
      ok: false,
      status: 403,
      error: "No active company membership found for this user.",
    };
  }

  const tier = await resolveTenantTier(env.SETTINGS_KV, membership.organizationId);

  return {
    ok: true,
    tenant: {
      userId,
      orgId: membership.organizationId,
      orgName: membership.orgName,
      role: membership.role,
      tier,
      requestId: crypto.randomUUID(),
      scopes,
    },
  };
}
