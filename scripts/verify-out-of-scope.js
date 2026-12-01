import path from "path";
import dotenv from "dotenv";
import { normalizeUserQuery } from "../lib/query-normalizer.js";
import {
  classifyIntent,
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

function shouldFastDeflectOutOfScope(classification) {
  return (
    classification.intent === "OUT_OF_SCOPE" &&
    classification.confidenceMargin >= OUT_OF_SCOPE_MARGIN_THRESHOLD
  );
}

async function main() {
  console.log(
    `OUT_OF_SCOPE_MARGIN_THRESHOLD = ${OUT_OF_SCOPE_MARGIN_THRESHOLD}x\n`
  );

  // 1. High-margin off-topic query 1
  const q1 = "what is the weather in mumbai today";
  const n1 = normalizeUserQuery(q1).normalizedQuery;
  const c1 = classifyIntent(n1);
  const fast1 = shouldFastDeflectOutOfScope(c1);
  console.log("=== 1. Off-Topic Query 1 ===");
  console.log(`Query       : "${q1}"`);
  console.log("Classification:", c1);
  console.log(`Route       : ${fast1 ? "FAST_OUT_OF_SCOPE (0 embeddings, 0 LLM calls)" : "POLICY_RAG"}`);
  assert(
    c1.intent === "OUT_OF_SCOPE" &&
      c1.confidenceMargin >= OUT_OF_SCOPE_MARGIN_THRESHOLD &&
      fast1 === true &&
      typeof c1.allScores === "object" &&
      Object.keys(c1.allScores).length === 4,
    "Expected Query 1 to trigger FAST_OUT_OF_SCOPE with full score breakdown."
  );
  console.log("PASS: Query 1 triggered FAST_OUT_OF_SCOPE.\n");

  // 2. High-margin off-topic query 2
  const q2 = "write a python script to sort an array";
  const n2 = normalizeUserQuery(q2).normalizedQuery;
  const c2 = classifyIntent(n2);
  const fast2 = shouldFastDeflectOutOfScope(c2);
  console.log("=== 2. Off-Topic Query 2 ===");
  console.log(`Query       : "${q2}"`);
  console.log("Classification:", c2);
  console.log(`Route       : ${fast2 ? "FAST_OUT_OF_SCOPE (0 embeddings, 0 LLM calls)" : "POLICY_RAG"}`);
  assert(
    c2.intent === "OUT_OF_SCOPE" &&
      c2.confidenceMargin >= OUT_OF_SCOPE_MARGIN_THRESHOLD &&
      fast2 === true,
    "Expected Query 2 to trigger FAST_OUT_OF_SCOPE."
  );
  console.log("PASS: Query 2 triggered FAST_OUT_OF_SCOPE.\n");

  // 3. Valid Studio OS policy query -> POLICY_RAG -> hr_admin metadata-filtered search
  const q3 = "how do I upload legacy csv records";
  const n3 = normalizeUserQuery(q3).normalizedQuery;
  const c3 = classifyIntent(n3);
  const fast3 = shouldFastDeflectOutOfScope(c3);
  const cat3 = detectQueryCategory(n3);
  const rag3 = await searchPolicyChunksWithMeta(n3);
  console.log("=== 3. Valid Policy Query (hr_admin RAG) ===");
  console.log(`Query       : "${q3}" -> Normalized: "${n3}"`);
  console.log("Classification:", c3);
  console.log(`Route       : ${fast3 ? "FAST_OUT_OF_SCOPE" : "POLICY_RAG"}`);
  console.log(`Category    : ${cat3} | FilterInfo:`, rag3.filterInfo);
  console.log(
    "Top Chunks  :",
    rag3.chunks.map((c) => ({
      id: c.id,
      score: c.score,
      category: c.metadata.category,
      sectionTitle: c.metadata.sectionTitle,
    }))
  );
  assert(
    c3.intent === "POLICY_RAG" && fast3 === false,
    `Expected POLICY_RAG without fast-block, got ${c3.intent}`
  );
  assert(
    cat3 === "hr_admin" && rag3.chunks[0]?.id === "chunk-10",
    `Expected hr_admin pre-filter retrieving chunk-10, got cat=${cat3}, top=${rag3.chunks[0]?.id}`
  );
  console.log("PASS: Query 3 routed to POLICY_RAG -> hr_admin -> chunk-10.\n");

  // 4. Borderline / Ambiguous query with < 1.75x margin -> bypasses fast-block and falls through to RAG
  const q4 = "best laptop for cad work";
  const n4 = normalizeUserQuery(q4).normalizedQuery;
  const c4 = classifyIntent(n4);
  const fast4 = shouldFastDeflectOutOfScope(c4);
  const rag4 = await searchPolicyChunksWithMeta(n4);
  console.log("=== 4. Borderline Query (< 1.75x margin -> Falls Through to RAG) ===");
  console.log(`Query       : "${q4}" -> Normalized: "${n4}"`);
  console.log("Classification:", c4);
  console.log(`Route       : ${fast4 ? "FAST_OUT_OF_SCOPE" : "FALLTHROUGH_TO_POLICY_RAG"}`);
  console.log("RAG Filter  :", rag4.filterInfo);
  console.log(
    "RAG Matches :",
    rag4.chunks.map((c) => ({
      id: c.id,
      score: c.score,
      category: c.metadata.category,
    }))
  );
  assert(
    c4.intent === "OUT_OF_SCOPE" &&
      c4.confidenceMargin < OUT_OF_SCOPE_MARGIN_THRESHOLD &&
      fast4 === false,
    `Expected borderline OUT_OF_SCOPE with margin < ${OUT_OF_SCOPE_MARGIN_THRESHOLD}x to bypass fast-block, got intent=${c4.intent}, margin=${c4.confidenceMargin}`
  );
  console.log(
    "PASS: Borderline query (< 1.75x margin) safely bypassed FAST_OUT_OF_SCOPE and fell through to RAG.\n"
  );

  console.log("ALL FAST_OUT_OF_SCOPE GUARDRAIL VERIFICATIONS PASSED!");
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
