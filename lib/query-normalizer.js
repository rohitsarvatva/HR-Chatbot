import fs from "fs";
import path from "path";

const ABBREVIATIONS_JSON_PATH = path.join(
  process.cwd(),
  "data",
  "abbreviations.json"
);

const ABBREVIATIONS_MD_PRIMARY_PATH = path.join(
  process.cwd(),
  "data",
  "chatbot_abbreviations_training.md"
);

const ABBREVIATIONS_MD_REFERENCE_PATH = path.join(
  process.cwd(),
  "data",
  "chatbot_abbreviations_slang_training_reference.md"
);

const FALLBACK_DICTIONARY = {
  multiWord: {
    "how r u": "how are you",
    "hr u": "how are you",
    "who r u": "who are you",
    "comp off": "compensatory off",
    "f & f": "full and final settlement",
    "site eng": "site engineer",
    "n/p": "no problem",
    "i'm": "i am",
    whats: "what is",
    "what's": "what is",
  },
  singleWord: {
    u: "you",
    r: "are",
    ur: "your",
    pls: "please",
    plz: "please",
    thx: "thanks",
    ty: "thank you",
    gm: "good morning",
    gn: "good night",
    hru: "how are you",
    idk: "i do not know",
    rn: "right now",
    asap: "as soon as possible",
    chk: "check",
    whr: "where",
    lv: "leave",
    bal: "balance",
    cl: "casual leave",
    sl: "sick leave",
    el: "earned leave",
    pto: "paid time off",
    wfh: "work from home",
    ot: "overtime",
    compoff: "compensatory off",
    "comp-off": "compensatory off",
    fnf: "full and final settlement",
    "f&f": "full and final settlement",
    lop: "loss of pay",
    ppe: "personal protective equipment",
    epc: "sarvatva epc and turnkey delivery",
    shcc: "sexual harassment complaint committee",
    posh: "prevention of sexual harassment",
    md: "managing director",
    hrd: "human resources department",
    dsr: "daily site report",
    gfc: "good for construction",
    po: "purchase order",
    rev: "revision",
    ist: "indian standard time",
  },
};

let cachedRuntime = null;

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Parses `key: "value"` entries from the JS code block inside
 * `chatbot_abbreviations_slang_training_reference.md` (or `chatbot_abbreviations_training.md`)
 * so any additions to the markdown reference are automatically picked up at startup.
 */
function parseMarkdownAbbreviationEntries() {
  const parsedSingle = {};
  const parsedMulti = {};

  let content = null;
  try {
    if (fs.existsSync(ABBREVIATIONS_MD_PRIMARY_PATH)) {
      content = fs.readFileSync(ABBREVIATIONS_MD_PRIMARY_PATH, "utf-8");
    } else if (fs.existsSync(ABBREVIATIONS_MD_REFERENCE_PATH)) {
      content = fs.readFileSync(ABBREVIATIONS_MD_REFERENCE_PATH, "utf-8");
    }
  } catch (error) {
    console.error(
      "[QueryNormalizer] Failed to read markdown dictionary:",
      error
    );
    return { multiWord: parsedMulti, singleWord: parsedSingle };
  }

  if (!content) {
    return { multiWord: parsedMulti, singleWord: parsedSingle };
  }

  const codeBlockMatch = content.match(
    /const\s+ABBREVIATION_MAP\s*=\s*\{([\s\S]*?)\};/
  );
  if (codeBlockMatch && codeBlockMatch[1]) {
    const entryRegex =
      /^\s*(?:"([^"]+)"|'([^']+)'|([a-z0-9_]+))\s*:\s*"([^"]+)"\s*,?\s*$/gim;
    let match;
    while ((match = entryRegex.exec(codeBlockMatch[1])) !== null) {
      const key = (match[1] || match[2] || match[3] || "")
        .trim()
        .toLowerCase();
      const val = (match[4] || "").trim().toLowerCase();
      if (!key || !val) continue;
      if (key.includes(" ") || key.includes("/")) {
        parsedMulti[key] = val;
      } else {
        parsedSingle[key] = val;
      }
    }
  }

  return { multiWord: parsedMulti, singleWord: parsedSingle };
}

/**
 * Loads `data/abbreviations.json` merged with any parsed markdown dictionary
 * once at server startup and precompiles multi-word phrase patterns.
 */
function loadDictionaryRuntime() {
  if (cachedRuntime) {
    return cachedRuntime;
  }

  const mdDict = parseMarkdownAbbreviationEntries();
  let jsonDict = null;

  if (fs.existsSync(ABBREVIATIONS_JSON_PATH)) {
    try {
      const raw = fs.readFileSync(ABBREVIATIONS_JSON_PATH, "utf-8");
      jsonDict = JSON.parse(raw);
    } catch (error) {
      console.error(
        "[QueryNormalizer] Failed to load data/abbreviations.json; using fallback:",
        error
      );
    }
  }

  const multiWord = {
    ...FALLBACK_DICTIONARY.multiWord,
    ...mdDict.multiWord,
    ...(jsonDict?.multiWord || {}),
  };

  const singleWord = {
    ...FALLBACK_DICTIONARY.singleWord,
    ...mdDict.singleWord,
    ...(jsonDict?.singleWord || {}),
  };

  // Sort multi-word phrases longest-first so specific phrases expand before shorter sub-phrases
  const multiWordEntries = Object.entries(multiWord)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([phrase, expansion]) => ({
      phrase,
      expansion,
      regex: new RegExp(
        `(?<![a-z0-9_/@+])${escapeRegex(phrase).replace(/\s+/g, "\\s+")}(?![a-z0-9_/@+])`,
        "gi"
      ),
    }));

  cachedRuntime = {
    multiWord,
    singleWord,
    multiWordEntries,
  };

  return cachedRuntime;
}

// Initialize once at module load for sub-millisecond O(1) lookup at runtime
loadDictionaryRuntime();

export function getAbbreviationDictionary() {
  const { multiWord, singleWord } = loadDictionaryRuntime();
  return { multiWord, singleWord };
}

/**
 * Step 0 NLP Query Normalizer:
 * 1. Lowercases, trims extra spaces, and strips redundant punctuation while keeping
 *    meaningful symbols (`@`, `/`, `+`, `-`, `&`, `:`, `'`).
 * 2. Expands multi-word shorthand phrases first (e.g., "how r u" -> "how are you",
 *    "comp off" -> "compensatory off").
 * 3. Expands single-word abbreviations via O(1) dictionary lookup on clean word tokens
 *    (protecting route paths like `/hr`, shortcut combos like `ctrl+k`, `@mentions`,
 *    and time suffixes like `6 pm`).
 *
 * @param {string} rawQuery
 * @returns {{ originalQuery: string, normalizedQuery: string }}
 */
export function normalizeUserQuery(rawQuery) {
  const originalQuery = typeof rawQuery === "string" ? rawQuery : "";
  if (!originalQuery.trim()) {
    return { originalQuery, normalizedQuery: "" };
  }

  const { singleWord, multiWordEntries } = loadDictionaryRuntime();

  // 1. Lowercase, keep meaningful symbols (@, /, +, -, &, :, '), strip redundant punctuation
  let cleaned = originalQuery
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s@/+&:,'-]/gu, " ")
    .replace(/,/g, " ")
    // Strip standalone apostrophes or trailing punctuation while keeping contractions like "i'm", "can't"
    .replace(/(^|\s)'+|'+(\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) {
    return { originalQuery, normalizedQuery: "" };
  }

  // 2. Expand multi-word phrases first (longest-first)
  for (const { regex, expansion } of multiWordEntries) {
    cleaned = cleaned.replace(regex, expansion);
  }

  // 3. Expand single-word tokens via O(1) hash lookup
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const expandedTokens = tokens.map((token, index) => {
    // Protect route paths (/hr, /api/webhooks/blocker), @mentions, and keyboard combos (ctrl+k)
    if (
      token.startsWith("/") ||
      token.startsWith("@") ||
      token.includes("/") ||
      token.includes("+")
    ) {
      return token;
    }

    // Protect time-of-day suffixes like "06:30 pm" or "6 pm" from expanding `pm` -> "project manager"
    if (token === "pm" && index > 0 && /^\d{1,2}(?::\d{2}(?::\d{2})?)?$/.test(tokens[index - 1])) {
      return token;
    }

    // Protect already-expanded or entity-qualified "sarvatva epc ..." from recursive expansion
    if (token === "epc" && index > 0 && tokens[index - 1] === "sarvatva") {
      return token;
    }

    // Preserve hyphenated words like "clock-in" or "full-time" if not an exact dictionary key
    if (Object.prototype.hasOwnProperty.call(singleWord, token)) {
      return singleWord[token];
    }

    return token;
  });

  const normalizedQuery = expandedTokens.join(" ").replace(/\s+/g, " ").trim();

  return {
    originalQuery,
    normalizedQuery,
  };
}
