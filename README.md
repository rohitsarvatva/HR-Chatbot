# HR Policy RAG Chatbot

## Project Overview

The HR Policy RAG Chatbot is a web application that answers employee questions using the 5 official HR policy documents (effective **1st December 2026**) for **Archemist Business Consultancy Pvt. Ltd.** and **Sarvatva EPC & Turnkey Delivery**:
1. **Exit Policy** (`v1.0`)
2. **General HR Policies** (`v2.0`)
3. **Late Sitting Policy** (`v2.0`)
4. **Disciplinary Action Policy** (`v1.0`)
5. **Prevention of Discrimination & Sexual Harassment (POSH) Policy** (`v1.0`)

It uses retrieval-augmented generation (RAG) so that responses are grounded exclusively in verified policy excerpts with exact policy citations instead of relying on general-purpose model assumptions.

The chatbot makes HR information fast and clear across working hours, monsoon vs. non-monsoon late marks, leave & holiday rules, payroll & expense claims, attire & site PPE, late sitting allowances & Comp-Off, exit/notice-period procedures, disciplinary/phishing penalties, and SHCC/POSH guidelines.

## Goals

- Provide concise, policy-grounded answers to HR questions.
- Prevent the AI from inventing rules that are absent from the policy manual.
- Retrieve the most relevant policy sections before generating an answer.
- Stream retrieved source metadata in the API response while keeping the customer-facing UI clean of internal chunk IDs and raw scores.
- Stream answers in real time while keeping the interface responsive.
- Cache the pre-built vector index, precomputed chunk stems, intent model, and repeated query embeddings in memory.
- Keep short-term conversational context and resolve follow-up pronouns.
- Save selective durable user facts locally across new chats.

## Features

- Embeddable floating website chatbot popover anchored to the bottom-right corner with a circular Na'vi SVG `AgentAvatar` launcher and header portrait.
- Two-tab popover navigation (`Chat` and `History`, without any `Voice` tab).
- Clean customer-facing answers without displaying internal chunk IDs, match scores, or section citations in the UI.
- Preset quick questions for common HR topics.
- Server-side hybrid retrieval combining semantic similarity with Porter-stemmed and Jaro-Winkler fuzzy keyword overlap and deterministic section-`category` metadata pre-filtering with a safe full-store fallback guard.
- Top-3 retrieval with a 55% minimum similarity threshold.
- Section-aware PDF chunking.
- NDJSON streaming for retrieved sources and generated answer tokens.
- Pause/cancel support for active searches.
- Graceful behavior when no matching chunk or API key is available.
- Automatic loading of the pre-built vector store and serialized intent classifier on server startup.
- Sub-millisecond server-side Naive Bayes intent classification (`POLICY_RAG`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE`) with a `CHITCHAT` fast-path that bypasses embeddings and vector search.
- Standalone follow-up query rewriting with the configured `GEMINI_ROUTING_MODEL` or `GEMINI_CHAT_MODEL` (gated by a deterministic rewrite guard).
- Browser-persistent selective user memory (`archemist_hr_user_memory`).
- `History` tab conversation cards showing the formatted date at the top (instead of repeating `"Rohit:"`), message preview in the middle, and formatted time at the bottom (with `Current` indicator on the active session), plus individual chat deletion (trash icon on every card), `Clear All`, and `+ New Chat` controls.
- Non-blocking missed-query logging (`LOW_SCORE` — including both low-retrieval `< 0.35` / zero-match misses and post-LLM missing-policy fallback replies — `OUT_OF_SCOPE`, and `THUMBS_DOWN`) with async 768-dim `gemini-embedding-001` vector generation into Supabase `chatbot_missed_queries`, subtle thumbs-up/thumbs-down feedback buttons on assistant messages (`/api/chat/feedback`), dependency-free K-Means++ clustering with `gemini-3.1-flash-lite` topic labeling (`/api/admin/cluster-misses`), and an Admin **Policy Gaps** dashboard (`/admin/insights`).
- Per-user adaptive preference & feedback memory (`lib/feedback-memory.ts`, `chatbot_user_memory` with RLS, `/api/chat/preferences`, and a **"My Preferences"** drawer in the chat header) strictly isolated per authenticated employee `user_id` (Supabase Auth JWT / verified `user_profiles` / owned `chatbot_sessions`, zero shared fallback), learning up to 5 personal response-style rules from natural reactions and thumbs-up/down clicks while automatically regenerating standalone negative replies.

## Technology Stack

### Application

- Next.js 16.4.6 (App Router; `serverExternalPackages` configured for `pdf-parse` and `natural`)
- React 19.3.1 & React DOM 19.3.1
- JavaScript, JSX, and TypeScript (server routes)
- CSS with Tailwind CSS 4.3.5
- Optional Supabase persistence via `@supabase/supabase-js` (`^2.119.2`) alongside browser `localStorage` history and memory

### AI and Retrieval

- Google Gemini API through `@google/genai` (`^3.4.0`)
- `gemini-embedding-001` for 768-dimension document and query embeddings (with in-memory query embedding cache)
- `GEMINI_CHAT_MODEL` for streamed answer generation (`temperature: 0.1`, Adaptive Scope & Zero-Filler prompting)
- `GEMINI_ROUTING_MODEL` for intent routing, query rewriting, and durable memory extraction
- Optional Gemini chat model override for streamed responses
- Local cosine-similarity hybrid search (`topK = 3`, `minScore = 0.55`)
- JSON-based vector store stored in `data/vector-store.json` (loaded and cached in memory on startup)

### NLP, Intent Classification & Fuzzy Keyword Matching (Part 3)

- `natural` (`^8.2.6`, isolated server-side via `serverExternalPackages` and imported strictly via direct submodules — `porter_stemmer.js`, `regexp_tokenizer.js`, `jaro-winkler_distance.js`, `bayes_classifier.js` — in `lib/nlp-matcher.js`, `lib/intent-features.js`, `lib/intent-classifier.js`, and `scripts/train-intent.js` to bypass `SentimentAnalyzer` / `afinn-165` on Vercel serverless and reduce cold-start latency)
- Multi-policy section-aware indexer (`scripts/build-index.js`) scanning all `.docx` and `.pdf` policy files in `private-docs/` (ignoring legacy `archemist-studio-os-policy.pdf`), preserving tabular rows (Monsoon vs. Non-Monsoon late-mark table, Disciplinary Procedure table, Appendix A SHCC member table), splitting only sections `> 1,200` characters with ~150-character overlap, attaching `{ policy_name, version, effective_date: "2026-12-01", applicable_entities, category, sectionTitle, docVersion, sourceFile }`, and writing **54 chunks** with 768-dim `gemini-embedding-001` embeddings to `data/vector-store.json`
- Step 0 Query Normalizer (`lib/query-normalizer.js` + `data/abbreviations.json`, **169 entries**: `10` multi-word + `159` single-word) expanding HR/policy shorthands (`shcc`, `posh`, `comp off` / `compoff` / `comp-off`, `fnf` / `f&f`, `ppe`, `epc`, `lop`, `md`, `hrd`) with strict idempotency and entity-prefix protection
- Auto-generated Naive Bayes training pipeline (`scripts/generate-intent-data.js` using curated multi-policy + company website queries and batched `gemini-3.1-flash-lite` structured JSON generation + `scripts/train-intent.js`) producing a balanced **400-sample** 5-class dataset (`data/intent-dataset.json`: **80 samples each** across `POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE`) and a serialized unigram + bigram Porter-stemmed `natural.BayesClassifier` model (`data/intent-model.json`, **2,483 learned features**)
- Isolated public website ingestion (`scripts/ingest-website.js`, `npm run ingest:website`): fetches `https://archemist.co.in/` once via Jina Reader (`Accept: text/plain`), cleans Markdown, maps scraped sections (`home`, `about`, `clients`, `careers`, `contact`) alongside structured hash-routed `sectors` (`#sectors`) and `projects` (`#gallery?sector=ALL` with `#gallery?sector=INDUSTRIAL|COMMERCIAL|INSTITUTIONAL|WORKPLACE%20%26%20RETAIL` deep links), chunks (`~1,500` chars / `200` overlap), embeds via 768-dim `gemini-embedding-001`, replaces only `metadata.source === "website"` chunks in `data/vector-store.json` (**6** website chunks + **54** preserved HR chunks = **60** total), and routes `COMPANY_INFO` strictly to website-only RAG with `COMPANY_INFO_SYSTEM_INSTRUCTION` and clickable gallery deep links
- Shared `lib/intent-features.js` (`normalizeIntentText`, `extractIntentFeatures`) preserving stopwords so short greetings (`"hi"`, `"who are you"`, `"how are you"`) and personal pronouns (`"my attendance"`, `"my leave balance"`) retain discriminative unigram and bigram signals identically at training time and runtime
- Runtime `lib/intent-classifier.js` restores `data/intent-model.json` once at server startup via `natural.BayesClassifier.restore(...)` (with in-memory fallback) and enforces confidence & margin guardrails (`>= 2.0x` for `CHITCHAT`, `confidence >= 0.55` AND `>= 1.75x` for `FAST_OUT_OF_SCOPE` deflection, `< 1.05` ambiguous default to `POLICY_RAG`)
- `natural.WordTokenizer`, `natural.PorterStemmer` (precomputed `chunkStems` caching on vector-store load), and `natural.JaroWinklerDistance` (`>= 0.90` for stems `>= 4` chars, up to `+0.15` hybrid bonus)
- `lib/rag-engine.js` implements `detectQueryCategory(query)` across all 5 policy categories (`general_hr`, `late_sitting`, `exit_policy`, `disciplinary_action`, `posh_harassment`) and 3-step category pre-filtered hybrid search (`topK = 3`, `minScore = 0.55`) with Safe Fallback Guard across all 54 chunks
- `app/api/chat/route.js` runs 3-layer Guardrail Middleware (`lib/guardrails.js`, preserving official HR email `hr.gauri.sarvatva@gmail.com` and official `@archemist.co.in` emails) plus a sub-millisecond accidental keypress / keyboard-mash fast-path (`detectAccidentalKeypress()`, 0 API calls, excluded from miss logs), injects dual-entity system grounding (effective `2026-12-01`), cleans bracketed placeholders naturally, directs Travel Policy / IT Security Policy questions to HR (since those companion documents are not uploaded yet), and appends exact policy citations
- Verified by `scripts/test-guardrails.js`, `scripts/verify-abbreviations.js`, `scripts/verify-metadata-filter.js`, `scripts/verify-out-of-scope.js` (0/29 false-positive `OUT_OF_SCOPE` blocks across all 5 policies), `scripts/run-policy-test-suite.js` (**11/11 passed, 100.0%**), and the consolidated 31-case live evaluation suite (`scripts/run-hr-eval.js` over `tests/hr-eval-dataset.json` → `tests/hr-eval-results.json` & `tests/hr-eval-dataset.pdf`: **100.0% mean accuracy**, **31/31 Top-3 retrieval**, **31/31 intent routing**)

### Document Processing

- `pdf-parse` (`^2.4.5`) for PDF text extraction
- Custom section-aware and sentence-preserving chunking
- Custom PDF glyph normalization

## Project Structure

```text
HR Chatbot/
├── app/
│   ├── admin/
│   │   └── insights/page.tsx                   # Admin Policy Gaps dashboard (K-Means clusters, KPI strip, Mark Resolved)
│   ├── api/
│   │   ├── admin/
│   │   │   └── cluster-misses/route.ts         # GET/POST/PATCH K-Means++ clustering & cluster resolution API
│   │   ├── chat/
│   │   │   ├── route.js                        # Intent fast-path, per-user feedback memory, hybrid retrieval, miss logging & NDJSON streaming
│   │   │   ├── feedback/route.ts               # Non-blocking THUMBS_UP / THUMBS_DOWN feedback & per-user memory updater
│   │   │   └── preferences/route.ts            # Per-user GET / DELETE endpoint for viewing & resetting chatbot_user_memory
│   │   ├── history/                            # Optional Supabase chat session & message history endpoints
│   │   │   ├── route.ts
│   │   │   └── session/
│   │   │       ├── route.ts
│   │   │       └── [id]/route.ts
│   │   └── ingest/route.js                     # Loads the pre-built vector store
│   ├── globals.css                             # Global and Tailwind application styles
│   ├── layout.js                               # Root layout
│   └── page.js                                 # Embeddable floating chatbot popover UI (Chat & History tabs, thumbs-down feedback, Policy Gaps link)
├── data/
│   ├── abbreviations.json                      # 169 shorthand/slang expansions (10 multi-word + 159 single-word)
│   ├── chatbot_abbreviations_slang_training_reference.md
│   ├── intent-dataset.json                     # Balanced 400-sample (80x5) 5-class intent dataset (HR policies + website)
│   ├── intent-model.json                       # Serialized natural.BayesClassifier unigram + bigram model (2,483 features)
│   ├── policy-test-dataset.json                # 11-query end-to-end HR policy regression dataset
│   └── vector-store.json                       # Pre-built 60 chunks (54 HR policy + 6 isolated website) & 768-dim embeddings
├── docs/
│   ├── PRD.md                                  # Product Requirements Document (goals, personas, FR/NFRs, cost model, roadmap)
│   ├── WORKFLOW.md                             # Offline indexing, intent training, online /api/chat, client UX & maintenance workflows
│   ├── AGENT_LOGIC.md                          # Waterfall Hybrid Agent logic, math formulas, guardrails, memory & prompt spec
│   ├── MINDMAP.md                              # Visual Mermaid & hierarchical architecture mindmap across all 8 pillars
│   ├── mindmap.html                            # Standalone offline interactive HTML mindmap explorer (open directly in any browser)
│   └── Walkthrough.md                          # Living end-to-end technical walkthrough (kept in sync across all 8 docs)
├── lib/
│   ├── feedback-memory.ts                      # Per-user adaptive preference & feedback memory (detectAndProcessFeedback, getUserMemoryPrompt)
│   ├── guardrails.js                           # 3-layer security, anti-injection & secret/Indian PII redaction middleware
│   ├── intent-classifier.js                    # Server-side Naive Bayes intent router (restores data/intent-model.json)
│   ├── intent-features.js                      # Shared Porter-stemmed unigram + bigram feature extractor
│   ├── kmeans.ts                               # Dependency-free K-Means++ (Euclidean distance, max 50 iters) & pgvector parser
│   ├── missed-query-logger.ts                  # Non-blocking async missed-query logger (0ms chat latency, auto 768-dim embedding)
│   ├── nlp-matcher.js                          # Server-side Porter Stemmer & Jaro-Winkler fuzzy keyword matching
│   ├── query-normalizer.js                     # Step 0 shorthand & slang expander (169 rules, 100% idempotent)
│   ├── rag-engine.js                           # Table-preserving chunking, embeddings, vector loading, and 3-step hybrid search
│   ├── supabaseServer.ts                       # Optional Supabase server client, strict auth resolver & profile helpers
│   └── system-prompt.js                        # Shared dual-entity 2026-12-01 system instruction & context formatter
├── private-docs/                               # 5 official HR policy .docx/.pdf source documents (effective 2026-12-01)
├── scripts/
│   ├── build-index.js                          # Builds 54-chunk vector store from the 5 HR policy documents
│   ├── ingest-website.js                       # Fetches archemist.co.in once via Jina Reader + structured Sectors/Gallery chunks
│   ├── generate-intent-data.js                 # Auto-generates balanced 400-sample 5-class intent dataset
│   ├── train-intent.js                         # Trains and serializes natural.BayesClassifier to data/intent-model.json
│   ├── run-hr-eval.js                          # Runs consolidated 31-case live HR evaluation suite (>= 95% gate)
│   ├── run-website-eval.js                     # Runs 20-case live website evaluation & exports tests/website-eval-report.pdf
│   ├── export-eval-pdf.js                      # Exports formatted 7-page HR evaluation report to tests/hr-eval-dataset.pdf
│   └── verify-all.js                           # Agile Quality Gate runner (--fast, full >= 95% gate, --with-pdf, --offline)
├── tests/
│   ├── hr-eval-dataset.json                    # 31-case consolidated ground-truth HR evaluation dataset
│   ├── hr-eval-results.json                    # Live end-to-end HR evaluation results
│   ├── hr-eval-dataset.pdf                     # Formatted HR PDF evaluation report
│   ├── website-eval-dataset.json               # 20-case ARCHEMIST website ground-truth evaluation dataset
│   ├── website-eval-results.json               # Live 20-case website evaluation results (98.6% mean, 0 HR leaks)
│   └── website-eval-report.pdf                 # Formatted 5-page ARCHEMIST website PDF evaluation report
├── .env.local                                  # Local secrets and optional model configuration
├── jsconfig.json                               # Path aliases
├── next.config.mjs                             # serverExternalPackages & data/ file tracing config
├── package.json
└── package-lock.json
```

## RAG Workflow

1. The 5 official HR policy documents (`.docx` or `.pdf`) are placed in `private-docs/` (legacy `archemist-studio-os-policy.pdf` is ignored automatically).
2. `scripts/build-index.js` extracts structured sections via zero-dependency `.docx` XML parsing (`zlib`) or `pdf-parse`, keeping pipe-delimited tables intact.
3. Sections are split via section-aware chunking (`<= 1,200` chars, `~150` overlap) and tagged deterministically across 5 policy categories (`general_hr`, `late_sitting`, `exit_policy`, `disciplinary_action`, `posh_harassment`).
4. Each of the **54 chunks** is embedded using `gemini-embedding-001` (`768` dims) and saved to `data/vector-store.json`.
5. The server loads and caches the vector store (`60` chunks: `54` HR + `6` website), precomputed `chunkStems`, abbreviation map (`169` rules), and serialized 5-class Naive Bayes model (`2,483` features) in memory.
6. Incoming queries pass Layer A input guardrails (`< 1ms`), Step 0 shorthand normalization, the accidental-keypress fast-path (`detectAccidentalKeypress()`, `< 1ms`, `0` API calls), and 5-class Naive Bayes intent routing (`CHITCHAT >= 2.0x` and `OUT_OF_SCOPE conf >= 0.55 & margin >= 1.75x` exit at zero API cost; `COMPANY_INFO` routes strictly to `source: "website"` chunks).
7. Policy questions (`< 4` words expanded with HR-policy context) run 3-step category-filtered hybrid retrieval: 768-dim cosine similarity + Porter/Jaro-Winkler (`>= 0.90`, `+0.15` cap) with a Safe Fallback Guard across all 54 chunks.
8. Up to `Top-K = 3` chunks scoring `>= 0.55` are injected into the XML-fenced prompt; `0` matches short-circuit to a natural HR fallback without calling Gemini generation.
9. `gemini-3.1-flash-lite` (`temperature: 0.1`, 3-model failover) generates a concise, policy-cited answer scrubbed atomically by Layer C PII/secret redaction before streaming to the client.

## Conversational Memory Workflow

1. The chat UI sends recent `messages`, a `longTermMemory` array, and the latest question with every request.
2. `lib/intent-classifier.js` runs a sub-millisecond Naive Bayes check (`POLICY_RAG`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE`) on every incoming message (`[IntentRouter]`). Confirmed `CHITCHAT` (`>= 2.0x` runner-up margin) takes a fast-path that bypasses `gemini-embedding-001`, vector search, and Gemini generation while still logging turns when Supabase is configured.
3. For non-chitchat turns that trigger the deterministic `needsContextRewrite` guard (pronouns, follow-up phrases, or very short queries with prior cited policy turns), a temperature-zero Gemini routing JSON call (`GEMINI_ROUTING_MODEL`) refines intent (`CHITCHAT` or `POLICY`), rewrites follow-ups into standalone vector-search queries, and extracts any durable `newMemoryFact`.
4. Durable role, department, location, shift-preference, or workflow details may become a concise `newMemoryFact`.
5. Greetings and one-off policy questions are excluded from long-term memory extraction.
6. Saved facts are deduplicated in `localStorage` under `archemist_hr_user_memory`.
7. Final answer generation receives `<USER_MEMORY>`, `<CHAT_HISTORY>`, and `<POLICY_CONTEXT>` blocks.
8. New Chat clears short-term messages only; saved local memory remains available.

## Requirements

- Windows, macOS, or Linux
- Node.js 20 or newer
- npm
- A Google Gemini API key with access to embeddings and chat models
- A policy PDF compatible with `pdf-parse`

## Environment Configuration

Create or update `.env.local` in the project root:

```dotenv
GEMINI_API_KEY=your_api_key_here
# Optional:
GEMINI_CHAT_MODEL=gemini-3.1-flash-lite
# Optional separate fast model for intent routing and memory extraction:
GEMINI_ROUTING_MODEL=gemini-3.1-flash-lite
```

Do not commit `.env.local` or any real API keys. Never expose an API key in client-side code or documentation.

## Installation

From the project root:

```powershell
npm install
```

## Build the Policy Vector Index

Place the official HR policy `.docx` or `.pdf` files inside `private-docs/` (legacy `archemist-studio-os-policy.pdf` is automatically skipped).

Then run:

```powershell
npm run build:index
```

This extracts structured sections and tables, builds section-aware chunks (`<= 1,200` chars, `~150` overlap), generates 768-dim `gemini-embedding-001` vectors, and writes `data/vector-store.json` (**54 chunks** across the 5 policies).

The index should be rebuilt whenever any source policy document changes.

## Generate & Train the Intent Classifier (Part 3)

After building or updating `data/vector-store.json`, regenerate the balanced 5-class intent training dataset and re-serialize the Naive Bayes model:

```powershell
npm run intent:generate
npm run intent:train
```

- `npm run intent:generate` reads all 54 HR chunks (excluding `source: "website"` from `POLICY_RAG`) plus the 6 isolated website chunks in `data/vector-store.json`, combines curated utterances with batched `gemini-3.1-flash-lite` structured JSON generation, balances **80 samples per class (400 total)** across `POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, and `OUT_OF_SCOPE`, and writes `data/intent-dataset.json`.
- `npm run intent:train` extracts shared unigram + bigram Porter-stemmed features via `lib/intent-features.js`, trains `BayesClassifier` (via direct `natural` submodules), writes `data/intent-model.json` (**2,483 learned features**), and prints a per-class vocabulary summary table.

## Run Locally

```powershell
npm run dev
```

Open `http://localhost:3000`.

## Available Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Next.js development server |
| `npm run build` | Create a production build |
| `npm run start` | Serve the production build |
| `npm run lint` | Run the configured Next.js lint command |
| `npm run build:index` | Extract HR policy docs and rebuild HR embeddings (preserving isolated website chunks) |
| `npm run ingest:website` | Fetch `https://archemist.co.in/` once via Jina Reader, chunk by anchor section, and refresh isolated `source: "website"` vectors |
| `npm run intent:generate` | Auto-generate balanced 5-class intent dataset (`data/intent-dataset.json`) across HR policies & website |
| `npm run intent:train` | Train and save serialized unigram+bigram Naive Bayes model (`data/intent-model.json`) |
| `npm run policy:sync` | Rebuild vector index, regenerate intent dataset, and retrain Naive Bayes model in exact order |
| `npm run verify:fast` | Inner-loop Agile check (guardrails, 169-entry idempotency, 0/29 HR OOS FP, metadata/table audit) |
| `npm run verify:all` | Full Sprint Definition-of-Done gate (4 fast checks + 11-case suite + 31-case eval `>= 95%` + `next build`) |
| `npm run verify:release` | Full `verify:all` gate + regenerate 7-page HR sign-off PDF (`tests/hr-eval-dataset.pdf`) |

## API Endpoints

### `GET /api/ingest`

Loads the pre-built vector store and returns its status and chunk count.

### `POST /api/ingest`

Reloads the existing pre-built vector store for ingestion-compatible clients.

### `POST /api/chat`

Accepts:

```json
{
  "question": "What is the late-arrival threshold?",
  "messages": [
    { "role": "user", "content": "I work as a site engineer." },
    { "role": "assistant", "content": "Understood." }
  ],
  "longTermMemory": ["User works as a site engineer."]
}
```

Returns NDJSON events:

- `sources` — `intent`, `classifiedIntent` (`CHITCHAT` | `POLICY_RAG` | `DB_LOOKUP` | `OUT_OF_SCOPE`), `topScore`, `rewrittenQuery`, retrieved `chunks` with match scores, `modelUsed`, and optional `newMemoryFact`
- `text` — streamed answer tokens
- `error` — a processing or configuration error

### `POST /api/chat/feedback`

Accepts `{ "queryText": "...", "assistantReply"?: "...", "sentiment"?: "positive" | "negative", "missReason"?: "THUMBS_UP" | "THUMBS_DOWN", "userEmail"?: "...", "sessionId"?: "..." }`. Resolves the authenticated employee `user_id` strictly (never uses a global fallback), schedules non-blocking logging into `chatbot_missed_queries` on `THUMBS_DOWN`, updates that employee's isolated `chatbot_user_memory` via `gemini-3.1-flash-lite` rule extraction, and immediately returns `{ "ok": true, "sentiment", "memoryScoped" }`.

### `GET | PATCH | DELETE /api/chat/preferences`

- **`GET`**: Returns the authenticated employee's own learned style rules (`preferences`, max 5), `positiveCount`, and `negativeCount` from `chatbot_user_memory` (returns `authenticated: false` with empty list if unauthenticated).
- **`PATCH`**: Accepts `{ "preferences": ["..."] }` to flexibly add, edit, or delete individual rules (capped at 5) strictly for the authenticated employee.
- **`DELETE`**: Resets ONLY the currently authenticated employee's `chatbot_user_memory` back to empty (`401` if unauthenticated).

### `GET | POST | PATCH /api/admin/cluster-misses`

- **`GET`**: Returns ranked policy gap clusters from `chatbot_query_clusters` (ordered by `query_count` desc) plus unresolved query counts grouped by `miss_reason` (`LOW_SCORE`, `OUT_OF_SCOPE`, `THUMBS_DOWN`) from `chatbot_missed_queries`.
- **`POST`**: Runs dependency-free K-Means++ clustering (`K = min(8, max(2, floor(sqrt(N / 2))))`, Euclidean distance, max 50 iterations) on unresolved 768-dim embeddings (requires `>= 6`), selects top 5 closest centroid samples per cluster, labels each cluster via `gemini-3.1-flash-lite` JSON (`topic_title`, `summary`, `recommended_action`), refreshes `chatbot_query_clusters`, and writes `cluster_id` back to `chatbot_missed_queries`.
- **`PATCH`**: Accepts `{ "clusterId": <int> }`, marks all matching rows in `chatbot_missed_queries` as `is_resolved = true`, and deletes the resolved cluster card from `chatbot_query_clusters`.

## Search and Response Rules

- Retrieval uses `Top-K = 3`.
- Retrieval requires a minimum hybrid score of `0.55`.
- Short queries containing fewer than four words receive HR-policy context expansion.
- Repeated query embeddings are cached in memory.
- The model is instructed to answer strictly what was asked from supplied excerpts (`temperature: 0.1`) using Adaptive Scope & Zero-Filler Rules (1–2 crisp sentences for narrow facts, concise bullets for broad policies/processes, strict scope boundaries without volunteering adjacent rules or penalties unless asked, zero filler, and contrastive few-shot examples).
- Simple chitchat and greeting variants (`hi`, `hie`, `hii`, `hello`, `helo`, `hey`, `hiya`, etc.) are routed by the Naive Bayes `CHITCHAT` fast-path (`>= 2.0x` margin) to deterministic short replies (such as `"Hello again! How can I help?"` or `DEFAULT_CHITCHAT_REPLY`) without running embeddings or vector search, while policy questions prefixed with a greeting still route to `POLICY_RAG`.
- Follow-up questions are rewritten using recent policy context only when a deterministic context-rewrite guard detects pronouns, follow-up phrases, or very short queries.
- Prior greetings and responses with zero cited policy chunks are excluded from context-rewrite history.
- Durable facts are stored only in browser `localStorage` and remain separate from short-term chat messages.
- New Chat clears the conversation but preserves local memory.
- Opening the chatbot via the floating launcher (or reloading the page) always starts a fresh new chat on the `Chat` tab while preserving previous non-empty conversations in `History` (`archemist_hr_chat_sessions_v1`) and keeping saved memory (`archemist_hr_user_memory`).
- Historical conversation threads can be revisited, managed, and deleted from the `History` tab.
- If a specific policy detail is not covered in the manual, the assistant responds naturally with helpful topic suggestions rather than outputting robotic error strings.

## Project Phases & Checkpoints

- **Phase 1 / V1 (Checkpoint 1 — `v1.0-checkpoint`)**: Core Hybrid RAG Engine (`lib/rag-engine.js`), section-aware PDF indexing (`scripts/build-index.js`), NDJSON streaming (`/api/chat`), short-term context rewriting, selective long-term user memory (`archemist_hr_user_memory`), and full-screen inspection dashboard.
- **Phase 2 / V2 (Checkpoint 2 — `v2.0-checkpoint`)**: Website-integrated floating chatbot popover UI (`Rohit AI • Personal Assistant`) anchored to the bottom-right corner with circular avatar launcher, streamlined header (close button only), 2-tab navigation (`Chat` & `History`, no `Voice`), per-chat deletion controls, fresh chat on launcher open/page reload while preserving non-empty history and user memory, hidden internal chunk metadata, expanded deterministic greeting/small-talk & natural fallback responses, tightened RAG retrieval (`topK = 3`, `minScore = 0.55`, chunk-length normalization), and Adaptive Scope & Zero-Filler prompting (`temperature: 0.1`).
- **Phase 3 / Part 3 (Current)**: Upgraded hybrid keyword matching in `lib/nlp-matcher.js` and `lib/rag-engine.js` with direct `natural` submodules (`PorterStemmer`, `WordTokenizer`, `JaroWinklerDistance >= 0.90` for stems `>= 4` chars) and in-memory precomputed `chunkStems`; built the 5-class Naive Bayes intent pipeline (`lib/intent-features.js`, `scripts/generate-intent-data.js`, `scripts/train-intent.js`, `data/intent-dataset.json`, `data/intent-model.json`, **400** balanced samples, **2,483** features) and server-side router (`lib/intent-classifier.js`) supporting `POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, and `OUT_OF_SCOPE`; implemented isolated public website ingestion (`scripts/ingest-website.js`, `npm run ingest:website`, **6** `archemist.co.in` chunks including structured Sectors & `#gallery?sector=...` Project Gallery deep links + **54** preserved HR chunks = **60** total, `0` cross-source leakage); added Step 0 abbreviation normalization (`169` rules), 3-layer Security/PII Guardrail Middleware + sub-millisecond accidental keypress fast-path (`lib/guardrails.js`, `0/475` FP), **Per-User Adaptive Feedback Memory** (`chatbot_user_memory` RLS + My Preferences drawer), **Missed Query Analytics & K-Means++ Policy Gaps** (`/admin/insights`), **Agile Quality Gate Runner** (`scripts/verify-all.js`), Waterfall Runtime PDF visual (`docs/waterfall-runtime-architecture.pdf`), and live 31-case HR (`99.4%–100%`) + 20-case website (`98.6%`) evaluation PDFs.

## AI Cost & Efficiency Model

Because Layer A guardrails, Step 0 normalization, Naive Bayes routing, fuzzy stemming, K-Means++ clustering, and the 54-chunk JSON vector store all run locally in Node.js (`$0`), Gemini API spend is minimal (Paid Tier rates: `gemini-3.1-flash-lite` at `$0.25`/1M input & `$1.50`/1M output; `gemini-embedding-001` at `$0.15`/1M input; `$0` on Google AI Studio Free Tier within rate limits):

- **Fast-Path (`BLOCKED`, `CHITCHAT`, `FAST_OUT_OF_SCOPE`, Positive Ack)**: `$0.00` (0 LLM calls)
- **Standard `POLICY_RAG` Turn** (~2,300 input / ~100 output tokens): `~$0.00073` (~₹0.06/query)
- **Follow-Up `POLICY_RAG` Turn** (with `routeAndRewrite`): `~$0.00097` (~₹0.08/query)
- **Full 5-Policy Index Rebuild (`npm run build:index`)**: `~$0.0017`
- **Blended Monthly Estimate** (25% fast-path / 60% standard RAG / 15% follow-up): `~$0.58`/mo for 1,000 messages, `~$5.80`/mo for 10,000 messages.

## Deployment Notes

- Configure `GEMINI_API_KEY` as a server-side environment variable on the hosting platform.
- Ensure `data/vector-store.json` and `data/intent-model.json` are included in the deployment (`next.config.mjs` includes `outputFileTracingIncludes` for `./data/**/*`).
- Serverless instances may have separate memory caches, so cold starts must read the local vector store and serialized intent model from disk.
- Keep PDF, vector-store, and intent-model updates together when the policy changes.

## Maintenance

1. Obtain HR sign-off and replace or update the source policy `.docx`/`.pdf` in `private-docs/`.
2. Run `npm run policy:sync` (`build:index` → `intent:generate` → `intent:train`).
3. Run `npm run verify:fast` during inner-loop iteration, or `npm run verify:all` (`npm run verify:release` to refresh the HR sign-off PDF) as the sprint release gate (`>= 95%` live accuracy + clean `next build`).
4. Keep all living documentation files in live sync with every change: [Brag.md](./Brag.md), `README.md`, [docs/PRD.md](./docs/PRD.md), [docs/WORKFLOW.md](./docs/WORKFLOW.md), [docs/AGENT_LOGIC.md](./docs/AGENT_LOGIC.md), [docs/Walkthrough.md](./docs/Walkthrough.md), [docs/MINDMAP.md](./docs/MINDMAP.md), and [docs/mindmap.html](./docs/mindmap.html).
