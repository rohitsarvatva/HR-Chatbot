import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

const VECTOR_STORE_PATH = path.join(process.cwd(), "data", "vector-store.json");
const DATASET_OUTPUT_PATH = path.join(
  process.cwd(),
  "data",
  "intent-dataset.json",
);
const GENERATOR_MODEL = "gemini-3.1-flash-lite";
const TARGET_PER_CLASS = 80;

const CURATED_POLICY_RAG_UTTERANCES = [
  // General HR Policies v2 — Working Hours, Monsoon & Late Marks
  "what are the official working hours and lunch break timings",
  "are 1st and 3rd saturdays off during monsoon july to october",
  "what is the difference between monsoon and non monsoon late mark rules",
  "what happens on the 4th late mark in a month half day rule",
  "what is the half day cut off reporting time after 10 30 am",
  "do late marks reset at the start of each calendar month",
  "how many days a week do we work monday to saturday",
  "what is the late arrival grace timing during monsoon",

  // General HR Policies v2 — Leaves, Holidays, Carry Forward & Sandwich Leave
  "how many casual and sick leaves are employees entitled to per year",
  "is leave during probation period paid or unpaid",
  "what are the 10 public holidays including republic day maharashtra day independence day and gandhi jayanti",
  "how many unused leaves can be carried forward to the next financial year",
  "how does leave encashment work on basic salary above 10 days",
  "what is the sandwich leave rule and 3 week advance notice requirement",
  "does the 3 week sandwich leave notice apply to sick leave",
  "who sanctions leave requests and does balance guarantee approval",

  // General HR Policies v2 — Payroll, Expenses, Attire, PPE, Companion Policies
  "when is salary credited every month 7th of the month",
  "within how many days must expense reimbursement claims be submitted",
  "does an expense claim above 10000 rupees need md approval",
  "what is the dress code business casuals vs sales formal attire",
  "what is allowed under saturday casual dress code and footwear rules",
  "what are the ppe and safety footwear rules for site visits",
  "what does the travel policy cover for official company travel",
  "what are the rules in the it security policy and confidentiality nda",
  "do these hr policies apply equally to archemist and sarvatva epc",

  // Late Sitting Policy v2 — Allowances, Standing Approval, Transport & Comp-Off
  "what are the eligibility and prior approval rules for late sitting past 9 pm",
  "how much is the late sitting dinner and food allowance 200 rupees",
  "what is the late sitting travel allowance 300 rupees or 10 per km car and 6 per km bike",
  "what is standing approval for project crunch periods up to 6 occurrences per month",
  "by what time must unforeseen late sitting be ratified next working day",
  "does the company provide safe transport home after 9 pm late sitting",
  "how do comp off rules work 4 extra hours for half day and 8 extra hours for full day",
  "what is the minimum 2 extra hours per day requirement for compensatory off",
  "when are late sitting claims confirmed to hr and what is the 60 day claim limit",
  "comp-off calculation and attendance recording rules",

  // Exit Policy v1 — Notice Period, Absconding, Non-Solicitation, Assets & F&F
  "what is the notice period for confirmed employees 3 months vs probation 15 days",
  "can i take leave during my notice period loss of pay and extension",
  "what happens if an employee absconds or is absent without approval for more than 3 days",
  "what is the 12 month non solicitation clause after separation",
  "who do i email my resignation to hr gauri sarvatva email address",
  "what are the it and admin asset return and damaged laptop recovery rules at exit",
  "when does hr issue the relieving letter and how does fnf settlement work",
  "can a resigned employee buy out notice period shortfall on gross salary",
  "is a resigning employee eligible for appraisal during notice period",
  "f&f settlement and lop rules during notice period",

  // Disciplinary Action Policy v1 — Misconduct, Phishing Cards & HRD Procedure
  "what are the disciplinary actions for phishing 1st yellow card 2nd orange card 1000 fine",
  "what is the penalty for 3rd phishing offense red card 3 days unpaid suspension and 4th termination",
  "what behaviors count as workplace misconduct or violation of discipline",
  "what security incidents lead to disciplinary action such as sharing credentials or unauthorized software",
  "what is the step by step disciplinary action procedure and timeline led by manager hrd",
  "how many written warnings lead to termination under the disciplinary policy",

  // POSH Policy v1 — SHCC Members, Timelines, Appellant Committee & Confidentiality
  "who are the shcc members chair mrs vrushali kulkarni gauri potekar supriya sawant advocate sarang alandkar",
  "what is the time limit to file a posh sexual harassment complaint 3 months",
  "within how many days must the shcc complete a sexual harassment inquiry 90 days",
  "who is on the appellant committee ar jayesh kulkarni for appealing an shcc decision",
  "what actions are taken for false or malicious sexual harassment complaints",
  "how does the posh policy handle harassment involving a vendor client or third party deputee",
  "what interim relief such as transfer or 3 months leave can shcc recommend during inquiry",
  "what are the confidentiality rules and women employee late sitting safety measures under posh",
];

const CURATED_COMPANY_INFO_UTTERANCES = [
  // Company overview & about
  "tell me about archemist company overview",
  "what does archemist do and when was it founded",
  "who is the founder and managing director of archemist",
  "how many years of experience and projects does archemist have",
  "how big is the archemist team of architects and engineers",
  "what makes archemist a single point of accountability for capital projects",
  "what is archemist delivery discipline safety quality programme cost coordination",
  // Services & sectors (architecture, structural engineering, PEB, turnkey EPC)
  "what services does archemist offer",
  "tell me about archemist architecture and structural engineering capabilities",
  "does archemist handle peb industrial facilities and turnkey epc delivery",
  "which sectors and industries does archemist serve",
  "what types of industrial commercial and institutional facilities do you build",
  "explain your end to end epc and turnkey project delivery services",
  // Projects & clients
  "show me archemist clients and project references",
  "who are archemist major client organisations like atlas copco jcb shell magna",
  "what completed industrial projects has archemist delivered",
  "list some clients archemist has worked with",
  // Careers & open roles
  "are there any open roles or job openings at archemist",
  "how can i apply for careers at archemist",
  "is archemist hiring architects or structural engineers",
  "where can i check careers and open positions on the archemist website",
  // Office address & contact details
  "where is the archemist office located",
  "what is archemist headquarters address in cbd belapur navi mumbai",
  "how can i contact archemist for a project inquiry or consultation",
  "what is the google maps location and connectivity to hilton centre belapur office",
];

const CHITCHAT_UTTERANCES = [
  "hi",
  "hie",
  "hello",
  "hey",
  "hey there",
  "hello there",
  "hi rohit",
  "hello assistant",
  "good morning",
  "good afternoon",
  "good evening",
  "good night",
  "gm",
  "ga",
  "ge",
  "gn",
  "namaste",
  "namaskar",
  "thanks",
  "thank you",
  "thank you so much",
  "thanks a lot",
  "appreciate your help",
  "many thanks",
  "thx",
  "ty",
  "tysm",
  "tyvm",
  "bye",
  "goodbye",
  "see you later",
  "take care",
  "catch you later",
  "cya",
  "gtg bye",
  "brb",
  "who are you",
  "what is your name",
  "what can you do",
  "how can you help me",
  "help me",
  "how are you",
  "how are you doing",
  "how is it going",
  "how r u",
  "hru",
  "wbu",
  "whats up",
  "sup",
  "nice to meet you",
  "okay got it",
  "awesome thanks",
  "ok thanks",
  "got it thank you",
  "cool thanks",
  "great thank you",
  "alright bye",
  "no problem thanks",
  "never mind thanks",
  "nvm thx",
  "gm rohit",
  "good morning assistant",
  "good evening rohit",
  "hello again",
  "hey buddy",
  "hi there",
  "yo",
  "howdy",
  "greetings",
  "have a nice day",
  "have a great day",
  "thanks for the help",
  "much appreciated",
  "super helpful thanks",
  "perfect thank you",
  "sounds good thanks",
  "noted thanks",
  "understood thanks",
  "cheers",
  "talk to you later",
];

const DB_LOOKUP_UTTERANCES = [
  "how many leaves do i have left",
  "check my leave balance",
  "show my attendance",
  "my duty calendar",
  "remaining paid leaves",
  "late marks this month",
  "my attendance record",
  "how many sick leaves are left for me",
  "check my pending leave requests",
  "my attendance summary",
  "show my leave history",
  "how many casual leaves remaining",
  "am i marked late today",
  "my monthly attendance report",
  "check my remaining earned leaves",
  "my login time today",
  "my approved leaves this year",
  "when was my last check in",
  "how many days was i absent this month",
  "what is my current leave balance",
  "show my check in and check out logs",
  "did my leave request get approved",
  "list my upcoming approved leaves",
  "how many half days do i have this month",
  "check my attendance status for yesterday",
  "how many comp offs do i have left",
  "show my shift attendance for this week",
  "how many late arrivals do i have",
  "view my personal attendance calendar",
  "what time did i log in today",
  "how many unpaid leaves have i taken",
  "check my leave status",
  "my total working days this month",
  "show my submitted leave applications",
  "am i present on record today",
  "check my remaining balance for paid time off",
  "chk my lv bal",
  "how many cl left",
  "sl remaining",
  "my late marks rn",
  "did my pto get approved",
  "show my ot hrs",
  "shw my attn cal tdy",
  "chk my el and lop bal",
  "show my comp off balance",
  "how many late sittings did i log this month",
  "check my expense claim status",
  "did my manager approve my leave request",
  "show my payslip for last month",
  "download my latest salary slip",
  "what is my punch in time today",
  "what time did i punch out yesterday",
  "how many optional holidays have i used",
  "check my carry forward leave count",
  "show my pending expense reimbursements",
  "how many extra hours did i log this week",
  "was my comp off credited to my account",
  "check my personal leave ledger",
  "show my absences for november",
  "did my late sitting allowance get approved",
  "how many days of lop do i have this month",
  "view my team leave calendar",
  "check my biometric attendance log",
  "when did i clock in this morning",
  "how many warning letters are in my personal file",
  "show my submitted resignation status",
  "check my exit clearance status",
  "what is my approved last working day",
  "has my full and final settlement been processed",
  "show my assigned it assets list",
  "check my current shift schedule",
  "how many days remaining in my probation",
  "am i marked present yesterday",
  "show my total late marks in october",
  "check my remaining sick and casual leaves",
  "list my rejected leave requests",
  "what is my current comp off credit",
  "show my personal attendance percentage",
  "check if my regularization request is approved",
  "how many working hours did i complete today",
];

const OUT_OF_SCOPE_UTTERANCES = [
  "what is the weather in mumbai today",
  "who won the cricket match yesterday",
  "tell me a funny joke",
  "write a python script to sort a list",
  "what is the current bitcoin price",
  "recommend a good movie to watch tonight",
  "how do i make pasta carbonara",
  "translate bonjour into spanish",
  "who is the prime minister of india",
  "give me stock market tips for tomorrow",
  "book a flight ticket to delhi",
  "what is the capital of australia",
  "solve this quadratic equation for me",
  "write a short poem about rain",
  "best restaurants near bandra west",
  "how many calories are in a banana",
  "explain quantum computing in simple terms",
  "latest football transfer news",
  "how do i fix my wifi router at home",
  "suggest a weekend road trip itinerary",
  "what is the distance from earth to mars",
  "debug my react useeffect infinite loop",
  "convert 100 usd to indian rupees",
  "who directed the movie inception",
  "give me a workout plan for weight loss",
  "what are the top netflix shows right now",
  "summarize the plot of harry potter",
  "how do i train a golden retriever puppy",
  "recommend budget smartphones under 20000",
  "what time is sunset today",
  "write a birthday wish for my best friend",
  "how does photosynthesis work in plants",
  "order pizza online for dinner",
  "play some relaxing jazz music",
  "who invented the telephone",
  "what is the score of the ipl game",
  "compare iphone 16 and samsung galaxy s25",
  "how to bake a chocolate cake at home",
  "best tourist places to visit in goa",
  "what is the population of japan",
  "write a javascript function to reverse a string",
  "who won the fifa world cup in 2022",
  "explain black holes in astronomy",
  "how to invest in mutual funds in india",
  "give me a recipe for butter chicken",
  "what is the fastest car in the world",
  "translate good luck into german",
  "how many planets are in the solar system",
  "suggest books on personal finance",
  "what is the boiling point of water",
  "write a love song lyrics",
  "how do i grow tomatoes on my balcony",
  "latest bollywood box office collection",
  "who painted the mona lisa",
  "recommend noise cancelling headphones",
  "what is the gdp of germany",
  "explain how blockchain mining works",
  "best gyms near pune koregaon park",
  "how to play chess opening strategies",
  "what is the tallest mountain in the world",
  "write a sql query to join three tables",
  "tell me a riddle to solve",
  "how to meditate for beginners",
  "what is the weather forecast for london",
  "who wrote the novel 1984",
  "give me tips for learning guitar",
  "best electric scooters in india",
  "how to remove coffee stains from a shirt",
  "what is the speed of light in vacuum",
  "recommend sci fi tv series to binge",
  "how to tie a windsor knot",
  "what are the symptoms of common cold",
  "check live gold rate in mumbai",
  "write an essay about climate change",
  "who is the richest person in the world",
  "how to reset my android phone",
  "best hill stations near maharashtra",
  "explain newton laws of motion",
  "what is the square root of 144",
  "suggest a name for my new pet cat",
];

const POLICY_QUESTIONS_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          shortQuery: {
            type: Type.STRING,
            description:
              "Short, casual 3 to 5 word employee search query answered by this policy.",
          },
          naturalQuestion: {
            type: Type.STRING,
            description:
              "Natural conversational workplace question an employee would ask about this policy.",
          },
          specificRuleQuestion: {
            type: Type.STRING,
            description:
              "Specific rule, timing, role, amount, or number question directly answered by this policy.",
          },
        },
        required: ["shortQuery", "naturalQuestion", "specificRuleQuestion"],
      },
    },
  },
  required: ["questions"],
};

async function withRetry(fn, maxAttempts = 4, baseDelayMs = 800) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = String(err?.message || err || "");
      const isTransient =
        msg.includes("429") ||
        msg.includes("503") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("RESOURCE_EXHAUSTED") ||
        msg.includes("high demand");
      if (!isTransient || attempt === maxAttempts) {
        break;
      }
      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

function cleanQuestion(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim();
}

function parseJsonObject(rawText) {
  const cleaned = String(rawText || "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  return JSON.parse(cleaned);
}

async function generateQuestionsForPolicy(ai, policyName, policyChunks) {
  const digest = policyChunks
    .map(
      (chunk) =>
        `[${chunk.section || "Section"}]\n${String(chunk.text || "")
          .replace(/^\[(?:Policy|Section):[^\]]*\]\s*/i, "")
          .slice(0, 700)}`,
    )
    .join("\n\n");

  const prompt = `You are generating training utterances for an internal enterprise HR Policy chatbot for Archemist Business Consultancy Pvt. Ltd. and Sarvatva EPC & Turnkey Delivery (effective 1st December 2026).

Read these excerpts from "${policyName}":
${digest}

Generate 3 distinct question groups (each containing 1 shortQuery, 1 naturalQuestion, and 1 specificRuleQuestion — 9 unique employee questions total) covering different rules, tables, numbers, roles, and timelines in "${policyName}".

Rules:
- Do NOT mention "chunk", "PDF", "section number", or "document excerpt".
- Keep each question focused purely on company HR policies, rules, allowances, committees, or procedures (NOT asking for personal user leave balances or personal attendance records).
- Return strictly valid JSON matching the schema.`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: GENERATOR_MODEL,
      contents: prompt,
      config: {
        temperature: 0.3,
        responseMimeType: "application/json",
        responseSchema: POLICY_QUESTIONS_RESPONSE_SCHEMA,
      },
    }),
  );

  const parsed = parseJsonObject(response?.text);
  const groups = Array.isArray(parsed?.questions) ? parsed.questions : [];
  return groups.map((group) => ({
    policyName,
    shortQuery: cleanQuestion(group?.shortQuery),
    naturalQuestion: cleanQuestion(group?.naturalQuestion),
    specificRuleQuestion: cleanQuestion(group?.specificRuleQuestion),
  }));
}

function dedupeStrings(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const cleaned = cleanQuestion(item);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

/**
 * Combines curated domain-critical POLICY_RAG questions with round-robin sampled
 * Gemini-generated questions across all indexed policy chunks up to `targetCount`.
 */
function sampleBalancedPolicyQuestions(
  curatedQuestions,
  rawByChunk,
  targetCount,
) {
  const styleKeys = ["shortQuery", "naturalQuestion", "specificRuleQuestion"];
  const picked = [];
  const seen = new Set();

  function tryAdd(candidate) {
    const cleaned = cleanQuestion(candidate);
    if (!cleaned) return false;
    const norm = cleaned.toLowerCase();
    if (seen.has(norm)) return false;
    seen.add(norm);
    picked.push(cleaned);
    return true;
  }

  // 1. Prioritize curated domain-complete utterances covering all 5 HR policies
  for (const q of curatedQuestions) {
    if (picked.length >= targetCount) break;
    tryAdd(q);
  }

  // 2. Fill remaining slots round-robin across all chunks & question styles
  for (
    let pass = 0;
    pass < styleKeys.length && picked.length < targetCount;
    pass += 1
  ) {
    for (
      let idx = 0;
      idx < rawByChunk.length && picked.length < targetCount;
      idx += 1
    ) {
      const entry = rawByChunk[idx];
      const styleKey = styleKeys[(idx + pass) % styleKeys.length];
      tryAdd(entry[styleKey]);
    }
  }

  return picked;
}

async function generateCompanyInfoQuestions(ai, websiteChunks, count = 60) {
  const combinedWebsiteExcerpt = websiteChunks
    .map((c) => `[${c.metadata?.section || c.section}] ${c.text.slice(0, 500)}`)
    .join("\n\n");

  const prompt = `You are generating training utterances for a 5-class Naive Bayes intent classifier's COMPANY_INFO class.
These questions represent users asking about the public company website https://archemist.co.in/ (ARCHEMIST — Industrial Architecture, Structural Engineering, PEB & Turnkey EPC Infrastructure).

WEBSITE CONTENT:
${combinedWebsiteExcerpt || "ARCHEMIST founded in 2014 by Ar. Jayesh Kulkarni in CBD Belapur, Navi Mumbai. Services: Architecture, Structural Engineering, PEB, EPC, Turnkey project delivery. Clients: Atlas Copco, Magna, JCB, Shell, Praj, Knorr-Bremse, etc. Sections: Home, About, Sectors, Projects/Clients, Careers, Contact."}

Generate exactly ${count} diverse, realistic, natural user questions covering:
- Company overview, founding year (2014), founder (Ar. Jayesh Kulkarni), team size, delivery discipline
- Services & sectors: architecture, structural engineering, PEB (pre-engineered buildings), industrial/commercial/institutional facilities, turnkey EPC delivery
- Projects & client organisations (Atlas Copco, Magna, JCB, Shell, Praj, Stanley Black & Decker, etc.)
- Careers, hiring, open roles, joining ARCHEMIST
- Office address (Hilton Centre, CBD Belapur, Navi Mumbai), office schedule, contact/consultation, project inquiry, connectivity

STRICT RULES:
- DO NOT generate questions about internal employee HR policies (no leaves, late marks, salary credit date, notice period, exit policy, phishing cards, POSH, SHCC, comp-off, dress code).
- Keep questions short to medium length (4–16 words), natural phrasing, no markdown, no numbering.`;

  const response = await ai.models.generateContent({
    model: GENERATOR_MODEL,
    contents: prompt,
    config: {
      temperature: 0.4,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          questions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ["questions"],
      },
    },
  });

  const parsed = JSON.parse(response.text || "{}");
  return Array.isArray(parsed.questions)
    ? parsed.questions.map((q) => String(q || "").trim()).filter(Boolean)
    : [];
}

async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "your_api_key_here") {
    throw new Error(
      "Missing or placeholder GEMINI_API_KEY. Set it in .env.local before running intent:generate.",
    );
  }

  if (!fs.existsSync(VECTOR_STORE_PATH)) {
    throw new Error(
      `Vector store not found at ${VECTOR_STORE_PATH}. Run "npm run build:index" first.`,
    );
  }

  const allChunks = JSON.parse(fs.readFileSync(VECTOR_STORE_PATH, "utf-8"));
  if (!Array.isArray(allChunks) || allChunks.length === 0) {
    throw new Error("data/vector-store.json contains no chunks.");
  }

  // Isolate HR policy chunks from public website chunks so website content never leaks into POLICY_RAG
  const hrChunks = allChunks.filter(
    (chunk) => chunk?.metadata?.source !== "website",
  );
  const websiteChunks = allChunks.filter(
    (chunk) => chunk?.metadata?.source === "website",
  );

  // Group indexed HR chunks by policy_name so we make 1 fast batched Gemini call per policy
  const chunksByPolicy = new Map();
  for (const chunk of hrChunks) {
    const policyName =
      chunk.metadata?.policy_name || chunk.policyName || "HR Policy";
    if (!chunksByPolicy.has(policyName)) {
      chunksByPolicy.set(policyName, []);
    }
    chunksByPolicy.get(policyName).push(chunk);
  }

  console.log(
    `Loaded ${hrChunks.length} HR chunks (${chunksByPolicy.size} policies) + ${websiteChunks.length} website chunks from data/vector-store.json. Generating training questions via ${GENERATOR_MODEL}...`,
  );

  const ai = new GoogleGenAI({ apiKey });
  const rawPolicyRagByPolicy = [];

  let policyIdx = 0;
  for (const [policyName, policyChunks] of chunksByPolicy.entries()) {
    policyIdx += 1;
    const groups = await generateQuestionsForPolicy(ai, policyName, policyChunks);
    rawPolicyRagByPolicy.push(...groups);
    console.log(
      `  [${policyIdx}/${chunksByPolicy.size}] ${policyName} (${policyChunks.length} chunks) -> generated ${groups.length * 3} questions`,
    );
  }

  const syntheticCompanyQuestions = await generateCompanyInfoQuestions(
    ai,
    websiteChunks,
    65,
  );
  console.log(
    `  [COMPANY_INFO] Website (${websiteChunks.length} chunks) -> ${CURATED_COMPANY_INFO_UTTERANCES.length} curated + ${syntheticCompanyQuestions.length} generated questions`,
  );

  const allRawPolicyQuestions = dedupeStrings([
    ...CURATED_POLICY_RAG_UTTERANCES,
    ...rawPolicyRagByPolicy.flatMap((entry) => [
      entry.shortQuery,
      entry.naturalQuestion,
      entry.specificRuleQuestion,
    ]),
  ]);

  const companyInfoPool = dedupeStrings([
    ...CURATED_COMPANY_INFO_UTTERANCES,
    ...syntheticCompanyQuestions,
  ]);
  const chitchatPool = dedupeStrings(CHITCHAT_UTTERANCES);
  const dbLookupPool = dedupeStrings(DB_LOOKUP_UTTERANCES);
  const outOfScopePool = dedupeStrings(OUT_OF_SCOPE_UTTERANCES);

  const balancedSize = Math.min(
    TARGET_PER_CLASS,
    allRawPolicyQuestions.length,
    companyInfoPool.length,
    chitchatPool.length,
    dbLookupPool.length,
    outOfScopePool.length,
  );

  const balancedIntents = {
    POLICY_RAG: sampleBalancedPolicyQuestions(
      CURATED_POLICY_RAG_UTTERANCES,
      rawPolicyRagByPolicy,
      balancedSize,
    ),
    COMPANY_INFO: companyInfoPool.slice(0, balancedSize),
    CHITCHAT: chitchatPool.slice(0, balancedSize),
    DB_LOOKUP: dbLookupPool.slice(0, balancedSize),
    OUT_OF_SCOPE: outOfScopePool.slice(0, balancedSize),
  };

  const dataset = {
    metadata: {
      generatedAt: new Date().toISOString(),
      model: GENERATOR_MODEL,
      sourceVectorStore: "data/vector-store.json",
      sourceChunkCount: allChunks.length,
      sourceHrChunkCount: hrChunks.length,
      sourceWebsiteChunkCount: websiteChunks.length,
      sourcePolicyCount: chunksByPolicy.size,
      curatedPolicyQuestionCount: CURATED_POLICY_RAG_UTTERANCES.length,
      curatedCompanyInfoQuestionCount: CURATED_COMPANY_INFO_UTTERANCES.length,
      rawPolicyQuestionCount: allRawPolicyQuestions.length,
      samplesPerClass: balancedSize,
      totalBalancedSamples: balancedSize * Object.keys(balancedIntents).length,
    },
    intents: balancedIntents,
    rawPolicyRagByPolicy,
  };

  fs.mkdirSync(path.dirname(DATASET_OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(
    DATASET_OUTPUT_PATH,
    JSON.stringify(dataset, null, 2),
    "utf-8",
  );

  console.log(`\nSaved balanced intent dataset to ${DATASET_OUTPUT_PATH}`);
  console.log("Class distribution:");
  for (const [label, list] of Object.entries(balancedIntents)) {
    console.log(`  - ${label.padEnd(14)}: ${list.length} utterances`);
  }
}

main().catch((err) => {
  console.error("Failed to generate intent dataset:", err);
  process.exit(1);
});
