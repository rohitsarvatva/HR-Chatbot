import path from "path";
import dotenv from "dotenv";
import {
  getAbbreviationDictionary,
  normalizeUserQuery,
} from "../lib/query-normalizer.js";
import {
  classifyIntent,
  isIntentModelLoadedFromDisk,
  OUT_OF_SCOPE_CONFIDENCE_THRESHOLD,
  OUT_OF_SCOPE_MARGIN_THRESHOLD,
} from "../lib/intent-classifier.js";
import {
  detectQueryCategory,
  searchPolicyChunksWithMeta,
} from "../lib/rag-engine.js";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function main() {
  const dict = getAbbreviationDictionary();
  console.log("=== 0. Dictionary & Idempotency Check ===");
  console.log(
    `Loaded ${Object.keys(dict.multiWord).length} multi-word phrases + ${Object.keys(dict.singleWord).length} single-word abbreviations.`
  );
  console.log(
    `Intent model restored from disk: ${isIntentModelLoadedFromDisk()}`
  );

  // Verify idempotency across all dictionary entries
  for (const [k, v] of [
    ...Object.entries(dict.multiWord),
    ...Object.entries(dict.singleWord),
  ]) {
    const first = normalizeUserQuery(k).normalizedQuery;
    const second = normalizeUserQuery(first).normalizedQuery;
    assert(
      first === second,
      `Normalization not idempotent for key "${k}": "${first}" -> "${second}"`
    );
    assert(first === v, `Expected "${k}" -> "${v}", got "${first}"`);
  }

  // Verify all 9 policy-specific shortform groups explicitly
  const requiredExpansions = [
    ["shcc", "sexual harassment complaint committee"],
    ["posh", "prevention of sexual harassment"],
    ["comp off", "compensatory off"],
    ["compoff", "compensatory off"],
    ["comp-off", "compensatory off"],
    ["fnf", "full and final settlement"],
    ["f&f", "full and final settlement"],
    ["ppe", "personal protective equipment"],
    ["epc", "sarvatva epc and turnkey delivery"],
    ["lop", "loss of pay"],
    ["md", "managing director"],
    ["hrd", "human resources department"],
  ];

  for (const [shortform, expected] of requiredExpansions) {
    const actual = normalizeUserQuery(shortform).normalizedQuery;
    assert(
      actual === expected,
      `Expected "${shortform}" -> "${expected}", got "${actual}"`
    );
  }

  // Verify protected tokens stay intact
  assert(
    normalizeUserQuery("Press ctrl+k or visit /hr at 06:30 pm and @mention")
      .normalizedQuery === "press ctrl+k or visit /hr at 06:30 pm and @mention",
    "Protected tokens (ctrl+k, /hr, 06:30 pm, @mention) must not be altered."
  );
  console.log("PASS: All policy shortforms, idempotency, and protected-token checks passed.\n");

  // 1. CHITCHAT fast-path
  const q1 = "how r u ?";
  const n1 = normalizeUserQuery(q1);
  const c1 = classifyIntent(n1.normalizedQuery);
  assert(n1.normalizedQuery === "how are you", `Unexpected: ${n1.normalizedQuery}`);
  assert(c1.intent === "CHITCHAT", `Expected CHITCHAT, got ${c1.intent}`);
  console.log("PASS: Test 1 ('how r u ?') -> CHITCHAT.\n");

  // 2. DB_LOOKUP shorthand
  const q2 = "chk my cl & sl bal";
  const n2 = normalizeUserQuery(q2);
  const c2 = classifyIntent(n2.normalizedQuery);
  assert(
    n2.normalizedQuery === "check my casual leave & sick leave balance",
    `Unexpected: ${n2.normalizedQuery}`
  );
  assert(c2.intent === "DB_LOOKUP", `Expected DB_LOOKUP, got ${c2.intent}`);
  console.log("PASS: Test 2 ('chk my cl & sl bal') -> DB_LOOKUP.\n");

  // 3. SHCC / POSH shorthand -> posh_harassment
  const q3 = "who are the shcc members under posh?";
  const n3 = normalizeUserQuery(q3);
  const c3 = classifyIntent(n3.normalizedQuery);
  const cat3 = detectQueryCategory(n3.normalizedQuery);
  const r3 = await searchPolicyChunksWithMeta(n3.normalizedQuery);
  console.log("=== 3. SHCC / POSH Query ===");
  console.log(`Normalized : "${n3.normalizedQuery}"`);
  console.log(`Intent     : ${c3.intent} (conf=${c3.confidence.toFixed(4)}) | Category: ${cat3}`);
  assert(
    c3.intent === "POLICY_RAG" &&
      !(c3.intent === "OUT_OF_SCOPE" && c3.confidence >= OUT_OF_SCOPE_CONFIDENCE_THRESHOLD && c3.confidenceMargin >= OUT_OF_SCOPE_MARGIN_THRESHOLD),
    `Expected POLICY_RAG for SHCC query, got ${c3.intent}`
  );
  assert(cat3 === "posh_harassment", `Expected posh_harassment, got ${cat3}`);
  assert(
    r3.chunks.some((c) => /Vrushali Kulkarni/i.test(c.text)),
    "Expected Appendix A SHCC chunk with Mrs. Vrushali Kulkarni."
  );
  console.log("PASS: Test 3 retrieved Appendix A SHCC members.\n");

  // 4. Comp-off + F&F + PPE + MD + HRD + EPC shorthand routing
  const policyShorthands = [
    ["comp-off rules for extra hours", "late_sitting", /0\.5\s*day/i],
    ["fnf settlement and lop during notice period", "exit_policy", /full and final settlement/i],
    ["site ppe rules", "general_hr", /PPE/i],
    ["md approval for expense claims above 10000", "general_hr", /Managing Director/i],
    ["manager hrd disciplinary procedure", "disciplinary_action", /Manager - HRD/i],
  ];

  for (const [q, expectedCat, contentRegex] of policyShorthands) {
    const norm = normalizeUserQuery(q).normalizedQuery;
    const cls = classifyIntent(norm);
    const cat = detectQueryCategory(norm);
    const res = await searchPolicyChunksWithMeta(norm);
    console.log(`Query: "${q}" -> "${norm}" | intent=${cls.intent} | cat=${cat} | top=${res.chunks[0]?.metadata?.policy_name} (${res.chunks[0]?.score})`);
    assert(
      cls.intent === "POLICY_RAG",
      `Expected POLICY_RAG for "${q}", got ${cls.intent} (${JSON.stringify(cls.allScores)})`
    );
    assert(cat === expectedCat, `Expected category ${expectedCat} for "${q}", got ${cat}`);
    assert(
      res.chunks.some((c) => contentRegex.test(c.text)),
      `Expected chunk matching ${contentRegex} for "${q}"`
    );
  }

  // 5. Mixed greeting + policy shorthand
  const q5 = "hi, what are the posh shcc rules?";
  const n5 = normalizeUserQuery(q5);
  const c5 = classifyIntent(n5.normalizedQuery);
  assert(c5.intent === "POLICY_RAG", `Expected POLICY_RAG for mixed greeting, got ${c5.intent}`);
  console.log("\nPASS: Mixed greeting + policy shorthand routed safely to POLICY_RAG.");
  console.log("\nALL ABBREVIATION NORMALIZATION & MULTI-POLICY PIPELINE VERIFICATIONS PASSED!");
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
