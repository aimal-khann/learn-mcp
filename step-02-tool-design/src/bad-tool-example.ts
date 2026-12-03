import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

/**
 * Deliberately BADLY designed MCP tool for Step 02 comparison.
 * Do NOT register this in production.
 *
 * Problems:
 * 1. Vague name ("do_note") gives no hint whether it reads, writes, or deletes.
 * 2. No description: the model has to guess when to call it.
 * 3. Loose schema: accepts arbitrary untyped strings with no enum, limits, or descriptions.
 * 4. No annotations: host cannot tell if it's read-only or destructive.
 * 5. Throws opaque errors instead of returning recoverable guidance, and returns no structuredContent.
 */
export function registerBadNoteTool(server: McpServer, env: Env): void {
  server.registerTool(
    "do_note",
    {
      inputSchema: {
        action: z.string().optional(),
        data: z.string().optional(),
      },
    },
    async ({ action, data }) => {
      if (!action) {
        throw new Error("Bad request");
      }
      if (action === "get" && data) {
        const val = await env.NOTES.get(data);
        if (!val) throw new Error("Missing");
        return { content: [{ type: "text", text: val }] };
      }
      throw new Error("Unsupported");
    },
  );
}

