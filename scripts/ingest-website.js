import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import {
  getEmbedding,
  loadVectorStore,
  saveVectorStore,
} from "../lib/rag-engine.js";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

const WEBSITE_BASE_URL = "https://archemist.co.in/";
const JINA_READER_URL = `https://r.jina.ai/${WEBSITE_BASE_URL}`;
const CHUNK_SIZE = 1500;
const CHUNK_OVERLAP = 200;

export const WEBSITE_SECTIONS = {
  home: {
    section: "home",
    label: "Home",
    url: "https://archemist.co.in/#",
  },
  about: {
    section: "about",
    label: "About",
    url: "https://archemist.co.in/#about",
  },
  sectors: {
    section: "sectors",
    label: "Sectors",
    url: "https://archemist.co.in/#sectors",
  },
  projects: {
    section: "projects",
    label: "Project Gallery",
    url: "https://archemist.co.in/#gallery?sector=ALL",
  },
  clients: {
    section: "clients",
    label: "Clients & Delivery Discipline",
    url: "https://archemist.co.in/#clients",
  },
  careers: {
    section: "careers",
    label: "Careers",
    url: "https://archemist.co.in/#careers",
  },
  contact: {
    section: "contact",
    label: "Contact Us",
    url: "https://archemist.co.in/#contact",
  },
};

const SECTION_ORDER = [
  "home",
  "about",
  "sectors",
  "projects",
  "clients",
  "careers",
  "contact",
];

/**
 * Structured content for client-side hash-routed sections (`#sectors` & `#gallery?sector=...`)
 * that Jina Reader does not capture from static DOM rendering.
 */
const STRUCTURED_SECTION_OVERRIDES = {
  sectors: [
    "## Sectors We Serve",
    "- **Industrial (Heavy Infra):** Factories, manufacturing facilities, warehouses, logistics, PEB structures, and industrial infrastructure. Gallery: https://archemist.co.in/#gallery?sector=INDUSTRIAL",
    "- **Commercial (Campuses):** Corporate offices, commercial developments, logistics hubs, tech parks, and commercial workplaces. Gallery: https://archemist.co.in/#gallery?sector=COMMERCIAL",
    "- **Institutional & Residential (Architecture):** Healthcare, education, residential architecture, laboratories, data centres, and dedicated institutions. Gallery: https://archemist.co.in/#gallery?sector=INSTITUTIONAL",
    "- **Workplace & Interiors (Interiors):** Corporate interiors, collaborative workplaces, luxury residential fit-outs, and turnkey interior design. Gallery: https://archemist.co.in/#gallery?sector=WORKPLACE%20%26%20RETAIL",
    "- **Full Project Gallery (10 Projects):** https://archemist.co.in/#gallery?sector=ALL",
  ].join("\n"),
  projects: [
    "## Project Gallery & Portfolio",
    "- **Industrial (1 project — https://archemist.co.in/#gallery?sector=INDUSTRIAL):**",
    "  - Croda Chemicals (Navi Mumbai Industrial Zone) — Industrial Facility, Specialist Processing",
    "- **Commercial (2 projects — https://archemist.co.in/#gallery?sector=COMMERCIAL):**",
    "  - Mr Santosh Pokhale (Navi Mumbai Commercial Hub) — Commercial Interior, Office Fit-Out",
    "  - Hilton Centre (CBD Belapur, Navi Mumbai) — Commercial Building, Commercial Complex, Maintenance / Commercial",
    "- **Architecture / Institutional & Residential (2 projects — https://archemist.co.in/#gallery?sector=INSTITUTIONAL):**",
    "  - Mr Keni - Swapnapurti (Maharashtra) — Residential Architecture, Private Residence",
    "  - Mr Santosh Gondhali - Matru Vatsalya (Maharashtra) — Residential Architecture, Multi-Storey Villa",
    "- **Interiors & Workplace (5 projects — https://archemist.co.in/#gallery?sector=WORKPLACE%20%26%20RETAIL):**",
    "  - SHELL (Corporate Industrial Campus) — Industrial Facility, Turnkey Fit-Out, Interior Design",
    "  - Mr Sandeep Mahajan (Navi Mumbai) — Residential Interior, Luxury Residence, Interior Design",
    "  - Waterfront - Unit 501 (Waterfront Residences) — Residential Interior, Luxury Apartment, Interior Design",
    "- **Full Project Gallery (10 Projects):** https://archemist.co.in/#gallery?sector=ALL",
  ].join("\n"),
};

/**
 * Cleans Markdown returned by Jina Reader:
 * - Strips Jina metadata envelope (Title / URL Source / Published Time / Markdown Content)
 * - Removes Markdown images `![alt](url)` and empty links
 * - Removes navigation/footer/carousel UI noise
 * - Normalizes whitespace and excessive blank lines
 */
function cleanJinaMarkdown(rawMarkdown) {
  let text = String(rawMarkdown || "").replace(/\r\n/g, "\n");

  // Extract body after "Markdown Content:" if Jina prepended its metadata envelope
  const markerIdx = text.indexOf("Markdown Content:");
  if (markerIdx !== -1) {
    text = text.slice(markerIdx + "Markdown Content:".length);
  }

  // Strip Markdown images: ![alt](src) and nested linked images [![alt](img)](href)
  text = text.replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, "");
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, "");

  // Filter line-level nav/footer/carousel UI noise
  const cleanedLines = [];
  let prevLine = "";

  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/[ \t]+$/g, "");
    const trimmed = line.trim();

    // Skip footer copyright / privacy / social-only chrome
    if (
      /^(?:©|copyright\b|all rights reserved|privacy policy|terms of service|back to top|scroll down|menu|toggle navigation)/i.test(
        trimmed
      )
    ) {
      continue;
    }

    // Skip pure navigation link lists like "[Home](#) [About](#about) ..."
    if (
      /^(?:\[[^\]]+\]\(https?:\/\/archemist\.co\.in\/#[^)]*\)\s*[|·•-]?\s*){2,}$/i.test(
        trimmed
      )
    ) {
      continue;
    }

    // Skip carousel slide counters like "01 / 10"
    if (/^\d{1,2}\s*\/\s*\d{1,2}$/.test(trimmed)) {
      continue;
    }

    // Skip duplicate consecutive numbered markers like "01" followed by "01"
    if (/^\d{2}$/.test(trimmed) && trimmed === prevLine) {
      continue;
    }

    // Strip interactive UI parenthetical hints like "(Click any card to view photos)"
    const sanitizedLine = line
      .replace(/\(\s*click any card[^)]*\)/gi, "")
      .replace(/[ \t]{2,}/g, " ")
      .trimEnd();

    cleanedLines.push(sanitizedLine);
    if (sanitizedLine.trim()) {
      prevLine = sanitizedLine.trim();
    }
  }

  return cleanedLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Maps a major section heading or kicker to one of the 6 canonical anchor sections.
 * Returns null if the heading is a subheading that should remain inside the current section.
 */
function mapHeadingToSection(lineText) {
  const normalized = String(lineText || "")
    .replace(/^#+\s*/, "")
    .trim()
    .toLowerCase();

  if (!normalized) return null;

  if (
    /^(?:about\s+archemist|about\s+us|a single point of accountability|who we are|our story|overview)/.test(
      normalized
    )
  ) {
    return "about";
  }

  if (
    /^(?:sectors?\s+we\s+serve|sectors?|industries|built around your operations)/.test(
      normalized
    )
  ) {
    return "sectors";
  }

  if (
    /^(?:clients?\s*(?:&|and)\s*projects?|projects?\s*(?:&|and)\s*clients?|selected projects|our projects|clients?|experience across leading|delivery discipline)/.test(
      normalized
    )
  ) {
    return "clients";
  }

  if (
    /^(?:careers?|join\s+(?:us|our\s+team)|open\s+(?:roles?|positions?)|work\s+with\s+us|hiring)/.test(
      normalized
    )
  ) {
    return "careers";
  }

  if (
    /^(?:contact|let['’]s build with certainty|get in touch|reach us|headquarters|office address)/.test(
      normalized
    )
  ) {
    return "contact";
  }

  if (/^(?:foresight in planning|home\b|welcome\b)/.test(normalized)) {
    return "home";
  }

  return null;
}

/**
 * Splits cleaned single-page Markdown into section buckets mapped to canonical anchor URLs.
 */
function splitMarkdownBySections(cleanedMarkdown) {
  const buckets = Object.fromEntries(SECTION_ORDER.map((key) => [key, []]));
  let currentSection = "home";

  const lines = cleanedMarkdown.split("\n");

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      buckets[currentSection].push("");
      continue;
    }

    const isMajorHeading = /^#{1,2}\s+/.test(trimmed);
    const isKickerLabel =
      /^(?:ABOUT ARCHEMIST|Built Around Your Operations|Experience Across Leading Organisations|Contact & Consultation|CAREERS|JOIN OUR TEAM)$/i.test(
        trimmed
      );

    if (isMajorHeading || isKickerLabel) {
      const detected = mapHeadingToSection(trimmed);
      if (detected) {
        currentSection = detected;
      }
    }

    buckets[currentSection].push(line);
  }

  return Object.fromEntries(
    SECTION_ORDER.map((key) => [
      key,
      buckets[key]
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim(),
    ])
  );
}

/**
 * Splits a section's text into ~1,500-character chunks with 200-character overlap,
 * breaking cleanly on paragraph, newline, or sentence boundaries whenever possible.
 */
function chunkSectionText(sectionText, chunkSize = CHUNK_SIZE, overlap = CHUNK_OVERLAP) {
  const clean = String(sectionText || "").trim();
  if (!clean) return [];

  if (clean.length <= chunkSize) {
    return [clean];
  }

  const chunks = [];
  let start = 0;

  while (start < clean.length) {
    let end = Math.min(start + chunkSize, clean.length);

    if (end < clean.length) {
      const slice = clean.slice(start, end);
      const minBreak = Math.floor(chunkSize * 0.6);

      const doubleNewline = slice.lastIndexOf("\n\n");
      const singleNewline = slice.lastIndexOf("\n");
      const sentenceEnd = Math.max(
        slice.lastIndexOf(". "),
        slice.lastIndexOf("? "),
        slice.lastIndexOf("! ")
      );

      if (doubleNewline >= minBreak) {
        end = start + doubleNewline;
      } else if (singleNewline >= minBreak) {
        end = start + singleNewline;
      } else if (sentenceEnd >= minBreak) {
        end = start + sentenceEnd + 1;
      }
    }

    const piece = clean.slice(start, end).trim();
    if (piece) {
      chunks.push(piece);
    }

    if (end >= clean.length) {
      break;
    }

    start = Math.max(end - overlap, start + 1);
  }

  return chunks;
}

async function fetchWebsiteMarkdown() {
  console.log(`Fetching ${WEBSITE_BASE_URL} ONCE via Jina Reader (${JINA_READER_URL})...`);
  const response = await fetch(JINA_READER_URL, {
    method: "GET",
    headers: {
      Accept: "text/plain",
    },
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(
      `Jina Reader request failed (${response.status} ${response.statusText}): ${errText.slice(0, 300)}`
    );
  }

  const rawMarkdown = await response.text();
  if (!rawMarkdown || !rawMarkdown.trim()) {
    throw new Error("Jina Reader returned empty Markdown content.");
  }

  return rawMarkdown;
}

async function main() {
  if (
    !process.env.GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY === "your_api_key_here"
  ) {
    throw new Error(
      "Missing or placeholder GEMINI_API_KEY. Set it in .env.local before running npm run ingest:website."
    );
  }

  const rawMarkdown = await fetchWebsiteMarkdown();
  const cleanedMarkdown = cleanJinaMarkdown(rawMarkdown);
  const sectionMap = splitMarkdownBySections(cleanedMarkdown);

  console.log(
    `Fetched ${rawMarkdown.length} chars -> cleaned ${cleanedMarkdown.length} chars.`
  );

  const ingestedAt = new Date().toISOString();
  const websiteChunkSpecs = [];
  const countsBySection = Object.fromEntries(SECTION_ORDER.map((key) => [key, 0]));

  for (const sectionKey of SECTION_ORDER) {
    const sectionBody =
      STRUCTURED_SECTION_OVERRIDES[sectionKey] || sectionMap[sectionKey];
    const meta = WEBSITE_SECTIONS[sectionKey];
    if (!sectionBody || sectionBody.length < 15) {
      continue;
    }

    const rawChunks = chunkSectionText(sectionBody, CHUNK_SIZE, CHUNK_OVERLAP);
    for (const piece of rawChunks) {
      const prefixedText = `Section: ${meta.section} (${meta.url})\n\n${piece}`;
      websiteChunkSpecs.push({
        section: meta.section,
        label: meta.label,
        url: meta.url,
        text: prefixedText,
      });
      countsBySection[sectionKey] += 1;
    }
  }

  if (websiteChunkSpecs.length === 0) {
    throw new Error(
      "No website chunks were extracted from Jina Reader output. Aborting without modifying vector store."
    );
  }

  // Load existing vector store and delete ONLY existing chunks where metadata.source === "website"
  const existingRecords = loadVectorStore(true);
  const preservedHrRecords = existingRecords.filter(
    (record) => record?.metadata?.source !== "website"
  );
  const removedWebsiteCount = existingRecords.length - preservedHrRecords.length;

  console.log(
    `\nPreserving ${preservedHrRecords.length} HR policy chunks (removing ${removedWebsiteCount} prior website chunks).`
  );
  console.log(
    `Generating 768-dim gemini-embedding-001 vectors for ${websiteChunkSpecs.length} website chunks...\n`
  );

  const websiteRecords = [];
  for (let i = 0; i < websiteChunkSpecs.length; i += 1) {
    const spec = websiteChunkSpecs[i];
    const embedding = await getEmbedding(spec.text, "RETRIEVAL_DOCUMENT");

    websiteRecords.push({
      id: `website-chunk-${i + 1}`,
      chunkIndex: i,
      section: spec.label,
      metadata: {
        source: "website",
        category: "company_info",
        section: spec.section,
        url: spec.url,
        ingested_at: ingestedAt,
        sectionTitle: `${spec.label} (${spec.url})`,
      },
      text: spec.text,
      embedding,
    });

    console.log(
      `  [${i + 1}/${websiteChunkSpecs.length}] website-chunk-${i + 1} (${spec.text.length} chars) — section=${spec.section} (${spec.url})`
    );
  }

  // Strip in-memory chunkStems before persisting clean JSON records
  const cleanHrRecords = preservedHrRecords.map(({ chunkStems, ...rest }) => rest);
  const mergedRecords = [...cleanHrRecords, ...websiteRecords];
  saveVectorStore(mergedRecords);

  console.log("\n=== Website Ingestion Summary (Chunk Count per Section) ===");
  for (const sectionKey of SECTION_ORDER) {
    const meta = WEBSITE_SECTIONS[sectionKey];
    console.log(
      `  - ${sectionKey.padEnd(10)} (${meta.url.padEnd(32)}): ${countsBySection[sectionKey]} chunk(s)`
    );
  }
  console.log(
    `\nSaved ${websiteRecords.length} website chunks + ${cleanHrRecords.length} HR policy chunks = ${mergedRecords.length} total chunks to data/vector-store.json.`
  );
}

main().catch((err) => {
  console.error("Website ingestion failed:", err);
  process.exit(1);
});
