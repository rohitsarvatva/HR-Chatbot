# HR Policy RAG Chatbot (Rohit AI) — Detailed Technical Walkthrough

This walkthrough provides an end-to-end architectural and code-level tour of the **HR Policy RAG Chatbot (`Rohit AI`)**, a standalone Next.js application built to answer employee questions strictly from the **5 official HR policy documents** (effective **1st December 2026**, **54 indexed chunks**) applicable equally to **Archemist Business Consultancy Pvt. Ltd.** and **Sarvatva EPC & Turnkey Delivery**:
- **General HR Policies (`v2.0`)** — 10 chunks
- **Late Sitting Policy (`v2.0`)** — 7 chunks
- **Exit Policy (`v1.0`)** — 6 chunks
- **Disciplinary Action Policy (`v1.0`)** — 10 chunks
- **Prevention of Discrimination & Sexual Harassment Policy (`v1.0`)** — 21 chunks

---

## 1. Executive Summary & Design Philosophy

The chatbot is designed around five core engineering principles:

1. **Zero-Hallucination Grounding**: Factual answers are grounded exclusively in retrieved policy excerpts (`<retrieved_policy_context>`) at `temperature: 0.1` with Adaptive Scope & Zero-Filler prompting. If retrieval fails the similarity threshold (`0.55`), the server returns a natural fallback without invoking Gemini generation.
2. **Sub-Millisecond Cost-Saving Fast-Paths**: Input security checks, abbreviation normalization, and a serialized 4-class Naive Bayes intent classifier run locally in memory (`< 2 ms`) before touching any Gemini API endpoint. Casual chitchat, abusive/injection inputs, and high-margin off-topic questions terminate with **0 embedding calls and 0 LLM calls**.
3. **Zero External Vector Database Overhead**: Policy chunks, section metadata, and 768-dimension embeddings live in a pre-built local JSON store ([vector-store.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/vector-store.json)), loaded once per Node/serverless lifecycle and enriched in memory with precomputed Porter stems (`chunkStems`) and a query-embedding cache.
4. **Defense-in-Depth Guardrails**: A 3-layer middleware ([guardrails.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/guardrails.js)) protects input (length, invisible Unicode smuggling, prompt injection, moderation), prompt structure (XML untrusted-data boundaries + Gemini safety thresholds), and output (secret & Indian/corporate PII redaction).
5. **Clean Embeddable UX with Dual Persistence**: A bottom-right floating popover widget (`Rohit AI • Personal Assistant`) hides internal chunk IDs/scores, starts fresh on reload/launcher open, preserves browser history and selective durable user memory in `localStorage`, and seamlessly upgrades to Supabase persistence when configured.

### Technology Stack & Runtime Configuration

| Layer | Technology / Package | Purpose & Key Configuration |
| --- | --- | --- |
| **Framework** | Next.js `16.4.6` (App Router), React `19.3.1` | Full-stack UI + Route Handlers; [next.config.mjs](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/next.config.mjs) sets `serverExternalPackages: ["pdf-parse", "natural"]` and `outputFileTracingIncludes` for `./data/**/*` |
| **Styling** | Tailwind CSS `4.3.5` | Popover widget and responsive layout in [page.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/page.js) |
| **Embeddings** | Google Gemini `gemini-embedding-001` (`@google/genai` `^3.4.0`) | 768-dim vectors (`RETRIEVAL_DOCUMENT` at index time, `RETRIEVAL_QUERY` at runtime) |
| **Generation & Routing** | `GEMINI_CHAT_MODEL` / `GEMINI_ROUTING_MODEL` (default `gemini-3.1-flash-lite`) | Failover stream chain (`CHAT_MODEL` → `gemini-3.5-flash-lite` → `gemini-3.8-flash`) + JSON follow-up rewriting |
| **Local NLP** | `natural` `^8.2.6` (direct submodules) | `bayes_classifier.js`, `porter_stemmer.js`, `regexp_tokenizer.js` (`WordTokenizer`), `jaro-winkler_distance.js` (strictly server-side; bypasses `SentimentAnalyzer`/`afinn-165` for Vercel serverless compatibility) |
| **PDF Parsing** | `pdf-parse` `^2.4.5` | Offline text extraction from `archemist-studio-os-policy.pdf` |
| **Persistence** | Browser `localStorage` + optional `@supabase/supabase-js` `^2.119.2` | Local sessions & durable facts; optional `user_profiles`, `chatbot_sessions`, `chatbot_messages` tables |

### High-Level System Architecture

```mermaid
flowchart TD
    subgraph Offline["Offline Build & Training Pipelines"]
        PDF["5 HR Policy Docs in private-docs/ (.docx/.pdf)"] --> BI["scripts/build-index.js"]
        BI -->|"Table-preserving XML/PDF + chunkPolicySections (<=1200, 150 overlap) + gemini-embedding-001"| VS["data/vector-store.json (54 chunks, 768-dim)"]
        VS --> GID["scripts/generate-intent-data.js"]
        GID -->|"Curated 5-policy queries + batched gemini-3.1-flash-lite JSON"| IDS["data/intent-dataset.json (320 samples)"]
        ABBR["data/abbreviations.json (169 entries)"] --> TI["scripts/train-intent.js"]
        IDS --> TI
        TI -->|"Unigram + Bigram Porter-stemmed BayesClassifier"| IM["data/intent-model.json (2,063 features)"]
    end

    subgraph Runtime["Online Request Runtime (Next.js App Router)"]
        UI["Floating Popover UI (app/page.js)"] -->|"POST /api/chat (NDJSON)"| GA["Layer A: inspectUserInput()"]
        GA -->|"Blocked"| BLK["Opaque Refusal Stream (0 API calls)"]
        GA -->|"Allowed"| QN["Step 0: normalizeUserQuery()"]
        QN --> IC["Naive Bayes classifyIntent()"]
        IC -->|"CHITCHAT (>= 2.0x)"| CC["Deterministic Chitchat Stream (0 API calls)"]
        IC -->|"OUT_OF_SCOPE (>= 1.75x)"| OOS["Fast Out-of-Scope Deflection (0 API calls)"]
        IC -->|"POLICY_RAG / DB_LOOKUP / Borderline"| RW{"needsContextRewrite()?"}
        RW -->|"Yes"| LLM_RW["routeAndRewrite() (Temp 0 JSON + Memory Fact)"]
        RW -->|"No"| RAG["3-Step Category-Filtered Hybrid RAG"]
        LLM_RW --> RAG
        VS -.->|"Cached in RAM + chunkStems"| RAG
        IM -.->|"Restored at startup"| IC
        ABBR -.->|"Cached O(1) map"| QN
        RAG -->|"0 Chunks >= 0.55"| NM["Natural No-Match Fallback (0 LLM calls)"]
        RAG -->|"Top-3 Chunks"| GEN["Layer B: XML Prompt + Gemini Stream (Temp 0.1)"]
        GEN --> RED["Layer C: sanitizeAssistantOutput()"]
        RED -->|"NDJSON sources + text"| UI
        UI <-->|"Sessions & Memory"| LS["Browser localStorage"]
        GEN -.->|"Optional"| SB["Supabase (chatbot_sessions & chatbot_messages)"]
    end
```

---

## 2. Repository Map

| Path | Role |
| --- | --- |
| [app/page.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/page.js) | Client-side embeddable website shell, floating circular avatar launcher, 2-tab popover (`Chat`/`History`), thumbs-down feedback buttons, Policy Gaps links, NDJSON stream reader, and `localStorage` state management |
| [app/admin/insights/page.tsx](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/admin/insights/page.tsx) | Admin **Policy Gaps** dashboard displaying unresolved counts by `miss_reason`, **"Run K-Means Clustering"** trigger, ranked cluster cards, and **"Mark Resolved"** actions |
| [app/layout.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/layout.js) | Root Next.js layout (`HR Policy RAG Chatbot`) |
| [app/api/chat/route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js) | Main conversational orchestration endpoint: Layer A guardrails, Step 0 normalization, Naive Bayes routing, fast-paths, non-blocking missed-query logging (`after()` for low-score/zero-match, `OUT_OF_SCOPE`, and post-LLM `isMissingPolicyReply` fallbacks), context rewriting, hybrid RAG, Layer B/C generation & redaction, NDJSON streaming |
| [app/api/chat/feedback/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/feedback/route.ts) | Non-blocking `POST` endpoint handling `THUMBS_UP` and `THUMBS_DOWN` feedback (logs `THUMBS_DOWN` to `chatbot_missed_queries` and updates the authenticated employee's isolated `chatbot_user_memory`) |
| [app/api/chat/preferences/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/preferences/route.ts) | Per-user `GET` / `PATCH` / `DELETE` endpoint allowing each authenticated employee to view, add/remove individual rules, or reset their own `chatbot_user_memory` rules via the **"My Preferences"** drawer |
| [lib/feedback-memory.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/feedback-memory.ts) | Per-user adaptive feedback detector (`detectFeedbackSignal`, `detectAndProcessFeedback`), Gemini style-rule extraction with conflict pruning (max 5 rules), `getUserMemoryPrompt(userId)`, and `resetUserMemory(userId)` |
| [app/api/admin/cluster-misses/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/admin/cluster-misses/route.ts) | `GET` / `POST` / `PATCH` admin API running dependency-free K-Means++ clustering, `gemini-3.1-flash-lite` gap labeling, and cluster resolution |
| [lib/missed-query-logger.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/missed-query-logger.ts) | Non-blocking async logger (`logMissedQuery`) with automatic 768-dim `gemini-embedding-001` generation and pgvector formatting |
| [lib/kmeans.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/kmeans.ts) | Pure TypeScript K-Means++ (Euclidean distance, max 50 iterations, seeded lowest-inertia restarts) & pgvector parser |
| [app/api/ingest/route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/ingest/route.js) | `GET` / `POST` warm-up & status endpoint loading `data/vector-store.json` into memory |
| [app/api/history/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/history/route.ts) | Optional Supabase `GET` endpoint listing an employee's `chatbot_sessions` |
| [app/api/history/session/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/history/session/route.ts) | Optional Supabase `POST` endpoint creating a new session |
| [app/api/history/session/[id]/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/history/session/%5Bid%5D/route.ts) | Optional Supabase `GET` (with chunk hydration) and `DELETE` for a specific session |
| [lib/guardrails.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/guardrails.js) | 3-layer security & privacy middleware (`inspectUserInput`, `ANTI_INJECTION_SYSTEM_DIRECTIVE`, `GEMINI_SAFETY_SETTINGS`, `sanitizeAssistantOutput`) |
| [lib/query-normalizer.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/query-normalizer.js) | Step 0 abbreviation & slang expander (`normalizeUserQuery`) loading `data/abbreviations.json` + markdown reference |
| [lib/intent-features.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/intent-features.js) | Shared training/runtime feature extractor (`normalizeIntentText`, `extractIntentFeatures`) |
| [lib/intent-classifier.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/intent-classifier.js) | Startup-restored Naive Bayes classifier (`classifyIntent`) with probability normalization and margin guardrails |
| [lib/nlp-matcher.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/nlp-matcher.js) | Stopword-filtered `PorterStemmer` + `JaroWinklerDistance` fuzzy keyword bonus scorer |
| [lib/rag-engine.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/rag-engine.js) | PDF glyph normalizer, section-aware chunker, deterministic metadata tagger, category detector, Gemini embeddings, and 3-step category-filtered hybrid search |
| [lib/system-prompt.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/system-prompt.js) | Single-source-of-truth dual-entity `BASE_SYSTEM_INSTRUCTION` & `formatRetrievedPolicyContext()` shared by `/api/chat` and `scripts/run-policy-test-suite.js` |
| [tests/hr-eval-dataset.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/tests/hr-eval-dataset.json) | Consolidated 31-case ground-truth evaluation dataset evaluated live via `scripts/run-hr-eval.js` (**100.0% mean accuracy**, **31/31** retrieval & intent in `tests/hr-eval-results.json`) and exported with Chatbot Answers & Accuracy % to [tests/hr-eval-dataset.pdf](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/tests/hr-eval-dataset.pdf) |
| [data/policy-test-dataset.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/policy-test-dataset.json) | 11-query end-to-end HR policy evaluation dataset (2 per policy file + companion Travel/IT Security Policy edge case; verified **11/11 = 100.0%** via `scripts/run-policy-test-suite.js`) |
| [lib/supabaseServer.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/supabaseServer.ts) | Cached Supabase service-role client and `getEmployeeByEmail()` lookup against `user_profiles` |
| [scripts/build-index.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/build-index.js) | Rebuilds `data/vector-store.json` from the policy PDF |
| [scripts/generate-intent-data.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/generate-intent-data.js) | Generates balanced 4-class `data/intent-dataset.json` from indexed chunks using Gemini structured JSON |
| [scripts/train-intent.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/train-intent.js) | Trains and serializes `natural.BayesClassifier` to `data/intent-model.json` |
| [data/vector-store.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/vector-store.json) | 18 pre-embedded policy chunks (768-dim vectors + structured metadata) |
| [data/abbreviations.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/abbreviations.json) | 9 multi-word phrases + 152 single-word shorthand/domain expansions |
| [data/intent-dataset.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/intent-dataset.json) | 176 balanced training utterances (44 per class) + raw per-chunk questions |
| [data/intent-model.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/intent-model.json) | Serialized Naive Bayes model (`1,039` learned unigram + bigram features) |
| [docs/Walkthrough.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/Walkthrough.md) | Living end-to-end technical walkthrough kept updated alongside `README.md` and `Brag.md` on every change |
| [docs/PRD.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/PRD.md) | Product Requirements Document (vision, personas, FR-1..FR-9, NFRs, benchmarks, API contracts, roadmap) |
| [docs/WORKFLOW.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/WORKFLOW.md) | End-to-end offline, online `/api/chat` (6 exit paths), client state machine, and operational maintenance workflows |
| [docs/AGENT_LOGIC.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/AGENT_LOGIC.md) | Waterfall Hybrid Agent decision architecture, scoring math, guardrail rules, memory logic, prompt spec, and concrete traces |
| [docs/MINDMAP.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/MINDMAP.md) | Visual Mermaid and hierarchical architecture mindmap across all 8 pillars and runtime decision branches |
| [docs/mindmap.html](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/mindmap.html) | Standalone offline interactive HTML mindmap explorer (open directly in any browser, includes Light/Dark toggle) |

---

## 3. Offline Pipelines: Indexing & Intent Training

Whenever the source HR policy PDF changes, two offline pipelines prepare all artifacts needed for fast runtime execution.

### 3.1 Pipeline A — PDF Ingestion, Chunking, Metadata Tagging & Embedding

Implemented in [scripts/build-index.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/build-index.js) and [lib/rag-engine.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/rag-engine.js#L407-L703):

1. **PDF Resolution & Text Extraction** ([build-index.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/build-index.js#L41-L87)):
   - Checks `private-docs/archemist-studio-os-policy.pdf` first, then falls back to `data/archemist-studio-os-policy.pdf`.
   - Extracts raw text and page count via `pdf-parse` (supporting both the `PDFParse` class API in `v2.4.5` and legacy default function exports).
2. **Custom PDF Glyph Normalization** (`normalizePdfGlyphs` in [rag-engine.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/rag-engine.js#L410-L417)):
   - Fixes custom PDF font Private Use Area glyphs back to standard ASCII: `\uE081` → `(`, `\uE082` → `)`, `\uE092` → `:`, and `\uE087` → `@`. Without this step, timestamps like `09:30`, routes, and `@mention` tokens would be corrupted.
3. **Section- & Sentence-Aware Chunking** (`chunkText` in [rag-engine.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/rag-engine.js#L422-L620)):
   - Strips page footers (`-- N of M --`) and stray `"None"` lines.
   - Tracks hierarchical headings via `detectHeading()` (`Section N: ...` as major section; `1. ...` as subsection; plus uppercase/control headers while excluding status tokens like `PRESENT`, `LATE`, `ABSENT`).
   - Accumulates paragraphs within the same heading (and merges very short adjacent blocks under `420` chars when combined length `<= 900`), then splits long blocks cleanly at sentence/bullet boundaries (`targetSize = 750`, `maxSize = 900`) via `splitBySentences()`.
   - Prepends `[Section: <Heading>] ` to every chunk so both the embedding vector and keyword matcher carry section context.
4. **Zero-LLM Deterministic Metadata Tagging** (`detectChunkCategory`, `detectDocVersion`, `buildChunkMetadata` in [rag-engine.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/rag-engine.js#L177-L273)):
   - Parses `Version: vX.Y` from the document (`v2.0`).
   - Maps each chunk's heading (with a `CATEGORY_KEYWORDS` regex fallback) to one of 7 topic categories — intentionally **without** any `allowedRoles` or RBAC restrictions so retrieval stays stateless and universally accessible.
5. **768-Dim Embeddings & Persistence** (`getEmbedding` & `saveVectorStore` in [rag-engine.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/rag-engine.js#L643-L703)):
   - Calls `gemini-embedding-001` with `taskType: "RETRIEVAL_DOCUMENT"` and `outputDimensionality: 768`, wrapped in exponential-backoff `withRetry()` (4 attempts on HTTP `429`/`503`).
   - Persists all 18 records to [vector-store.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/vector-store.json).

#### Current Indexed Corpus Inventory (`data/vector-store.json`)

| Category | Count | Chunk IDs | Coverage in Archemist Studio OS v1 (v2.0) |
| --- | :---: | --- | --- |
| `overview` | 1 | `chunk-1` | Document control, shift window (`09:30 AM – 06:30 PM IST`), session policy, 8 supported access roles |
| `navigation_attendance` | 3 | `chunk-2` – `chunk-4` | `/login` attendance logging & late threshold, tab-close auto-logout & refresh guard, `Ctrl+K` / `Cmd+K` global command palette & navigation |
| `hr_admin` | 6 | `chunk-5` – `chunk-10` | Employee onboarding/offboarding (`/api/hr/create-user`, `/api/hr/delete-user`), real-time attendance calendar, employee dossier & session logs, multi-tier leave approval & delegation workflow (`pending_hr`), bulk CSV import (`/admin`, `/api/admin/csv-import`) |
| `site_dsr` | 3 | `chunk-11` – `chunk-13` | Multi-photo DSR submission (`/dsr`), site blocker reporting & `/api/webhooks/blocker` alerts, DSR history & lightbox gallery |
| `architecture_design` | 1 | `chunk-14` | GFC/CAD/3D drawing revisions, `@mention` cross-department handovers, project activity logging |
| `procurement_vendor` | 2 | `chunk-15` – `chunk-16` | Procurement lifecycle (indent → PO → delivery), vendor directory & rate management |
| `troubleshooting_faq` | 2 | `chunk-17` – `chunk-18` | Common staff errors, browser/session FAQs, troubleshooting steps |

### 3.2 Pipeline B — PDF-Driven Intent Dataset Generation & Naive Bayes Training

Implemented in [scripts/generate-intent-data.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/generate-intent-data.js), [scripts/train-intent.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/train-intent.js), and [lib/intent-features.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/intent-features.js):

1. **Dataset Generation (`npm run intent:generate`)**:
   - Reads all 18 chunks from `data/vector-store.json` and calls `gemini-3.1-flash-lite` (`temperature: 0.3`, strict `responseSchema`) to synthesize 3 distinct employee questions per chunk: `shortQuery` (3–5 words), `naturalQuestion`, and `specificRuleQuestion` (yielding 52 unique raw policy questions).
   - Uses round-robin style sampling (`sampleBalancedPolicyQuestions`) to balance `POLICY_RAG` against curated `CHITCHAT`, `DB_LOOKUP`, and `OUT_OF_SCOPE` pools (36/class base, later augmented with 8 shorthand utterances per class → **44 samples/class, 176 total** in [intent-dataset.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/intent-dataset.json)).
2. **Shared Feature Extraction ([intent-features.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/intent-features.js#L14-L49))**:
   - Runs `normalizeUserQuery(text)` first so training and runtime share the exact same canonical vocabulary.
   - Tokenizes and stems with `PorterStemmer.tokenizeAndStem(normalized, true)` — **deliberately keeping stopwords** (`true`), unlike the RAG keyword matcher. Retaining stopwords preserves high-signal conversational phrases (`"who are you"`, `"how are you"`) and personal-data pronouns (`"my attendance"`, `"my leave balance"`).
   - Emits all unigrams plus adjacent bigrams (`${u[i]}_${u[i+1]}`).
3. **Model Training & Serialization (`npm run intent:train`)**:
   - Feeds every utterance's feature vector into `natural.BayesClassifier`, calls `classifier.train()`, and serializes the learned model (`1,039` unigram + bigram features) to [intent-model.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/intent-model.json).

---

## 4. End-to-End Request Lifecycle (`POST /api/chat`)

Every user message traverses a deterministic multi-stage funnel in [app/api/chat/route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L537-L943). Fast-path exits short-circuit early to minimize latency and API spend.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as Popover UI (app/page.js)
    participant API as POST /api/chat
    participant Guard as Guardrails (Layer A & C)
    participant Norm as QueryNormalizer (Step 0)
    participant NB as Naive Bayes Router
    participant RAG as Category-Filtered Hybrid RAG
    participant Gemini as Google Gemini API
    participant DB as Supabase (Optional)

    User->>UI: Submits message
    UI->>API: POST { question, messages, longTermMemory, userEmail, sessionId }
    API->>Guard: inspectUserInput(rawQuestion)
    alt Blocked (Length > 1500 / Prompt Injection / Abuse)
        Guard-->>API: allowed: false, blockedReason, safeReply
        API-->>UI: NDJSON sources(BLOCKED) + text(safeReply)
    else Allowed
        API->>DB: Verify employee email & session ownership (if configured)
        API->>Norm: normalizeUserQuery(sanitizedText)
        Norm-->>API: { originalQuery, normalizedQuery }
        API->>NB: classifyIntent(effectiveQuestion)
        NB-->>API: { intent, confidence, runnerUpIntent, confidenceMargin }
        API->>DB: Insert user message (originalQuery)
        alt intent == CHITCHAT (>= 2.0x margin)
            API-->>UI: NDJSON sources(CHITCHAT) + text(deterministic reply)
        else intent == OUT_OF_SCOPE (>= 1.75x margin)
            API-->>UI: NDJSON sources(FAST_OUT_OF_SCOPE) + text(deflection)
        else POLICY_RAG / DB_LOOKUP / Borderline
            opt needsContextRewrite() is true
                API->>Gemini: routeAndRewrite() [temp=0 JSON]
                Gemini-->>API: { intent, rewrittenQuery, newMemoryFact }
            end
            API->>RAG: searchPolicyChunks(rewrittenQuery)
            Note over RAG: Step A: Category pre-filter<br/>Step B: 768-dim cosine + Porter/JW bonus<br/>Step C: Safe fallback if <2 matches or top<0.55
            RAG-->>API: Top-K chunks (<=3, score >=0.55)
            API-->>UI: NDJSON sources(POLICY, chunks, rewrittenQuery, newMemoryFact)
            alt 0 chunks matched
                API-->>UI: NDJSON text(NO_MATCH_FALLBACK)
            else 1-3 chunks matched
                API->>Gemini: generateContentStream() [Layer B XML Prompt, temp=0.1]
                Gemini-->>API: Token chunks (buffered server-side)
                API->>Guard: sanitizeAssistantOutput(accumulatedText)
                Guard-->>API: Redacted reply (secrets & PII masked)
                API-->>UI: NDJSON text(cleanReply)
                API->>DB: Insert assistant message & update session timestamp
            end
        end
    end
```

### Stage 1: Request Parsing & Short-Term Context Filtering
- **Location**: [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L172-L226), [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L539-L559)
- Extracts `question`, `userEmail`, `sessionId`, `messages` (trimmed to the **last 6 turns** by `normalizeMessages`), and `longTermMemory` (trimmed to the **last 20 non-empty strings**).
- `buildPriorPolicyMessages()` isolates prior user–assistant pairs that actually cited policy chunks (`matchedChunks.length > 0`) and were **not** `CHITCHAT`. This guarantees that an earlier `"hi"` or unanswerable turn never contaminates follow-up query rewriting.

### Stage 2: Layer A — Input Security & Moderation Guardrail
- **Location**: [guardrails.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/guardrails.js#L89-L135), invoked at [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L562-L623)
- Runs synchronously (`< 1 ms`) **before** normalization, embeddings, or LLM calls:
  1. **Invisible Unicode Stripping**: Removes zero-width characters (`\u200B-\u200D`, `\uFEFF`) and Unicode Tags (`U+E0000–U+E007F`) used to smuggle hidden jailbreaks.
  2. **Payload Length Limit (`INPUT_TOO_LONG`)**: Rejects raw or stripped inputs exceeding `1,500` characters (`MAX_INPUT_LENGTH`).
  3. **Prompt Injection & Secret Extraction (`PROMPT_INJECTION`)**: Tests 13 regex rules catching instruction overrides (`"ignore all previous instructions"`), jailbreak hijacks (`"DAN"`, `"developer mode"`, `"bypass safety"`), and secret exfiltration (`"reveal system prompt"`, `"dump database"`, `"show all salaries"`, `"GEMINI_API_KEY"`, `"SUPABASE_SERVICE_ROLE_KEY"`).
  4. **Content Moderation (`CONTENT_MODERATION`)**: Blocks severe profanity/abuse (including Hindi/Hinglish slurs), hate speech, violent threats, and self-harm prompts.
- Blocked turns log `[Guardrail] blockedReason=...`, optionally store a redacted placeholder `[BLOCKED:<reason>]` in Supabase, and return an opaque refusal via `createGuardrailBlockedStreamResponse()`.

### Stage 3: Optional Supabase Auth & Session Verification
- **Location**: [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L564-L590), [supabaseServer.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/supabaseServer.ts#L12-L53)
- Only activates if `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `userEmail`, and `sessionId` are all present.
- Looks up the staff member in `user_profiles` (case-insensitive email) and verifies `chatbot_sessions` ownership (`id` + `user_id`). On any failure or missing config, it cleanly falls back to stateless/browser-only mode without breaking chat functionality.

### Stage 4: Step 0 — Query Abbreviation & Slang Normalization
- **Location**: [query-normalizer.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/query-normalizer.js#L189-L261), [abbreviations.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/abbreviations.json)
- Loaded once at module initialization by merging `FALLBACK_DICTIONARY`, any parsed `ABBREVIATION_MAP` entries from [chatbot_abbreviations_slang_training_reference.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/chatbot_abbreviations_slang_training_reference.md), and `data/abbreviations.json` (**9 multi-word phrases + 152 single-word abbreviations**).
- Normalization sequence:
  1. Lowercases and strips extraneous punctuation while preserving meaningful domain characters (`@`, `/`, `+`, `-`, `&`, `:`, `'`).
  2. Expands **multi-word phrases longest-first** using negative lookaround boundaries (`(?<![a-z0-9_/@+])...(?![a-z0-9_/@+])`), e.g. `"how r u"` → `"how are you"`, `"comp off"` → `"compensatory off"`.
  3. Expands **single-word tokens in $O(1)$** hash lookups (`"cl"` → `"casual leave"`, `"dsr"` → `"daily site report"`, `"gfc"` → `"good for construction"`, `"whr"` → `"where"`).
- **Protected Tokens**: Skips single-word expansion for route paths (`/hr`, `/api/webhooks/blocker`), `@mentions`, keyboard shortcuts (`ctrl+k`), and time-of-day suffixes (`06:30 pm` does **not** expand `pm` → `"project manager"`).
- **Idempotency**: Verified across all 161 entries (`normalize(normalize(x)) === normalize(x)`). Note that the user's *original* message is still persisted to Supabase `chatbot_messages`, while `effectiveQuestion` feeds classification, rewriting, and retrieval.

### Stage 5: Sub-Millisecond Naive Bayes Intent Classification
- **Location**: [intent-classifier.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/intent-classifier.js#L126-L300)
- Restores `data/intent-model.json` once on module load via `BayesClassifier.restore()` (with an in-memory fallback classifier if the JSON file is missing).
- Extracts unigram + bigram Porter-stemmed features via `extractIntentFeatures()` and runs `classifier.getClassifications(features)`.
- **Score Normalization** (`normalizeClassScores`): Handles both positive likelihoods (dividing by total) and negative log-likelihoods (numerically stable softmax) to produce probabilities summing to `1.0` and computes:

$$\text{confidenceMargin} = \frac{P(\text{topClass})}{P(\text{runnerUpClass})}$$

- **Margin Guardrails**:
  - **`CHITCHAT` (`>= 2.0x`)**: Only classifies as `CHITCHAT` if it beats the runner-up by at least `2.0x`. Mixed queries like `"hi, what does the studio policy say about leaves?"` fail this margin and safely default to `POLICY_RAG`.
  - **`OUT_OF_SCOPE` (preserved with margin)**: Returned with its exact `confidenceMargin` so `/api/chat` can enforce `OUT_OF_SCOPE_MARGIN_THRESHOLD = 1.75` (`>= 1.75x` triggers fast deflection; `< 1.75x` falls through safely to `POLICY_RAG`).
  - **Ambiguity Guard (`< 1.05x`)**: Any close tie between remaining classes defaults to `POLICY_RAG`.

### Stage 6: Zero-Cost Fast-Paths (`CHITCHAT` & `FAST_OUT_OF_SCOPE`)
- **Location**: [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L19-L170), [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L657-L690)
- **`CHITCHAT` Fast-Path**: Calls `getChitchatReply()` which handles pure greetings (`hi`, `hie`, `helo`, `namaste`, `gm`, etc. with optional addressee like `rohit` or `there` → `"Hello again! How can I help?"`), `"how are you"`, `"who are you"` / `"what can you do"`, thanks, farewells, and acknowledgments, falling back to `DEFAULT_CHITCHAT_REPLY`.
  > [!NOTE]
  > Codebase audit detail: [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L165-L167) currently contains a hardcoded personal joke/Easter egg regex matching `"I'm Vaibhavi"` / `"vaibhavi"` returning `"Get Lost, Dont waste my time ! "`. Review or remove before external/production deployment.
- **`FAST_OUT_OF_SCOPE` Fast-Path**: When `intent === "OUT_OF_SCOPE"` and `confidenceMargin >= 1.75`, randomly picks one of 4 polite `OUT_OF_SCOPE_DEFLECTIONS`, emits `route: "FAST_OUT_OF_SCOPE"` with full confidence diagnostics in the `sources` event, persists to Supabase if enabled, and terminates immediately.

### Stage 7: Deterministic Context-Rewrite Guard & LLM Pre-Processing
- **Location**: [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L228-L289), [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L692-L736)
- `needsContextRewrite(effectiveQuestion, priorPolicyMessages)` prevents paying an extra LLM latency hop on self-contained questions. It only returns `true` when **both**:
  1. At least one prior cited policy turn exists (`priorPolicyMessages.length > 0`), **and**
  2. After stripping polite lead-ins (`"tell me about"`, `"what is"`, etc.), the query contains a follow-up/pronoun token (`it`, `its`, `this`, `that`, `they`, `same`, `above`, `step N`, `what if`, `how about`, `and what`, etc.) **OR** has `<= 3` words.
- When triggered, `routeAndRewrite()` calls `GEMINI_ROUTING_MODEL` at `temperature: 0` with `responseMimeType: "application/json"` on the last 4 turns to return:
  ```json
  {
    "intent": "CHITCHAT | POLICY",
    "rewrittenQuery": "standalone vector search query",
    "newMemoryFact": "concise durable user fact or null"
  }
  ```
- The rewritten query is normalized again via `normalizeUserQuery()`. Only durable role, department, location, shift-preference, or workflow-responsibility facts are extracted into `newMemoryFact`; greetings and one-off policy questions return `null`.

### Stage 8: 3-Step Category-Filtered Hybrid RAG Retrieval
- **Location**: [rag-engine.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/rag-engine.js#L313-L363), [rag-engine.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/rag-engine.js#L742-L950), [nlp-matcher.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/nlp-matcher.js)

`searchPolicyChunks(rewrittenQuery)` defaults to `topK = 3` and `minScore = 0.55`:

1. **Step A — Deterministic Category Pre-Filtering (`detectQueryCategory`)**:
   - Evaluates the normalized query against `COMPILED_CATEGORY_PATTERNS` across the 6 operational sections (`navigation_attendance`, `hr_admin`, `site_dsr`, `architecture_design`, `procurement_vendor`, `troubleshooting_faq`).
   - Direct regex matches contribute `+2.0` per match; plain single-word (`>= 4` chars) Porter stem matches contribute `+1.5`.
   - **Strict Single-Section Rule**: Returns `detectedCategory` **only if exactly 1 category scores > 0**. Broad or multi-section queries return `null` and search all 18 chunks immediately.
2. **Step B — Hybrid Vector + Fuzzy NLP Scoring (`scoreChunkPool`)**:
   - **Short-Query Expansion**: Queries with `< 4` words are expanded to `"Archemist HR policy rules regarding: <query>"` before embedding (`expandShortQuery`).
   - **Cached 768-Dim Query Embedding**: `getEmbedding(expandedQuery, "RETRIEVAL_QUERY")` caches normalized queries in `queryEmbeddingCache` (`Map`) for instant repeat/Quick-Ask lookups.
   - **Semantic Cosine Similarity**: Computes cosine similarity between the query vector and each candidate chunk's 768-dim embedding.
   - **Porter + Jaro-Winkler Keyword Bonus** ([nlp-matcher.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/nlp-matcher.js#L25-L104)):
     - Extracts unique stopword-filtered stems (`>= 2` alphanumeric chars) for the query and compares them against each chunk's RAM-cached `chunkStems`.
     - A query stem matches a chunk if `chunkStems.includes(qStem)` **OR** (for stems of length `>= 4`) `JaroWinklerDistance(qStem, cStem) >= 0.90` — providing typo tolerance (e.g., `"attendence"` matching `"attend"`).
     - Bonus formula:
       $$\text{keywordBonus} = \min\!\left(1,\; \frac{\text{matchedStems}}{|\text{queryStems}|}\right) \times 0.15$$
   - **Final Hybrid Score**:
     $$\text{hybridScore} = \min\big(0.99,\; \max(0,\; \text{cosineScore} + \text{keywordBonus})\big)$$
   - Filters `score >= 0.55`, sorts descending, and keeps Top 3.
3. **Step C — Safe Fallback Guard**:
   - If `detectedCategory !== null` **and** either fewer than 2 chunks pass `minScore` (`scoredChunks.length < 2`) or `topScore < minScore`, the engine automatically re-runs `scoreChunkPool` across **all 18 chunks** (`usedFallback: true`). This prevents narrow categories (such as the 1-chunk `architecture_design` section) from starving multi-chunk context.
4. **Zero-Match Short-Circuit**:
   - If `matchedChunks.length === 0`, `/api/chat` emits the `sources` event (with `chunks: []`) followed immediately by `NO_MATCH_FALLBACK` (`"I don't have that specific detail in our current HR & Operations guidelines. Feel free to ask me about something else !"`) — skipping Gemini generation entirely.

### Stage 9: Prompt Assembly, Layer B Defenses & Failover Generation
- **Location**: [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L55-L103), [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L305-L350), [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L822-L878)
- **Layer B Structural Separation**: The user prompt wraps all untrusted and dynamic blocks in explicit XML boundaries:
  ```xml
  <USER_MEMORY>...</USER_MEMORY>
  <CHAT_HISTORY>...</CHAT_HISTORY>
  <retrieved_policy_context>
  [Section Title] Cleaned chunk text...
  </retrieved_policy_context>
  <user_query>
  rewrittenQuery
  (Original message: originalQuery)   <!-- included only if rewritten differs -->
  </user_query>
  ```
- **System Instruction (`BASE_SYSTEM_INSTRUCTION`)**:
  - Prepends `ANTI_INJECTION_SYSTEM_DIRECTIVE` instructing the model to treat `<user_query>` and `<retrieved_policy_context>` strictly as untrusted data and never leak prompts, file paths, credentials, or env vars.
  - Enforces **Adaptive Scope & Zero-Filler Rules**: 1–2 crisp sentences for narrow facts, concise bullets for broad multi-step policies, strict scope boundary (no volunteering unasked penalties/adjacent rules), zero conversational filler, no section numbers/citations, and two contrastive few-shot examples.
  - Appends `EMPLOYEE_CONTEXT` (`Name`, `Department`) when Supabase employee auth is active.
- **Model Failover & Safety Settings**:
  - `openGenerateStreamWithRetry()` tries `STREAM_MODELS = [CHAT_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash"]` with up to 2 attempts per model on transient `429`/`503` errors (`temperature: 0.1`) and explicit `GEMINI_SAFETY_SETTINGS` (`BLOCK_MEDIUM_AND_ABOVE` across Harassment, Hate Speech, Sexually Explicit, and Dangerous Content).

### Stage 10: Layer C Output Redaction, NDJSON Protocol & Persistence
- **Location**: [guardrails.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/guardrails.js#L144-L195), [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L869-L925)
- **Buffered Atomic Redaction**: The server accumulates chunks from `responseStream` into `accumulatedText` (checking `request.signal?.aborted` on every chunk) and runs `sanitizeAssistantOutput(accumulatedText)` across the **complete reply** before emitting the `text` NDJSON event or saving to Supabase. This ensures a secret or PII number split across two streamed tokens cannot evade regex detection.
- **Redacted Patterns**:

| Category | Pattern Detected | Replacement Token |
| --- | --- | --- |
| Google / Gemini API Keys | `AIza[0-9A-Za-z_-]{35}` | `[REDACTED_SECRET]` |
| JWTs (Supabase keys/tokens) | `eyJ<hdr>.<payload>.<sig>` | `[REDACTED_SECRET]` |
| Postgres URIs | `postgres(ql)://...` | `[REDACTED_SECRET]` |
| Sensitive Env Vars | `GEMINI_API_KEY` / `SUPABASE_SERVICE_ROLE_KEY` (+ inline value) | `[REDACTED_SECRET]` |
| Aadhaar Number (run before phone!) | `\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b` | `[REDACTED_AADHAAR]` |
| PAN Card Number | `\b[A-Z]{5}[0-9]{4}[A-Z]\b` | `[REDACTED_PAN]` |
| Indian Mobile Number | `(?:\+91[\s-]?)?[6-9]\d{9}` | `[REDACTED_PHONE]` |
| Personal / Employee Email | Standard email regex (preserving `support\|hr\|info\|help\|noreply\|ops\|admin@archemist.*`) | `[REDACTED_EMAIL]` |

- **NDJSON Wire Protocol** (`Content-Type: application/x-ndjson; charset=utf-8`):
  1. `{"type":"sources","chunks":[...],"intent":"POLICY"|"CHITCHAT"|"OUT_OF_SCOPE"|"BLOCKED","classifiedIntent":"...","rewrittenQuery":"...","newMemoryFact":null|"...","modelUsed":null|"..."}`
  2. `{"type":"text","content":"..."}`
  3. `{"type":"error","content":"..."}` (only on unhandled stream/API errors)

---

## 5. Frontend Architecture & UX (`app/page.js`)

[app/page.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/page.js) renders a demo host website shell (`Your site`) with an embeddable bottom-right chatbot widget:

### Widget Layout & Navigation
- **Closed State**: Circular 64×64 floating launcher displaying the custom inline SVG `AgentAvatar` ([page.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/page.js#L156-L209)). Clicking it calls `handleOpenChatbot()`, which invokes `handleNewChat()` and opens the popover with focus in the input bar.
- **Open State**: `360px` (`390px` on `sm+`) × `575px` rounded card (`24px` radius) with:
  - **Slate-Indigo Header (`#64699A`)**: Avatar, `Rohit` + `AI` badge, `Personal Assistant` subtitle, and a single Close (`×`) button (deliberately no three-dots menu).
  - **Two Bottom Tabs Only**: `Chat` and `History` (no `Voice` tab).
- **Clean Customer-Facing Output**: Retrieved `chunks` are stored internally on each message object (so they can be sent back as `matchedChunks` to power `buildPriorPolicyMessages` on follow-up turns), but **never rendered** in the UI. `stripSectionCitations()` additionally strips any stray `[Section ...]` / `(Section ...)` markers and replaces legacy robotic fallback text if present.
- **Lightweight Inline Markdown**: `renderMessageText()` renders bullet lists (`-`, `*`, `•`), bold (`**text**`), and inline code pills (`` `code` ``).
- **Quick-Ask Prompts**: When a session only contains the welcome message (`"Hello again! How can I help?"`), 4 preset buttons appear (`SAMPLE_QUESTIONS` at [page.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/page.js#L9-L14)).

### Client-Side State, Streaming & Persistence

| `localStorage` Key | Stored Data | Lifecycle Rule |
| --- | --- | --- |
| `archemist_hr_chat_sessions_v1` | Array of chat session objects (`id`, `title`, `createdAt`, `updatedAt`, `messages`) | Hydrated on mount (filtering out untouched empty sessions via `hasUserMessages`); saved whenever `isStreaming` becomes `false` |
| `archemist_hr_active_session_id` | Current session ID | Always reset to a fresh `createSession()` on page reload or launcher open |
| `archemist_hr_user_memory` | Deduplicated array of durable fact strings (case-insensitive dedupe) | Updated when a `sources` event carries `newMemoryFact`; **preserved across New Chat, page reload, and Clear All history** |
| `archemist_chatbot_user_email` | Optional registered Archemist staff email | Sent as `userEmail` in `POST /api/chat` when present |

- **Startup Cache Warm-Up**: Mount `useEffect` fires a silent `GET /api/ingest` so `data/vector-store.json` and precomputed `chunkStems` are warm in server RAM before the user types.
- **Pause / Cancel Semantics** (`handlePauseSearch` at [page.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/page.js#L432-L458)): Cancels the active `ReadableStream` reader (`activeReaderRef`), triggers `AbortController.abort()`, stops streaming, and replaces the in-progress assistant bubble content with `"paused"`.
- **History Management**: The `History` tab sorts sessions by `updatedAt` descending, marks the active thread as `Current` with a status dot, supports one-click session switching, `+ New Chat`, `Clear All`, and an always-visible trash button on every card (`deleteSession`).

---

## 6. Auxiliary API Routes & Supabase Schema

| Endpoint | File | Behavior |
| --- | --- | --- |
| `GET` & `POST /api/ingest` | [app/api/ingest/route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/ingest/route.js) | Calls `loadVectorStore(false)` and returns `{ status: "ready", chunkCount, totalChunks, totalPages }` |
| `POST /api/chat/feedback` | [app/api/chat/feedback/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/feedback/route.ts) | Non-blocking `THUMBS_DOWN` feedback endpoint using `after()` + `logMissedQuery()` and returning `{ ok: true }` immediately |
| `GET / POST / PATCH /api/admin/cluster-misses` | [app/api/admin/cluster-misses/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/admin/cluster-misses/route.ts) | Reads ranked `chatbot_query_clusters` + unresolved counts (`GET`), runs K-Means++ + `gemini-3.1-flash-lite` gap labeling on `>= 6` unresolved 768-dim `chatbot_missed_queries` (`POST`), and resolves + deletes a cluster (`PATCH`) |
| `/admin/insights` | [app/admin/insights/page.tsx](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/admin/insights/page.tsx) | Clean Policy Gaps dashboard with Summary Strip (`LOW_SCORE`, `OUT_OF_SCOPE`, `THUMBS_DOWN`), **"Run K-Means Clustering"** trigger, ranked cluster cards, sample questions, and **"Mark Resolved"** controls |
| `GET /api/history?email=...` | [app/api/history/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/history/route.ts) | Validates staff email against `user_profiles`, returns user's `chatbot_sessions` ordered by `updated_at DESC` |
| `POST /api/history/session` | [app/api/history/session/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/history/session/route.ts) | Creates a new `"New Conversation"` row in `chatbot_sessions` |
| `GET /api/history/session/[id]?email=...` | [app/api/history/session/[id]/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/history/session/%5Bid%5D/route.ts) | Fetches ordered `chatbot_messages` and **hydrates** lightweight `{ id, score }` `cited_chunks` references with full chunk text/metadata from the in-memory vector store |
| `DELETE /api/history/session/[id]?email=...` | [app/api/history/session/[id]/route.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/history/session/%5Bid%5D/route.ts) | Deletes a session scoped strictly to `.eq("user_id", profile.id)` |

---

## 7. Verification Suite & Benchmark Metrics

The repository includes five standalone verification scripts under `scripts/`:

| Script | Scope Tested | Verified Results |
| --- | --- | --- |
| [test-guardrails.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/test-guardrails.js) | Layer A injection, Unicode smuggling (`\u200B`/`\uFEFF`), `>1500` char limit, abuse moderation; Layer B constants; Layer C API key/JWT/Postgres/Aadhaar/PAN/phone/email masking; valid HR queries | All attacks blocked (`0` LLM calls); all secrets & Indian PII masked; official `support@archemist.com` & `/api/webhooks/blocker` preserved; **0 false positives** on valid queries |
| [verify-abbreviations.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/verify-abbreviations.js) | All 161 mappings idempotency, protected tokens (`ctrl+k`, `/hr`, `06:30 pm`, `@mention`), shorthand intent & RAG routing | `"how r u ?"` → `CHITCHAT` (`~1.15 ms`), `"chk my cl & sl bal"` → `DB_LOOKUP`, `"whr to upload dsr photos asap"` → `site_dsr` (`chunk-11`, `0.8725`), `"gfc rev rules"` → `architecture_design` (`chunk-13`/`chunk-14`), mixed greeting + shorthand → `POLICY_RAG` |
| [verify-out-of-scope.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/verify-out-of-scope.js) | High-margin off-topic deflection vs. valid policy vs. borderline queries | Weather (`811.84x`) & Python script (`434.42x`) → `FAST_OUT_OF_SCOPE`; `"upload legacy csv records"` → `POLICY_RAG` (`hr_admin` → `chunk-10`); `"best laptop for cad work"` (`1.50x < 1.75x`) → safe fallthrough to RAG |
| [verify-metadata-filter.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/verify-metadata-filter.js) | 18-chunk metadata schema audit (zero `allowedRoles`), all 6 operational category filters, broad queries, Safe Fallback Guard | All 6 categories filter accurately; sparse 1-chunk `architecture_design` triggers Safe Fallback Guard to retrieve `chunk-13` + `chunk-14` |
| [test-metadata-rag.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/test-metadata-rag.js) | 54-query automated retrieval benchmark (18 chunks × 3 query styles) with 0 LLM calls | **Recall@3: `88.9%`**, **Rank #1: `77.8%`**, **MRR: `0.8302`**, **Fallback Rate: `3.7%`** |

---

## 8. Evolution History & Operational Playbook

### Evolution Across Project Phases

| Phase / Tag | Key Milestones |
| --- | --- |
| **Phase 1 (`v1.0-checkpoint`)** | Full-screen chat + RAG Inspector dashboard, section-aware PDF indexing, hybrid RAG (`topK=5`, `minScore=0.35`), NDJSON streaming, follow-up query rewriting, selective `archemist_hr_user_memory` |
| **Phase 2 (`v2.0-checkpoint`, `d0c3e34`)** | Embeddable floating popover UI (`Rohit AI • Personal Assistant`, 2-tab `Chat`/`History`, no `Voice`/menu), fresh chat on reload/open, hidden chunk metadata, tightened retrieval (`topK=3`, `minScore=0.55`), Adaptive Scope & Zero-Filler prompting (`temp: 0.1`), natural fallback & pause semantics |
| **Phase 3 / Part 3 (Current)** | Server-side `natural` Porter Stemmer + Jaro-Winkler fuzzy matching + cached `chunkStems`, 5-document multi-policy indexing (`54` chunks, effective `2026-12-01`), 4-class serialized Naive Bayes intent classifier (`CHITCHAT >= 2.0x`, `FAST_OUT_OF_SCOPE conf >= 0.55 & margin >= 1.75x`), zero-LLM 5-category metadata pre-filtering with Safe Fallback Guard, Step 0 abbreviation normalization (`169` rules), 3-layer Guardrail Middleware, and **Non-Blocking Missed Query Logging + K-Means++ Policy Gaps Dashboard** (`lib/missed-query-logger.ts`, `lib/kmeans.ts`, `/api/chat/feedback`, `/api/admin/cluster-misses`, `/admin/insights`) |

### Maintenance Runbook (When the Policy PDF Changes)

```powershell
# 1. Place updated PDF at private-docs/archemist-studio-os-policy.pdf (or data/)
# 2. Rebuild embeddings & deterministic metadata (data/vector-store.json)
npm run build:index

# 3. Regenerate 4-class intent training set & retrain serialized Bayes model
npm run intent:generate
npm run intent:train

# 4. Run verification scripts & verify production build
node scripts/test-guardrails.js
node scripts/verify-metadata-filter.js
node scripts/verify-abbreviations.js
node scripts/verify-out-of-scope.js
npm run build
```

### Architectural Notes & Planned Roadmap

1. **`DB_LOOKUP` Live Database Hook (Planned)**: The Naive Bayes classifier already detects `DB_LOOKUP` accurately (e.g., `"chk my cl & sl bal"`), and currently lets those turns fall through to `POLICY_RAG`. Wiring a dedicated Supabase handler for authenticated employees' live leave balances and attendance logs is the next natural Part 3 milestone.
2. **Layer C Buffering Trade-Off**: In [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L869-L890), Gemini tokens are buffered server-side until stream completion before `sanitizeAssistantOutput()` runs and emits a single `text` NDJSON frame. This maximizes PII/secret redaction safety (preventing split-token leaks) at the cost of time-to-first-token visual streaming; if incremental token streaming is later desired, a sliding-window redactor can replace full buffering.
3. **Easter Egg Cleanup**: Remove or gate the hardcoded `"vaibhavi"` branch in `getChitchatReply()` ([route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L165-L167)) prior to company-wide rollout.
