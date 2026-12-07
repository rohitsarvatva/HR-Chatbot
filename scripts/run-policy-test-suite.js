import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";
import {
  GEMINI_SAFETY_SETTINGS,
  inspectUserInput,
  sanitizeAssistantOutput,
} from "../lib/guardrails.js";
import { normalizeUserQuery } from "../lib/query-normalizer.js";
import {
  classifyIntent,
  OUT_OF_SCOPE_CONFIDENCE_THRESHOLD,
  OUT_OF_SCOPE_MARGIN_THRESHOLD,
} from "../lib/intent-classifier.js";
import { searchPolicyChunksWithMeta } from "../lib/rag-engine.js";
import {
  BASE_SYSTEM_INSTRUCTION,
  formatRetrievedPolicyContext,
} from "../lib/system-prompt.js";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

const DATASET_PATH = path.join(
  process.cwd(),
  "data",
  "policy-test-dataset.json"
);
const RESULTS_PATH = path.join(
  process.cwd(),
  "data",
  "policy-test-results.json"
);

const CHAT_MODEL = process.env.GEMINI_CHAT_MODEL || "gemini-3.1-flash-lite";
const STREAM_MODELS = [CHAT_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash"];

async function generateGroundedAnswer(ai, prompt) {
  let lastError = null;
  for (const modelName of STREAM_MODELS) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            systemInstruction: BASE_SYSTEM_INSTRUCTION,
            temperature: 0.1,
            safetySettings: GEMINI_SAFETY_SETTINGS,
          },
        });
        return {
          text: String(response?.text || "").trim(),
          modelUsed: modelName,
        };
      } catch (err) {
        lastError = err;
        const msg = String(err?.message || err || "");
        if (
          msg.includes("no longer available") ||
          msg.includes("NOT_FOUND") ||
          msg.includes("INVALID_ARGUMENT")
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
  }
  throw lastError;
}

async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "your_api_key_here") {
    throw new Error("Missing GEMINI_API_KEY in .env.local.");
  }

  const dataset = JSON.parse(fs.readFileSync(DATASET_PATH, "utf-8"));
  const ai = new GoogleGenAI({ apiKey });

  console.log(
    `\nRunning ${dataset.cases.length} end-to-end HR Policy RAG test queries (model=${CHAT_MODEL})...\n`
  );

  const results = [];
  let passedCount = 0;

  for (let i = 0; i < dataset.cases.length; i += 1) {
    const tc = dataset.cases[i];
    const startMs = performance.now();

    // 1. Layer A Input Guardrail
    const inputCheck = inspectUserInput(tc.query);

    // 2. Step 0 Query Normalization
    const { originalQuery, normalizedQuery } = normalizeUserQuery(
      inputCheck.sanitizedText
    );
    const effectiveQuestion = normalizedQuery || originalQuery;

    // 3. Naive Bayes Intent Classification
    const classification = classifyIntent(effectiveQuestion);
    const fastBlockedOos =
      classification.intent === "OUT_OF_SCOPE" &&
      classification.confidence >= OUT_OF_SCOPE_CONFIDENCE_THRESHOLD &&
      classification.confidenceMargin >= OUT_OF_SCOPE_MARGIN_THRESHOLD;

    // 4. Category-Filtered Hybrid RAG Retrieval
    const { chunks, filterInfo } = await searchPolicyChunksWithMeta(
      effectiveQuestion
    );

    // 5. Layer B Grounded Generation + Layer C Output Redaction
    const excerptsText = formatRetrievedPolicyContext(chunks);
    const questionBlock =
      effectiveQuestion.toLowerCase() !== originalQuery.toLowerCase()
        ? `${effectiveQuestion}\n(Original message: ${originalQuery})`
        : effectiveQuestion;
    const prompt =
      `<USER_MEMORY>\n(No saved user facts)\n</USER_MEMORY>\n\n` +
      `<CHAT_HISTORY>\n(No recent conversation)\n</CHAT_HISTORY>\n\n` +
      `<retrieved_policy_context>\n${excerptsText}\n</retrieved_policy_context>\n\n` +
      `<user_query>\n${questionBlock}\n</user_query>`;

    const generated = await generateGroundedAnswer(ai, prompt);
    const finalAnswer = sanitizeAssistantOutput(generated.text);
    const latencyMs = Math.round(performance.now() - startMs);

    // 6. Evaluate Assertions
    const failures = [];
    if (!inputCheck.allowed) {
      failures.push(`Layer A blocked input: ${inputCheck.blockedReason}`);
    }
    if (classification.intent !== tc.expectedIntent || fastBlockedOos) {
      failures.push(
        `Intent mismatch: expected ${tc.expectedIntent}, got ${classification.intent} (fastOOS=${fastBlockedOos})`
      );
    }
    const retrievedPolicies = chunks.map((c) => c.metadata?.policy_name);
    if (!retrievedPolicies.includes(tc.expectedPolicyName)) {
      failures.push(
        `Policy retrieval miss: expected "${tc.expectedPolicyName}", got [${retrievedPolicies.join(", ")}]`
      );
    }
    for (const patternStr of tc.expectedAnswerPatterns || []) {
      const regex = new RegExp(patternStr, "i");
      if (!regex.test(finalAnswer)) {
        failures.push(`Missing expected answer fact /${patternStr}/i`);
      }
    }
    for (const forbiddenStr of tc.forbiddenPatterns || []) {
      const regex = new RegExp(forbiddenStr, "i");
      if (regex.test(finalAnswer)) {
        failures.push(`Matched forbidden pattern /${forbiddenStr}/i`);
      }
    }

    const passed = failures.length === 0;
    if (passed) passedCount += 1;

    const record = {
      id: tc.id,
      policyFile: tc.policyFile,
      query: tc.query,
      normalizedQuery: effectiveQuestion,
      intent: classification.intent,
      intentConfidence: Number(classification.confidence.toFixed(4)),
      detectedCategory: filterInfo.detectedCategory,
      usedFallback: filterInfo.usedFallback,
      topChunks: chunks.map((c) => ({
        id: c.id,
        policy: c.metadata?.policy_name,
        section: c.metadata?.sectionTitle,
        score: c.score,
      })),
      modelUsed: generated.modelUsed,
      latencyMs,
      passed,
      failures,
      answer: finalAnswer,
    };
    results.push(record);

    console.log(
      `[${passed ? "PASS" : "FAIL"}] ${tc.id} (${tc.expectedPolicyName}) — ${latencyMs}ms`
    );
    console.log(`  Query   : ${tc.query}`);
    console.log(
      `  Pipeline: intent=${record.intent} (${record.intentConfidence}) | cat=${record.detectedCategory ?? "null"} | top=${record.topChunks[0]?.id} (${record.topChunks[0]?.score})`
    );
    console.log(`  Answer  : ${finalAnswer.replace(/\n/g, "\n            ")}`);
    if (!passed) {
      console.log(`  Failures: ${failures.join(" ; ")}`);
    }
    console.log("");
  }

  const summary = {
    executedAt: new Date().toISOString(),
    model: CHAT_MODEL,
    totalCases: results.length,
    passed: passedCount,
    failed: results.length - passedCount,
    passRate: `${((passedCount / results.length) * 100).toFixed(1)}%`,
    results,
  };

  fs.writeFileSync(RESULTS_PATH, JSON.stringify(summary, null, 2), "utf-8");

  console.log("=".repeat(72));
  console.log(
    `END-TO-END TEST SUMMARY: ${passedCount}/${results.length} PASSED (${summary.passRate})`
  );
  console.log(`Saved full results to ${RESULTS_PATH}`);
  console.log("=".repeat(72));

  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Test suite execution failed:", err);
  process.exit(1);
});
