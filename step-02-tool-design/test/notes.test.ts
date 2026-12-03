import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string;
  result?: {
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    tools?: Array<{
      name: string;
      annotations?: {
        readOnlyHint?: boolean;
        destructiveHint?: boolean;
      };
    }>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

async function mcpCall(
  id: number,
  method: string,
  params?: Record<string, unknown>,
): Promise<JsonRpcResponse> {
  const res = await SELF.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params,
    }),
  });
  expect(res.status).toBe(200);

  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return (await res.json()) as JsonRpcResponse;
  }
  const text = await res.text();
  const dataLine = text.split(/\r?\n/).find((line) => line.startsWith("data: "));
  if (!dataLine) {
    throw new Error(`No data line in SSE response: ${text}`);
  }
  return JSON.parse(dataLine.slice("data: ".length)) as JsonRpcResponse;
}

describe("step-02-tool-design notes MCP server", () => {
  it("exposes all four notes tools with correct safety annotations", async () => {
    const listed = await mcpCall(1, "tools/list", {});
    const tools = listed.result?.tools ?? [];
    const byName = new Map(tools.map((t) => [t.name, t]));

    expect(byName.get("list_notes")?.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("get_note")?.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("create_note")?.annotations?.destructiveHint).toBe(false);
    expect(byName.get("delete_note")?.annotations?.destructiveHint).toBe(true);
  });

  it("creates, lists, gets, and deletes a note in Workers KV with structuredContent", async () => {
    const created = await mcpCall(2, "tools/call", {
      name: "create_note",
      arguments: {
        accountName: "Karachi Foods",
        category: "pricing",
        content: "Called Ali, wants updated wholesale price list on Friday.",
      },
    });
    expect(created.result?.isError).not.toBe(true);
    const createdNote = created.result?.structuredContent?.note as {
      id: string;
      accountName: string;
    };
    expect(createdNote.id).toBeTruthy();
    expect(createdNote.accountName).toBe("Karachi Foods");

    const listRes = await mcpCall(3, "tools/call", {
      name: "list_notes",
      arguments: { category: "pricing" },
    });
    expect(listRes.result?.structuredContent?.count).toBeGreaterThanOrEqual(1);

    const getRes = await mcpCall(4, "tools/call", {
      name: "get_note",
      arguments: { id: createdNote.id },
    });
    expect(getRes.result?.isError).not.toBe(true);
    expect(getRes.result?.content?.[0]?.text).toContain("Karachi Foods");

    const delRes = await mcpCall(5, "tools/call", {
      name: "delete_note",
      arguments: { id: createdNote.id },
    });
    expect(delRes.result?.structuredContent?.deleted).toBe(true);

    const missingRes = await mcpCall(6, "tools/call", {
      name: "get_note",
      arguments: { id: createdNote.id },
    });
    expect(missingRes.result?.isError).toBe(true);
    expect(missingRes.result?.content?.[0]?.text).toContain("list_notes");
  });
});

