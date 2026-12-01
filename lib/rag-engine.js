import fs from "fs";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import {
  computeStemmedKeywordBonus,
  extractStems,
} from "./nlp-matcher.js";
import { normalizeUserQuery } from "./query-normalizer.js";

export { normalizeUserQuery };

const VECTOR_STORE_DIR = path.join(process.cwd(), "data");
const VECTOR_STORE_PATH = path.join(process.cwd(), "data", "vector-store.json");

// Module-level memory caches (persisted across requests in the Node/Vercel serverless instance)
let cachedChunks = null;
const queryEmbeddingCache = new Map();

export const CATEGORY_KEYWORDS = {
  navigation_attendance: [
    "login",
    "clock-in",
    "clock in",
    "late",
    "09:30",
    "shift",
    "tab close",
    "logout",
    "refresh",
    "command palette",
    "ctrl+k",
    "cmd+k",
    "sidebar",
    "project switcher",
    "daily tasks",
  ],
  hr_admin: [
    "onboard",
    "offboard",
    "add employee",
    "delete employee",
    "dossier",
    "session log",
    "leave approval",
    "delegate",
    "designated approver",
    "pending_hr",
    "csv",
    "csv import",
    "comma separated values",
    "comma separated values import",
    "attendance calendar",
  ],
  site_dsr: [
    "dsr",
    "daily site report",
    "site photo",
    "blocker",
    "webhook",
    "lightbox",
    "priority level",
  ],
  architecture_design: [
    "gfc",
    "good for construction",
    "drawing",
    "cad",
    "computer aided design",
    "3d",
    "three dimensional",
    "revision",
    "@mention",
    "activity log",
  ],
  procurement_vendor: [
    "indent",
    "purchase order",
    "po",
    "vendor",
    "supplier",
    "rate",
    "quote",
  ],
  troubleshooting_faq: [
    "error",
    "why does",
    "cannot",
    "can't",
    "not opening",
    "fix",
    "troubleshoot",
  ],
};

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildKeywordRegex(keyword) {
  const trimmed = keyword.trim();

  // Special handling for @mention (leading non-word character)
  if (trimmed.startsWith("@")) {
    const rest = escapeRegex(trimmed.slice(1));
    return new RegExp(`(?:^|[\\s("'])@${rest}s?\\b`, "gi");
  }

  // Special handling for time literal 09:30 (matches 09:30, 09:30:00, 09:30:01)
  if (trimmed === "09:30") {
    return /\b09:30(?::\d{2})?\b/gi;
  }

  // Special handling for ctrl+k / cmd+k (optional whitespace around +)
  if (/^(?:ctrl|cmd)\+k$/i.test(trimmed)) {
    const prefix = trimmed.slice(0, trimmed.indexOf("+"));
    return new RegExp(`\\b${escapeRegex(prefix)}\\s*\\+\\s*k\\b`, "gi");
  }

  // Special handling for "tab close" (matches "tab close", "tab-close", "close my browser tab", "closing the tab")
  if (trimmed === "tab close") {
    return /\b(?:tab[\s-]+clos(?:e|ed|ing)|clos(?:e|ed|ing)\s+(?:my|the|a|your|active)?\s*(?:browser\s+)?tab)\b/gi;
  }

  const escaped = escapeRegex(trimmed).replace(/\s+/g, "\\s+");

  // Allow simple plural forms for multi-word noun phrases and single alphabetic words >= 4 chars
  if (trimmed.includes(" ") && /[a-z]$/i.test(trimmed)) {
    const lastWord = trimmed.split(/\s+/).pop() || "";
    if (lastWord.length >= 4 && !/^(does|close|opening|in)$/i.test(lastWord)) {
      if (lastWord.endsWith("s")) {
        return new RegExp(`\\b${escaped.slice(0, -1)}s?\\b`, "gi");
      }
      return new RegExp(`\\b${escaped}s?\\b`, "gi");
    }
    return new RegExp(`\\b${escaped}\\b`, "gi");
  }

  if (!trimmed.includes(" ") && /^[a-z]+$/i.test(trimmed) && trimmed.length >= 4) {
    if (trimmed.endsWith("y")) {
      const root = escapeRegex(trimmed.slice(0, -1));
      return new RegExp(`\\b(?:${root}y|${root}ies)\\b`, "gi");
    }
    if (trimmed.endsWith("s")) {
      return new RegExp(`\\b${escaped}(?:es)?\\b`, "gi");
    }
    return new RegExp(`\\b${escaped}s?\\b`, "gi");
  }

  return new RegExp(`\\b${escaped}\\b`, "gi");
}

const COMPILED_CATEGORY_PATTERNS = Object.fromEntries(
  Object.entries(CATEGORY_KEYWORDS).map(([category, keywords]) => [
    category,
    keywords.map((keyword) => {
      const isPlainSingleWord =
        !keyword.includes(" ") && /^[a-z]+$/i.test(keyword) && keyword.length >= 4;
      return {
        keyword,
        regex: buildKeywordRegex(keyword),
        stems: isPlainSingleWord ? extractStems(keyword) : [],
      };
    }),
  ])
);

/**
 * Deterministically maps a chunk's section heading (with keyword fallback) to one of the
 * 7 Archemist Studio OS v1 categories (zero LLM API calls):
 * navigation_attendance | hr_admin | site_dsr | architecture_design |
 * procurement_vendor | troubleshooting_faq | overview
 *
 * @param {string} text
 * @param {string} [sectionTitle=""]
 * @returns {string}
 */
export function detectChunkCategory(text, sectionTitle = "") {
  const title = String(sectionTitle || "").trim();

  // 1. Primary deterministic mapping from Section number / heading
  if (/^Section\s+1\b/i.test(title) || /Global System Navigation|Login\s*&\s*Attendance/i.test(title)) {
    return "navigation_attendance";
  }
  if (/^Section\s+2\b/i.test(title) || /Human Resources\s*\(HR\)|HR\s*&\s*Administration/i.test(title)) {
    return "hr_admin";
  }
  if (/^Section\s+3\b/i.test(title) || /Site Engineering|Daily Site Reports?/i.test(title)) {
    return "site_dsr";
  }
  if (/^Section\s+4\b/i.test(title) || /Architecture\s*&\s*Interior Design/i.test(title)) {
    return "architecture_design";
  }
  if (/^Section\s+5\b/i.test(title) || /Procurement\s*&\s*Vendor Management/i.test(title)) {
    return "procurement_vendor";
  }
  if (/^Section\s+6\b/i.test(title) || /Quick Troubleshooting|FAQ\s+for\s+Staff/i.test(title)) {
    return "troubleshooting_faq";
  }
  if (
    /^(?:ARCHEMIST STUDIO OS|Document Control|Table of Contents|Overview)/i.test(
      title
    )
  ) {
    return "overview";
  }

  // 2. Keyword fallback when a heading lacks explicit Section N numbering
  const body = String(text || "")
    .replace(/^\[Section:\s*[^\]]*\]\s*/i, "")
    .trim();
  const combined = `${title} ${body}`;

  let bestCategory = "overview";
  let bestScore = 0;

  for (const [category, patterns] of Object.entries(COMPILED_CATEGORY_PATTERNS)) {
    let score = 0;
    for (const { regex } of patterns) {
      const matches = combined.match(regex);
      if (matches) {
        score += Math.min(matches.length, 3);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCategory = category;
    }
  }

  return bestCategory;
}

/**
 * Extracts document version string (e.g. "v2.0") from PDF text, defaulting to "v2.0".
 *
 * @param {string} [documentText=""]
 * @returns {string}
 */
export function detectDocVersion(documentText = "") {
  const match = String(documentText || "").match(
    /\bVersion\s*:\s*v?(\d+(?:\.\d+)*)\b/i
  );
  if (match && match[1]) {
    return `v${match[1]}`;
  }
  return "v2.0";
}

/**
 * Builds the structured metadata object attached to every indexed chunk.
 *
 * @param {{ text: string, sectionTitle?: string, docVersion?: string }} params
 * @returns {{ category: string, sectionTitle: string, docVersion: string }}
 */
export function buildChunkMetadata({
  text,
  sectionTitle = "Overview & Document Control",
  docVersion = "v2.0",
}) {
  const cleanTitle =
    typeof sectionTitle === "string" && sectionTitle.trim()
      ? sectionTitle.trim()
      : "Overview & Document Control";

  return {
    category: detectChunkCategory(text, cleanTitle),
    sectionTitle: cleanTitle,
    docVersion:
      typeof docVersion === "string" && docVersion.trim()
        ? docVersion.trim()
        : "v2.0",
  };
}

/**
 * Ensures any loaded chunk record has a valid structured `metadata` object.
 */
function ensureChunkMetadata(record) {
  if (
    record?.metadata &&
    typeof record.metadata === "object" &&
    typeof record.metadata.category === "string"
  ) {
    return {
      category: record.metadata.category,
      sectionTitle:
        record.metadata.sectionTitle ||
        record.section ||
        "Overview & Document Control",
      docVersion:
        typeof record.metadata.docVersion === "string" &&
        record.metadata.docVersion.trim()
          ? record.metadata.docVersion.trim()
          : "v2.0",
    };
  }

  return buildChunkMetadata({
    text: record?.text || "",
    sectionTitle: record?.section || "Overview & Document Control",
    docVersion: "v2.0",
  });
}

/**
 * Detects whether a user query clearly targets a single Archemist Studio OS v1 section category
 * using fast stemmed/keyword matching. Returns `null` when the query is broad, ambiguous,
 * or spans multiple sections.
 *
 * @param {string} query
 * @returns {string | null}
 */
export function detectQueryCategory(query) {
  const { normalizedQuery } = normalizeUserQuery(String(query || ""));
  const rawQuery = (normalizedQuery || String(query || "")).trim();

  if (!rawQuery) {
    return null;
  }

  const queryStems = new Set(extractStems(rawQuery));
  const categoryScores = [];

  for (const [category, patterns] of Object.entries(COMPILED_CATEGORY_PATTERNS)) {
    let score = 0;

    for (const { regex, stems } of patterns) {
      const directMatches = rawQuery.match(regex);
      if (directMatches) {
        score += directMatches.length * 2;
        continue;
      }

      if (stems.length > 0 && stems.every((stem) => queryStems.has(stem))) {
        score += 1.5;
      }
    }

    if (score > 0) {
      categoryScores.push({ category, score });
    }
  }

  // Only pre-filter by category when the query clearly targets a single section
  if (categoryScores.length === 1) {
    return categoryScores[0].category;
  }

  return null;
}

/**
 * Precomputes and attaches unique Porter stems (`chunkStems`) to each chunk record in memory
 * so policy chunks are stemmed once on load rather than on every user query.
 */
function attachChunkStems(records) {
  return records.map((record) => ({
    ...record,
    chunkStems: Array.isArray(record.chunkStems)
      ? record.chunkStems
      : extractStems(record.text),
  }));
}

/**
 * Helper to initialize the GoogleGenAI client using GEMINI_API_KEY.
 */
function getGenAIClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "your_api_key_here") {
    throw new Error(
      "Missing or placeholder GEMINI_API_KEY in environment variables (.env.local)."
    );
  }
  return new GoogleGenAI({ apiKey });
}

/**
 * Retries an async operation with exponential backoff on transient 503 / 429 errors.
 */
async function withRetry(fn, maxAttempts = 4, baseDelayMs = 600) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = String(err?.message || err || "");
      const isTransient =
        msg.includes("503") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("high demand") ||
        msg.includes("429") ||
        msg.includes("RESOURCE_EXHAUSTED");

      if (!isTransient || attempt === maxAttempts) {
        break;
      }

      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

/**
 * Normalizes custom PDF font Private Use Area glyphs back to standard ASCII punctuation.
 */
export function normalizePdfGlyphs(rawText) {
  if (!rawText || typeof rawText !== "string") return "";
  return rawText
    .replace(/\uE081/g, "(")
    .replace(/\uE082/g, ")")
    .replace(/\uE092/g, ":")
    .replace(/\uE087/g, "@");
}

/**
 * Detects whether a line is a major section or subsection heading in the policy manual.
 */
function detectHeading(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 110) return null;

  if (/^Section\s+\d+\s*:/i.test(trimmed)) {
    return trimmed;
  }
  if (/^\d+\.\s+[A-Z][A-Za-z0-9\s,&/()-]{4,95}$/.test(trimmed)) {
    return trimmed;
  }
  if (
    /^(Document Control & System Overview|Table of Contents|ARCHEMIST STUDIO OS v1)$/i.test(
      trimmed
    )
  ) {
    return trimmed;
  }
  if (
    trimmed.length >= 5 &&
    trimmed.length <= 90 &&
    /[A-Z]{3,}/.test(trimmed) &&
    !/[a-z]/.test(trimmed) &&
    !/^[\W_]+$/.test(trimmed) &&
    !/^(PRESENT|LATE|ABSENT|APPROVED|PENDING|ONLINE NOW)\b/.test(trimmed)
  ) {
    return trimmed;
  }
  return null;
}

/**
 * Splits a long block into sentence-preserving segments of ~600-900 characters.
 */
function splitBySentences(text, targetSize = 750, maxSize = 900) {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxSize) return [cleaned];

  const sentences = cleaned
    .split(/(?<=[.?!])\s+|(?=[●○•]\s+)/g)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks = [];
  let current = "";

  for (const sentence of sentences) {
    if (!current) {
      current = sentence;
      continue;
    }

    if (current.length + 1 + sentence.length <= maxSize) {
      current += " " + sentence;
      if (current.length >= targetSize) {
        chunks.push(current.trim());
        current = "";
      }
    } else {
      chunks.push(current.trim());
      current = sentence;
    }
  }

  if (current.trim()) {
    if (
      chunks.length > 0 &&
      current.length < 180 &&
      chunks[chunks.length - 1].length + current.length <= maxSize + 120
    ) {
      chunks[chunks.length - 1] = `${chunks[chunks.length - 1]} ${current.trim()}`;
    } else {
      chunks.push(current.trim());
    }
  }

  return chunks;
}

/**
 * Section & paragraph-aware chunking:
 * Splits by policy section headings and paragraph blocks (\n\n),
 * keeps chunks around 600-900 characters without cutting sentences mid-way,
 * and prepends `[Section: <Heading>]` to each chunk.
 *
 * @param {string} text - Raw PDF text.
 * @param {number} [targetSize=750] - Target character length per chunk.
 * @param {number} [maxSize=900] - Soft maximum character length before splitting on sentence boundary.
 * @returns {string[]} Array of section-prefixed text chunks.
 */
export function chunkText(text, targetSize = 750, maxSize = 900) {
  if (!text || typeof text !== "string") {
    return [];
  }

  const lines = normalizePdfGlyphs(text)
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^--\s*\d+\s+of\s+\d+\s*--$/i.test(l) && l !== "None");

  if (lines.length === 0) {
    return [];
  }

  let currentMajorSection = "Overview & Document Control";
  let currentSubSection = "";
  const sections = [];
  let currentParagraphLines = [];

  function getActiveHeading() {
    if (currentSubSection && currentSubSection !== currentMajorSection) {
      return `${currentMajorSection} — ${currentSubSection}`;
    }
    return currentMajorSection;
  }

  function flushParagraph() {
    if (currentParagraphLines.length === 0) return;
    const paragraphText = currentParagraphLines.join(" ").replace(/\s+/g, " ").trim();
    currentParagraphLines = [];
    if (!paragraphText) return;

    sections.push({
      heading: getActiveHeading(),
      text: paragraphText,
    });
  }

  for (const line of lines) {
    const heading = detectHeading(line);
    if (heading) {
      flushParagraph();
      if (/^Section\s+\d+\s*:/i.test(heading)) {
        currentMajorSection = heading;
        currentSubSection = "";
      } else if (/^\d+\.\s+/.test(heading)) {
        currentSubSection = heading;
      } else {
        currentMajorSection = heading;
        currentSubSection = "";
      }
      continue;
    }

    if (/^[●•]\s+/.test(line) && currentParagraphLines.join(" ").length >= 350) {
      flushParagraph();
    }

    currentParagraphLines.push(line);
  }
  flushParagraph();

  const finalChunks = [];
  let accumulatorHeading = null;
  let accumulatorText = "";

  function flushAccumulator() {
    if (!accumulatorText.trim()) return;
    const prefix = `[Section: ${accumulatorHeading}] `;
    const bodyBudget = Math.max(450, maxSize - prefix.length);
    const targetBudget = Math.max(380, targetSize - prefix.length);

    const pieces = splitBySentences(accumulatorText, targetBudget, bodyBudget);
    for (const piece of pieces) {
      finalChunks.push(`${prefix}${piece}`);
    }
    accumulatorText = "";
    accumulatorHeading = null;
  }

  for (const sec of sections) {
    const prefixLen = `[Section: ${sec.heading}] `.length;
    if (!accumulatorHeading) {
      accumulatorHeading = sec.heading;
      accumulatorText = sec.text;
      continue;
    }

    const sameHeading = accumulatorHeading === sec.heading;
    const combinedLen = prefixLen + accumulatorText.length + 1 + sec.text.length;

    if (sameHeading && combinedLen <= maxSize) {
      accumulatorText += " " + sec.text;
    } else if (
      accumulatorText.length + prefixLen < 420 &&
      combinedLen <= maxSize
    ) {
      accumulatorText += ` [${sec.heading}] ${sec.text}`;
    } else {
      flushAccumulator();
      accumulatorHeading = sec.heading;
      accumulatorText = sec.text;
    }
  }
  flushAccumulator();

  return finalChunks;
}

/**
 * Expand short user queries (< 4 words) before embedding so retrieval has richer domain context.
 */
export function expandShortQuery(question) {
  const trimmed = (question || "").trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length > 0 && words.length < 4) {
    return `Archemist HR policy rules regarding: ${trimmed}`;
  }
  return trimmed;
}

/**
 * Calls the Gemini API (gemini-embedding-001) to generate a 768-dimension embedding vector.
 * Uses taskType: "RETRIEVAL_DOCUMENT" for ingestion and "RETRIEVAL_QUERY" for user search.
 * Caches query embeddings in memory for instant repeat/Quick-Ask lookups.
 *
 * @param {string} text - Text to embed.
 * @param {"RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY"} [taskType="RETRIEVAL_DOCUMENT"]
 * @returns {Promise<number[]>} 768-dimension vector.
 */
export async function getEmbedding(text, taskType = "RETRIEVAL_DOCUMENT") {
  if (!text || typeof text !== "string" || !text.trim()) {
    throw new Error("getEmbedding requires a non-empty text string.");
  }

  const normalized = text.trim();
  const cacheKey = `${taskType}:${normalized.toLowerCase()}`;

  if (taskType === "RETRIEVAL_QUERY" && queryEmbeddingCache.has(cacheKey)) {
    return queryEmbeddingCache.get(cacheKey);
  }

  const ai = getGenAIClient();
  const response = await withRetry(() =>
    ai.models.embedContent({
      model: "gemini-embedding-001",
      contents: normalized,
      config: {
        taskType,
        outputDimensionality: 768,
      },
    })
  );

  const values =
    response?.embeddings?.[0]?.values ?? response?.embedding?.values;

  if (!Array.isArray(values) || values.length === 0) {
    throw new Error("Failed to obtain embedding vector from Gemini API.");
  }

  if (taskType === "RETRIEVAL_QUERY") {
    queryEmbeddingCache.set(cacheKey, values);
  }

  return values;
}

/**
 * Saves indexed chunk records and their embeddings to data/vector-store.json
 * (used locally by scripts/build-index.js).
 *
 * @param {Array<Object>} records - Array of vector store records to persist.
 */
export function saveVectorStore(records) {
  if (!Array.isArray(records)) {
    throw new Error("saveVectorStore expects an array of records.");
  }

  if (!fs.existsSync(VECTOR_STORE_DIR)) {
    fs.mkdirSync(VECTOR_STORE_DIR, { recursive: true });
  }

  fs.writeFileSync(
    VECTOR_STORE_PATH,
    JSON.stringify(records, null, 2),
    "utf-8"
  );

  cachedChunks = attachChunkStems(records);
}

/**
 * Reads the pre-built data/vector-store.json from disk once per server lifecycle,
 * precomputes `chunkStems` in memory, and caches the enriched records in `cachedChunks`.
 *
 * @param {boolean} [forceReload=false] - Force reading from disk even if cached in memory.
 * @returns {Array<Object>} Array of stored records with cached `chunkStems` (or empty array if none exist).
 */
export function loadVectorStore(forceReload = false) {
  if (!forceReload && Array.isArray(cachedChunks) && cachedChunks.length > 0) {
    return cachedChunks;
  }

  if (!fs.existsSync(VECTOR_STORE_PATH)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(VECTOR_STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      cachedChunks = attachChunkStems(parsed);
      return cachedChunks;
    }
    return [];
  } catch (error) {
    console.error("Error reading vector store:", error);
    return [];
  }
}

/**
 * Computes cosine similarity between two equal-length numeric vectors.
 *
 * @param {number[]} vecA
 * @param {number[]} vecB
 * @returns {number} Similarity score in [-1, 1].
 */
export function cosineSimilarity(vecA, vecB) {
  if (
    !Array.isArray(vecA) ||
    !Array.isArray(vecB) ||
    vecA.length === 0 ||
    vecA.length !== vecB.length
  ) {
    return 0;
  }

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i++) {
    const a = vecA[i];
    const b = vecB[i];
    dotProduct += a * b;
    normA += a * a;
    normB += b * b;
  }

  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  if (denominator === 0) {
    return 0;
  }

  return dotProduct / denominator;
}

/**
 * Internal helper to score a pre-filtered chunk pool with 768-dim cosine similarity
 * and Porter-stemmed + Jaro-Winkler fuzzy keyword bonus.
 */
function scoreChunkPool(pool, queryEmbedding, queryStems, topK, minScore) {
  return pool
    .map((record) => {
      const metadata = ensureChunkMetadata(record);
      const cosineScore = cosineSimilarity(queryEmbedding, record.embedding);
      const chunkStems = Array.isArray(record.chunkStems)
        ? record.chunkStems
        : extractStems(record.text);
      const keywordBonus =
        queryStems.length === 0
          ? 0
          : computeStemmedKeywordBonus(queryStems, chunkStems);
      const hybridScore = Math.min(0.99, Math.max(0, cosineScore + keywordBonus));
      const normalizedScore = Number(hybridScore.toFixed(4));
      const matchPercent = Number((normalizedScore * 100).toFixed(1));

      return {
        id: record.id,
        chunkIndex: record.chunkIndex,
        section: metadata.sectionTitle,
        metadata,
        text: record.text,
        cosineScore: Number(cosineScore.toFixed(4)),
        keywordBonus,
        score: normalizedScore,
        matchPercent,
      };
    })
    .filter((item) => item.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/**
 * Category-Filtered Hybrid Search returning both matched chunks and filter diagnostics.
 *
 * Step A — Pre-Filter Candidates:
 *   - Category match (only when detectedCategory !== null): chunk.metadata.category === detectedCategory
 * Step B — Hybrid Scoring on Filtered Pool:
 *   - 768-dim cosine similarity (gemini-embedding-001) + stemmed/fuzzy keyword bonus ONLY on filtered chunks
 * Step C — Safe Fallback Guard:
 *   - If detectedCategory !== null AND (filteredResults.length < 2 OR topScore < minScore),
 *     automatically re-runs retrieval across all chunks (category = null).
 *
 * @param {string} query
 * @param {{ topK?: number, minScore?: number } | number} [options={}]
 * @param {number} [legacyMinScore]
 * @returns {Promise<{ chunks: Array<Object>, filterInfo: Object }>}
 */
export async function searchPolicyChunksWithMeta(
  query,
  options = {},
  legacyMinScore
) {
  let topK = 3;
  let minScore = 0.55;

  if (typeof options === "number") {
    topK = options;
    if (typeof legacyMinScore === "number") {
      minScore = legacyMinScore;
    }
  } else if (options && typeof options === "object") {
    if (typeof options.topK === "number") topK = options.topK;
    if (typeof options.minScore === "number") minScore = options.minScore;
  }

  const { originalQuery, normalizedQuery } = normalizeUserQuery(query);
  const effectiveQuery = normalizedQuery || originalQuery.trim();
  const detectedCategory = detectQueryCategory(effectiveQuery);

  if (!effectiveQuery) {
    return {
      chunks: [],
      filterInfo: {
        originalQuery,
        normalizedQuery: effectiveQuery,
        detectedCategory,
        effectiveCategory: detectedCategory,
        totalChunks: 0,
        preFilteredCount: 0,
        usedFallback: false,
      },
    };
  }

  const records = loadVectorStore(false);
  if (records.length === 0) {
    return {
      chunks: [],
      filterInfo: {
        originalQuery,
        normalizedQuery: effectiveQuery,
        detectedCategory,
        effectiveCategory: detectedCategory,
        totalChunks: 0,
        preFilteredCount: 0,
        usedFallback: false,
      },
    };
  }

  // Step A — Pre-Filter Candidates by category before vector similarity
  const filteredPool =
    detectedCategory !== null
      ? records.filter(
          (record) => ensureChunkMetadata(record).category === detectedCategory
        )
      : records;

  // Step B — Hybrid Scoring ONLY on the pre-filtered pool
  const expandedQuery = expandShortQuery(effectiveQuery);
  const queryEmbedding = await getEmbedding(expandedQuery, "RETRIEVAL_QUERY");
  const queryStems = extractStems(effectiveQuery);

  let scoredChunks =
    filteredPool.length > 0
      ? scoreChunkPool(filteredPool, queryEmbedding, queryStems, topK, minScore)
      : [];

  // Step C — Safe Fallback Guard
  let usedFallback = false;
  const topScore = scoredChunks[0]?.score ?? 0;

  if (
    detectedCategory !== null &&
    (scoredChunks.length < 2 || topScore < minScore)
  ) {
    usedFallback = true;
    scoredChunks = scoreChunkPool(
      records,
      queryEmbedding,
      queryStems,
      topK,
      minScore
    );
  }

  return {
    chunks: scoredChunks,
    filterInfo: {
      originalQuery,
      normalizedQuery: effectiveQuery,
      detectedCategory,
      effectiveCategory: usedFallback ? null : detectedCategory,
      totalChunks: records.length,
      preFilteredCount: filteredPool.length,
      usedFallback,
    },
  };
}

/**
 * Hybrid Search with deterministic Category Metadata Pre-Filtering against data/vector-store.json.
 * Accepts `{ topK = 3, minScore = 0.55 }` (and remains backwards-compatible with legacy
 * positional `(query, topK, minScore)` arguments).
 *
 * @param {string} query - The user's query.
 * @param {{ topK?: number, minScore?: number } | number} [options={}]
 * @param {number} [legacyMinScore]
 * @returns {Promise<Array<Object>>} Top matching chunk records with score, matchPercent & metadata.
 */
export async function searchPolicyChunks(query, options = {}, legacyMinScore) {
  const { chunks, filterInfo } = await searchPolicyChunksWithMeta(
    query,
    options,
    legacyMinScore
  );

  console.log(
    `[MetadataFilter] detectedCategory=${filterInfo.detectedCategory ?? "null"} preFiltered=${filterInfo.preFilteredCount}/${filterInfo.totalChunks} fallback=${filterInfo.usedFallback} matched=${chunks.length}`
  );

  return chunks;
}
