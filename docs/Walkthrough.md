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
2. **Sub-Millisecond Cost-Saving Fast-Paths**: Input security checks, abbreviation normalization, accidental-keypress detection (`detectAccidentalKeypress()`, `0/475` FP), and a serialized 5-class Naive Bayes intent classifier (`POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE`) run locally in memory (`< 2 ms`) before touching any Gemini API endpoint. Casual chitchat, accidental keyboard mashes, abusive/injection inputs, and high-margin off-topic questions terminate with **0 embedding calls and 0 LLM calls**.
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
| **Doc Parsing** | Zero-dependency `.docx` XML (`zlib`) + `pdf-parse` `^2.4.5` | Offline table-preserving extraction across the 5 HR policy documents in `private-docs/` |
| **Persistence** | Browser `localStorage` + optional `@supabase/supabase-js` `^2.119.2` | Local sessions & durable facts; optional `user_profiles`, `chatbot_sessions`, `chatbot_messages`, `chatbot_user_memory` (RLS), `chatbot_missed_queries`, `chatbot_query_clusters` |

### High-Level System Architecture

```mermaid
flowchart TD
    subgraph Offline["Offline Build & Training Pipelines"]
        PDF["5 HR Policy Docs in private-docs/ (.docx/.pdf)"] --> BI["scripts/build-index.js"]
        WEB["https://archemist.co.in/ (Jina Reader + Structured Gallery)"] --> IW["scripts/ingest-website.js"]
        BI -->|"54 HR chunks (<=1200, 150 overlap)"| VS["data/vector-store.json (60 chunks: 54 HR + 6 Website, 768-dim)"]
        IW -->|"6 isolated source:website chunks"| VS
        VS --> GID["scripts/generate-intent-data.js"]
        GID -->|"Curated + batched gemini-3.1-flash-lite JSON"| IDS["data/intent-dataset.json (400 balanced 5-class samples)"]
        ABBR["data/abbreviations.json (169 entries)"] --> TI["scripts/train-intent.js"]
        IDS --> TI
        TI -->|"Unigram + Bigram Porter-stemmed BayesClassifier"| IM["data/intent-model.json (2,483 features)"]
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
| [scripts/build-index.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/build-index.js) | Rebuilds 54-chunk HR policy vectors in `data/vector-store.json` from `private-docs/` while preserving isolated `source: "website"` chunks |
| [scripts/ingest-website.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/ingest-website.js) | Fetches `https://archemist.co.in/` once via Jina Reader + structured Sectors & Project Gallery deep-link overrides (`home`, `about`, `sectors`, `projects`, `clients`, `careers`, `contact`), embeds via 768-dim `gemini-embedding-001`, and refreshes only `metadata.source === "website"` chunks (**6** website chunks + **54** preserved HR chunks; `npm run ingest:website`) |
| [scripts/generate-intent-data.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/generate-intent-data.js) | Generates balanced 400-sample 5-class `data/intent-dataset.json` (`POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE`) |
| [scripts/train-intent.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/train-intent.js) | Trains and serializes 5-class `BayesClassifier` (**2,483** features, direct `natural` submodules) to `data/intent-model.json` |
| [scripts/verify-all.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/verify-all.js) | One-command Agile Quality Gate runner (`verify:fast`, `verify:all` enforcing `>= 95%` live accuracy + `next build`, `verify:release` + HR PDF, `--offline`) |
| [data/vector-store.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/vector-store.json) | 60 pre-embedded chunks (54 HR multi-policy chunks + 6 isolated `archemist.co.in` website chunks with 768-dim vectors) |
| [data/abbreviations.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/abbreviations.json) | 10 multi-word phrases + 159 single-word shorthand/domain expansions (**169** total) |
| [data/intent-dataset.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/intent-dataset.json) | 400 balanced training utterances (**80** per class across 5 classes: `POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE`) |
| [data/intent-model.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/intent-model.json) | Serialized 5-class Naive Bayes model (**2,483** learned unigram + bigram features) |
| [docs/Walkthrough.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/Walkthrough.md) | Living end-to-end technical walkthrough kept updated alongside `README.md` and `Brag.md` on every change |
| [docs/PRD.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/PRD.md) | Product Requirements Document (vision, personas, FR-1..FR-9, NFRs, benchmarks, API contracts, roadmap) |
| [docs/WORKFLOW.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/WORKFLOW.md) | End-to-end offline, online `/api/chat` (6 exit paths), client state machine, and operational maintenance workflows |
| [docs/AGENT_LOGIC.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/AGENT_LOGIC.md) | Waterfall Hybrid Agent decision architecture, scoring math, guardrail rules, memory logic, prompt spec, and concrete traces |
| [docs/MINDMAP.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/MINDMAP.md) | Visual Mermaid and hierarchical architecture mindmap across all 8 pillars and runtime decision branches |
| [docs/mindmap.html](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/docs/mindmap.html) | Standalone offline interactive HTML mindmap explorer (open directly in any browser, includes Light/Dark toggle) |

---

## 3. Offline Pipelines: Indexing & Intent Training

Whenever any of the 5 source HR policy documents in `private-docs/` changes, two offline pipelines prepare all artifacts needed for fast runtime execution.

### 3.1 Pipeline A — Multi-Policy Ingestion, Table-Preserving Chunking, Metadata Tagging & Embedding

Implemented in [scripts/build-index.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/build-index.js) and [lib/rag-engine.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/rag-engine.js):

1. **Multi-Document Discovery & Extraction**:
   - Scans `private-docs/` for all `.docx` and `.pdf` policy files, automatically skipping legacy `archemist-studio-os-policy.pdf` and Office lock files (`~$*`), preferring `.pdf` if both exist for the same policy.
   - Extracts `.docx` files directly from `word/document.xml` via Node's built-in `zlib` so headings, bullet items, and full pipe-delimited Markdown tables stay 100% intact; `.pdf` files use `pdf-parse` + `normalizePdfGlyphs()`.
2. **Section- & Table-Aware Chunking (`chunkPolicySections`)**:
   - Keeps every logical policy section intact in one chunk when `<= 1,200` characters, and splits only oversized sections (`> 1,200` chars) with `~150`-character overlap without splitting tables mid-row.
3. **Zero-LLM Deterministic Metadata Tagging (`buildChunkMetadata`)**:
   - Attaches `{ policy_name, version, effective_date: "2026-12-01", applicable_entities: ["Archemist Business Consultancy Pvt. Ltd.", "Sarvatva EPC & Turnkey Delivery"], category, sectionTitle, docVersion, sourceFile }` across 5 policy categories — intentionally **without** any `allowedRoles` or RBAC chunk hiding.
4. **768-Dim Embeddings & Persistence**:
   - Calls `gemini-embedding-001` with `taskType: "RETRIEVAL_DOCUMENT"` and `outputDimensionality: 768`, wrapped in exponential-backoff `withRetry()` (4 attempts on HTTP `429`/`503`).
   - Persists all **54** records to [vector-store.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/vector-store.json).

#### Current Indexed Corpus Inventory (`data/vector-store.json`)

| Category | Policy Document | Chunks | Coverage (Effective `2026-12-01` · Archemist & Sarvatva EPC) |
| --- | --- | :---: | --- |
| `general_hr` | General HR Policies (`v2.0`) | 10 | Working hours, monsoon 1st/3rd Saturday offs, Monsoon vs. Non-Monsoon late-mark table, 24 casual/sick leaves, 10 public holidays, carry forward/encashment, sandwich leave, payroll (7th) & expenses, attire/PPE, confidentiality |
| `late_sitting` | Late Sitting Policy (`v2.0`) | 7 | Post-9:00 PM prior approval, ₹200 dinner & ₹300 / per-km travel allowances, standing approvals (6/month), safe transport, Comp-Off rules |
| `exit_policy` | Exit Policy (`v1.0`) | 6 | 3-month / 15-day notice periods, no leave during notice (LOP + extension), absconding (>3 days), 12-month non-solicitation, IT/admin asset return, relieving letter, F&F settlement, HR contact (`hr.gauri.sarvatva@gmail.com`) |
| `disciplinary_action` | Disciplinary Action Policy (`v1.0`) | 10 | Workplace misconduct, security incidents, 4-tier phishing card penalties (Yellow, Orange ₹1,000, Red 3-day unpaid suspension, 4th termination), intact 5-step Manager–HRD procedure table |
| `posh_harassment` | POSH & Discrimination Policy (`v1.0`) | 21 | POSH guidelines, intact Appendix A SHCC member table (Chair Mrs. Vrushali Kulkarni + 4 members), 3-month filing window, 90-day inquiry timeline, Appellant Committee (Ar. Jayesh Kulkarni) |

### 3.2 Pipeline B — Multi-Policy Intent Dataset Generation & Naive Bayes Training

Implemented in [scripts/generate-intent-data.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/generate-intent-data.js), [scripts/train-intent.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/train-intent.js), and [lib/intent-features.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/intent-features.js):

1. **Dataset Generation (`npm run intent:generate`)**:
   - Reads the **54** HR chunks (excluding `metadata.source === "website"` from `POLICY_RAG`) plus the **6** isolated website chunks from `data/vector-store.json`, combining curated HR & `COMPANY_INFO` utterances with batched `gemini-3.1-flash-lite` (`temperature: 0.3–0.4`, strict `responseSchema`) calls.
   - Balances all 5 classes (`POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE`) to **80 samples/class (400 total)** in [intent-dataset.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/intent-dataset.json).
2. **Shared Feature Extraction ([intent-features.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/intent-features.js))**:
   - Runs `normalizeUserQuery(text)` first so training and runtime share the exact same canonical vocabulary.
   - Tokenizes and stems via direct `natural/lib/natural/stemmers/porter_stemmer.js` — **deliberately keeping stopwords** (`true`), preserving high-signal conversational phrases (`"who are you"`, `"how are you"`) and personal-data pronouns (`"my attendance"`, `"my leave balance"`).
   - Emits all unigrams plus adjacent bigrams (`${u[i]}_${u[i+1]}`).
3. **Model Training & Serialization (`npm run intent:train`)**:
   - Feeds every utterance's feature vector into `BayesClassifier` (imported directly from `natural/lib/natural/classifiers/bayes_classifier.js`), calls `classifier.train()`, and serializes the learned model (**2,483** unigram + bigram features) to [intent-model.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/intent-model.json).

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
- **Location**: [query-normalizer.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/query-normalizer.js), [abbreviations.json](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/abbreviations.json)
- Loaded once at module initialization by merging `FALLBACK_DICTIONARY`, any parsed `ABBREVIATION_MAP` entries from [chatbot_abbreviations_slang_training_reference.md](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/data/chatbot_abbreviations_slang_training_reference.md), and `data/abbreviations.json` (**10 multi-word phrases + 159 single-word abbreviations = 169 total**).
- Normalization sequence:
  1. Lowercases and strips extraneous punctuation while preserving meaningful domain characters (`@`, `/`, `+`, `-`, `&`, `:`, `'`).
  2. Expands **multi-word phrases longest-first** using negative lookaround boundaries (`(?<![a-z0-9_/@+])...(?![a-z0-9_/@+])`), e.g. `"how r u"` → `"how are you"`, `"comp off"` → `"compensatory off"`.
  3. Expands **single-word tokens in $O(1)$** hash lookups (`"shcc"` → `"sexual harassment complaints committee"`, `"fnf"` → `"full and final settlement"`, `"cl"` → `"casual leave"`, `"whr"` → `"where"`).
- **Protected Tokens**: Skips single-word expansion for route paths (`/hr`, `/api/webhooks/blocker`), `@mentions`, keyboard shortcuts (`ctrl+k`), `"sarvatva epc"` entity prefixes, and time-of-day suffixes (`06:30 pm` does **not** expand `pm` → `"project manager"`).
- **Idempotency**: Verified across all **169** entries (`normalize(normalize(x)) === normalize(x)`). Note that the user's *original* message is still persisted to Supabase `chatbot_messages`, while `effectiveQuestion` feeds classification, rewriting, and retrieval.

### Stage 5: Sub-Millisecond Naive Bayes Intent Classification
- **Location**: [intent-classifier.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/intent-classifier.js)
- Restores `data/intent-model.json` once on module load via direct `BayesClassifier.restore()` (with an in-memory fallback classifier if the JSON file is missing).
- Extracts unigram + bigram Porter-stemmed features via `extractIntentFeatures()` and runs `classifier.getClassifications(features)`.
- **Score Normalization** (`normalizeClassScores`): Handles both positive likelihoods (dividing by total) and negative log-likelihoods (numerically stable softmax) to produce probabilities summing to `1.0` and computes:

$$\text{confidenceMargin} = \frac{P(\text{topClass})}{P(\text{runnerUpClass})}$$

- **Margin Guardrails**:
  - **`CHITCHAT` (`>= 2.0x`)**: Only classifies as `CHITCHAT` if it beats the runner-up by at least `2.0x`. Mixed queries like `"hi, what does the HR policy say about leaves?"` fail this margin and safely default to `POLICY_RAG`.
  - **`OUT_OF_SCOPE` (`conf >= 0.55` & `margin >= 1.75x`)**: Returned with exact `confidence` and `confidenceMargin` so `/api/chat` enforces both `OUT_OF_SCOPE_CONFIDENCE_THRESHOLD = 0.55` and `OUT_OF_SCOPE_MARGIN_THRESHOLD = 1.75` (borderline queries fall through safely to `POLICY_RAG` with `0/29` false blocks).
  - **Ambiguity Guard (`< 1.05x`)**: Any close tie between remaining classes defaults to `POLICY_RAG`.

### Stage 6: Zero-Cost Fast-Paths (`CHITCHAT`, `FAST_OUT_OF_SCOPE` & Feedback Signals)
- **Location**: [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L159-L267), [feedback-memory.ts](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/feedback-memory.ts)
- **`CHITCHAT` Fast-Path**: Calls `getChitchatReply()` which handles pure greetings (`hi`, `hie`, `helo`, `namaste`, `gm`, etc. with optional addressee like `rohit` or `there` → `"Hello again! How can I help?"`), `"how are you"`, `"who are you"` / `"what can you do"`, thanks, farewells, and acknowledgments, falling back to `DEFAULT_CHITCHAT_REPLY`.
  > [!NOTE]
  > Codebase audit detail: [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L262-L264) currently contains a hardcoded personal joke/Easter egg regex matching `"I'm Vaibhavi"` / `"vaibhavi"` returning `"Get Lost, Dont waste my time ! "`. Remove before company-wide production deployment.
- **`FAST_OUT_OF_SCOPE` Fast-Path**: When `intent === "OUT_OF_SCOPE"`, `confidence >= 0.55`, and `confidenceMargin >= 1.75`, randomly picks one of 4 polite `OUT_OF_SCOPE_DEFLECTIONS`, emits `route: "FAST_OUT_OF_SCOPE"`, schedules non-blocking `OUT_OF_SCOPE` miss logging via `after()`, persists to Supabase if enabled, and terminates immediately.
- **Per-User Feedback Signals**: Standalone positive reactions return an instant warm acknowledgment (`0` RAG calls) while learning a reusable style rule asynchronously; standalone negative reactions (`"too long"`, `"wrong"`) log `THUMBS_DOWN`, extract a correction rule, and automatically regenerate `previousUserQuery` strictly scoped to the authenticated employee `user_id`.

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
   - Evaluates the normalized query against `COMPILED_CATEGORY_PATTERNS` across the **5 HR policy categories** (`general_hr`, `late_sitting`, `exit_policy`, `disciplinary_action`, `posh_harassment`).
   - Direct regex matches contribute `+2.0` per match; plain single-word (`>= 4` chars) Porter stem matches contribute `+1.5`.
   - **Strict Single-Section Rule**: Returns `detectedCategory` **only if exactly 1 category scores > 0**. Broad or multi-policy queries return `null` and search all **54** chunks immediately.
2. **Step B — Hybrid Vector + Fuzzy NLP Scoring (`scoreChunkPool`)**:
   - **Short-Query Expansion**: Queries with `< 4` words are expanded to `"Archemist HR policy rules regarding: <query>"` before embedding (`expandShortQuery`).
   - **Cached 768-Dim Query Embedding**: `getEmbedding(expandedQuery, "RETRIEVAL_QUERY")` caches normalized queries in `queryEmbeddingCache` (`Map`) for instant repeat/Quick-Ask lookups.
   - **Semantic Cosine Similarity**: Computes cosine similarity between the query vector and each candidate chunk's 768-dim embedding.
   - **Porter + Jaro-Winkler Keyword Bonus** ([nlp-matcher.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/lib/nlp-matcher.js)):
     - Extracts unique stopword-filtered stems (`>= 2` alphanumeric chars) for the query and compares them against each chunk's RAM-cached `chunkStems`.
     - A query stem matches a chunk if `chunkStems.includes(qStem)` **OR** (for stems of length `>= 4`) `JaroWinklerDistance(qStem, cStem) >= 0.90` — providing typo tolerance (e.g., `"attendence"` matching `"attend"`).
     - Bonus formula:
       $$\text{keywordBonus} = \min\!\left(1,\; \frac{\text{matchedStems}}{|\text{queryStems}|}\right) \times 0.15$$
   - **Final Hybrid Score**:
     $$\text{hybridScore} = \min\big(0.99,\; \max(0,\; \text{cosineScore} + \text{keywordBonus})\big)$$
   - Filters `score >= 0.55`, sorts descending, and keeps Top 3.
3. **Step C — Safe Fallback Guard**:
   - If `detectedCategory !== null` **and** either fewer than 2 chunks pass `minScore` (`scoredChunks.length < 2`) or `topScore < minScore`, the engine automatically re-runs `scoreChunkPool` across **all 54 chunks** (`usedFallback: true`). This prevents narrow categories or cross-policy queries from starving relevant context.
4. **Zero-Match Short-Circuit**:
   - If `matchedChunks.length === 0`, `/api/chat` emits the `sources` event (with `chunks: []`) followed immediately by `NO_MATCH_FALLBACK` (`"I don't have that specific detail in the 5 uploaded HR policy documents. Please check with HR (hr.gauri.sarvatva@gmail.com) for further clarification."`) — skipping Gemini generation entirely and scheduling async `LOW_SCORE` logging via `after()`.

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
| Personal / Employee Email | Standard email regex (preserving `hr.gauri.sarvatva@gmail.com` & generic `@archemist.*` / `@sarvatva.*`) | `[REDACTED_EMAIL]` |

- **NDJSON Wire Protocol** (`Content-Type: application/x-ndjson; charset=utf-8`):
  1. `{"type":"sources","chunks":[...],"intent":"POLICY"|"CHITCHAT"|"OUT_OF_SCOPE"|"BLOCKED","classifiedIntent":"...","rewrittenQuery":"...","newMemoryFact":null|"...","modelUsed":null|"..."}`
  2. `{"type":"text","content":"..."}`
  3. `{"type":"error","content":"..."}` (only on unhandled stream/API errors)

---

## 5. Frontend Architecture & UX (`app/page.js`)

[app/page.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/page.js) renders a demo host website shell (`Your site`) with an embeddable bottom-right chatbot widget:

### Widget Layout & Navigation
- **Closed State**: Circular 64×64 floating launcher displaying the custom inline Na'vi SVG `AgentAvatar` ([page.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/page.js#L157-L228)). Clicking it calls `handleOpenChatbot()`, which invokes `handleNewChat()` and opens the popover with focus in the input bar.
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
- **History Management**: The `History` tab sorts sessions by `updatedAt` descending, displays the formatted date at the top (`formatHistoryDate()`, replacing the repeated `"Rohit:"` header), the latest message preview in the middle, and the formatted time at the bottom (`formatHistoryTime()`, paired with the `Current` status dot on the active thread), and supports one-click session switching, `+ New Chat`, `Clear All`, and an always-visible trash button on every card (`deleteSession`).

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

The repository includes standalone verification & live evaluation scripts under `scripts/`:

| Script | Scope Tested | Verified Results |
| --- | --- | --- |
| [test-guardrails.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/test-guardrails.js) | Layer A injection, Unicode smuggling (`\u200B`/`\uFEFF`), `>1500` char limit, abuse moderation; accidental keypress/keyboard-mash detector (`detectAccidentalKeypress`); Layer B constants; Layer C API key/JWT/Postgres/Aadhaar/PAN/phone/email masking; 475-query zero-FP check | All attacks blocked (`0` LLM calls); **12/12** accidental keypress samples caught (`0/475` FP); all secrets & Indian PII masked; official `hr.gauri.sarvatva@gmail.com` & `@archemist.co.in` preserved |
| [verify-abbreviations.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/verify-abbreviations.js) | All **169** mappings idempotency, protected tokens (`ctrl+k`, `/hr`, `06:30 pm`, `@mention`, `"sarvatva epc"`), shorthand intent & RAG routing | 100% idempotent; `"how r u ?"` → `CHITCHAT` (`~1.15 ms`), `"chk my cl & sl bal"` → `DB_LOOKUP`, `"comp off"`, `"fnf"`, `"shcc"`, `"posh"` route cleanly to policy RAG |
| [verify-out-of-scope.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/verify-out-of-scope.js) | High-margin off-topic deflection (`conf >= 0.55` & `margin >= 1.75x`) vs. valid HR policy queries across all 5 policies | **0/29** false-positive `OUT_OF_SCOPE` blocks across all 5 policies; Travel Policy & IT Security Policy retrieve General HR v2 chunks cleanly |
| [verify-metadata-filter.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/verify-metadata-filter.js) | **54-chunk** metadata schema audit (zero `allowedRoles`), all **5** HR policy categories, intact Markdown tables, Safe Fallback Guard | All 5 categories (`general_hr`, `late_sitting`, `exit_policy`, `disciplinary_action`, `posh_harassment`) filter accurately with full fallback recovery |
| [run-policy-test-suite.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/run-policy-test-suite.js) | 11-query end-to-end live evaluation across all 5 policies + Travel/IT Security companion-policy edge case | **11/11 PASSED (100.0%)** — intact tables, clean placeholder prose, preserved `hr.gauri.sarvatva@gmail.com`, exact citations |
| [run-hr-eval.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/run-hr-eval.js) & [export-eval-pdf.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/export-eval-pdf.js) | Consolidated 31-case live HR evaluation (`tests/hr-eval-dataset.json` → `tests/hr-eval-results.json` & 7-page `tests/hr-eval-dataset.pdf`) | **99.4%–100.0% mean accuracy**, **31/31** Top-3 retrieval, **31/31** intent routing |
| [run-website-eval.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/run-website-eval.js) | 20-case live ARCHEMIST website evaluation (`tests/website-eval-dataset.json` → `tests/website-eval-results.json` & 5-page `tests/website-eval-report.pdf`) | **98.6% mean accuracy** (**19/20 @ 100%**), **20/20** `COMPANY_INFO` intent, **20/20** isolated website RAG hits, **0/20** HR leaks |
| [verify-all.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/scripts/verify-all.js) | Unified Agile Quality Gate orchestrator (`npm run verify:fast`, `npm run verify:all`, `npm run verify:release`, `--offline`, `--min-accuracy=<n>`) | **7/7 PASS** on full sprint gate (`>= 95.0%` floor + `next build`); **4/4 PASS** in `~7s` on `verify:fast`; **3/3 PASS** on `--offline` |

---

## 8. Evolution History, AI Cost Economics & Operational Playbook

### Evolution Across Project Phases

| Phase / Tag | Key Milestones |
| --- | --- |
| **Phase 1 (`v1.0-checkpoint`)** | Full-screen chat + RAG Inspector dashboard, section-aware PDF indexing, hybrid RAG (`topK=5`, `minScore=0.35`), NDJSON streaming, follow-up query rewriting, selective `archemist_hr_user_memory` |
| **Phase 2 (`v2.0-checkpoint`, `d0c3e34`)** | Embeddable floating popover UI (`Rohit AI • Personal Assistant`, 2-tab `Chat`/`History`, no `Voice`/menu), fresh chat on reload/open, hidden chunk metadata, tightened retrieval (`topK=3`, `minScore=0.55`), Adaptive Scope & Zero-Filler prompting (`temp: 0.1`), natural fallback & pause semantics |
| **Phase 3 / Part 3 (Current)** | Server-side direct `natural` submodules (Porter Stemmer + Jaro-Winkler + cached `chunkStems`), 5-document multi-policy indexing (`54` HR chunks, effective `2026-12-01`) + isolated public website ingestion (`scripts/ingest-website.js`, **6** `archemist.co.in` chunks including structured Sectors & `#gallery?sector=...` Project Gallery deep links = **60** total chunks, `0` cross-source leakage), 5-class serialized Naive Bayes intent classifier (`400` balanced samples, `2,483` features: `POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE`; `CHITCHAT >= 2.0x`, `FAST_OUT_OF_SCOPE conf >= 0.55 & margin >= 1.75x`), zero-LLM 5-category metadata pre-filtering with Safe Fallback Guard, Step 0 abbreviation normalization (`169` rules), 3-layer Guardrail Middleware + accidental-keypress fast-path (`detectAccidentalKeypress`, `0/475` FP), Per-User Adaptive Preference & Feedback Memory (`chatbot_user_memory` RLS + My Preferences drawer), Non-Blocking Missed Query Logging + K-Means++ Policy Gaps Dashboard (`/admin/insights`), Agile Quality Gate Runner (`scripts/verify-all.js`), Na'vi SVG `AgentAvatar`, date-top/time-bottom History cards with clickable links, Waterfall Runtime visual PDF (`docs/waterfall-runtime-architecture.pdf`), and live 31-case HR (`99.4%–100%`) + 20-case website (`98.6%`) evaluation PDFs |

### AI Cost & Token Efficiency Summary (Paid Tier)
- **Fast-Paths (`BLOCKED`, `ACCIDENTAL_KEYPRESS`, `CHITCHAT`, `FAST_OUT_OF_SCOPE`, Positive Ack)**: `$0.00` (0 LLM calls; local Node.js NLP + RAM cache).
- **Standard `POLICY_RAG` / `COMPANY_INFO` Turn** (`~2,300` input / `~100` output tokens on `gemini-3.1-flash-lite` + `gemini-embedding-001`): `~$0.00073` (~₹0.06/query).
- **Follow-Up `POLICY_RAG` Turn** (with `routeAndRewrite`): `~$0.00097` (~₹0.08/query).
- **Blended Monthly Spend** (25% fast-path / 60% standard RAG / 15% follow-up): `~$0.58/mo` per 1,000 messages (`~$5.80/mo` per 10,000 messages; `$0` on Google AI Studio Free Tier within rate limits).

### Maintenance Runbook (Agile Sprint + HR Sign-Off Gate)

```powershell
# 1. Place HR-approved .docx or .pdf policy files inside private-docs/
# 2. Rebuild 54-chunk HR vector store (preserving website chunks), 400-sample 5-class intent dataset & serialized Bayes model
npm run policy:sync

# 2b. Whenever https://archemist.co.in/ changes, refresh ONLY the 6 isolated website chunks
npm run ingest:website

# 3. Inner-loop Agile developer check (~7s, 4 core checks)
npm run verify:fast

# 4. Full Sprint Definition-of-Done Quality Gate (7 stages, >= 95% accuracy floor + next build)
npm run verify:all

# 5. Release gate + fresh HR sign-off PDF (tests/hr-eval-dataset.pdf)
npm run verify:release
```

### Architectural Notes & Planned Roadmap

1. **`DB_LOOKUP` Live Database Hook (Planned)**: The Naive Bayes classifier already detects `DB_LOOKUP` accurately (e.g., `"chk my cl & sl bal"`), and currently lets those turns fall through to `POLICY_RAG`. Wiring a dedicated Supabase handler for authenticated employees' live leave balances and attendance logs is the next natural Part 3 milestone.
2. **Live Token & AI Cost Tracker (Planned)**: Capture Gemini `usageMetadata` (`promptTokenCount`, `candidatesTokenCount`) on every call and surface daily/monthly token spend inside `/admin/insights`.
3. **Layer C Buffering Trade-Off**: In [route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js), Gemini tokens are buffered server-side until stream completion before `sanitizeAssistantOutput()` runs and emits a single `text` NDJSON frame. This maximizes PII/secret redaction safety (preventing split-token leaks) at the cost of time-to-first-token visual streaming; if incremental token streaming is later desired, a sliding-window redactor can replace full buffering.
4. **Easter Egg Cleanup**: Remove the hardcoded `"vaibhavi"` branch in `getChitchatReply()` ([route.js](file:///c:/Users/ASUS/Desktop/HR%20Chatbot/app/api/chat/route.js#L262-L264)) prior to company-wide rollout.
