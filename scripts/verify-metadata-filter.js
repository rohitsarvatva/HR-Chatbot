import path from "path";
import dotenv from "dotenv";
import {
  detectQueryCategory,
  loadVectorStore,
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
  const records = loadVectorStore(true);
  assert(
    records.length === 18,
    `Expected 18 chunks in data/vector-store.json, got ${records.length}`
  );

  // 1. Validate schema on all 18 chunks: ONLY category, sectionTitle, docVersion (no allowedRoles)
  const byCategory = {};

  for (const record of records) {
    const meta = record.metadata;
    assert(
      meta &&
        typeof meta.category === "string" &&
        typeof meta.sectionTitle === "string" &&
        meta.docVersion === "v2.0" &&
        !("allowedRoles" in meta) &&
        !("audience" in meta),
      `Chunk ${record.id} has unexpected metadata shape: ${JSON.stringify(meta)}`
    );

    byCategory[meta.category] = (byCategory[meta.category] || 0) + 1;
  }

  console.log("=== 1. Indexed Vector Store Summary ===");
  console.log(`Total indexed chunks: ${records.length}`);
  console.log("Counts by category:", byCategory);
  console.log("Confirmed: zero `allowedRoles` fields present in data/vector-store.json.\n");

  // 2. Verify all 6 section categories with zero role restrictions
  const testCases = [
    {
      name: "navigation_attendance",
      query: "At what exact time does the system start marking employees as late?",
      expectedCategory: "navigation_attendance",
      expectFallback: false,
      check: (chunks) =>
        chunks[0]?.id === "chunk-2" &&
        /09:30:00\s+AM\s+IST/i.test(chunks[0]?.text || ""),
    },
    {
      name: "hr_admin",
      query: "How do I onboard a new employee?",
      expectedCategory: "hr_admin",
      expectFallback: false,
      check: (chunks) => chunks[0]?.id === "chunk-5",
    },
    {
      name: "site_dsr",
      query: "Which endpoint is triggered when a site blocker is critical?",
      expectedCategory: "site_dsr",
      expectFallback: false,
      check: (chunks) =>
        chunks[0]?.id === "chunk-12" &&
        chunks[0]?.text.includes("/api/webhooks/blocker"),
    },
    {
      name: "architecture_design (Safe Fallback Guard on 1-chunk pool)",
      query: "How are GFC drawings and CAD revisions managed?",
      expectedCategory: "architecture_design",
      expectFallback: true,
      check: (chunks) =>
        chunks.some((c) => c.id === "chunk-13") &&
        chunks.some((c) => c.id === "chunk-14"),
    },
    {
      name: "procurement_vendor",
      query: "How do I add a verified supplier and link vendor quotes?",
      expectedCategory: "procurement_vendor",
      expectFallback: false,
      check: (chunks) =>
        chunks.some((c) => c.id === "chunk-16") &&
        chunks.every((c) => c.metadata.category === "procurement_vendor"),
    },
    {
      name: "troubleshooting_faq",
      query: "Why does an error happen when something is not opening?",
      expectedCategory: "troubleshooting_faq",
      expectFallback: false,
      check: (chunks) =>
        chunks.length >= 2 &&
        chunks.every((c) => c.metadata.category === "troubleshooting_faq"),
    },
  ];

  for (const tc of testCases) {
    const detected = detectQueryCategory(tc.query);
    const { chunks, filterInfo } = await searchPolicyChunksWithMeta(tc.query);

    console.log(`=== Category Test: ${tc.name} ===`);
    console.log(`Query: "${tc.query}"`);
    console.log("Filter Info:", filterInfo);
    console.log(
      "Matched Chunks:",
      chunks.map((c) => ({
        id: c.id,
        score: c.score,
        category: c.metadata.category,
        sectionTitle: c.metadata.sectionTitle,
      }))
    );

    assert(
      detected === tc.expectedCategory,
      `[${tc.name}] Expected detectQueryCategory="${tc.expectedCategory}", got "${detected}"`
    );
    assert(
      filterInfo.usedFallback === tc.expectFallback,
      `[${tc.name}] Expected usedFallback=${tc.expectFallback}, got ${filterInfo.usedFallback}`
    );
    assert(
      tc.check(chunks),
      `[${tc.name}] Result check failed for chunks: ${chunks.map((c) => c.id).join(", ")}`
    );
    console.log(`PASS: ${tc.name}\n`);
  }

  // 3. Broad / Multi-section query -> category: null
  const broadQuery =
    "How do login shift timings and leave approval workflows work together?";
  const broadResult = await searchPolicyChunksWithMeta(broadQuery);
  console.log("=== Broad / Multi-Section Query (category = null) ===");
  console.log(`Query: "${broadQuery}"`);
  console.log("Filter Info:", broadResult.filterInfo);
  console.log(
    "Matched Chunks:",
    broadResult.chunks.map((c) => ({
      id: c.id,
      score: c.score,
      category: c.metadata.category,
    }))
  );
  assert(
    broadResult.filterInfo.detectedCategory === null &&
      broadResult.filterInfo.preFilteredCount === 18 &&
      broadResult.chunks.length > 0,
    "Expected broad multi-section query to search all 18 chunks with category=null."
  );
  console.log("PASS: Broad multi-section query searched all 18 chunks.\n");

  console.log("ALL CATEGORY-ONLY METADATA FILTER VERIFICATIONS PASSED!");
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
