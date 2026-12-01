import path from "path";
import dotenv from "dotenv";
import {
  getAbbreviationDictionary,
  normalizeUserQuery,
} from "../lib/query-normalizer.js";
import {
  classifyIntent,
  isIntentModelLoadedFromDisk,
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
    assert(
      first === v,
      `Expected "${k}" -> "${v}", got "${first}"`
    );
  }

  // Verify protected tokens stay intact
  assert(
    normalizeUserQuery("Press ctrl+k or visit /hr at 06:30 pm and @mention").normalizedQuery ===
      "press ctrl+k or visit /hr at 06:30 pm and @mention",
    "Protected tokens (ctrl+k, /hr, 06:30 pm, @mention) must not be altered."
  );
  console.log("PASS: Dictionary idempotency and protected-token checks passed.\n");

  // 1. Test 1: "how r u ?" -> "how are you" -> CHITCHAT (< 1ms, zero RAG)
  const q1 = "how r u ?";
  const t0 = performance.now();
  const n1 = normalizeUserQuery(q1);
  const c1 = classifyIntent(n1.normalizedQuery);
  const elapsedMs = (performance.now() - t0).toFixed(3);
  console.log("=== 1. Test 1 (CHITCHAT Fast-Path) ===");
  console.log(`Original   : "${n1.originalQuery}"`);
  console.log(`Normalized : "${n1.normalizedQuery}"`);
  console.log(`Intent     : ${c1.intent} (confidence=${c1.confidence.toFixed(4)}, ${elapsedMs}ms)`);
  assert(
    n1.normalizedQuery === "how are you",
    `Expected "how are you", got "${n1.normalizedQuery}"`
  );
  assert(
    c1.intent === "CHITCHAT",
    `Expected CHITCHAT, got ${c1.intent}`
  );
  console.log("PASS: Test 1 normalized to 'how are you' and hit CHITCHAT instantly.\n");

  // 2. Test 2: "chk my cl & sl bal" -> "check my casual leave & sick leave balance" -> DB_LOOKUP
  const q2 = "chk my cl & sl bal";
  const n2 = normalizeUserQuery(q2);
  const c2 = classifyIntent(n2.normalizedQuery);
  console.log("=== 2. Test 2 (DB_LOOKUP Shorthand) ===");
  console.log(`Original   : "${n2.originalQuery}"`);
  console.log(`Normalized : "${n2.normalizedQuery}"`);
  console.log(`Intent     : ${c2.intent} (confidence=${c2.confidence.toFixed(4)})`);
  assert(
    n2.normalizedQuery === "check my casual leave & sick leave balance",
    `Expected "check my casual leave & sick leave balance", got "${n2.normalizedQuery}"`
  );
  assert(
    c2.intent === "DB_LOOKUP",
    `Expected DB_LOOKUP, got ${c2.intent}`
  );
  console.log("PASS: Test 2 normalized and routed to DB_LOOKUP.\n");

  // 3. Test 3: "whr to upload dsr photos asap" -> site_dsr -> chunk-11
  const q3 = "whr to upload dsr photos asap";
  const n3 = normalizeUserQuery(q3);
  const c3 = classifyIntent(n3.normalizedQuery);
  const cat3 = detectQueryCategory(n3.normalizedQuery);
  const r3 = await searchPolicyChunksWithMeta(n3.normalizedQuery);
  console.log("=== 3. Test 3 (DSR Multi-Photo Upload -> site_dsr) ===");
  console.log(`Original   : "${n3.originalQuery}"`);
  console.log(`Normalized : "${n3.normalizedQuery}"`);
  console.log(`Intent     : ${c3.intent} (confidence=${c3.confidence.toFixed(4)})`);
  console.log(`Category   : ${cat3} | FilterInfo:`, r3.filterInfo);
  console.log(
    "Top Chunks :",
    r3.chunks.map((c) => ({
      id: c.id,
      score: c.score,
      category: c.metadata.category,
      sectionTitle: c.metadata.sectionTitle,
    }))
  );
  assert(
    n3.normalizedQuery ===
      "where to upload daily site report photos as soon as possible",
    `Unexpected normalization: "${n3.normalizedQuery}"`
  );
  assert(
    c3.intent === "POLICY_RAG",
    `Expected POLICY_RAG, got ${c3.intent}`
  );
  assert(
    cat3 === "site_dsr" && r3.filterInfo.detectedCategory === "site_dsr",
    `Expected category "site_dsr", got "${cat3}"`
  );
  assert(
    r3.chunks[0]?.id === "chunk-11",
    `Expected chunk-11 (Submitting a Multi-Photo DSR), got ${r3.chunks[0]?.id}`
  );
  console.log("PASS: Test 3 pre-filtered to site_dsr and retrieved chunk-11 (multi-photo DSR).\n");

  // 4. Test 4: "gfc rev rules" -> architecture_design -> chunk-13 (GFC Revisions) + chunk-14
  const q4 = "gfc rev rules";
  const n4 = normalizeUserQuery(q4);
  const c4 = classifyIntent(n4.normalizedQuery);
  const cat4 = detectQueryCategory(n4.normalizedQuery);
  const r4 = await searchPolicyChunksWithMeta(n4.normalizedQuery);
  console.log("=== 4. Test 4 (GFC Revision Rules -> architecture_design) ===");
  console.log(`Original   : "${n4.originalQuery}"`);
  console.log(`Normalized : "${n4.normalizedQuery}"`);
  console.log(`Intent     : ${c4.intent} (confidence=${c4.confidence.toFixed(4)})`);
  console.log(`Category   : ${cat4} | FilterInfo:`, r4.filterInfo);
  console.log(
    "Top Chunks :",
    r4.chunks.map((c) => ({
      id: c.id,
      score: c.score,
      category: c.metadata.category,
      sectionTitle: c.metadata.sectionTitle,
    }))
  );
  assert(
    n4.normalizedQuery === "good for construction revision rules",
    `Unexpected normalization: "${n4.normalizedQuery}"`
  );
  assert(
    c4.intent === "POLICY_RAG",
    `Expected POLICY_RAG, got ${c4.intent}`
  );
  assert(
    cat4 === "architecture_design" &&
      r4.filterInfo.detectedCategory === "architecture_design",
    `Expected category "architecture_design", got "${cat4}"`
  );
  assert(
    r4.chunks.some((c) => c.id === "chunk-13" && /GFC/i.test(c.text)),
    `Expected GFC revision chunk (chunk-13), got ${r4.chunks.map((c) => c.id).join(", ")}`
  );
  console.log("PASS: Test 4 pre-filtered to architecture_design and retrieved the GFC revision chunk.\n");

  // 5. Bonus mixed-greeting guardrail check
  const q5 = "hi, whr to upload dsr?";
  const n5 = normalizeUserQuery(q5);
  const c5 = classifyIntent(n5.normalizedQuery);
  console.log("=== 5. Bonus Guardrail (Mixed Greeting + Policy Shorthand) ===");
  console.log(`Original   : "${n5.originalQuery}" -> Normalized: "${n5.normalizedQuery}" -> Intent: ${c5.intent}`);
  assert(
    c5.intent === "POLICY_RAG",
    `Expected mixed greeting + policy shorthand to route to POLICY_RAG, got ${c5.intent}`
  );
  console.log("PASS: Mixed greeting + policy shorthand safely routed to POLICY_RAG.\n");

  console.log("ALL ABBREVIATION NORMALIZATION & PIPELINE VERIFICATIONS PASSED!");
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
