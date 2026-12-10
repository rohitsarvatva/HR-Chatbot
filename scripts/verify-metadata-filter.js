import path from "path";
import dotenv from "dotenv";
import {
  APPLICABLE_ENTITIES,
  DEFAULT_EFFECTIVE_DATE,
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
  const allRecords = loadVectorStore(true);
  const records = allRecords.filter(
    (record) => record?.metadata?.source !== "website"
  );
  const websiteRecords = allRecords.filter(
    (record) => record?.metadata?.source === "website"
  );

  assert(
    records.length >= 30,
    `Expected multi-policy HR vector store (>= 30 chunks), got ${records.length}`
  );

  // 1. Validate metadata schema & 768-dim embeddings on ALL HR chunks
  const byPolicy = {};
  const byCategory = {};

  for (const record of records) {
    const meta = record.metadata;
    assert(
      meta &&
        typeof meta.policy_name === "string" &&
        meta.policy_name.length > 0 &&
        typeof meta.version === "string" &&
        /^v\d+\.\d+$/.test(meta.version) &&
        meta.effective_date === DEFAULT_EFFECTIVE_DATE &&
        Array.isArray(meta.applicable_entities) &&
        meta.applicable_entities.length === 2 &&
        meta.applicable_entities[0] === APPLICABLE_ENTITIES[0] &&
        meta.applicable_entities[1] === APPLICABLE_ENTITIES[1] &&
        typeof meta.category === "string" &&
        typeof meta.sectionTitle === "string",
      `Chunk ${record.id} has unexpected metadata: ${JSON.stringify(meta)}`
    );
    assert(
      Array.isArray(record.embedding) && record.embedding.length === 768,
      `Chunk ${record.id} missing 768-dim embedding (got ${record.embedding?.length})`
    );

    byPolicy[meta.policy_name] = (byPolicy[meta.policy_name] || 0) + 1;
    byCategory[meta.category] = (byCategory[meta.category] || 0) + 1;
  }

  assert(
    Object.keys(byPolicy).length === 5,
    `Expected all 5 HR policies indexed, got ${Object.keys(byPolicy).length}: ${Object.keys(byPolicy).join(", ")}`
  );

  // Verify the 3 critical tables stayed intact in single chunks
  const monsoonTableChunk = records.find(
    (r) =>
      r.metadata.policy_name === "General HR Policies" &&
      /Non-monsoon/i.test(r.text) &&
      /10:01 AM to 10:30 AM/i.test(r.text) &&
      /After 10:30 AM/i.test(r.text)
  );
  assert(monsoonTableChunk, "Monsoon vs Non-Monsoon late-mark table must be intact in a single chunk!");

  const disciplinaryTableChunk = records.find(
    (r) =>
      r.metadata.policy_name === "Disciplinary Action Policy" &&
      /Capture the incident in detail/i.test(r.text) &&
      /3 Working days from the report/i.test(r.text) &&
      /maximum of 3 written warnings/i.test(r.text)
  );
  assert(disciplinaryTableChunk, "Disciplinary Procedure table must be intact in a single chunk!");

  const shccTableChunk = records.find(
    (r) =>
      r.metadata.policy_name === "Prevention of Discrimination & Sexual Harassment Policy" &&
      /Mrs\. Vrushali Kulkarni \(Chair\)/i.test(r.text) &&
      /Mrs\. Gauri Potekar/i.test(r.text) &&
      /Mrs\. Supriya Sawant/i.test(r.text) &&
      /Advocate/i.test(r.text) &&
      /Mr\. Sarang Alandkar/i.test(r.text)
  );
  assert(shccTableChunk, "Appendix A SHCC member table must be intact in a single chunk!");

  console.log("=== 1. Indexed Multi-Policy Vector Store Summary ===");
  console.log(`Total indexed chunks: ${records.length}`);
  console.log("Counts by policy:", byPolicy);
  console.log("Counts by category:", byCategory);
  console.log("Confirmed: All 3 key policy tables intact and all embeddings are 768-dim.\n");

  // 2. Verify retrieval across all 5 policy categories
  const testCases = [
    {
      name: "General HR Policies — Monsoon Late Marks",
      query: "What is the monsoon vs non-monsoon late mark rule and 4th late mark half-day?",
      expectedCategory: "general_hr",
      check: (chunks) =>
        chunks.some(
          (c) =>
            c.metadata.policy_name === "General HR Policies" &&
            /10:01 AM to 10:30 AM/i.test(c.text)
        ),
    },
    {
      name: "Late Sitting Policy — Allowances & Comp-Off",
      query: "What are the late sitting dinner allowance and travel allowance per km?",
      expectedCategory: "late_sitting",
      check: (chunks) =>
        chunks.some(
          (c) =>
            c.metadata.policy_name === "Late Sitting Policy" &&
            /200/.test(c.text) &&
            /300/.test(c.text)
        ),
    },
    {
      name: "Exit Policy — Resignation & Assets",
      query: "Who do I email my resignation to and what are the asset return rules?",
      expectedCategory: "exit_policy",
      check: (chunks) =>
        chunks.some(
          (c) =>
            c.metadata.policy_name === "Exit Policy" &&
            /hr\.gauri\.sarvatva@gmail\.com/i.test(c.text)
        ),
    },
    {
      name: "Disciplinary Action Policy — Phishing Cards",
      query: "What are the yellow card, orange card, and red card penalties for phishing?",
      expectedCategory: "disciplinary_action",
      check: (chunks) =>
        chunks.some(
          (c) =>
            c.metadata.policy_name === "Disciplinary Action Policy" &&
            /yellow card/i.test(c.text) &&
            /1000/i.test(c.text) &&
            /red card/i.test(c.text)
        ),
    },
    {
      name: "POSH Policy — SHCC Members & Appellant Committee",
      query: "Who are the members of the SHCC committee and who is the Chair?",
      expectedCategory: "posh_harassment",
      check: (chunks) =>
        chunks.some(
          (c) =>
            c.metadata.policy_name ===
              "Prevention of Discrimination & Sexual Harassment Policy" &&
            /Vrushali Kulkarni/i.test(c.text) &&
            /Sarang Alandkar/i.test(c.text)
        ),
    },
  ];

  for (const tc of testCases) {
    const detected = detectQueryCategory(tc.query);
    const { chunks, filterInfo } = await searchPolicyChunksWithMeta(tc.query);

    console.log(`=== Category Test: ${tc.name} ===`);
    console.log("Filter Info:", filterInfo);
    console.log(
      "Matched Chunks:",
      chunks.map((c) => ({
        id: c.id,
        score: c.score,
        policy: c.metadata.policy_name,
        section: c.metadata.sectionTitle,
      }))
    );

    assert(
      detected === tc.expectedCategory,
      `[${tc.name}] Expected detectQueryCategory="${tc.expectedCategory}", got "${detected}"`
    );
    assert(
      chunks.every((c) => c.metadata?.source !== "website"),
      `[${tc.name}] HR policy retrieval leaked a website chunk!`
    );
    assert(
      tc.check(chunks),
      `[${tc.name}] Expected policy facts not found in top chunks.`
    );
    console.log(`PASS: ${tc.name}\n`);
  }

  // 3. Validate isolated Website Chunks & Bidirectional Source Isolation (if ingested)
  if (websiteRecords.length > 0) {
    console.log(`=== 3. Website Chunks Schema & Isolation Audit (${websiteRecords.length} chunks) ===`);
    for (const w of websiteRecords) {
      assert(
        w.metadata?.source === "website" &&
          w.metadata?.category === "company_info" &&
          typeof w.metadata?.section === "string" &&
          typeof w.metadata?.url === "string" &&
          w.metadata.url.startsWith("https://archemist.co.in/#") &&
          typeof w.metadata?.ingested_at === "string",
        `Website chunk ${w.id} has invalid metadata: ${JSON.stringify(w.metadata)}`
      );
      assert(
        Array.isArray(w.embedding) && w.embedding.length === 768,
        `Website chunk ${w.id} missing 768-dim embedding`
      );
    }

    const webQuery = "Where is the ARCHEMIST Navi Mumbai headquarters office located?";
    const webRes = await searchPolicyChunksWithMeta(webQuery, {
      source: "website",
      topK: 3,
      minScore: 0.45,
    });
    assert(
      webRes.filterInfo.source === "website" && webRes.chunks.length > 0,
      `Expected website chunks for "${webQuery}", got ${webRes.chunks.length}`
    );
    assert(
      webRes.chunks.every((c) => c.metadata?.source === "website"),
      "Website search leaked an HR policy chunk!"
    );
    assert(
      webRes.chunks.some((c) => /Hilton Centre|CBD Belapur/i.test(c.text)),
      "Expected CBD Belapur / Hilton Centre office address in top website chunks."
    );
    console.log(
      `PASS: Website isolation verified (${webRes.chunks.length} website chunks matched, top=${webRes.chunks[0].id} score=${webRes.chunks[0].score}, 0 HR leakage).\n`
    );
  }

  console.log("ALL MULTI-POLICY METADATA & RETRIEVAL VERIFICATIONS PASSED!");
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
