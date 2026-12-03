import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string;
  result?: {
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    resources?: Array<{ uri: string; name: string; mimeType?: string }>;
    contents?: Array<{ uri: string; text?: string }>;
    prompts?: Array<{ name: string }>;
    messages?: Array<{ role: string; content: { type: string; text: string } }>;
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

describe("step-03-resources-and-prompts MCP server", () => {
  it("lists and reads notes as note://{id} resources", async () => {
    const created = await mcpCall(1, "tools/call", {
      name: "create_note",
      arguments: {
        accountName: "Lahore Traders",
        category: "follow-up",
        content: "Send updated Q4 catalog on Monday.",
      },
    });
    const note = created.result?.structuredContent?.note as { id: string };
    expect(note.id).toBeTruthy();

    const listed = await mcpCall(2, "resources/list", {});
    const resources = listed.result?.resources ?? [];
    expect(resources.some((r) => r.uri === `note://${note.id}`)).toBe(true);

    const read = await mcpCall(3, "resources/read", {
      uri: `note://${note.id}`,
    });
    const text = read.result?.contents?.[0]?.text ?? "";
    expect(text).toContain("Lahore Traders");
    expect(text).toContain("Send updated Q4 catalog on Monday.");
  });

  it("exposes the summarize_notes prompt with optional tag argument", async () => {
    const prompts = await mcpCall(4, "prompts/list", {});
    expect(prompts.result?.prompts?.some((p) => p.name === "summarize_notes")).toBe(
      true,
    );

    const promptResult = await mcpCall(5, "prompts/get", {
      name: "summarize_notes",
      arguments: { tag: "pricing" },
    });
    const msgText = promptResult.result?.messages?.[0]?.content?.text ?? "";
    expect(msgText).toContain("pricing");
    expect(msgText).toContain("list_notes");
  });
});

