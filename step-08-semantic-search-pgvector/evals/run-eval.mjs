import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const questions = JSON.parse(
  fs.readFileSync(path.join(__dirname, "retrieval.json"), "utf8"),
);

// Deterministic embedder matching src/embed.ts for offline CI evaluation
const DIMS = 1024;
function fnv1a(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function embed(text) {
  const vec = new Float64Array(DIMS);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s%]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  for (const tok of tokens) {
    vec[fnv1a(tok) % DIMS] += 2.0;
    if (tok.length >= 3) {
      for (let i = 0; i <= tok.length - 3; i++) {
        vec[fnv1a(tok.slice(i, i + 3), 374761393) % DIMS] += 0.6;
      }
    }
  }
  let norm = 0;
  for (let i = 0; i < DIMS; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < DIMS; i++) vec[i] /= norm;
  return vec;
}
function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < DIMS; i++) s += a[i] * b[i];
  return s;
}

const POLICIES = [
  {
    documentId: "discount-policy",
    lines: [
      "Standard orders receive 0% discount unless approved under volume tiers.",
      "New customers may receive up to 10% introductory discount on their first paid order; 15% requires VP Sales approval.",
      "Bulk orders over $2,000 qualify for an automatic 8% volume discount.",
      "Seasonal promotional discounts cannot be combined with bulk tier discounts.",
    ],
  },
  {
    documentId: "returns-policy",
    lines: [
      "Unopened dry goods and sealed beverages may be returned within 14 days of delivery with the original invoice.",
      "Opened perishable items (such as opened rice bags, cooking oil, or coffee) cannot be returned unless spoiled or damaged on arrival.",
      "Damaged-on-arrival claims require photo proof within 48 hours of delivery for a full credit note.",
      "Approved refunds are issued within 5 business days to the original payment method.",
    ],
  },
  {
    documentId: "credit-terms",
    lines: [
      "New distributor accounts start on Cash on Delivery (COD) or prepayment terms for their first three orders.",
      "Verified repeat customers with at least 3 paid orders qualify for Net 15 payment terms up to $5,000.",
      "Overdue invoices beyond 30 days incur a 1.5% monthly late fee and pause new credit shipments.",
    ],
  },
];

const THRESHOLD = 0.20;
const corpus = POLICIES.flatMap((doc) =>
  doc.lines.map((content, idx) => ({
    documentId: doc.documentId,
    lineNumber: idx + 1,
    content,
    vec: embed(content),
  })),
);

let answerableTotal = 0;
let foundInTop3 = 0;
let abstainTotal = 0;
let correctAbstains = 0;

for (const q of questions) {
  const qv = embed(q.query);
  const ranked = corpus
    .map((p) => ({ ...p, sim: cosine(qv, p.vec) }))
    .sort((a, b) => b.sim - a.sim);
  const top3 = ranked.slice(0, 3);
  const abstained = top3[0].sim < THRESHOLD;

  if (q.expected === "abstain") {
    abstainTotal++;
    if (abstained) correctAbstains++;
    else console.error("MISS abstain:", q.query, "topSim=", top3[0].sim.toFixed(3));
  } else {
    answerableTotal++;
    const hit =
      !abstained &&
      top3.some(
        (p) =>
          p.documentId === q.expected.documentId &&
          p.lineNumber === q.expected.lineNumber,
      );
    if (hit) foundInTop3++;
    else console.error("MISS answer:", q.query, "top1=", top3[0].documentId, top3[0].lineNumber, top3[0].sim.toFixed(3));
  }
}

console.log(`Found in top 3: ${foundInTop3}/${answerableTotal}`);
console.log(`Correct abstentions: ${correctAbstains}/${abstainTotal}`);

if (foundInTop3 < answerableTotal || correctAbstains < abstainTotal) {
  process.exit(1);
}
