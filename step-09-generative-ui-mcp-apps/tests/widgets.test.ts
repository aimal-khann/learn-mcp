import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_init.sql?raw";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

async function callMcp(
  token: string,
  id: number,
  method: string,
  params?: Record<string, unknown>,
): Promise<{ status: number; body: JsonRpcResponse }> {
  const res = await SELF.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });

  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    return { status: res.status, body: (await res.json()) as JsonRpcResponse };
  }
  const text = await res.text();
  const dataLine = text.split(/\r?\n/).find((l) => l.startsWith("data: "));
  if (!dataLine) throw new Error(`Missing SSE data line: ${text}`);
  return {
    status: res.status,
    body: JSON.parse(dataLine.slice("data: ".length)) as JsonRpcResponse,
  };
}

describe("step-09-generative-ui-mcp-apps", () => {
  const token = "tok-ui-test";

  beforeAll(async () => {
    const statements = migrationSql
      .split(/;\s*\n/)
      .map((s: string) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await env.AUTH_DB.prepare(stmt).run();
    }

    const now = Date.now();
    const future = now + 3600_000;
    await env.AUTH_DB.batch([
      env.AUTH_DB.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind("u_ui", "UI Tester", "ui@stockroom.pk", 1, now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind("org_ui", "UI Demo Co", "ui-demo-co", now),
      env.AUTH_DB.prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("mem_ui", "org_ui", "u_ui", "admin", now),
      env.AUTH_DB.prepare(
        `INSERT INTO oauthClient (id, clientId, name, redirectUris, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind("oc_ui", "client_ui", "UI Client", "[]", now, now),
      env.AUTH_DB.prepare(
        `INSERT INTO oauthAccessToken (id, token, clientId, userId, scopes, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind("oat_ui", token, "client_ui", "u_ui", "openid", now, future),
    ]);
  });

  it("registers all three ui:// resources and links tools with _meta.ui.resourceUri", async () => {
    const resourcesRes = await callMcp(token, 1, "resources/list");
    expect(resourcesRes.status).toBe(200);
    const resources = (resourcesRes.body.result?.resources ?? []) as Array<{
      uri: string;
      mimeType: string;
    }>;
    const uris = resources.map((r) => r.uri);
    expect(uris).toContain("ui://stockroom/orders-table.html");
    expect(uris).toContain("ui://stockroom/sales-chart.html");
    expect(uris).toContain("ui://stockroom/order-form.html");
    for (const r of resources) {
      expect(r.mimeType).toBe("text/html;profile=mcp-app");
    }

    const readRes = await callMcp(token, 2, "resources/read", {
      uri: "ui://stockroom/orders-table.html",
    });
    const contents = (readRes.body.result?.contents ?? []) as Array<{
      mimeType: string;
      text: string;
    }>;
    expect(contents[0]?.mimeType).toBe("text/html;profile=mcp-app");
    expect(contents[0]?.text).toContain("<!doctype html>");

    const toolsRes = await callMcp(token, 3, "tools/list");
    const tools = (toolsRes.body.result?.tools ?? []) as Array<{
      name: string;
      _meta?: { ui?: { resourceUri?: string } };
    }>;
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get("list_orders")?._meta?.ui?.resourceUri).toBe(
      "ui://stockroom/orders-table.html",
    );
    expect(byName.get("get_sales_summary")?._meta?.ui?.resourceUri).toBe(
      "ui://stockroom/sales-chart.html",
    );
    expect(byName.get("open_order_form")?._meta?.ui?.resourceUri).toBe(
      "ui://stockroom/order-form.html",
    );
  });
});

