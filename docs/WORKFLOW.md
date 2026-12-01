# System & Operational Workflows — HR Policy RAG Chatbot (`Rohit AI`)

This document maps every offline, online, client-side, and operational workflow across the **HR Policy RAG Chatbot (`Rohit AI`)**, linking directly to the implementing modules and scripts.

> **Companion Docs**: [PRD.md](./PRD.md) · [AGENT_LOGIC.md](./AGENT_LOGIC.md) · [Walkthrough.md](./Walkthrough.md) · [MINDMAP.md](./MINDMAP.md) · [mindmap.html](./mindmap.html)

---

## 1. Workflow Overview

The system operates across **four coordinated workflows**:

1. **Offline Knowledge Indexing Workflow** — Converts the policy PDF into a metadata-tagged, 768-dim JSON vector index (`data/vector-store.json`).
2. **Offline Intent Training Workflow** — Synthesizes a balanced 4-class dataset from the indexed chunks and serializes a local Naive Bayes classifier (`data/intent-model.json`).
3. **Online Conversational Request Workflow (`POST /api/chat`)** — Processes every employee message through a 10-stage waterfall with 6 possible exit paths.
4. **Client Session, Streaming & Persistence Workflow (`app/page.js`)** — Manages fresh-chat-on-open UX, NDJSON consumption, Pause/Abort, `localStorage`, and optional Supabase sync.

---

## 2. Offline Workflow 1 — PDF Ingestion & Vector Indexing

Triggered manually via `npm run build:index` ([scripts/build-index.js](../scripts/build-index.js)) whenever `archemist-studio-os-policy.pdf` is updated.

```mermaid
flowchart LR
    A["Policy PDF (private-docs/ or data/)"] --> B["extractPdfContent() via pdf-parse"]
    B --> C["normalizePdfGlyphs() (PUA -> ASCII)"]
    C --> D["chunkText(text, 750, 900) Section & Sentence Aware"]
    D --> E["detectDocVersion() + buildChunkMetadata() (Zero-LLM 7 Categories)"]
    E --> F["getEmbedding(chunk, RETRIEVAL_DOCUMENT) gemini-embedding-001 (768-dim)"]
    F --> G["saveVectorStore() -> data/vector-store.json (18 chunks)"]
```

### Step-by-Step Execution
1. **Environment Bootstrap**: `loadEnvLocal()` loads `GEMINI_API_KEY` from `.env.local` if not already in `process.env`.
2. **PDF Resolution**: `resolvePdfPath()` checks `private-docs/archemist-studio-os-policy.pdf` first, then `data/archemist-studio-os-policy.pdf`.
3. **Text & Glyph Cleaning**: `extractPdfContent()` extracts raw text and page count (`7` pages), and `normalizePdfGlyphs()` repairs custom PDF Private Use Area glyphs (`\uE081` → `(`, `\uE082` → `)`, `\uE092` → `:`, `\uE087` → `@`).
4. **Section-Aware Chunking**: `chunkText(text, 750, 900)` strips page footers (`-- N of M --`), tracks major sections (`Section N: ...`) and numbered subsections (`1. ...`), merges short adjacent blocks (`< 420` chars when combined `<= 900`), splits long paragraphs cleanly at sentence/bullet boundaries, and prepends `[Section: <Heading>] `.
5. **Deterministic Metadata Tagging**: `detectDocVersion()` extracts `v2.0`, and `buildChunkMetadata()` assigns `{ category, sectionTitle, docVersion }` across 7 categories (`overview`, `navigation_attendance`, `hr_admin`, `site_dsr`, `architecture_design`, `procurement_vendor`, `troubleshooting_faq`) with **zero LLM calls** and **zero `allowedRoles` fields**.
6. **Embedding & Disk Write**: Each chunk is embedded via `gemini-embedding-001` (`768` dims, `RETRIEVAL_DOCUMENT`, 4-attempt exponential backoff on `429`/`503`) and saved to [data/vector-store.json](../data/vector-store.json) (`18` chunks).

---

## 3. Offline Workflow 2 — Intent Dataset Generation & Model Training

Triggered via `npm run intent:generate` and `npm run intent:train` whenever `data/vector-store.json` or `data/abbreviations.json` changes.

```mermaid
flowchart LR
    VS["data/vector-store.json (18 chunks)"] --> GEN["scripts/generate-intent-data.js (gemini-3.1-flash-lite JSON)"]
    GEN -->|"3 styles/chunk -> round-robin balance + 3 curated classes"| DS["data/intent-dataset.json (176 balanced samples: 44 x 4)"]
    ABBR["data/abbreviations.json (161 entries)"] --> NORM["lib/query-normalizer.js"]
    DS --> TRAIN["scripts/train-intent.js"]
    NORM --> FEAT["lib/intent-features.js (Unigram + Bigram Porter Stems, Keep Stopwords)"]
    TRAIN --> FEAT
    FEAT --> NB["natural.BayesClassifier.train()"]
    NB --> MODEL["data/intent-model.json (1,039 learned features)"]
```

### Step-by-Step Execution
1. **Per-Chunk Synthetic Policy Queries (`scripts/generate-intent-data.js`)**:
   - Reads all 18 chunks from `data/vector-store.json`.
   - Calls `gemini-3.1-flash-lite` (`temperature: 0.3`, strict `responseSchema`) to generate 3 distinct questions per chunk: `shortQuery`, `naturalQuestion`, and `specificRuleQuestion` (`52` deduplicated raw questions).
   - Round-robin balances `POLICY_RAG` against curated `CHITCHAT`, `DB_LOOKUP`, and `OUT_OF_SCOPE` utterances (36 base + 8 shorthand utterances per class = **44 samples/class, 176 total** in [data/intent-dataset.json](../data/intent-dataset.json)).
2. **Feature Extraction & Serialization (`scripts/train-intent.js`)**:
   - Passes every utterance through `normalizeUserQuery()` and `extractIntentFeatures()` (Porter-stemmed unigrams + bigrams **retaining stopwords**).
   - Trains `natural.BayesClassifier`, writes [data/intent-model.json](../data/intent-model.json) (`1,039` vocabulary features), and prints a per-class feature diagnostics table.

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
        else intent == OUT_OF_SCOPE (>= 1.75x margin)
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
| **2. Chitchat Fast-Path** | Naive Bayes `CHITCHAT` (`>= 2.0x`) or router `CHITCHAT` | `0` | `0` (or `1` if post-rewrite) | `"CHITCHAT"` | Yes (`is_chitchat: true`) |
| **3. Out-of-Scope Fast-Path** | Naive Bayes `OUT_OF_SCOPE` (`>= 1.75x`) | `0` | `0` | `"OUT_OF_SCOPE"` (`route: "FAST_OUT_OF_SCOPE"`) | Yes (`is_chitchat: false`) |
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
    PopoverClosed --> FreshChat: User clicks Avatar Launcher\n(handleOpenChatbot -> handleNewChat)
    FreshChat --> Streaming: User submits question or clicks Quick-Ask
    Streaming --> Paused: User clicks Pause\n(reader.cancel + AbortController.abort\n-> bubble content = "paused")
    Streaming --> ChatIdle: NDJSON stream completes\n(update memory, chunks, title, save localStorage)
    Paused --> ChatIdle: Focus restored to input
    ChatIdle --> Streaming: Follow-up message
    ChatIdle --> HistoryTab: Switch to History tab
    HistoryTab --> ChatIdle: Select saved session / + New Chat / Delete / Clear All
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

## 6. Operational Maintenance & Verification Workflow

Whenever the source policy PDF, abbreviation dictionary, or routing/retrieval code changes, execute this exact sequence from the project root:

```powershell
# 1. Rebuild the vector index if archemist-studio-os-policy.pdf changed
npm run build:index

# 2. Regenerate balanced 4-class intent dataset & retrain Naive Bayes model
npm run intent:generate
npm run intent:train

# 3. Run automated verification suites
node scripts/test-guardrails.js          # Layer A/B/C security, PII redaction, 0 false positives
node scripts/verify-abbreviations.js     # 161-entry idempotency, protected tokens, shorthand routing
node scripts/verify-out-of-scope.js      # FAST_OUT_OF_SCOPE (>=1.75x) vs borderline fallthrough
node scripts/verify-metadata-filter.js   # 18-chunk schema audit, 6 categories, Safe Fallback Guard
node scripts/test-metadata-rag.js        # 54-query Recall@3 / Rank #1 / MRR benchmark (0 LLM calls)

# 4. Verify Next.js production bundle & serverExternalPackages isolation
npm run build
```

After completing any implementation change, keep **all 8 living documentation files** in live sync together:
- [README.md](../README.md)
- [Brag.md](../Brag.md)
- [docs/PRD.md](./PRD.md)
- [docs/WORKFLOW.md](./WORKFLOW.md)
- [docs/AGENT_LOGIC.md](./AGENT_LOGIC.md)
- [docs/Walkthrough.md](./Walkthrough.md)
- [docs/MINDMAP.md](./MINDMAP.md)
- [docs/mindmap.html](./mindmap.html)
