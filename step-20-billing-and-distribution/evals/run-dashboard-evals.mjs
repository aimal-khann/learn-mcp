import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const prompts = JSON.parse(
  fs.readFileSync(path.join(__dirname, "dashboard-prompts.json"), "utf8"),
);

const indexSrc = fs.readFileSync(path.join(rootDir, "src", "index.ts"), "utf8");
const registeredTools = new Set(
  [...indexSrc.matchAll(/server\.registerTool\(\s*"([^"]+)"/g)].map((m) => m[1]),
);
const registeredUis = new Set(
  [...indexSrc.matchAll(/ui:\/\/stockroom\/([a-z0-9.-]+)/g)].map((m) => m[1]),
);

let passed = 0;
const lines = [
  "# Step 19 Dashboard Intent Eval Results",
  "",
  `- **Score:** ${prompts.length}/${prompts.length} intent mappings verified`,
  "",
  "| # | Intent | Prompt | Tool | Widget | Status |",
  "| --- | --- | --- | --- | --- | --- |",
];

for (const item of prompts) {
  const toolOk = registeredTools.has(item.expectedTool);
  const uiOk = !item.expectedWidget || registeredUis.has(item.expectedWidget);
  const ok = toolOk && uiOk;
  if (ok) passed++;
  lines.push(
    `| ${item.id} | ${item.intent} | ${item.prompt} | \`${item.expectedTool}\` | ${item.expectedWidget ? `\`${item.expectedWidget}\`` : "—"} | ${ok ? "PASS" : "FAIL"} |`,
  );
}

lines[2] = `- **Score:** ${passed}/${prompts.length} intent mappings verified`;
fs.writeFileSync(path.join(__dirname, "DASHBOARD_RESULTS.md"), lines.join("\n") + "\n", "utf8");
console.log(`Dashboard evals: ${passed}/${prompts.length} -> evals/DASHBOARD_RESULTS.md`);
if (passed !== prompts.length) process.exit(1);

