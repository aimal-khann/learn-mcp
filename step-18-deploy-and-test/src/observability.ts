import type { TenantContext } from "./tenant";

export interface StructuredToolLog {
  ts: string;
  level: "info" | "warn" | "error";
  event: "mcp.tool_call";
  requestId: string;
  orgId: string;
  userId: string;
  role: string;
  tier: string;
  tool: string;
  durationMs: number;
  outcome: "allowed" | "denied" | "confirmation_required" | "error";
  errorType?: string;
}

export interface SpanLog {
  ts: string;
  level: "info" | "error";
  event: "mcp.span";
  requestId: string;
  orgId: string;
  span: string;
  durationMs: number;
  ok: boolean;
  errorType?: string;
}

/**
 * Emits a structured JSON log line for every MCP tool call.
 * Never logs secrets, tokens, connection strings, or full personal data.
 */
export function logToolCall(
  tenant: Pick<TenantContext, "requestId" | "orgId" | "userId" | "role" | "tier">,
  tool: string,
  durationMs: number,
  outcome: StructuredToolLog["outcome"],
  errorType?: string,
): void {
  const entry: StructuredToolLog = {
    ts: new Date().toISOString(),
    level: outcome === "error" ? "error" : outcome === "denied" ? "warn" : "info",
    event: "mcp.tool_call",
    requestId: tenant.requestId,
    orgId: tenant.orgId,
    userId: tenant.userId,
    role: tenant.role,
    tier: tenant.tier,
    tool,
    durationMs: Math.round(durationMs * 100) / 100,
    outcome,
    ...(errorType ? { errorType } : {}),
  };
  console.log(JSON.stringify(entry));
}

/**
 * Measures an async span (e.g. Neon query, Queue send, Workflow start) and logs structured timing.
 */
export async function measureSpan<T>(
  tenant: Pick<TenantContext, "requestId" | "orgId">,
  span: string,
  fn: () => Promise<T>,
): Promise<T> {
  const start = performance.now();
  try {
    const res = await fn();
    const entry: SpanLog = {
      ts: new Date().toISOString(),
      level: "info",
      event: "mcp.span",
      requestId: tenant.requestId,
      orgId: tenant.orgId,
      span,
      durationMs: Math.round((performance.now() - start) * 100) / 100,
      ok: true,
    };
    console.log(JSON.stringify(entry));
    return res;
  } catch (err) {
    const errorType = err instanceof Error ? err.name : "UnknownError";
    const entry: SpanLog = {
      ts: new Date().toISOString(),
      level: "error",
      event: "mcp.span",
      requestId: tenant.requestId,
      orgId: tenant.orgId,
      span,
      durationMs: Math.round((performance.now() - start) * 100) / 100,
      ok: false,
      errorType,
    };
    console.error(JSON.stringify(entry));
    throw err;
  }
}

