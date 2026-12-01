import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import {
  loadVectorStore,
  searchPolicyChunksWithMeta,
} from "../lib/rag-engine.js";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

const INTENT_DATASET_PATH = path.join(
  process.cwd(),
  "data",
  "intent-dataset.json"
);

function pad(value, width) {
  const str = String(value ?? "");
  return str.length >= width ? str : str + " ".repeat(width - str.length);
}

function pct(count, total) {
  if (!total) return "0.0%";
  return `${((count / total) * 100).toFixed(1)}%`;
}

async function main() {
  // =========================================================================
  // 1. Index Metadata Audit
  // =========================================================================
  const records = loadVectorStore(true);
  if (records.length === 0) {
    throw new Error(
      "data/vector-store.json is empty or missing. Run `node scripts/build-index.js` first."
    );
  }

  const chunkMetaById = new Map();
  console.log("\n======================================================================");
  console.log("1. INDEX METADATA AUDIT (data/vector-store.json)");
  console.log("======================================================================");
  console.log(
    `${pad("ID", 10)} | ${pad("CATEGORY", 23)} | SECTION TITLE`
  );
  console.log("-".repeat(110));

  for (const record of records) {
    const category = record.metadata?.category || "unknown";
    const sectionTitle =
      record.metadata?.sectionTitle || record.section || "Unknown";
    chunkMetaById.set(record.id, { category, sectionTitle });
    console.log(
      `${pad(record.id, 10)} | ${pad(category, 23)} | ${sectionTitle}`
    );
  }
  console.log(`Total indexed chunks: ${records.length}\n`);

  // =========================================================================
  // 2. Automated 54-Query Benchmark (from data/intent-dataset.json)
  // =========================================================================
  if (!fs.existsSync(INTENT_DATASET_PATH)) {
    throw new Error(`Missing dataset at ${INTENT_DATASET_PATH}`);
  }

  const dataset = JSON.parse(fs.readFileSync(INTENT_DATASET_PATH, "utf-8"));
  const rawEntries = dataset?.rawPolicyRagByChunk;
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
    throw new Error(
      "data/intent-dataset.json does not contain a non-empty `rawPolicyRagByChunk` array."
    );
  }

  const styleKeys = ["shortQuery", "naturalQuestion", "specificRuleQuestion"];
  const queries = [];
  for (const entry of rawEntries) {
    for (const style of styleKeys) {
      const q = String(entry?.[style] || "").trim();
      if (!q) continue;
      queries.push({
        expectedChunkId: entry.chunkId,
        expectedCategory: chunkMetaById.get(entry.chunkId)?.category || "unknown",
        style,
        query: q,
      });
    }
  }

  console.log("======================================================================");
  console.log(
    `2. RUNNING AUTOMATED ${queries.length}-QUERY BENCHMARK (NO LLM GENERATION)`
  );
  console.log("======================================================================");

  let exactCategoryMatches = 0;
  let broadNullCategories = 0;
  let mismatchedCategories = 0;
  let recallAt3Hits = 0;
  let rank1Hits = 0;
  let reciprocalRankSum = 0;
  let fallbackCount = 0;

  const styleStats = {
    shortQuery: { total: 0, recall3: 0, rank1: 0, mrrSum: 0, fallbacks: 0 },
    naturalQuestion: { total: 0, recall3: 0, rank1: 0, mrrSum: 0, fallbacks: 0 },
    specificRuleQuestion: { total: 0, recall3: 0, rank1: 0, mrrSum: 0, fallbacks: 0 },
  };

  const failedQueries = [];
  const categoryMismatches = [];

  for (let i = 0; i < queries.length; i += 1) {
    const item = queries[i];
    const { chunks, filterInfo } = await searchPolicyChunksWithMeta(item.query);
    const top3 = chunks.slice(0, 3);
    const rankIndex = top3.findIndex((c) => c.id === item.expectedChunkId);
    const rank = rankIndex === -1 ? 0 : rankIndex + 1;
    const rr = rank > 0 ? 1 / rank : 0;

    // Category filter accuracy
    if (filterInfo.detectedCategory === item.expectedCategory) {
      exactCategoryMatches += 1;
    } else if (filterInfo.detectedCategory === null) {
      broadNullCategories += 1;
    } else {
      mismatchedCategories += 1;
      categoryMismatches.push({
        ...item,
        detectedCategory: filterInfo.detectedCategory,
        candidateCount: filterInfo.preFilteredCount,
        fallbackTriggered: filterInfo.usedFallback,
        rank,
      });
    }

    if (rank > 0) recallAt3Hits += 1;
    if (rank === 1) rank1Hits += 1;
    reciprocalRankSum += rr;
    if (filterInfo.usedFallback) fallbackCount += 1;

    const s = styleStats[item.style];
    s.total += 1;
    if (rank > 0) s.recall3 += 1;
    if (rank === 1) s.rank1 += 1;
    s.mrrSum += rr;
    if (filterInfo.usedFallback) s.fallbacks += 1;

    if (rank === 0) {
      failedQueries.push({
        index: i + 1,
        style: item.style,
        query: item.query,
        expectedChunkId: item.expectedChunkId,
        expectedCategory: item.expectedCategory,
        detectedCategory: filterInfo.detectedCategory,
        candidateCount: filterInfo.preFilteredCount,
        fallbackTriggered: filterInfo.usedFallback,
        actualTop3: top3.map(
          (c) => `${c.id}(${c.score}, ${c.metadata?.category || "?"})`
        ),
      });
    }
  }

  const total = queries.length;
  const mrr = total > 0 ? reciprocalRankSum / total : 0;
  const safeCategoryMatches = exactCategoryMatches + broadNullCategories;

  console.log("\n--- BENCHMARK SUMMARY ---");
  console.log(`Total Queries Evaluated       : ${total}`);
  console.log(
    `Category Accuracy (Exact)     : ${exactCategoryMatches}/${total} (${pct(exactCategoryMatches, total)})`
  );
  console.log(
    `Category Broad/Null (Safe)    : ${broadNullCategories}/${total} (${pct(broadNullCategories, total)})`
  );
  console.log(
    `Category Safe (Exact + Null)  : ${safeCategoryMatches}/${total} (${pct(safeCategoryMatches, total)})`
  );
  console.log(
    `Category Mismatches           : ${mismatchedCategories}/${total} (${pct(mismatchedCategories, total)})`
  );
  console.log(
    `Recall@3                      : ${recallAt3Hits}/${total} (${pct(recallAt3Hits, total)})`
  );
  console.log(
    `Rank #1 Hit Rate (Top-1)      : ${rank1Hits}/${total} (${pct(rank1Hits, total)})`
  );
  console.log(`MRR (Mean Reciprocal Rank)    : ${mrr.toFixed(4)}`);
  console.log(
    `Fallback Trigger Rate         : ${fallbackCount}/${total} (${pct(fallbackCount, total)})`
  );

  console.log("\n--- BREAKDOWN BY QUERY STYLE ---");
  console.log(
    `${pad("STYLE", 22)} | ${pad("RECALL@3", 14)} | ${pad("RANK #1", 14)} | ${pad("MRR", 8)} | FALLBACKS`
  );
  console.log("-".repeat(78));
  for (const style of styleKeys) {
    const s = styleStats[style];
    console.log(
      `${pad(style, 22)} | ${pad(`${s.recall3}/${s.total} (${pct(s.recall3, s.total)})`, 14)} | ${pad(`${s.rank1}/${s.total} (${pct(s.rank1, s.total)})`, 14)} | ${pad((s.mrrSum / (s.total || 1)).toFixed(4), 8)} | ${s.fallbacks}/${s.total}`
    );
  }

  // Failed Queries (Recall@3 misses ONLY)
  console.log("\n--- FAILED QUERIES (Recall@3 Misses) ---");
  if (failedQueries.length === 0) {
    console.log("None! 100% Recall@3 achieved across all queries.");
  } else {
    for (const f of failedQueries) {
      console.log(
        `  [#${f.index}] (${f.style}) "${f.query}"`
      );
      console.log(
        `       Expected: ${f.expectedChunkId} [${f.expectedCategory}] | Detected: ${f.detectedCategory ?? "null"} (candidates=${f.candidateCount}, fallback=${f.fallbackTriggered})`
      );
      console.log(
        `       Actual Top-3: ${f.actualTop3.length > 0 ? f.actualTop3.join(", ") : "(none above minScore)"}`
      );
    }
  }

  // Also summarize category mismatches that hurt or triggered fallback for easy keyword tuning
  if (categoryMismatches.length > 0) {
    console.log("\n--- CATEGORY MISMATCH NOTES (for keyword tuning) ---");
    for (const m of categoryMismatches) {
      console.log(
        `  - "${m.query}" | expected=${m.expectedCategory} (${m.expectedChunkId}) vs detected=${m.detectedCategory} | fallback=${m.fallbackTriggered} | rank=${m.rank || "MISS"}`
      );
    }
  }

  // =========================================================================
  // 3. Edge-Case Diagnostics
  // =========================================================================
  const edgeCases = [
    {
      label: "Edge Case 1 (Section 1 vs Section 6 FAQ overlap)",
      query: "Why did closing my browser tab log me out?",
    },
    {
      label: "Edge Case 2 (Broad / Ambiguous -> detectedCategory === null)",
      query: "How do approvals work in the studio OS?",
    },
    {
      label: "Edge Case 3 (procurement_vendor pre-filter)",
      query: "What happens if a vendor delays delivery?",
    },
  ];

  console.log("\n======================================================================");
  console.log("3. EDGE-CASE DIAGNOSTICS");
  console.log("======================================================================");

  for (const ec of edgeCases) {
    const { chunks, filterInfo } = await searchPolicyChunksWithMeta(ec.query);
    console.log(`\n${ec.label}`);
    console.log(`  Query             : "${ec.query}"`);
    console.log(
      `  detectedCategory  : ${filterInfo.detectedCategory ?? "null"} (effective=${filterInfo.effectiveCategory ?? "null"})`
    );
    console.log(
      `  candidateCount    : ${filterInfo.preFilteredCount}/${filterInfo.totalChunks}`
    );
    console.log(`  fallbackTriggered : ${filterInfo.usedFallback}`);
    console.log("  Top-3 Results     :");
    if (chunks.length === 0) {
      console.log("    (none above minScore)");
    } else {
      for (const c of chunks.slice(0, 3)) {
        console.log(
          `    - ${c.id} | score=${c.score} | category=${c.metadata?.category} | ${c.metadata?.sectionTitle}`
        );
      }
    }
  }
  console.log("");
}

main().catch((err) => {
  console.error("Benchmark script failed:", err);
  process.exit(1);
});
