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

export const APPLICABLE_ENTITIES = [
  "Archemist Business Consultancy Pvt. Ltd.",
  "Sarvatva EPC & Turnkey Delivery",
];

export const DEFAULT_EFFECTIVE_DATE = "2026-12-01";

export const CATEGORY_KEYWORDS = {
  general_hr: [
    "working hours",
    "working week",
    "office hours",
    "office timing",
    "lunch break",
    "monsoon",
    "non-monsoon",
    "saturday off",
    "late mark",
    "half-day",
    "half day",
    "casual leave",
    "sick leave",
    "public holiday",
    "republic day",
    "maharashtra day",
    "independence day",
    "gandhi jayanti",
    "carry forward",
    "encashment",
    "sandwich leave",
    "salary",
    "payroll",
    "payslip",
    "reimbursement",
    "expense claim",
    "travel policy",
    "attire",
    "dress code",
    "business casual",
    "personal protective equipment",
    "safety footwear",
    "confidentiality",
    "non-disclosure",
    "security policy",
  ],
  late_sitting: [
    "late sitting",
    "late-sitting",
    "9:00 pm",
    "9 pm",
    "dinner allowance",
    "food allowance",
    "travel allowance",
    "per km",
    "standing approval",
    "crunch period",
    "safe transport",
    "ratified",
    "compensatory off",
    "comp-off",
    "comp off",
    "extra hours",
    "qualifying extra work",
  ],
  exit_policy: [
    "exit policy",
    "exit process",
    "exit clearance",
    "resign",
    "resignation",
    "relieving letter",
    "full and final settlement",
    "abscond",
    "absconding",
    "non-solicitation",
    "solicit",
    "shortfall",
    "asset return",
    "damaged state",
    "separation",
    "hr.gauri.sarvatva@gmail.com",
  ],
  disciplinary_action: [
    "disciplinary",
    "misconduct",
    "phishing",
    "yellow card",
    "orange card",
    "red card",
    "1000 fine",
    "unpaid suspension",
    "suspension",
    "warning notification",
    "written warning",
    "de-allocation",
    "insubordination",
    "falsification",
    "security incident",
    "human resources department",
  ],
  posh_harassment: [
    "prevention of sexual harassment",
    "sexual harassment",
    "sexual harassment complaint committee",
    "shcc",
    "posh",
    "discrimination",
    "vrushali kulkarni",
    "gauri potekar",
    "supriya sawant",
    "sarang alandkar",
    "appellant committee",
    "malicious",
    "deputee",
    "internal committee",
    "complaint form",
    "harasser",
    "complainant",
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
 * Deterministically maps a policy name / section heading (with keyword fallback) to one of the
 * 5 HR policy categories (zero LLM API calls):
 * general_hr | late_sitting | exit_policy | disciplinary_action | posh_harassment
 *
 * @param {string} text
 * @param {string} [sectionTitle=""]
 * @param {string} [policyName=""]
 * @returns {string}
 */
export function detectChunkCategory(text, sectionTitle = "", policyName = "") {
  const policy = String(policyName || "").trim();
  const title = String(sectionTitle || "").trim();

  // 1. Primary deterministic mapping from policy_name
  if (/General\s+HR\s+Policies/i.test(policy)) {
    return "general_hr";
  }
  if (/Late\s+Sitting/i.test(policy)) {
    return "late_sitting";
  }
  if (/Exit\s+Policy/i.test(policy)) {
    return "exit_policy";
  }
  if (/Disciplinary\s+Action/i.test(policy)) {
    return "disciplinary_action";
  }
  if (/Sexual\s+Harassment|Discrimination|POSH/i.test(policy)) {
    return "posh_harassment";
  }

  // 2. Fallback from section title or body keywords
  const body = String(text || "")
    .replace(/^\[(?:Policy|Section):[^\]]*\]\s*/i, "")
    .trim();
  const combined = `${policy} ${title} ${body}`;

  let bestCategory = "general_hr";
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
 * Extracts document version string (e.g. "v2.0", "v1.0") from policy text or filename.
 *
 * @param {string} [documentText=""]
 * @param {string} [fallback="v1.0"]
 * @returns {string}
 */
export function detectDocVersion(documentText = "", fallback = "v1.0") {
  const match = String(documentText || "").match(
    /\bVersion\s*:?\s*\|?\s*v?(\d+(?:\.\d+)*)\b/i
  );
  if (match && match[1]) {
    return match[1].includes(".") ? `v${match[1]}` : `v${match[1]}.0`;
  }
  return fallback;
}

/**
 * Builds the structured metadata object attached to every indexed chunk.
 *
 * @param {{
 *   text: string,
 *   policy_name?: string,
 *   version?: string,
 *   effective_date?: string,
 *   applicable_entities?: string[],
 *   sectionTitle?: string,
 *   docVersion?: string,
 *   sourceFile?: string,
 *   category?: string
 * }} params
 */
export function buildChunkMetadata({
  text,
  policy_name = "General HR Policies",
  version,
  effective_date = DEFAULT_EFFECTIVE_DATE,
  applicable_entities = APPLICABLE_ENTITIES,
  sectionTitle = "Overview & Document Control",
  docVersion,
  sourceFile = "",
  category,
}) {
  const cleanTitle =
    typeof sectionTitle === "string" && sectionTitle.trim()
      ? sectionTitle.trim()
      : "Overview & Document Control";
  const cleanPolicyName =
    typeof policy_name === "string" && policy_name.trim()
      ? policy_name.trim()
      : "General HR Policies";
  const resolvedVersion =
    (typeof version === "string" && version.trim()) ||
    (typeof docVersion === "string" && docVersion.trim()) ||
    "v1.0";
  const resolvedEntities =
    Array.isArray(applicable_entities) && applicable_entities.length > 0
      ? [...applicable_entities]
      : [...APPLICABLE_ENTITIES];

  return {
    policy_name: cleanPolicyName,
    version: resolvedVersion,
    effective_date:
      typeof effective_date === "string" && effective_date.trim()
        ? effective_date.trim()
        : DEFAULT_EFFECTIVE_DATE,
    applicable_entities: resolvedEntities,
    category:
      typeof category === "string" && category.trim()
        ? category.trim()
        : detectChunkCategory(text, cleanTitle, cleanPolicyName),
    sectionTitle: cleanTitle,
    docVersion: resolvedVersion,
    ...(sourceFile ? { sourceFile } : {}),
  };
}

/**
 * Ensures any loaded chunk record has a valid structured `metadata` object,
 * preserving website chunk metadata (`source: "website"`) cleanly isolated from
 * multi-policy HR metadata fields.
 */
function ensureChunkMetadata(record) {
  if (record?.metadata && typeof record.metadata === "object") {
    if (record.metadata.source === "website") {
      const section =
        typeof record.metadata.section === "string" &&
        record.metadata.section.trim()
          ? record.metadata.section.trim()
          : "home";
      const url =
        typeof record.metadata.url === "string" && record.metadata.url.trim()
          ? record.metadata.url.trim()
          : "https://archemist.co.in/#";
      const sectionTitle =
        record.metadata.sectionTitle ||
        record.section ||
        `${section} (${url})`;

      return {
        source: "website",
        category:
          typeof record.metadata.category === "string" &&
          record.metadata.category.trim()
            ? record.metadata.category.trim()
            : "company_info",
        section,
        url,
        ingested_at:
          typeof record.metadata.ingested_at === "string" &&
          record.metadata.ingested_at.trim()
            ? record.metadata.ingested_at.trim()
            : "",
        sectionTitle,
      };
    }

    const policyName =
      typeof record.metadata.policy_name === "string" &&
      record.metadata.policy_name.trim()
        ? record.metadata.policy_name.trim()
        : "General HR Policies";
    const version =
      (typeof record.metadata.version === "string" &&
        record.metadata.version.trim()) ||
      (typeof record.metadata.docVersion === "string" &&
        record.metadata.docVersion.trim()) ||
      "v1.0";
    const sectionTitle =
      record.metadata.sectionTitle ||
      record.section ||
      "Overview & Document Control";

    return {
      source:
        typeof record.metadata.source === "string" &&
        record.metadata.source.trim()
          ? record.metadata.source.trim()
          : "hr_policy",
      policy_name: policyName,
      version,
      effective_date:
        typeof record.metadata.effective_date === "string" &&
        record.metadata.effective_date.trim()
          ? record.metadata.effective_date.trim()
          : DEFAULT_EFFECTIVE_DATE,
      applicable_entities:
        Array.isArray(record.metadata.applicable_entities) &&
        record.metadata.applicable_entities.length > 0
          ? record.metadata.applicable_entities
          : [...APPLICABLE_ENTITIES],
      category:
        typeof record.metadata.category === "string" &&
        record.metadata.category.trim()
          ? record.metadata.category.trim()
          : detectChunkCategory(record?.text || "", sectionTitle, policyName),
      sectionTitle,
      docVersion: version,
      ...(record.metadata.sourceFile
        ? { sourceFile: record.metadata.sourceFile }
        : {}),
    };
  }

  return buildChunkMetadata({
    text: record?.text || "",
    sectionTitle: record?.section || "Overview & Document Control",
    version: "v1.0",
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
 * Extracts ~overlapChars from the end of a chunk on a clean word/sentence boundary.
 */
function extractOverlapTail(text, overlapChars = 150) {
  const trimmed = String(text || "").trim();
  if (!trimmed || overlapChars <= 0) return "";
  if (trimmed.length <= overlapChars) return trimmed;

  const sliceStart = Math.max(0, trimmed.length - overlapChars);
  let tail = trimmed.slice(sliceStart);

  // Advance to the next whitespace boundary so we never cut a word in half
  const firstSpace = tail.search(/\s/);
  if (firstSpace > 0 && firstSpace < tail.length - 20) {
    tail = tail.slice(firstSpace + 1);
  }

  return tail.trim();
}

/**
 * Splits a single oversized policy section (> maxSectionChars) along block/sentence
 * boundaries while keeping tables completely intact and applying ~overlapChars
 * overlap between consecutive parts of the same section.
 */
function splitOversizedSectionBlocks(
  blocks,
  maxSectionChars = 1200,
  overlapChars = 150
) {
  const units = [];
  for (const block of blocks) {
    const text = String(block?.text || "").trim();
    if (!text) continue;

    // Never split a table block mid-table
    if (block.type === "table" || text.length <= maxSectionChars) {
      units.push({ type: block.type || "paragraph", text });
      continue;
    }

    // For a single giant paragraph > maxSectionChars, split cleanly by sentences
    const sentences = text
      .split(/(?<=[.?!])\s+/g)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const s of sentences) {
      units.push({ type: block.type || "paragraph", text: s });
    }
  }

  const parts = [];
  let currentText = "";

  for (const unit of units) {
    if (!currentText) {
      currentText = unit.text;
      continue;
    }

    const separator =
      unit.type === "table" || unit.type === "list" || currentText.includes("\n| ")
        ? "\n"
        : "\n";
    const candidate = `${currentText}${separator}${unit.text}`;

    if (candidate.length <= maxSectionChars) {
      currentText = candidate;
    } else {
      parts.push(currentText.trim());
      const overlap =
        unit.type === "table" ? "" : extractOverlapTail(currentText, overlapChars);
      currentText = overlap ? `${overlap}\n${unit.text}` : unit.text;
    }
  }

  if (currentText.trim()) {
    parts.push(currentText.trim());
  }

  return parts;
}

/**
 * Policy-section-aware chunker for structured multi-policy HR documents.
 * Keeps each logical policy section intact in one chunk when <= 1,200 characters
 * (preserving tables, rules, and numbers together), and splits only oversized
 * sections (> 1,200 chars) with ~150-character overlap.
 *
 * @param {Array<{ heading: string, blocks: Array<{ type: string, text: string }> }>} sections
 * @param {{ policyName: string, version: string, maxSectionChars?: number, overlapChars?: number }} options
 * @returns {Array<{ sectionTitle: string, text: string }>}
 */
export function chunkPolicySections(
  sections,
  {
    policyName,
    version = "v1.0",
    maxSectionChars = 1200,
    overlapChars = 150,
  } = {}
) {
  if (!Array.isArray(sections) || sections.length === 0) {
    return [];
  }

  const normalizedSections = sections
    .map((sec) => ({
      heading: String(sec?.heading || "Document Control & Overview").trim(),
      blocks: Array.isArray(sec?.blocks)
        ? sec.blocks.filter((b) => b && String(b.text || "").trim())
        : [],
    }))
    .filter((sec) => sec.blocks.length > 0);

  // Merge leading Document Control block into Purpose / first section when compact
  const mergedSections = [];
  for (let i = 0; i < normalizedSections.length; i += 1) {
    const sec = normalizedSections[i];
    const secText = sec.blocks.map((b) => b.text.trim()).join("\n");

    if (
      i === 0 &&
      /^Document Control/i.test(sec.heading) &&
      i + 1 < normalizedSections.length
    ) {
      const next = normalizedSections[i + 1];
      const nextText = next.blocks.map((b) => b.text.trim()).join("\n");
      if (secText.length + nextText.length + 2 <= maxSectionChars) {
        mergedSections.push({
          heading: `Document Control & ${next.heading}`,
          blocks: [...sec.blocks, ...next.blocks],
        });
        i += 1;
        continue;
      }
    }

    // Merge consecutive tiny intro sections (e.g. Purpose + Applicability) if combined <= 900 chars
    if (
      mergedSections.length > 0 &&
      /^(?:\d+\.\s*)?Applicability$/i.test(sec.heading) &&
      /Purpose/i.test(mergedSections[mergedSections.length - 1].heading)
    ) {
      const prev = mergedSections[mergedSections.length - 1];
      const prevText = prev.blocks.map((b) => b.text.trim()).join("\n");
      if (prevText.length + secText.length + 2 <= 950) {
        prev.heading = `${prev.heading} & ${sec.heading}`;
        prev.blocks = [...prev.blocks, ...sec.blocks];
        continue;
      }
    }

    mergedSections.push({
      heading: sec.heading,
      blocks: [...sec.blocks],
    });
  }

  const chunks = [];
  for (const sec of mergedSections) {
    const combinedBody = sec.blocks
      .map((b) => b.text.trim())
      .filter(Boolean)
      .join("\n")
      .trim();

    if (!combinedBody) continue;

    const headerPrefix = `[Policy: ${policyName} (${version}) | Section: ${sec.heading}]`;

    if (combinedBody.length <= maxSectionChars) {
      chunks.push({
        sectionTitle: sec.heading,
        text: `${headerPrefix}\n${combinedBody}`,
      });
    } else {
      const splitParts = splitOversizedSectionBlocks(
        sec.blocks,
        maxSectionChars,
        overlapChars
      );
      for (const part of splitParts) {
        chunks.push({
          sectionTitle: sec.heading,
          text: `${headerPrefix}\n${part}`,
        });
      }
    }
  }

  return chunks;
}

/**
 * Expand short user queries (< 4 words) before embedding so retrieval has richer domain context.
 */
export function expandShortQuery(question, source = "hr_policy") {
  const trimmed = (question || "").trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length > 0 && words.length < 4) {
    if (source === "website") {
      return `ARCHEMIST company website information regarding: ${trimmed}`;
    }
    return `Archemist and Sarvatva HR policy rules regarding: ${trimmed}`;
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
function scoreChunkPoolDetailed(pool, queryEmbedding, queryStems, topK, minScore) {
  const scoredAll = pool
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
    .sort((a, b) => b.score - a.score);

  const bestScore = scoredAll[0]?.score ?? 0;
  const chunks = scoredAll
    .filter((item) => item.score >= minScore)
    .slice(0, topK);

  return { chunks, bestScore };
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
  let targetSource = "hr_policy";

  if (typeof options === "number") {
    topK = options;
    if (typeof legacyMinScore === "number") {
      minScore = legacyMinScore;
    }
  } else if (options && typeof options === "object") {
    if (typeof options.topK === "number") topK = options.topK;
    if (typeof options.minScore === "number") minScore = options.minScore;
    if (options.source === "website") {
      targetSource = "website";
    }
  }

  const { originalQuery, normalizedQuery } = normalizeUserQuery(query);
  const effectiveQuery = normalizedQuery || originalQuery.trim();
  const detectedCategory =
    targetSource === "website"
      ? "company_info"
      : detectQueryCategory(effectiveQuery);

  if (!effectiveQuery) {
    return {
      chunks: [],
      filterInfo: {
        source: targetSource,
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

  const allRecords = loadVectorStore(false);
  // Strict source isolation: HR queries NEVER see website chunks; COMPANY_INFO queries ONLY see website chunks
  const records =
    targetSource === "website"
      ? allRecords.filter(
          (record) => ensureChunkMetadata(record).source === "website"
        )
      : allRecords.filter(
          (record) => ensureChunkMetadata(record).source !== "website"
        );

  if (records.length === 0) {
    return {
      chunks: [],
      filterInfo: {
        source: targetSource,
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

  // Step A — Pre-Filter Candidates by category before vector similarity (within isolated source pool)
  const filteredPool =
    targetSource === "website"
      ? records
      : detectedCategory !== null
        ? records.filter(
            (record) => ensureChunkMetadata(record).category === detectedCategory
          )
        : records;

  // Step B — Hybrid Scoring ONLY on the pre-filtered pool
  const expandedQuery = expandShortQuery(effectiveQuery, targetSource);
  const queryEmbedding = await getEmbedding(expandedQuery, "RETRIEVAL_QUERY");
  const queryStems = extractStems(effectiveQuery);

  let scoredResult =
    filteredPool.length > 0
      ? scoreChunkPoolDetailed(
          filteredPool,
          queryEmbedding,
          queryStems,
          topK,
          minScore
        )
      : { chunks: [], bestScore: 0 };

  let scoredChunks = scoredResult.chunks;
  let bestScore = scoredResult.bestScore;

  // Step C — Safe Fallback Guard (strictly bounded within the isolated `records` pool)
  let usedFallback = false;
  const topScore = scoredChunks[0]?.score ?? 0;

  if (
    targetSource !== "website" &&
    detectedCategory !== null &&
    (scoredChunks.length < 2 || topScore < minScore)
  ) {
    usedFallback = true;
    scoredResult = scoreChunkPoolDetailed(
      records,
      queryEmbedding,
      queryStems,
      topK,
      minScore
    );
    scoredChunks = scoredResult.chunks;
    bestScore = Math.max(bestScore, scoredResult.bestScore);
  }

  return {
    chunks: scoredChunks,
    filterInfo: {
      source: targetSource,
      originalQuery,
      normalizedQuery: effectiveQuery,
      detectedCategory,
      effectiveCategory: usedFallback ? null : detectedCategory,
      totalChunks: records.length,
      preFilteredCount: filteredPool.length,
      usedFallback,
      bestScore,
      queryEmbedding,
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
