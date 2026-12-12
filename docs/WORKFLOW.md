# System & Operational Workflows — HR Policy RAG Chatbot (`Rohit AI`)

This document maps every offline, online, client-side, and operational workflow across the **HR Policy RAG Chatbot (`Rohit AI`)**, linking directly to the implementing modules and scripts.

> **Companion Docs**: [PRD.md](./PRD.md) · [AGENT_LOGIC.md](./AGENT_LOGIC.md) · [Walkthrough.md](./Walkthrough.md) · [MINDMAP.md](./MINDMAP.md) · [mindmap.html](./mindmap.html)

---

## 1. Workflow Overview

The system operates across **five coordinated workflows**:

1. **Offline Knowledge Indexing Workflow** — Converts the 5 HR policy documents into a metadata-tagged, 768-dim JSON vector index (`data/vector-store.json`).
2. **Offline Intent Training & Website Ingestion Workflow** — Ingests `https://archemist.co.in/` once via Jina Reader (`npm run ingest:website`, 6 isolated website chunks + 54 preserved HR chunks = 60 total), synthesizes a balanced **400-sample 5-class** dataset (`POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE`), and serializes a local Naive Bayes classifier (`data/intent-model.json`, **2,483** features).
3. **Online Conversational Request Workflow (`POST /api/chat`)** — Processes every employee message through a 10-stage waterfall with 6 possible exit paths plus 0ms non-blocking missed-query logging.
4. **Client Session, Streaming, Feedback & Persistence Workflow (`app/page.js`)** — Manages fresh-chat-on-open UX, NDJSON consumption, Pause/Abort, thumbs-down feedback (`POST /api/chat/feedback`), `localStorage`, and optional Supabase sync.
5. **Unsupervised K-Means Policy Gap Discovery Workflow (`/api/admin/cluster-misses` & `/admin/insights`)** — Clusters unresolved 768-dim missed query embeddings via K-Means++, labels gaps with `gemini-3.1-flash-lite`, and lets admins resolve gaps once policies or shortforms are updated.

---

## 2. Offline Workflow 1 — Multi-Policy Ingestion & Vector Indexing

Triggered manually via `npm run build:index` or `node scripts/build-index.js` ([scripts/build-index.js](../scripts/build-index.js)) whenever any of the 5 HR policy documents in `private-docs/` is added or updated.

```mermaid
flowchart LR
    A["5 HR Policy Docs in private-docs/ (.docx / .pdf, ignores legacy PDF)"] --> B["extractDocxSections() (zlib XML) / extractPdfSections() (pdf-parse)"]
    B --> C["Preserve Headings, Lists & Intact Markdown Tables"]
    C --> D["chunkPolicySections(max=1200, overlap=150) Section-Aware"]
    D --> E["buildChunkMetadata(): policy_name, version, effective_date, applicable_entities, category"]
    E --> F["getEmbedding(chunk, RETRIEVAL_DOCUMENT) gemini-embedding-001 (768-dim)"]
    F --> G["saveVectorStore() -> data/vector-store.json (54 chunks across 5 policies)"]
```

### Step-by-Step Execution
1. **Environment Bootstrap**: `loadEnvLocal()` loads `GEMINI_API_KEY` from `.env.local` if not already in `process.env`.
2. **Multi-Document Discovery**: `discoverPolicyFiles()` scans `private-docs/` for all `.docx` and `.pdf` policy files, explicitly skipping legacy `archemist-studio-os-policy.pdf` and Office lock files (`~$*`), and deduplicating by policy name (preferring `.pdf` if both exist).
3. **Structured Table-Preserving Extraction**: `.docx` files are parsed directly from `word/document.xml` via Node's built-in `zlib` so headings, bullet items, and full pipe-delimited tables (Monsoon vs. Non-Monsoon late marks, Disciplinary Procedure table, Appendix A SHCC member table) remain intact; `.pdf` files use `pdf-parse` + `normalizePdfGlyphs()`.
4. **Section-Aware Chunking**: `chunkPolicySections()` keeps every logical policy section intact in one chunk when `<= 1,200` characters, and splits only oversized sections (`> 1,200` chars) with `~150`-character overlap while never splitting a table mid-row.
5. **Deterministic Metadata Tagging**: `buildChunkMetadata()` attaches `{ policy_name, version, effective_date: "2026-12-01", applicable_entities: ["Archemist Business Consultancy Pvt. Ltd.", "Sarvatva EPC & Turnkey Delivery"], category, sectionTitle, docVersion, sourceFile }` across 5 policy categories (`general_hr`, `late_sitting`, `exit_policy`, `disciplinary_action`, `posh_harassment`) with **zero LLM calls**.
6. **Embedding & Disk Write**: Each chunk is embedded via `gemini-embedding-001` (`768` dims, `RETRIEVAL_DOCUMENT`, 4-attempt exponential backoff on `429`/`503`) and saved to [data/vector-store.json](../data/vector-store.json) (**54 chunks** across 5 policies).

---

## 3. Offline Workflow 2 — Intent Dataset Generation & Model Training

Triggered via `npm run intent:generate` and `npm run intent:train` whenever `data/vector-store.json` or `data/abbreviations.json` changes.

```mermaid
flowchart LR
    VS["data/vector-store.json (54 HR + 6 Website = 60 chunks)"] --> GEN["scripts/generate-intent-data.js (Curated + Batched gemini-3.1-flash-lite JSON)"]
    GEN -->|"Curated + synthetic HR & website queries -> balanced 5 classes"| DS["data/intent-dataset.json (400 balanced samples: 80 x 5)"]
    ABBR["data/abbreviations.json (169 entries)"] --> NORM["lib/query-normalizer.js"]
    DS --> TRAIN["scripts/train-intent.js"]
    NORM --> FEAT["lib/intent-features.js (Unigram + Bigram Porter Stems, Keep Stopwords)"]
    TRAIN --> FEAT
    FEAT --> NB["natural.BayesClassifier.train()"]
    NB --> MODEL["data/intent-model.json (2,483 learned features)"]
```

### Step-by-Step Execution
1. **Multi-Policy & Website Dataset Generation (`scripts/generate-intent-data.js`)**:
   - Reads the 54 HR chunks (strictly excluding `metadata.source === "website"` from `POLICY_RAG`) plus the 6 isolated website chunks from `data/vector-store.json`.
   - Combines curated HR & `COMPANY_INFO` utterances with batched `gemini-3.1-flash-lite` (`temperature: 0.3–0.4`, strict `responseSchema`) calls across all 5 HR policies and the public website.
   - Balances `POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, and `OUT_OF_SCOPE` to **80 samples/class (400 total)** in [data/intent-dataset.json](../data/intent-dataset.json).
2. **Feature Extraction & Serialization (`scripts/train-intent.js`)**:
   - Passes every utterance through `normalizeUserQuery()` and `extractIntentFeatures()` (importing `natural/lib/natural/stemmers/porter_stemmer.js` directly for Porter-stemmed unigrams + bigrams **retaining stopwords**).
   - Trains `BayesClassifier` (imported directly from `natural/lib/natural/classifiers/bayes_classifier.js` to avoid loading `SentimentAnalyzer`/`afinn-165`), writes [data/intent-model.json](../data/intent-model.json) (**2,483** vocabulary features), and prints a per-class feature diagnostics table.

- **End-to-End Live Policy Regression (`scripts/run-policy-test-suite.js`)**: Runs all 11 queries in [data/policy-test-dataset.json](../data/policy-test-dataset.json) (2 per policy file + Travel/IT Security companion-policy edge case) through Layer A guardrails, Step 0 normalization, Naive Bayes routing, 3-step Hybrid RAG, live `gemini-3.1-flash-lite` generation via shared [lib/system-prompt.js](../lib/system-prompt.js), and Layer C output redaction, writing full diagnostics to `data/policy-test-results.json` (**11/11 passed, 100.0%**).
- **31-Case Live Evaluation & PDF Report (`scripts/run-hr-eval.js` + `scripts/export-eval-pdf.js`)**: Runs all 31 ground-truth cases in [tests/hr-eval-dataset.json](../tests/hr-eval-dataset.json) (`#1`–`#20` core + `#21`–`#31` extended) live against the full RAG pipeline, saves answers and accuracy scores to `tests/hr-eval-results.json` (**100.0% mean accuracy**, **31/31** Top-3 retrieval & intent), and exports a formatted 7-page A4 landscape PDF to [tests/hr-eval-dataset.pdf](../tests/hr-eval-dataset.pdf) with Query Type, Source, Question, Chatbot's Answer, and Accuracy %.

---

## 4. Online Request Workflow (`POST /api/chat`)

When an employee submits a message, [app/api/chat/route.js](../app/api/chat/route.js) executes a deterministic waterfall designed to terminate at the earliest safe exit path.

```mermaid
sequenceDiagram
    autonumber
    actor Employee
    participant UI as Popover UI (app/page.js)
    participant API as POST /api/chat
    participant G as Guardrails (lib/guardrails.js)
    participant N as Normalizer (lib/query-normalizer.js)
    participant C as Intent Classifier (lib/intent-classifier.js)
    participant R as Hybrid RAG (lib/rag-engine.js)
    participant LLM as Gemini API
    participant DB as Supabase (Optional)

    Employee->>UI: Enter query / click Quick-Ask
    UI->>API: POST /api/chat { question, messages, longTermMemory, userEmail, sessionId }
    API->>API: Parse body, slice last 6 turns & 20 memory facts, build priorPolicyMessages
    API->>G: Stage 1 (Layer A): inspectUserInput(rawQuestion)
    API->>DB: Optional: verify employee email & session ownership
    alt Input Blocked (INPUT_TOO_LONG / PROMPT_INJECTION / CONTENT_MODERATION)
        API->>DB: Log [BLOCKED:<reason>] + refusal reply (if enabled)
        API-->>UI: Exit Path 1: NDJSON sources(BLOCKED) + text(safeReply)
    else Input Allowed
        API->>N: Stage 2 (Step 0): normalizeUserQuery(sanitizedText)
        N-->>API: { originalQuery, normalizedQuery }
        API->>C: Stage 3: classifyIntent(effectiveQuestion)
        C-->>API: { intent, confidence, runnerUpIntent, confidenceMargin }
        API->>DB: Persist originalQuery to chatbot_messages (if enabled)
        alt intent == CHITCHAT (>= 2.0x margin)
            API-->>UI: Exit Path 2: NDJSON sources(CHITCHAT) + text(deterministic reply)
        else intent == OUT_OF_SCOPE (conf >= 0.55 & margin >= 1.75x)
            API-->>UI: Exit Path 3: NDJSON sources(FAST_OUT_OF_SCOPE) + text(deflection)
        else POLICY_RAG / DB_LOOKUP / Borderline
            opt needsContextRewrite(effectiveQuestion, priorPolicyMessages) == true
                API->>LLM: Stage 4: routeAndRewrite() [temp=0 JSON]
                LLM-->>API: { intent, rewrittenQuery, newMemoryFact }
                Note over API: If LLM re-classifies as CHITCHAT -> Exit Path 2
            end
            API->>DB: Update chatbot_sessions.title (first 40 chars of originalQuery)
            API->>R: Stage 5: searchPolicyChunks(rewrittenQuery)
            Note over R: Step A: Category Pre-Filter<br/>Step B: Expand (<4 words) -> Embed (cached) -> Cosine + Porter/JW Bonus<br/>Step C: Safe Fallback Guard if <2 chunks or topScore < 0.55
            R-->>API: matchedChunks (0..3 chunks, score >= 0.55)
            API-->>UI: NDJSON sources(POLICY, chunks, rewrittenQuery, newMemoryFact)
            alt matchedChunks.length == 0
                API-->>UI: Exit Path 4: NDJSON text(NO_MATCH_FALLBACK)
            else 1..3 chunks matched
                API->>LLM: Stage 6 (Layer B): openGenerateStreamWithRetry() [XML Prompt, temp=0.1]
                LLM-->>API: Stream chunks (accumulated server-side)
                API->>G: Stage 7 (Layer C): sanitizeAssistantOutput(accumulatedText)
                G-->>API: cleanReply (secrets & PII masked)
                API-->>UI: Exit Path 5: NDJSON text(cleanReply)
                API->>DB: Persist assistant reply + cited_chunks + model_used
            end
        end
    end
```

### Exit Path Matrix

| Exit Path | Trigger Condition | Embedding Calls | LLM Calls | NDJSON `sources.intent` | Supabase Logged? |
| --- | --- | :---: | :---: | --- | :---: |
| **1. Guardrail Block** | Length `> 1500`, prompt injection, or abuse | `0` | `0` | `"BLOCKED"` | Yes (`[BLOCKED:...]`) |
| **1b. Accidental Keypress** | Random keyboard mash / gibberish (`detectAccidentalKeypress`) post-Step 0 | `0` | `0` | `"CHITCHAT"` (`classifiedIntent: "ACCIDENTAL_KEYPRESS"`) | Yes (`is_chitchat: true`, excluded from miss logs) |
| **2. Chitchat Fast-Path** | Naive Bayes `CHITCHAT` (`>= 2.0x`) or router `CHITCHAT` | `0` | `0` (or `1` if post-rewrite) | `"CHITCHAT"` | Yes (`is_chitchat: true`) |
| **3. Out-of-Scope Fast-Path** | Naive Bayes `OUT_OF_SCOPE` (`conf >= 0.55` & `margin >= 1.75x`) | `0` (async miss-log embed) | `0` | `"OUT_OF_SCOPE"` (`route: "FAST_OUT_OF_SCOPE"`) | Yes (`is_chitchat: false` + miss log) |
| **4. No-Match Fallback** | Hybrid RAG returns `0` chunks `>= 0.55` | `1` (or `0` if cached) | `0` (or `1` if rewritten) | `"POLICY"` | Yes (`cited_chunks: []`) |
| **5. Grounded Policy Reply** | Hybrid RAG returns `1–3` chunks `>= 0.55` | `1` (or `0` if cached) | `1` (or `2` if rewritten) | `"POLICY"` | Yes (`cited_chunks`, `model_used`) |
| **6. Stream / Config Error** | Missing API key or all 3 failover models fail | `0–1` | Failed | `"error"` event or HTTP `500` | No |

---

## 5. Client-Side Lifecycle & Persistence Workflow (`app/page.js`)

```mermaid
stateDiagram-v2
    [*] --> MountHydration: Page Load / Reload
    MountHydration --> FreshChat: Load non-empty sessions + user memory\nCreate new active session\nSilent GET /api/ingest warm-up
    FreshChat --> PopoverClosed: User clicks Close (X)
    PopoverClosed --> FreshChat: User clicks Na'vi SVG Avatar Launcher\n(handleOpenChatbot -> handleNewChat)
    FreshChat --> Streaming: User submits question or clicks Quick-Ask
    Streaming --> Paused: User clicks Pause\n(reader.cancel + AbortController.abort\n-> bubble content = "paused")
    Streaming --> ChatIdle: NDJSON stream completes\n(update memory, chunks, title, save localStorage)
    Paused --> ChatIdle: Focus restored to input
    ChatIdle --> Streaming: Follow-up message
    ChatIdle --> HistoryTab: Switch to History tab
    HistoryTab --> ChatIdle: Select saved session (Date top / Time bottom) / + New Chat / Delete / Clear All
```

### Key Client Workflow Rules
1. **Startup Hydration & Warm-Up**:
   - Reads `archemist_chatbot_user_email`, `archemist_hr_chat_sessions_v1` (discarding any untouched empty sessions via `hasUserMessages()`), and `archemist_hr_user_memory`.
   - Always prepends a brand-new `createSession()` with the welcome message and activates it so reloads never drop users into stale threads.
   - Fires a background `GET /api/ingest` to pre-warm `cachedChunks` and `chunkStems` in server memory.
2. **NDJSON Stream Parsing (`submitQuestion`)**:
   - Sends up to 12 prior completed messages (`matchedChunks` + `intent` preserved on each turn) plus the new user turn and `longTermMemory`.
   - Reads the `ReadableStream` with a UTF-8 `TextDecoder`, splits buffered lines on `\n`, and dispatches:
     - `sources`: Saves `chunks` internally on the assistant message, auto-titles `"New Conversation"` on the first `POLICY` turn (first 40 chars), and deduplicates `newMemoryFact` into `archemist_hr_user_memory`.
     - `text`: Appends sanitized reply content to the assistant message.
     - `error`: Marks the bubble with `isError: true` styling.
3. **Persistence Timing**:
   - `archemist_hr_user_memory` syncs to `localStorage` immediately whenever `longTermMemory` updates.
   - `archemist_hr_chat_sessions_v1` and `archemist_hr_active_session_id` sync whenever `isStreaming` returns to `false` (avoiding excessive `localStorage` writes mid-stream).

---

## 6. Missed Query Analytics & Unsupervised K-Means Policy Gap Workflow

Implemented across [lib/missed-query-logger.ts](../lib/missed-query-logger.ts), [lib/kmeans.ts](../lib/kmeans.ts), [app/api/chat/feedback/route.ts](../app/api/chat/feedback/route.ts), [app/api/admin/cluster-misses/route.ts](../app/api/admin/cluster-misses/route.ts), and [app/admin/insights/page.tsx](../app/admin/insights/page.tsx).

```mermaid
flowchart LR
    M1["POST /api/chat: LOW_SCORE (POLICY_RAG: 0 chunks, topScore < 0.35, or LLM missing-policy fallback)"] -->|"Next.js after() (0ms latency, reuses vector)"| LOG["lib/missed-query-logger.ts"]
    M2["POST /api/chat: OUT_OF_SCOPE (excludes blocked & <=2 char inputs)"] -->|"Next.js after() (async 768-dim embed)"| LOG
    M3["UI Thumbs-Down -> POST /api/chat/feedback (THUMBS_DOWN)"] -->|"Next.js after() (async 768-dim embed)"| LOG
    M4["Natural Reactions & Thumbs-Up/Down (Authenticated user_id)"] -->|"lib/feedback-memory.ts (0ms async Gemini rule extraction)"| UM[("Supabase: chatbot_user_memory (RLS per user_id, max 5 rules)")]
    UM -->|"getUserMemoryPrompt(userId) + user_profiles metadata"| RAG_INJ["Injected into POLICY_RAG System Prompt & My Preferences Drawer (GET/PATCH/DELETE /api/chat/preferences)"]
    LOG -->|"pgvector insert"| MQ[("Supabase: chatbot_missed_queries")]
    MQ -->|"POST /api/admin/cluster-misses (N >= 6)"| KM["lib/kmeans.ts: K-Means++ (Euclidean, max 50 iters, K=clamp(2..8, floor(sqrt(N/2))))"]
    KM -->|"Top-5 centroid-nearest samples + avg_score + dominant_miss_reason"| GEM["gemini-3.1-flash-lite (JSON topic_title, summary, recommended_action)"]
    GEM -->|"Refresh clusters & write cluster_id"| CL[("Supabase: chatbot_query_clusters")]
    CL -->|"GET /api/admin/cluster-misses"| UI["Admin Policy Gaps Dashboard (/admin/insights)"]
    UI -->|"Mark Resolved -> PATCH /api/admin/cluster-misses"| RES["Set is_resolved=true + delete cluster card"]
```

---

## 7. Agile Sprint Maintenance & Automated Quality Gate Workflow

While **online requests** execute through the deterministic **Waterfall Hybrid Agent** (`T0`–`T7`) for sub-millisecond fast-paths and cost control, **development and policy operations** follow an **Agile iterative cycle** driven by `/admin/insights` K-Means clusters and enforced by `scripts/verify-all.js` (with a lightweight HR policy sign-off gate before updating `private-docs/`):

```powershell
# 1. Whenever any approved HR policy in private-docs/ or data/abbreviations.json changes:
#    Rebuilds 54-chunk HR vector store (preserving website chunks) -> regenerates 400-sample 5-class intent dataset -> retrains Naive Bayes model
npm run policy:sync

# 1b. Whenever https://archemist.co.in/ public website content updates:
#     Fetches once via Jina Reader + structured Sectors & Project Gallery overrides, replaces ONLY metadata.source === "website" chunks (6 chunks), preserving all 54 HR chunks
npm run ingest:website

# 2. Inner-loop Agile developer check (~7s: guardrails, 169-entry idempotency, 0/29 HR OOS FP, metadata/tables)
npm run verify:fast

# 3. Full Sprint Definition-of-Done quality gate (all 4 fast checks + 11-case suite + 31-case eval >= 95% + next build)
npm run verify:all

# 4. Full release gate + fresh 7-page HR stakeholder sign-off PDF (tests/hr-eval-dataset.pdf)
npm run verify:release

# 5. Zero-API offline sanity check (JSON artifact integrity + guardrails + next build)
node scripts/verify-all.js --offline
```

Individual verification scripts remain runnable standalone (`scripts/test-guardrails.js`, `scripts/verify-abbreviations.js`, `scripts/verify-out-of-scope.js`, `scripts/verify-metadata-filter.js`, `scripts/run-policy-test-suite.js`, `scripts/run-hr-eval.js`, `scripts/run-website-eval.js`, `scripts/export-eval-pdf.js`), and `scripts/verify-all.js` also supports `--min-accuracy=<pct>` (default `95`) and `--keep-going`.

After completing any implementation change, keep **all 8 living documentation files** in live sync together:
- [README.md](../README.md)
- [Brag.md](../Brag.md)
- [docs/PRD.md](./PRD.md)
- [docs/WORKFLOW.md](./WORKFLOW.md)
- [docs/AGENT_LOGIC.md](./AGENT_LOGIC.md)
- [docs/Walkthrough.md](./Walkthrough.md)
- [docs/MINDMAP.md](./MINDMAP.md)
- [docs/mindmap.html](./mindmap.html)
