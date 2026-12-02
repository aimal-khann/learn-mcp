import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string;
  result?: {
    content?: Array<{ type: string; text?: string }>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

async function parseMcpResponse(res: Response): Promise<JsonRpcResponse> {
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return (await res.json()) as JsonRpcResponse;
  }
  const text = await res.text();
  const dataLine = text
    .split(/\r?\n/)
    .find((line) => line.startsWith("data: "));
  if (!dataLine) {
    throw new Error(`No data line in SSE response: ${text}`);
  }
  return JSON.parse(dataLine.slice("data: ".length)) as JsonRpcResponse;
}

async function callTool(id: number, name: string, args: Record<string, unknown>) {
  const res = await SELF.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name,
        arguments: args,
      },
    }),
  });
  return res;
}

describe("step-01-hello-world stateless MCP server", () => {
  it("handles 20 concurrent greet calls without leaking state between requests", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `User-${i + 1}`);

    const responses = await Promise.all(
      names.map(async (name, index) => {
        const res = await callTool(index + 1, "greet", { name });
        expect(res.status).toBe(200);
        const data = await parseMcpResponse(res);
        return { name, data };
      }),
    );

    for (const { name, data } of responses) {
      expect(data.error).toBeUndefined();
      const text = data.result?.content?.[0]?.text ?? "";
      expect(text).toContain(`Hello, ${name}!`);
    }
  });

  it("returns current time for a valid timezone and a recoverable error for an invalid one", async () => {
    const validRes = await callTool(101, "get_time", { timezone: "Asia/Karachi" });
    expect(validRes.status).toBe(200);
    const validData = await parseMcpResponse(validRes);
    expect(validData.result?.isError).not.toBe(true);
    expect(validData.result?.content?.[0]?.text).toContain("Asia/Karachi");

    const invalidRes = await callTool(102, "get_time", { timezone: "Not/A_Zone" });
    expect(invalidRes.status).toBe(200);
    const invalidData = await parseMcpResponse(invalidRes);
    expect(invalidData.result?.isError).toBe(true);
    expect(invalidData.result?.content?.[0]?.text).toContain("Invalid IANA timezone");
  });
});

