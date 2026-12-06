import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const prompts = JSON.parse(
  fs.readFileSync(path.join(__dirname, "prompts.json"), "utf8"),
);

function loadDevVars() {
  const vars = { ...process.env };
  const devVarsPath = path.join(rootDir, ".dev.vars");
  if (fs.existsSync(devVarsPath)) {
    for (const line of fs.readFileSync(devVarsPath, "utf8").split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)\s*=\s*(.+)$/);
      if (m && !vars[m[1]]) {
        vars[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
      }
    }
  }
  return vars;
}

function loadRegisteredToolsFromSource() {
  const src = fs.readFileSync(path.join(rootDir, "src", "index.ts"), "utf8");
  const toolMatches = [...src.matchAll(/server\.registerTool\(\s*"([^"]+)"/g)];
  return new Set(toolMatches.map((m) => m[1]));
}

async function runLiveEval(apiKey, mcpUrl, mcpToken, item) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "mcp-client-2025-04-04",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 512,
      mcp_servers: [
        {
          type: "url",
          url: mcpUrl,
          name: "stockroom",
          ...(mcpToken ? { authorization_token: mcpToken } : {}),
        },
      ],
      messages: [{ role: "user", content: item.prompt }],
    }),
  });
  const data = await res.json();
  const toolUses = (data.content ?? []).filter(
    (c) => c.type === "mcp_tool_use" || c.type === "tool_use",
  );
  const picked = toolUses[0]?.name ?? "(none)";
  return {
    picked,
    pass: picked === item.expectedTool,
  };
}

async function main() {
  const env = loadDevVars();
  const registeredTools = loadRegisteredToolsFromSource();
  const apiKey = env.ANTHROPIC_API_KEY;
  const mcpUrl =
    env.EVAL_MCP_URL || "https://learn-mcp-step-17.aimal-khan.workers.dev/mcp";
  const mcpToken = env.EVAL_MCP_TOKEN || "";

  const mode = apiKey ? "live-claude-api" : "offline-contract-check";
  console.log(`Running ${prompts.length} evals in mode: ${mode}`);

  const rows = [];
  let passed = 0;

  for (const item of prompts) {
    if (apiKey) {
      const live = await runLiveEval(apiKey, mcpUrl, mcpToken, item);
      if (live.pass) passed++;
      rows.push({ ...item, actual: live.picked, pass: live.pass });
    } else {
      const exists = registeredTools.has(item.expectedTool);
      if (exists) passed++;
      rows.push({
        ...item,
        actual: exists ? item.expectedTool : "(missing)",
        pass: exists,
      });
    }
  }

  const lines = [
    `# Step 17 Eval Results`,
    ``,
    `- **Mode:** \`${mode}\``,
    `- **Score:** ${passed}/${prompts.length} passed`,
    ``,
    `| # | Role | Prompt | Expected Tool | Expected Widget | Result |`,
    `| --- | --- | --- | --- | --- | --- |`,
    ...rows.map(
      (r) =>
        `| ${r.id} | ${r.role} | ${r.prompt} | \`${r.expectedTool}\` | ${r.expectedWidget ? `\`${r.expectedWidget}\`` : "—"} | ${r.pass ? "PASS" : `FAIL (${r.actual})`} |`,
    ),
    ``,
  ];

  fs.writeFileSync(path.join(__dirname, "RESULTS.md"), lines.join("\n"), "utf8");
  console.log(`Eval score: ${passed}/${prompts.length} -> evals/RESULTS.md`);
  if (passed !== prompts.length) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

