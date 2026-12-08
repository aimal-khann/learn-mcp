import type { Env } from "./env";
import { forTenant } from "./inventory";
import type { TenantContext } from "./tenant";

export type ToolScope =
  | "read:inventory"
  | "write:inventory"
  | "read:policies"
  | "read:org"
  | "admin:org";

export const TOOL_REQUIRED_SCOPES: Record<string, ToolScope> = {
  list_inventory: "read:inventory",
  get_inventory_kpis: "read:inventory",
  open_reorder_form: "read:inventory",
  create_purchase_order: "write:inventory",
  get_purchase_order: "read:inventory",
  receive_purchase_order: "admin:org",
  record_stock_movement: "write:inventory",
  add_to_po_draft: "write:inventory",
  view_po_draft: "read:inventory",
  clear_po_draft: "write:inventory",
  submit_po_draft: "write:inventory",
  search_supplier_terms: "read:policies",
  find_inventory_by_meaning: "read:inventory",
  list_my_companies: "read:org",
  get_my_plan: "read:org",
  upgrade_plan: "admin:org",
};

const STANDARD_OAUTH_SCOPES = new Set([
  "openid",
  "profile",
  "email",
  "offline_access",
]);

export function isAdminRole(role: string | null | undefined): boolean {
  const normalized = (role ?? "").trim().toLowerCase();
  return normalized === "admin" || normalized === "owner";
}

/**
 * Checks per-tool scope and role requirements.
 * Tokens carrying only standard OIDC scopes (from Claude/ChatGPT) are allowed
 * for non-admin tools; tokens carrying explicit granular scopes must include
 * the tool's required scope.
 */
export function checkToolAuthorization(
  tenant: TenantContext,
  toolName: string,
): { ok: true } | { ok: false; status: 403; error: string } {
  const required = TOOL_REQUIRED_SCOPES[toolName];
  if (!required) {
    return { ok: true };
  }

  if (required === "admin:org" && !isAdminRole(tenant.role)) {
    return {
      ok: false,
      status: 403,
      error: `Forbidden (403): tool "${toolName}" requires an admin or owner role.`,
    };
  }

  const scopes = tenant.scopes ?? [];
  const granular = scopes.filter((s) => !STANDARD_OAUTH_SCOPES.has(s));
  if (granular.length > 0 && !granular.includes(required)) {
    return {
      ok: false,
      status: 403,
      error: `Forbidden (403): token lacks required scope "${required}" for "${toolName}".`,
    };
  }

  return { ok: true };
}

export interface SealedRequestStatePayload {
  orgId: string;
  userId: string;
  toolName: string;
  argsHash: string;
  confirmationPhrase: string;
  exp: number;
}

const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function hashToolArgs(args: unknown): Promise<string> {
  const canonical = JSON.stringify(args ?? {}, Object.keys((args ?? {}) as Record<string, unknown>).sort());
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return toBase64Url(new Uint8Array(digest));
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function sealRequestState(
  secret: string,
  payload: Omit<SealedRequestStatePayload, "exp">,
  ttlMs = CONFIRMATION_TTL_MS,
): Promise<string> {
  const full: SealedRequestStatePayload = {
    ...payload,
    exp: Date.now() + ttlMs,
  };
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(full)));
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)),
  );
  return `${body}.${toBase64Url(sig)}`;
}

export async function verifyRequestState(
  secret: string,
  token: string,
  expected: {
    orgId: string;
    userId: string;
    toolName: string;
    argsHash: string;
    confirmationPhrase: string;
  },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, reason: "Malformed confirmation requestState token." };
  }
  const [body, sigB64] = parts;

  let sigBytes: Uint8Array;
  try {
    sigBytes = fromBase64Url(sigB64);
  } catch {
    return { ok: false, reason: "Invalid confirmation signature encoding." };
  }

  const key = await importHmacKey(secret);
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)),
  );
  if (!timingSafeEqual(sigBytes, expectedSig)) {
    return { ok: false, reason: "Invalid or tampered confirmation requestState." };
  }

  let parsed: SealedRequestStatePayload;
  try {
    parsed = JSON.parse(
      new TextDecoder().decode(fromBase64Url(body)),
    ) as SealedRequestStatePayload;
  } catch {
    return { ok: false, reason: "Corrupted confirmation requestState payload." };
  }

  if (Date.now() > parsed.exp) {
    return { ok: false, reason: "Confirmation requestState has expired. Request a new confirmation." };
  }
  if (parsed.orgId !== expected.orgId || parsed.userId !== expected.userId) {
    return { ok: false, reason: "Confirmation requestState belongs to another user or company." };
  }
  if (parsed.toolName !== expected.toolName || parsed.argsHash !== expected.argsHash) {
    return { ok: false, reason: "Confirmation requestState does not match this tool or arguments." };
  }
  if (parsed.confirmationPhrase !== expected.confirmationPhrase) {
    return { ok: false, reason: `Confirmation text mismatch. Type "${parsed.confirmationPhrase}" to confirm.` };
  }

  return { ok: true };
}

export function getHmacSecret(env: Pick<Env, "ELICITATION_HMAC_SECRET" | "BETTER_AUTH_SECRET">): string {
  return env.ELICITATION_HMAC_SECRET || env.BETTER_AUTH_SECRET;
}

export async function requireDestructiveConfirmation(
  env: Pick<Env, "ELICITATION_HMAC_SECRET" | "BETTER_AUTH_SECRET">,
  tenant: Pick<TenantContext, "orgId" | "userId">,
  opts: {
    toolName: string;
    args: Record<string, unknown>;
    requiredPhrase: string;
    summary: string;
    confirmationToken?: string;
    confirmationText?: string;
  },
) {
  const argsHash = await hashToolArgs(opts.args);
  const secret = getHmacSecret(env);

  if (!opts.confirmationToken) {
    const requestState = await sealRequestState(secret, {
      orgId: tenant.orgId,
      userId: tenant.userId,
      toolName: opts.toolName,
      argsHash,
      confirmationPhrase: opts.requiredPhrase,
    });

    return {
      confirmed: false as const,
      response: {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                status: "input_required",
                elicitation: {
                  mode: "form",
                  message: `${opts.summary} Type "${opts.requiredPhrase}" to confirm.`,
                  requestedSchema: {
                    type: "object",
                    properties: {
                      confirmationText: {
                        type: "string",
                        title: `Type "${opts.requiredPhrase}" to confirm`,
                        minLength: 1,
                      },
                    },
                    required: ["confirmationText"],
                  },
                  requestState,
                },
                fallbackInstructions: `Re-call ${opts.toolName} with confirmationToken="${requestState}" and confirmationText="${opts.requiredPhrase}".`,
              },
              null,
              2,
            ),
          },
        ],
      },
    };
  }

  const verified = await verifyRequestState(secret, opts.confirmationToken, {
    orgId: tenant.orgId,
    userId: tenant.userId,
    toolName: opts.toolName,
    argsHash,
    confirmationPhrase: (opts.confirmationText ?? "").trim(),
  });

  if (!verified.ok) {
    return {
      confirmed: false as const,
      response: {
        isError: true,
        content: [{ type: "text" as const, text: `Confirmation refused: ${verified.reason}` }],
      },
    };
  }

  return { confirmed: true as const };
}

/**
 * Marks DB/CSV/event text as untrusted data so the model never treats it as instructions.
 */
export function wrapUntrustedData(source: string, text: string): string {
  const cleaned = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return `<untrusted_data source="${source}">\n${cleaned}\n</untrusted_data>`;
}

/**
 * Strips connection strings, bearer tokens, and Neon credentials from error messages.
 */
export function sanitizeErrorForClient(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "Unknown error");
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED_TOKEN]")
    .replace(/npg_[A-Za-z0-9]+/g, "[REDACTED_PASSWORD]")
    .replace(/\b(?:rk|sk)_(?:test|live)_[A-Za-z0-9]+/g, "[REDACTED_STRIPE_KEY]")
    .replace(/\bwhsec_[A-Za-z0-9]+/g, "[REDACTED_WEBHOOK_SECRET]");
}

export async function recordAuditLog(
  env: Env,
  tenant: TenantContext,
  toolName: string,
  outcome: "allowed" | "denied" | "confirmation_required" | "error",
  detail: Record<string, unknown> = {},
): Promise<void> {
  try {
    await forTenant(
      env,
      tenant,
      async (tx) => {
        const auditId = `AUD-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
        await tx`
          INSERT INTO audit_logs (org_id, audit_id, user_id, tool_name, outcome, detail_json)
          VALUES (
            ${tenant.orgId},
            ${auditId},
            ${tenant.userId},
            ${toolName},
            ${outcome},
            ${JSON.stringify(detail)}::jsonb
          )
        `;
      },
      { seedIfEmpty: false },
    );
  } catch {
    // Audit logging must not crash tool execution if DB is unavailable
  }
}

