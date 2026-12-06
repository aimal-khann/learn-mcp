import fs from "node:fs";
import path from "node:path";

const rootDir = path.resolve(import.meta.dirname, "..");
const promptsPath = path.join(import.meta.dirname, "prompts.json");
const indexSource = fs.readFileSync(path.join(rootDir, "src", "index.ts"), "utf8");
const securitySource = fs.readFileSync(path.join(rootDir, "src", "security.ts"), "utf8");

const prompts = JSON.parse(fs.readFileSync(promptsPath, "utf8"));

const registeredTools = new Set(
  [...indexSource.matchAll(/server\.registerTool\(\s*"([^"]+)"/g)].map((m) => m[1]),
);

const widgetUris = new Set(
  [...indexSource.matchAll(/ui:\/\/stockroom\/[a-z0-9-]+\.html/g)].map((m) => m[0]),
);

const scopedTools = new Set(
  [...securitySource.matchAll(/^\s*([a-z_]+):\s*"(read|write|admin):/gm)].map((m) => m[1]),
);

let passed = 0;
let failed = 0;

for (const item of prompts) {
  const issues = [];
  if (!registeredTools.has(item.expectedTool)) {
    issues.push(`missing tool ${item.expectedTool}`);
  }
  if (!scopedTools.has(item.expectedTool)) {
    issues.push(`missing scope mapping for ${item.expectedTool}`);
  }
  if (item.expectedWidget && !widgetUris.has(item.expectedWidget)) {
    issues.push(`missing widget ${item.expectedWidget}`);
  }

  if (issues.length === 0) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`[FAIL] ${item.id} (${item.category}): ${issues.join(", ")}`);
  }
}

console.log(
  JSON.stringify(
    {
      suite: "step-21-stockroom-inventory-evals",
      total: prompts.length,
      passed,
      failed,
      registeredTools: registeredTools.size,
      widgetUris: [...widgetUris],
    },
    null,
    2,
  ),
);

if (failed > 0) {
  process.exit(1);
}

