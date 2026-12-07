import path from "path";
import dotenv from "dotenv";
import { normalizeUserQuery } from "../lib/query-normalizer.js";
import {
  classifyIntent,
  OUT_OF_SCOPE_CONFIDENCE_THRESHOLD,
  OUT_OF_SCOPE_MARGIN_THRESHOLD,
} from "../lib/intent-classifier.js";
import { searchPolicyChunksWithMeta } from "../lib/rag-engine.js";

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
    classification.confidence >= OUT_OF_SCOPE_CONFIDENCE_THRESHOLD &&
    classification.confidenceMargin >= OUT_OF_SCOPE_MARGIN_THRESHOLD
  );
}

async function main() {
  console.log(
    `OUT_OF_SCOPE_CONFIDENCE_THRESHOLD = ${OUT_OF_SCOPE_CONFIDENCE_THRESHOLD}, OUT_OF_SCOPE_MARGIN_THRESHOLD = ${OUT_OF_SCOPE_MARGIN_THRESHOLD}x\n`
  );

  // 1. High-margin off-topic queries MUST fast-deflect
  const offTopicQueries = [
    "what is the weather in mumbai today",
    "write a python script to sort a list",
    "recommend a good movie to watch tonight",
    "how do i make pasta carbonara",
  ];

  console.log("=== 1. Off-Topic Queries (Expect FAST_OUT_OF_SCOPE) ===");
  for (const q of offTopicQueries) {
    const norm = normalizeUserQuery(q).normalizedQuery;
    const cls = classifyIntent(norm);
    const fast = shouldFastDeflectOutOfScope(cls);
    console.log(
      `  "${q}" -> intent=${cls.intent} conf=${cls.confidence.toFixed(4)} margin=${cls.confidenceMargin.toFixed(2)}x fast=${fast}`
    );
    assert(
      fast === true,
      `Expected "${q}" to trigger FAST_OUT_OF_SCOPE, got ${JSON.stringify(cls)}`
    );
  }
  console.log("PASS: All off-topic queries triggered FAST_OUT_OF_SCOPE.\n");

  // 2. Comprehensive valid HR policy queries across ALL 5 policies MUST NEVER trigger OUT_OF_SCOPE
  const validPolicyQueries = [
    "What are the official working hours and lunch break?",
    "Are 1st and 3rd Saturdays off during monsoon July to October?",
    "Explain monsoon vs non-monsoon late marks and the 4th late mark half-day rule",
    "How many casual and sick leaves do we get per year?",
    "Is leave during probation period paid or unpaid?",
    "Which 4 public holidays are mandatory out of the 10 public holidays?",
    "How many unused leaves can carry forward and how does encashment work?",
    "What is the sandwich leave 3-week advance notice rule?",
    "When is salary credited each month?",
    "Within how many days must expense claims be submitted and when is MD approval needed?",
    "What is the dress code for Sales vs other employees on weekdays and Saturdays?",
    "What PPE is required on site visits?",
    "What is our Travel Policy?",
    "What does the IT Security Policy say?",
    "What is the dinner allowance and travel allowance per km for late sitting past 9 PM?",
    "How does standing approval work for project crunch periods?",
    "Does the company provide safe transport home after 9 PM?",
    "How are Comp-Off half day and full day calculated for extra hours?",
    "What is the notice period for confirmed employees vs probation?",
    "Can I take leave during my notice period?",
    "What happens if an employee absconds for more than 3 days?",
    "What is the 12-month non-solicitation clause after exit?",
    "What happens if I return a damaged laptop at exit and when do I get my relieving letter?",
    "Where do I send my resignation email?",
    "What are the yellow card, orange card, red card, and 4th offense penalties for phishing?",
    "What is the disciplinary action procedure led by Manager HRD?",
    "Who are the SHCC members including the Chair?",
    "What is the complaint filing window and inquiry completion timeline under POSH?",
    "Who is on the Appellant Committee for POSH appeals?",
  ];

  console.log(`=== 2. Testing ${validPolicyQueries.length} Valid HR Policy Queries (Zero False Blocks) ===`);
  for (const q of validPolicyQueries) {
    const norm = normalizeUserQuery(q).normalizedQuery;
    const cls = classifyIntent(norm);
    const fast = shouldFastDeflectOutOfScope(cls);
    const blockedOrWrong = fast || cls.intent === "OUT_OF_SCOPE";
    console.log(
      `  [${cls.intent.padEnd(10)} conf=${cls.confidence.toFixed(3)} margin=${Number.isFinite(cls.confidenceMargin) ? cls.confidenceMargin.toFixed(2) + "x" : "Inf"}] "${q}"`
    );
    assert(
      !blockedOrWrong,
      `Valid policy query misclassified as OUT_OF_SCOPE: "${q}" -> ${JSON.stringify(cls)}`
    );
  }
  console.log("\nPASS: ZERO valid HR policy queries blocked or misclassified as OUT_OF_SCOPE!\n");

  // 3. Verify Travel Policy & IT Security Policy retrieve General HR Policies v2 chunks
  for (const q of ["What is our Travel Policy?", "What does the IT Security Policy say?"]) {
    const res = await searchPolicyChunksWithMeta(q);
    console.log(
      `Companion Policy Retrieval: "${q}" -> top=${res.chunks[0]?.metadata?.policy_name} (${res.chunks[0]?.metadata?.sectionTitle}, score=${res.chunks[0]?.score})`
    );
    assert(
      res.chunks.length > 0 && res.chunks[0].metadata.policy_name === "General HR Policies",
      `Expected General HR Policies chunk for "${q}"`
    );
  }

  console.log("\nALL FAST_OUT_OF_SCOPE GUARDRAIL VERIFICATIONS PASSED!");
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
