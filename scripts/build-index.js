import fs from "fs";
import path from "path";
import zlib from "zlib";
import * as pdfParseModule from "pdf-parse";
import {
  APPLICABLE_ENTITIES,
  buildChunkMetadata,
  chunkPolicySections,
  DEFAULT_EFFECTIVE_DATE,
  detectDocVersion,
  getEmbedding,
  loadVectorStore,
  normalizePdfGlyphs,
  saveVectorStore,
} from "../lib/rag-engine.js";

const LEGACY_IGNORED_FILES = new Set(["archemist-studio-os-policy.pdf"]);

/**
 * Automatically loads .env.local into process.env if GEMINI_API_KEY is not already set,
 * so `node scripts/build-index.js` can be run directly without extra CLI flags.
 */
function loadEnvLocal() {
  if (
    process.env.GEMINI_API_KEY &&
    process.env.GEMINI_API_KEY !== "your_api_key_here"
  ) {
    return;
  }

  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) {
    return;
  }

  const content = fs.readFileSync(envPath, "utf-8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, "");
    if (key && !process.env[key]) {
      process.env[key] = val;
    }
  }
}

/**
 * Decodes standard XML entities and numeric character references.
 */
function decodeXmlEntities(text) {
  return String(text || "")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/**
 * Reads a named entry (e.g. `word/document.xml`) from a ZIP/.docx buffer using
 * Node's built-in `zlib` module with zero external dependencies.
 */
function readZipEntryFromBuffer(buffer, targetEntryName) {
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const minEocdOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minEocdOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Invalid DOCX/ZIP archive: EOCD record not found.");
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let offset = buffer.readUInt32LE(eocdOffset + 16);

  for (let entryIdx = 0; entryIdx < totalEntries; entryIdx += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      break;
    }
    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const fileNameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);

    const fileName = buffer
      .slice(offset + 46, offset + 46 + fileNameLen)
      .toString("utf-8");

    if (fileName === targetEntryName) {
      const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compressedData = buffer.slice(dataStart, dataStart + compressedSize);

      if (compressionMethod === 0) {
        return compressedData.toString("utf-8");
      }
      if (compressionMethod === 8) {
        return zlib.inflateRawSync(compressedData).toString("utf-8");
      }
      throw new Error(
        `Unsupported ZIP compression method ${compressionMethod} for ${targetEntryName}`
      );
    }

    offset += 46 + fileNameLen + extraLen + commentLen;
  }

  throw new Error(`Entry "${targetEntryName}" not found inside DOCX archive.`);
}

/**
 * Extracts visible text inside a single `<w:p>...</w:p>` element.
 */
function extractParagraphText(pXml) {
  const tokens = [];
  const tokenRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g;
  let match;
  while ((match = tokenRegex.exec(pXml)) !== null) {
    if (match[1] !== undefined) {
      tokens.push(decodeXmlEntities(match[1]));
    } else if (match[0].startsWith("<w:tab")) {
      tokens.push(" ");
    } else if (match[0].startsWith("<w:br")) {
      tokens.push("\n");
    }
  }
  return tokens
    .join("")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/**
 * Extracts direct top-level `<w:p>` and `<w:tbl>` blocks inside `<w:body>`
 * in exact document order so tables and nested paragraphs stay cleanly separated.
 */
function extractBodyElements(bodyXml) {
  const elements = [];
  const openTagRegex = /<(w:p|w:tbl)(?=[\s/>])/g;
  let pos = 0;

  while (pos < bodyXml.length) {
    openTagRegex.lastIndex = pos;
    const match = openTagRegex.exec(bodyXml);
    if (!match) break;

    const tagName = match[1];
    const startIdx = match.index;
    const tagEndIdx = bodyXml.indexOf(">", startIdx);
    if (tagEndIdx === -1) break;

    // Handle self-closing empty tags like <w:p/>
    if (bodyXml[tagEndIdx - 1] === "/") {
      pos = tagEndIdx + 1;
      continue;
    }

    // Find matching closing tag accounting for nested tables/paragraphs
    const nestedRegex = new RegExp(`<(\/?)${tagName}(?=[\\s/>])`, "g");
    nestedRegex.lastIndex = tagEndIdx + 1;
    let depth = 1;
    let endIdx = -1;
    let m;

    while ((m = nestedRegex.exec(bodyXml)) !== null) {
      const mCloseBracket = bodyXml.indexOf(">", m.index);
      if (mCloseBracket === -1) break;
      const isClosing = m[1] === "/";
      const isSelfClosing = !isClosing && bodyXml[mCloseBracket - 1] === "/";

      if (isClosing) {
        depth -= 1;
        if (depth === 0) {
          endIdx = mCloseBracket + 1;
          break;
        }
      } else if (!isSelfClosing) {
        depth += 1;
      }
      nestedRegex.lastIndex = mCloseBracket + 1;
    }

    if (endIdx === -1) break;

    elements.push({
      tag: tagName,
      xml: bodyXml.slice(startIdx, endIdx),
    });
    pos = endIdx;
  }

  return elements;
}

/**
 * Parses a `<w:tbl>` XML block into clean pipe-delimited Markdown table rows,
 * skipping completely blank rows while preserving multi-line cell values.
 */
function parseDocxTable(tblXml) {
  const rows = [];
  const rowMatches = tblXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];

  for (const rowXml of rowMatches) {
    const cellMatches = rowXml.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
    const cells = cellMatches.map((cellXml) => {
      const paraMatches = cellXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
      const cellParts = paraMatches
        .map((pXml) => extractParagraphText(pXml).replace(/\n+/g, "; "))
        .filter(Boolean);
      return cellParts.join("; ").replace(/\|/g, "/").trim();
    });

    if (cells.some((c) => c.length > 0)) {
      rows.push(`| ${cells.join(" | ")} |`);
    }
  }

  return rows.join("\n");
}

/**
 * Extracts structured policy sections (`{ heading, blocks }`) from a `.docx` file,
 * preserving Word heading styles, bullet lists, and intact pipe-delimited tables.
 */
function extractDocxSections(buffer, policyMeta) {
  const documentXml = readZipEntryFromBuffer(buffer, "word/document.xml");
  const bodyMatch = documentXml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  if (!bodyMatch) {
    return { sections: [], rawText: "" };
  }

  const elements = extractBodyElements(bodyMatch[1]);
  const sections = [];
  let currentSection = {
    heading: "Document Control & Overview",
    blocks: [],
  };
  const rawParts = [];

  function pushCurrentSection() {
    if (currentSection.blocks.length > 0) {
      sections.push(currentSection);
    }
  }

  for (const el of elements) {
    if (el.tag === "w:tbl") {
      const tableText = parseDocxTable(el.xml);
      if (tableText) {
        currentSection.blocks.push({ type: "table", text: tableText });
        rawParts.push(tableText);
      }
      continue;
    }

    // el.tag === "w:p"
    const text = extractParagraphText(el.xml);
    if (!text) continue;
    rawParts.push(text);

    const styleMatch = el.xml.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/);
    const style = styleMatch ? styleMatch[1] : "";
    const isList =
      /ListParagraph/i.test(style) || /<w:numPr\b/.test(el.xml);
    const isHeading =
      /^Heading[1-4]$/i.test(style) ||
      /^APPENDIX\s+[A-Z]\b/i.test(text);

    // Skip standalone document title / version banner already captured in metadata
    if (
      sections.length === 0 &&
      currentSection.blocks.length <= 1 &&
      !isHeading &&
      (text.toLowerCase() === policyMeta.policy_name.toLowerCase() ||
        /^Version\s+\d+(?:\.\d+)?$/i.test(text))
    ) {
      continue;
    }

    if (isHeading) {
      pushCurrentSection();
      currentSection = {
        heading: text.replace(/\s+/g, " ").trim(),
        blocks: [],
      };
      continue;
    }

    currentSection.blocks.push({
      type: isList ? "list" : "paragraph",
      text: isList && !/^[-•*]\s+/.test(text) ? `- ${text}` : text,
    });
  }

  pushCurrentSection();
  return {
    sections,
    rawText: rawParts.join("\n"),
  };
}

/**
 * Extracts structured policy sections (`{ heading, blocks }`) from a `.pdf` file
 * using pdf-parse while keeping numbered headings, bullets, and table rows intact.
 */
async function extractPdfSections(buffer) {
  let rawText = "";
  let totalPages = 0;

  if (typeof pdfParseModule.PDFParse === "function") {
    const parser = new pdfParseModule.PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      rawText = normalizePdfGlyphs(result?.text || "");
      totalPages = result?.total ?? result?.pages?.length ?? 0;
    } finally {
      if (typeof parser.destroy === "function") {
        await parser.destroy();
      }
    }
  } else {
    const parseFn = pdfParseModule.default || pdfParseModule;
    const data = await parseFn(buffer);
    rawText = normalizePdfGlyphs(data?.text || "");
    totalPages = data?.numpages ?? 0;
  }

  const lines = rawText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && !/^--\s*\d+\s+of\s+\d+\s*--$/i.test(l.trim()));

  const headingRegex =
    /^(?:(?:\d+\.\s+[A-Z][A-Za-z0-9\s,&/()-]{2,90})|(?:APPENDIX\s+[A-Z]\b.*)|(?:Purpose|Applicability|Coverage and Applicability|Policy Details|Definition|Guidelines|Procedure|Exceptions|Exceptions and Review|Arrival and Late Marks|Sexual Harassment Complaint Committee \(SHCC\)|Process for Registering Complaint|Formal Redressal|Responsibilities of the HR Team|Appropriate Action|Appellant Committee|Complaints made with a malicious intent|Confidentiality Clause|Harassment caused\s*\/\s*faced by a deputee \(third party\)|Roles and Responsibilities of employees))$/i;

  const sections = [];
  let currentSection = {
    heading: "Document Control & Overview",
    blocks: [],
  };
  let tableBuffer = [];

  function flushTableBuffer() {
    if (tableBuffer.length > 0) {
      currentSection.blocks.push({
        type: "table",
        text: tableBuffer.join("\n"),
      });
      tableBuffer = [];
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const isTableLike =
      rawLine.includes("\t") ||
      /\s{3,}/.test(rawLine) ||
      line.startsWith("|");

    if (headingRegex.test(line) && !isTableLike) {
      flushTableBuffer();
      if (currentSection.blocks.length > 0) {
        sections.push(currentSection);
      }
      currentSection = { heading: line, blocks: [] };
      continue;
    }

    if (isTableLike) {
      const formattedRow = line.startsWith("|")
        ? line
        : `| ${rawLine
            .trim()
            .split(/\t+|\s{3,}/)
            .map((c) => c.trim())
            .filter(Boolean)
            .join(" | ")} |`;
      tableBuffer.push(formattedRow);
      continue;
    }

    flushTableBuffer();
    const isList = /^[●•\-*]\s+/.test(line);
    currentSection.blocks.push({
      type: isList ? "list" : "paragraph",
      text: isList ? `- ${line.replace(/^[●•\-*]\s+/, "")}` : line,
    });
  }

  flushTableBuffer();
  if (currentSection.blocks.length > 0) {
    sections.push(currentSection);
  }

  return { sections, rawText, totalPages };
}

/**
 * Infers canonical policy metadata (`policy_name`, `version`, `effective_date`,
 * `applicable_entities`) from a policy filename and extracted content.
 */
function resolvePolicyMetadata(fileName, rawText = "") {
  const lower = fileName.toLowerCase();
  const versionFromFilenameMatch = fileName.match(/_?v(\d+(?:\.\d+)?)\b/i);
  const versionFromFilename = versionFromFilenameMatch
    ? versionFromFilenameMatch[1].includes(".")
      ? `v${versionFromFilenameMatch[1]}`
      : `v${versionFromFilenameMatch[1]}.0`
    : null;

  let policy_name;
  let defaultVersion = versionFromFilename || "v1.0";

  if (/exit[\s_-]*policy/i.test(lower)) {
    policy_name = "Exit Policy";
    defaultVersion = versionFromFilename || "v1.0";
  } else if (/general[\s_-]*hr[\s_-]*polic/i.test(lower)) {
    policy_name = "General HR Policies";
    defaultVersion = versionFromFilename || "v2.0";
  } else if (/late[\s_-]*sitting/i.test(lower)) {
    policy_name = "Late Sitting Policy";
    defaultVersion = versionFromFilename || "v2.0";
  } else if (/disciplinary[\s_-]*action/i.test(lower)) {
    policy_name = "Disciplinary Action Policy";
    defaultVersion = versionFromFilename || "v1.0";
  } else if (/sexual[\s_-]*harassment|discrimination|posh/i.test(lower)) {
    policy_name = "Prevention of Discrimination & Sexual Harassment Policy";
    defaultVersion = versionFromFilename || "v1.0";
  } else {
    policy_name = path
      .basename(fileName, path.extname(fileName))
      .replace(/\s*\(\d+\)\s*$/g, "")
      .replace(/_?v\d+(?:\.\d+)?$/i, "")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const version = detectDocVersion(rawText, defaultVersion);

  return {
    policy_name,
    version,
    effective_date: DEFAULT_EFFECTIVE_DATE,
    applicable_entities: [...APPLICABLE_ENTITIES],
  };
}

/**
 * Discovers all policy documents (`.pdf` and `.docx`) inside `private-docs/`,
 * ignoring the legacy `archemist-studio-os-policy.pdf` and Office temp files.
 * If both `.pdf` and `.docx` exist for the same policy, prefers `.pdf`.
 */
function discoverPolicyFiles() {
  const privateDir = path.join(process.cwd(), "private-docs");
  if (!fs.existsSync(privateDir)) {
    throw new Error(`private-docs directory not found at ${privateDir}`);
  }

  const entries = fs.readdirSync(privateDir).sort((a, b) => a.localeCompare(b));
  const candidates = [];

  for (const fileName of entries) {
    if (fileName.startsWith("~$") || fileName.startsWith(".")) continue;
    const lower = fileName.toLowerCase();
    if (LEGACY_IGNORED_FILES.has(lower)) {
      console.log(`Skipping legacy policy file: private-docs/${fileName}`);
      continue;
    }
    const ext = path.extname(lower);
    if (ext !== ".pdf" && ext !== ".docx") continue;

    candidates.push({
      fileName,
      fullPath: path.join(privateDir, fileName),
      ext,
      dedupeKey: resolvePolicyMetadata(fileName).policy_name.toLowerCase(),
    });
  }

  // Deduplicate by policy name (prefer .pdf if both .pdf and .docx exist for same policy)
  const byPolicy = new Map();
  for (const file of candidates) {
    const existing = byPolicy.get(file.dedupeKey);
    if (!existing || (existing.ext !== ".pdf" && file.ext === ".pdf")) {
      byPolicy.set(file.dedupeKey, file);
    }
  }

  const selected = Array.from(byPolicy.values()).sort((a, b) =>
    a.policy_name?.localeCompare?.(b.policy_name) ??
    a.fileName.localeCompare(b.fileName)
  );

  if (selected.length === 0) {
    throw new Error(
      "No HR policy PDF or DOCX files found in private-docs/ (after ignoring legacy archemist-studio-os-policy.pdf)."
    );
  }

  return selected;
}

async function main() {
  loadEnvLocal();

  const policyFiles = discoverPolicyFiles();
  console.log(
    `\nDiscovered ${policyFiles.length} HR policy documents in private-docs/:`
  );
  for (const file of policyFiles) {
    console.log(`  - ${file.fileName}`);
  }

  const allChunkSpecs = [];

  for (const file of policyFiles) {
    const buffer = fs.readFileSync(file.fullPath);
    const initialMeta = resolvePolicyMetadata(file.fileName);

    let extracted;
    if (file.ext === ".docx") {
      extracted = extractDocxSections(buffer, initialMeta);
    } else {
      extracted = await extractPdfSections(buffer);
    }

    const policyMeta = resolvePolicyMetadata(file.fileName, extracted.rawText);
    const policyChunks = chunkPolicySections(extracted.sections, {
      policyName: policyMeta.policy_name,
      version: policyMeta.version,
      maxSectionChars: 1200,
      overlapChars: 150,
    });

    console.log(
      `\nParsed "${policyMeta.policy_name}" (${policyMeta.version}) from ${file.fileName}: ${extracted.sections.length} sections -> ${policyChunks.length} chunks`
    );

    for (const chunk of policyChunks) {
      allChunkSpecs.push({
        fileName: file.fileName,
        policyMeta,
        sectionTitle: chunk.sectionTitle,
        text: chunk.text,
      });
    }
  }

  console.log(
    `\nGenerating 768-dim gemini-embedding-001 vectors for ${allChunkSpecs.length} chunks across ${policyFiles.length} policies...\n`
  );

  const records = [];
  for (let i = 0; i < allChunkSpecs.length; i += 1) {
    const spec = allChunkSpecs[i];
    const metadata = buildChunkMetadata({
      text: spec.text,
      policy_name: spec.policyMeta.policy_name,
      version: spec.policyMeta.version,
      effective_date: spec.policyMeta.effective_date,
      applicable_entities: spec.policyMeta.applicable_entities,
      sectionTitle: spec.sectionTitle,
      sourceFile: spec.fileName,
    });

    const embedding = await getEmbedding(spec.text, "RETRIEVAL_DOCUMENT");

    records.push({
      id: `chunk-${i + 1}`,
      chunkIndex: i,
      section: spec.sectionTitle,
      policyName: metadata.policy_name,
      version: metadata.version,
      effectiveDate: metadata.effective_date,
      applicableEntities: metadata.applicable_entities,
      totalPolicies: policyFiles.length,
      metadata,
      text: spec.text,
      embedding,
    });

    console.log(
      `  [${i + 1}/${allChunkSpecs.length}] ${records[i].id} (${spec.text.length} chars) — ${metadata.policy_name} ${metadata.version} [${metadata.category}] — ${metadata.sectionTitle}`
    );
  }

  // Preserve any isolated website chunks (metadata.source === "website") already stored in vector-store.json
  const preservedWebsiteRecords = loadVectorStore(true)
    .filter((record) => record?.metadata?.source === "website")
    .map(({ chunkStems, ...rest }) => rest);

  saveVectorStore([...records, ...preservedWebsiteRecords]);
  console.log(
    `\nSuccessfully wrote ${records.length} section-aware, metadata-enriched HR chunks across ${policyFiles.length} policies` +
      (preservedWebsiteRecords.length > 0
        ? ` (preserved ${preservedWebsiteRecords.length} website chunks)`
        : "") +
      " to data/vector-store.json"
  );
}

main().catch((err) => {
  console.error("Failed to build vector index:", err);
  process.exit(1);
});
