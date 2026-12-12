# Project Change Log

This file tracks completed work, current work, and future plans for the HR Policy RAG Chatbot. Update it every time code or documentation is changed.

## Log Format

```markdown
### YYYY-MM-DD

#### Completed
- Summarize completed changes.

#### In Progress
- Summarize active work.

#### Issues or Decisions
- Record blockers, trade-offs, and technical decisions.

#### Next Steps
- List planned work for the next session.
```

## Past

### Initial Project Implementation

#### Completed
- Created a Next.js and React HR policy chatbot.
- Added a full-height responsive chat interface and RAG Inspector.
- Integrated Google Gemini embeddings and streamed chat responses.
- Added PDF text extraction and section-aware chunk generation.
- Added cosine-similarity retrieval with keyword-overlap ranking.
- Added an on-disk vector store and in-memory caching.
- Added Top-5 retrieval with a 35% minimum match threshold.
- Added quick questions, loading feedback, answer streaming, and search cancellation.
- Added `/api/chat` and `/api/ingest` routes.
- Added `scripts/build-index.js` to rebuild the vector index.
- Added sample HR policy PDF data and a pre-built `data/vector-store.json`.

#### Technical Decisions
- The project uses a local JSON vector store instead of a separate vector database.
- Retrieved chunks are sent directly to the chat client for transparency.
- The chat prompt is restricted to retrieved policy excerpts.
- Missing policy information produces an explicit fallback rather than an inferred answer.
- Query embeddings are cached by normalized question text during each server process lifetime.

## Present — Phase 3 / Part 3 (Post-Checkpoint 2)

> **Milestone Note**:
> - **Checkpoint 1 (Phase 1 / V1)** (`git tag: v1.0-checkpoint`): Everything completed prior to 2026-11-25 (core Hybrid RAG engine, memory, and full-screen inspection dashboard).
> - **Checkpoint 2 (Phase 2 / V2)** (`git tag: v2.0-checkpoint`): Everything completed from 2026-11-25 through 2026-11-27 (`d0c3e34`) covering the embeddable website popover UI, fresh-chat-on-open behavior, expanded greeting/chitchat routing, Adaptive Scope & Zero-Filler prompting, and tightened RAG retrieval (`topK = 3`, `minScore = 0.55`).
> - **Part 3 (Phase 3 / V3)**: Everything implemented after Checkpoint 2 belongs to Part 3.

### 2026-12-12 (Part 3 — Complete Repository-Wide Markdown Documentation Audit & Sync)

#### Completed
- Audited and synchronized **all 12 repository markdown documentation files** (`AGENTS.md`, `README.md`, `Brag.md`, `docs/PRD.md`, `docs/WORKFLOW.md`, `docs/AGENT_LOGIC.md`, `docs/Walkthrough.md`, `docs/MINDMAP.md`, `Personal Documentation/Chatbot Capabilities.md`, `Personal Documentation/Implementing NLP.md`, `Personal Documentation/Issues + Sol.md`, and `Personal Documentation/Memory RAG.md`) alongside `docs/mindmap.html` so zero residual `4-class` / `320`-sample / `2,063`-feature references remain in current-state descriptions.
- Aligned every file with the verified live baseline: **60** total chunks (`54` HR policy + `6` isolated `archemist.co.in` website chunks with `#gallery?sector=...` deep links), **400**-sample **5-class** Naive Bayes router (**2,483** features), `detectAccidentalKeypress()` fast-path (`0/475` FP), Agile Quality Gate (`scripts/verify-all.js`), and live 31-case HR (`99.4%–100%`) + 20-case website (`98.6%`, `0` HR leaks) PDF reports.

### 2026-12-10 (Part 3 — Sub-Millisecond Accidental Keypress / Random Keyboard-Mash Fast-Path)

#### Completed
- **Accidental Keypress Detector (`lib/guardrails.js`, `app/api/chat/route.js`, `scripts/test-guardrails.js`)**:
  - Added deterministic `detectAccidentalKeypress(rawText, normalizedText)` and `ACCIDENTAL_KEYPRESS_REPLY` (`"Looks like an accidental keypress! Let me know if you need any other help."`) catching symbol-only noise, single stray characters, heavy symbol mashes (`"']+./lp.yiy[8'"`), repeated character mashes (`"aaaaaaa"`), QWERTY row smashes (`"asdfghjkl"`), random alphanumeric mashes (`"259vn843796707v"`), and unpronounceable gibberish letter strings (`"ihyuoupi"`, `"avhingrneyg n"`).
  - Wired into `app/api/chat/route.js` right after Step 0 abbreviation normalization (`< 1 ms`, `0` embedding/LLM calls, excluded from `chatbot_missed_queries`) so legitimate HR/company shorthands (`gm`, `ty`, `shcc`, `fnf`, `chk my cl & sl bal`) are already expanded and never falsely triggered.
  - Verified in `scripts/test-guardrails.js` (**12/12** accidental/gibberish samples caught, **0/475** false positives across all HR eval, website eval, 5-class intent dataset, and shorthand inputs), `npm run verify:fast` (**4/4 PASS**), and clean `npm run build`.

### 2026-12-09 (Part 3 — Isolated Public Website Knowledge Ingestion (`archemist.co.in`) & 5-Class `COMPANY_INFO` Intent)

#### Completed
- **Single-Fetch Jina Reader Ingestion + Structured Sectors & Gallery (`scripts/ingest-website.js`, `npm run ingest:website`)**:
  - Fetches `https://archemist.co.in/` once via `https://r.jina.ai/https://archemist.co.in/` (`Accept: text/plain`), strips Jina metadata headers, Markdown images, and nav/carousel noise, maps scraped sections (`home`, `about`, `clients`, `careers`, `contact`) alongside structured overrides for client-side hash-routed `sectors` (`#sectors`) and `projects` (`#gallery?sector=ALL` with `#gallery?sector=INDUSTRIAL`, `COMMERCIAL`, `INSTITUTIONAL`, and `WORKPLACE%20%26%20RETAIL` deep links), chunks (`~1,500` chars / `200` overlap) prefixed with `Section: <section> (<anchor_url>)`, embeds with 768-dim `gemini-embedding-001`, replaces only existing `metadata.source === "website"` records in `data/vector-store.json` (**6** website chunks + **54** preserved HR chunks = **60** total), and logs per-section chunk counts.
  - Updated `scripts/build-index.js` so rebuilding HR policy PDFs preserves existing `metadata.source === "website"` chunks cleanly.
- **5-Class Naive Bayes Intent Router (`lib/intent-classifier.js`, `scripts/generate-intent-data.js`, `data/intent-dataset.json`, `data/intent-model.json`)**:
  - Added `COMPANY_INFO` intent covering company overview/about, services & sectors (architecture, structural engineering, PEB, turnkey EPC), projects/clients, careers/open roles, and office address/contact details while excluding website chunks from `POLICY_RAG` training generation.
  - Regenerated a balanced **400-sample** 5-class dataset (**80** samples/class) and retrained `data/intent-model.json` (**2,483** learned features).
- **Strict Bidirectional Source Isolation, Prompting & UI (`lib/rag-engine.js`, `lib/system-prompt.js`, `lib/guardrails.js`, `app/api/chat/route.js`, `app/page.js`, `scripts/verify-metadata-filter.js`)**:
  - Updated `ensureChunkMetadata()` and `searchPolicyChunksWithMeta()` to isolate `source: "website"` chunks from `source: "hr_policy"` chunks (including Safe Fallback Guard boundaries).
  - Added `COMPANY_INFO_SYSTEM_INSTRUCTION` and `formatRetrievedWebsiteContext()` to deliver concise answers with relevant `https://archemist.co.in/#...` anchor links, expanded `.co.in` official company email allowlisting in Layer C guardrails, and added clickable link rendering + `COMPANY_INFO` session auto-titling in `app/page.js`.
  - Verified **13/13** intent routing edge cases (including `COMPANY_INFO` queries without `"Archemist"` and HR policy queries mentioning `"Archemist"`), **4/4** `npm run verify:fast` (including bidirectional source isolation with `0` cross-source leakage), live website RAG answers, clean `npm run build`, and a dedicated **20-case live website benchmark** (`scripts/run-website-eval.js` over `tests/website-eval-dataset.json` → `tests/website-eval-results.json` & `tests/website-eval-report.pdf`: **98.6% mean accuracy**, **19/20 @ 100%**, **20/20** `COMPANY_INFO` intent, **20/20** isolated website RAG hits, **0/20** HR leaks).

### 2026-12-09 (Part 3 — Agile Dev & Operations Quality Gate Runner & Waterfall Runtime PDF Visual)

#### Completed
- **One-Command Agile Quality Gate Runner (`scripts/verify-all.js` & `package.json`)**:
  - Built zero-dependency ESM orchestrator `scripts/verify-all.js` wired into `package.json` (`policy:sync`, `verify:fast`, `verify:all`, `verify:release`) while preserving the fast **Waterfall Hybrid Agent** runtime pipeline (`T0`–`T7`, `~1.15 ms` / `$0.00` fast-paths) completely untouched.
  - Supports 4 operating modes: `--fast` (4 core checks: guardrails, 169-entry abbreviation idempotency, 0/29 HR OOS false-positive check, 54-chunk metadata & table audit), default full sprint Definition-of-Done gate (all 4 fast checks + 11-case live policy suite + 31-case live HR benchmark enforcing `meanAccuracyPct >= 95.0%` + `npm run build`), `--with-pdf` (full gate + `export-eval-pdf.js` HR sign-off PDF), and `--offline` (zero-API artifact integrity + guardrails + `next build`), plus `--min-accuracy=<n>` and `--keep-going`.
  - Added `npm run policy:sync` (`build:index` → `intent:generate` → `intent:train`) for deterministic HR policy re-indexing after HR sign-off.
- **Waterfall Runtime Architecture Visual PDF (`docs/waterfall-runtime-architecture.pdf`)**:
  - Exported a 2-page A4 landscape architecture visual covering the `T0`–`T7` Waterfall Hybrid Agent cascade, all 5 exit paths, 6 real employee query traces, and the 5-step Agile Sprint + HR Compliance Gate operating cycle.
- **Verification**:
  - `node scripts/verify-all.js --offline`: **3/3 PASS** in `13.3s` (`54` chunks, serialized `BayesClassifier`, `169` abbreviations, guardrails, clean `next build`).
  - `node scripts/verify-all.js --offline --min-accuracy=101`: confirmed fast non-zero exit (`EXIT_CODE=1`) on invalid threshold.
  - `npm run verify:fast`: **4/4 PASS** in `7.2s`.
  - `npm run verify:all`: **7/7 PASS** in `171.0s` (`11/11 = 100.0%` policy suite, `99.4% >= 95.0%` live 31-case accuracy with `31/31` retrieval & intent, clean `next build`).

### 2026-12-08 (Part 3 — Full Living Documentation Sync, Architecture Representation & AI Cost Model)

#### Completed
- Performed a full living documentation audit and sync across all 8 required documentation files (`README.md`, `Brag.md`, `docs/PRD.md`, `docs/WORKFLOW.md`, `docs/AGENT_LOGIC.md`, `docs/Walkthrough.md`, `docs/MINDMAP.md`, and `docs/mindmap.html`) plus `Personal Documentation/` (`Chatbot Capabilities.md`, `Implementing NLP.md`, `Issues + Sol.md`):
  - Replaced all residual legacy Studio OS v1 (`18` chunks, `6`/`7` categories, `161` abbreviations, `176` samples, `1,039` features, `archemist-studio-os-policy.pdf`) descriptions with the current 5-policy multi-document state (**54** chunks across 5 policies effective `2026-12-01`, **169** abbreviations, **320** balanced intent samples, **2,063** features, direct `natural` submodules, allowlisted `hr.gauri.sarvatva@gmail.com`, shared `lib/system-prompt.js`, and **31/31 = 100.0%** live evaluation accuracy).
  - Documented the **AI Cost & Token Efficiency Model** (`$0.00` fast-paths, `~$0.00073`/standard RAG turn, `~$0.00097`/follow-up turn, `~$0.0017`/full 5-policy re-index, `~$0.58/mo` per 1,000 blended messages on Paid Tier; `$0` on Free Tier) and added live `usageMetadata` Cost Tracker to the planned roadmap.
  - Added the updated architecture representation (`Personal Documentation/Rohit-Ai-Architecture.png`) and cleaned up escaped markdown formatting in `Personal Documentation/Chatbot Capabilities.md`.

### 2026-12-08 (Part 3 — History Conversation Card Date & Time Layout)

#### Completed
- Updated the `History` tab conversation cards in `app/page.js` to remove the repeated `"Rohit:"` label and instead display the formatted conversation date at the top (`formatHistoryDate`, e.g., `Dec 8, 2026`), the message preview in the middle, and the formatted timestamp at the bottom (`formatHistoryTime`, e.g., `11:31 AM`, alongside the `Current` indicator dot for the active session).
- Replaced the unused `formatRelativeTime` helper with `formatHistoryDate` and `formatHistoryTime`.
- Verified clean compilation via `npm run build`.

### 2026-12-07 (Part 3 — Custom Na'vi SVG `AgentAvatar` Face Update)

#### Completed
- Replaced the inline `AgentAvatar` SVG portrait in `app/page.js` (`viewBox="0 0 48 48"`, `w-[90%] h-[90%] mt-0.5` on a `from-slate-100 to-sky-100` circular backdrop) with the custom Na'vi avatar face SVG used across both the bottom-right floating circular launcher button and the `#64699A` popover header.
- Verified clean compilation via `npm run build`.

### 2026-12-07 (Part 3 — Direct `natural` Submodule Imports for Vercel Serverless Compatibility)

#### Completed
- Replaced root `import natural from "natural"` with direct submodule imports across all 4 server-side/script consumers so `SentimentAnalyzer.js` and `afinn-165` are never loaded at runtime (preventing Vercel serverless crashes and reducing cold-start overhead):
  - `lib/nlp-matcher.js`: `natural/lib/natural/stemmers/porter_stemmer.js`, `natural/lib/natural/tokenizers/regexp_tokenizer.js` (`{ WordTokenizer }`), and `natural/lib/natural/distance/jaro-winkler_distance.js`
  - `lib/intent-features.js`: `natural/lib/natural/stemmers/porter_stemmer.js`
  - `lib/intent-classifier.js`: `natural/lib/natural/classifiers/bayes_classifier.js`
  - `scripts/train-intent.js`: `natural/lib/natural/classifiers/bayes_classifier.js`
- Verified via Node ESM smoke test (`require.cache` confirms `0` `sentiment`/`afinn` modules loaded), `npm run intent:train` (320 samples, 2,063 features), and `npm run build` (clean production build).

### 2026-12-03 (Part 3 — Per-User Adaptive Preference & Feedback Memory System (`chatbot_user_memory`))

#### Completed
- **Strict Per-User Auth Resolver & Full Profile Metadata (`lib/supabaseServer.ts`)**:
  - Added `resolveAuthenticatedUser(request, { userEmail, sessionId })` resolving verified employee UUIDs (`auth.users(id)` / `user_profiles.id`) via (1) Supabase Auth Bearer JWT or `@supabase/ssr` session cookies (`supabase.auth.getUser`), (2) verified `user_profiles.email`, or (3) verified `chatbot_sessions.user_id` ownership — with **zero shared/global fallback ID** so unauthenticated turns skip memory safely.
  - Expanded `EmployeeProfile` and added `formatEmployeeProfileContext()` covering `department`, `designation`, `employment_type`, `work_location`, `role_title`, and `role`.
- **Per-User Feedback Detector & Adaptive Memory Engine (`lib/feedback-memory.ts`)**:
  - Built `detectFeedbackSignal()` and `detectAndProcessFeedback()` detecting positive (`"thank you"`, `"thanks"`, `"good"`, `"great"`, `"perfect"`, `"helpful"`, `"nice"`, `"awesome"`, `"got it"`, `"makes sense"`) and negative (`"no"`, `"not like this"`, `"wrong"`, `"incorrect"`, `"too long"`, `"too short"`, `"confusing"`, `"that's not what i asked"`, `"bad answer"`, `"try again"`) reactions (both standalone `< 12` words, compound standalone like `"great, very helpful!"`, and combined feedback + new questions like `"thanks, now what is the sick leave rule?"`) with false-positive guards against normal HR questions.
  - On positive feedback (async `0ms` via `after()`), extracts 1 concise style rule via `gemini-3.1-flash-lite` JSON mode, increments `positive_count`, and upserts up to 5 deduplicated rules in `chatbot_user_memory` strictly for `user_id`.
  - On negative feedback, logs `THUMBS_DOWN` to company-wide `chatbot_missed_queries` asynchronously for `/admin/insights` K-Means clustering, extracts 1 actionable correction rule, removes conflicting older rules, increments `negative_count`, and prepends to `preferences` (capped at 5) strictly for `user_id`.
  - Added `getUserMemoryPrompt(userId)` injecting the employee's private `INDIVIDUAL EMPLOYEE RESPONSE PREFERENCES` block while explicitly enforcing that HR policy grounding rules always override style preferences.
- **Chat Pipeline, Thumbs-Up/Down & "My Preferences" Drawer (`app/api/chat/route.js`, `app/api/chat/feedback/route.ts`, `app/api/chat/preferences/route.ts`, `app/page.js`)**:
  - Integrated `resolveLastExchange()` and `detectAndProcessFeedback()` into `app/api/chat/route.js`: standalone positive replies return a warm instant acknowledgment (`0` vector searches); standalone negative replies automatically regenerate `previousUserQuery` with the newly extracted correction rule; combined feedback + new questions process feedback in background and run normal RAG on the remaining question; all `POLICY_RAG` turns inject `formatEmployeeProfileContext()` + `getUserMemoryPrompt(authenticatedUserId)`.
  - Upgraded `POST /api/chat/feedback` to support both `THUMBS_UP` (`positive`) and `THUMBS_DOWN` (`negative`) scoped strictly to `authenticatedUserId`.
  - Created `GET / PATCH / DELETE /api/chat/preferences` and added flexible toggleable thumbs-up/down buttons (users can switch between 👍 and 👎 or click again to undo, updating counters and removing accidental `THUMBS_DOWN` miss logs) plus a **"My Bot Preferences"** popover drawer in the chat header of `app/page.js` supporting individual rule removal, adding custom rules, and **"Reset My Preferences"**.
- **Verification**:
  - Passed `npm run build` cleanly and ran live multi-user isolation tests confirming unauthenticated requests return `authenticated: false`, Employee A's positive/negative/combined/thumbs-up feedback learns isolated rules and auto-regenerates `"too long"` into a 1-line grounded reply, Employee B sees `preferences: []` (`0` leakage), and `DELETE /api/chat/preferences` resets only Employee A.

### 2026-12-03 (Part 3 — Non-Blocking Missed Query Logger, K-Means++ Clustering API & Admin Policy Gaps Dashboard)

#### Completed
- **Non-Blocking Missed Query Logger (`lib/missed-query-logger.ts`)**:
  - Built `logMissedQuery({ queryText, rewrittenQuery, missReason, detectedIntent, topScore, embedding })` wrapped in full `try/catch` and scheduled via Next.js `after()` (with `void` fallback) so chat responses incur **0ms added latency** and logging failures never impact end users.
  - Automatically generates 768-dim `gemini-embedding-001` (`outputDimensionality: 768`) vectors in the background when `embedding` is absent (e.g., `OUT_OF_SCOPE` fast-path deflections and `THUMBS_DOWN` user feedback) and formats vectors as pgvector strings (`formatPgVector`) for Supabase `chatbot_missed_queries`.
- **Chat Route Miss Hooks & Thumbs-Down Feedback (`app/api/chat/route.js`, `app/api/chat/feedback/route.ts`, `lib/rag-engine.js`, `app/page.js`)**:
  - Exposed true `bestScore` (pre-threshold highest hybrid score) and `queryEmbedding` from `searchPolicyChunksWithMeta` in `lib/rag-engine.js` without changing `searchPolicyChunks` return values or existing `topK = 3` / `minScore = 0.55` retrieval rules.
  - Hooked non-blocking logging into `app/api/chat/route.js` for:
    1. `LOW_SCORE`: `POLICY_RAG` turns returning 0 chunks above `minScore` or highest `hybridScore < 0.35` (reusing the already-computed 768-dim query vector), **plus** post-LLM missing-policy fallback detection (`isMissingPolicyReply` checking case-insensitive missing-policy phrases like `"do not contain information"`, `"does not contain information"`, `"not mentioned in the uploaded"`, `"no information regarding"`, `"please check with hr for clarification"`, etc., guarded by `alreadyLoggedMissedQuery` so missing HR sub-topics such as paternity leave or home Wi-Fi reimbursement are captured even when general Leave/Payroll chunks score `>= 0.35`).
    2. `OUT_OF_SCOPE`: `classifyIntent()` fast-path (and zero-match borderline) `OUT_OF_SCOPE` queries, excluding Layer A guardrail blocks (`INPUT_TOO_LONG`, `PROMPT_INJECTION`, `CONTENT_MODERATION`) and trivial 1–2 character inputs.
  - Added `POST /api/chat/feedback` accepting `{ queryText, missReason: "THUMBS_DOWN" }`, filtering guardrail-blocked/trivial inputs, scheduling background logging, and returning `{ ok: true }` immediately.
  - Added subtle thumbs-down buttons with `"Feedback logged"` visual confirmation on assistant messages and subtle **"Policy Gaps"** links in the top header and popover header of `app/page.js`.
- **Dependency-Free K-Means++ Clustering Engine & Admin API (`lib/kmeans.ts`, `app/api/admin/cluster-misses/route.ts`)**:
  - Implemented pure TypeScript K-Means++ clustering with Euclidean distance, max 50 iterations, seeded multi-start lowest-inertia selection, empty-cluster recovery, and `parsePgVector()` parsing for Supabase `vector(768)` strings/arrays (zero native dependencies for Vercel).
  - Implemented `GET /api/admin/cluster-misses` (ranked `chatbot_query_clusters` + unresolved `miss_reason` breakdown), `POST /api/admin/cluster-misses` (enforces `>= 6` unresolved embedded queries, sets `K = min(8, max(2, floor(sqrt(N / 2))))`, selects top 5 closest centroid queries per cluster, calls `gemini-3.1-flash-lite` structured JSON for `topic_title`, `summary`, and `recommended_action` in `ADD_POLICY_DOC | ADD_SHORTFORM_OR_CHUNK | RETRAIN_INTENT_CLASSIFIER`, refreshes `chatbot_query_clusters`, and updates `cluster_id` on `chatbot_missed_queries`), and `PATCH /api/admin/cluster-misses` (marks matching `chatbot_missed_queries` as `is_resolved = true` and deletes the resolved cluster card).
- **Admin Policy Gaps Dashboard (`app/admin/insights/page.tsx`)**:
  - Built a clean single-page UI matching the existing Tailwind palette featuring a Summary Strip (total unresolved count, `LOW_SCORE` / `OUT_OF_SCOPE` / `THUMBS_DOWN` badges, **"Run K-Means Clustering"** primary button with spinner and toast alerts) and ranked cluster cards (rank badge, topic title, query count, avg score, miss reason badge, color-coded recommended action badge, summary, sample employee questions, and **"Mark Resolved"** action).
- **Verification**:
  - Passed `npm run build` cleanly (zero TypeScript/Next.js errors), passed `scripts/test-guardrails.js` and `scripts/verify-out-of-scope.js`, and verified live end-to-end against Supabase (`GET /admin/insights` `200`, `< 6` `400` guard, prompt-injection & trivial-input exclusion, async `OUT_OF_SCOPE` & `THUMBS_DOWN` vector inserts, `POST /api/admin/cluster-misses` K-Means++ + `gemini-3.1-flash-lite` labeling, and `PATCH /api/admin/cluster-misses` resolution), then cleaned synthetic test rows back to 0.

#### Issues or Decisions
- Used Next.js 16 `after()` (with `void` fallback outside request scope) instead of bare unawaited promises so background Gemini embedding generation and Supabase writes complete reliably on Vercel serverless functions while adding `0ms` latency to streamed chat responses.
- Because `app/layout.js` sets `h-full overflow-hidden` on `<html>` and `<body>` for the popover shell, gave `app/admin/insights/page.tsx` its own `h-dvh w-screen overflow-y-auto` scroll container so long cluster lists scroll smoothly.

### 2026-12-02 (Part 3 — Multi-Policy 5-Document HR RAG Upgrade for Archemist & Sarvatva EPC)

#### Completed
- **Multi-Document Section-Aware Indexer (`scripts/build-index.js`, `lib/rag-engine.js`)**:
  - Upgraded `scripts/build-index.js` to discover and parse all 5 new HR policy documents inside `private-docs/` (supporting both `.docx` via zero-dependency `zlib` WordprocessingML XML extraction and `.pdf` via `pdf-parse`, while explicitly skipping legacy `archemist-studio-os-policy.pdf`).
  - Added `chunkPolicySections()` in `lib/rag-engine.js` to preserve logical headings, bullet lists, and intact pipe-delimited tables (Monsoon vs. Non-Monsoon late-mark table in General HR Policies v2, Disciplinary Procedure 5-step table in Disciplinary Action Policy v1, and Appendix A SHCC member table in POSH Policy v1), splitting only sections exceeding `1,200` characters with `~150`-character overlap.
  - Attached clean structured metadata to every chunk (`policy_name`, `version`, `effective_date: "2026-12-01"`, `applicable_entities: ["Archemist Business Consultancy Pvt. Ltd.", "Sarvatva EPC & Turnkey Delivery"]`, `category`, `sectionTitle`, `docVersion`, `sourceFile`) and rebuilt `data/vector-store.json` with **54 chunks** (768-dim `gemini-embedding-001` vectors): Disciplinary Action Policy (`10`), Exit Policy (`6`), General HR Policies (`10`), Late Sitting Policy (`7`), POSH Policy (`21`).
  - Updated `CATEGORY_KEYWORDS`, `detectChunkCategory`, `buildChunkMetadata`, `ensureChunkMetadata`, and `expandShortQuery` in `lib/rag-engine.js` for the 5 HR policy categories (`general_hr`, `late_sitting`, `exit_policy`, `disciplinary_action`, `posh_harassment`).
- **Policy Shortforms & Abbreviations Query Expansion (`data/abbreviations.json`, `lib/query-normalizer.js`, `data/chatbot_abbreviations_slang_training_reference.md`)**:
  - Added `shcc`, `posh`, `comp off` / `compoff` / `comp-off`, `fnf` / `f&f` / `f & f`, `ppe`, `epc` (with entity-prefix idempotency guard so `"sarvatva epc ..."` never recursively expands), `lop`, `md`, and `hrd` (**169 total entries**: 10 multi-word + 159 single-word).
- **Expanded Naive Bayes Intent Dataset & Classifier (`scripts/generate-intent-data.js`, `data/intent-dataset.json`, `data/intent-model.json`, `lib/intent-classifier.js`)**:
  - Expanded `scripts/generate-intent-data.js` with curated utterances spanning all 5 HR policies + batched per-policy `gemini-3.1-flash-lite` structured JSON generation (`5` batched calls) and balanced all 4 classes to **80 samples each (320 total)**.
  - Retrained `data/intent-model.json` (**2,063 learned unigram + bigram Porter-stemmed features**) and added `OUT_OF_SCOPE_CONFIDENCE_THRESHOLD = 0.55` alongside `OUT_OF_SCOPE_MARGIN_THRESHOLD = 1.75` so valid HR queries never hit `FAST_OUT_OF_SCOPE`.
- **Dual-Entity System Prompt, Placeholder Rules & Guardrails (`app/api/chat/route.js`, `lib/guardrails.js`, `app/page.js`, `app/api/ingest/route.js`)**:
  - Updated `BASE_SYSTEM_INSTRUCTION` for **Archemist Business Consultancy Pvt. Ltd.** and **Sarvatva EPC & Turnkey Delivery** (effective 1st December 2026) with untrusted-context XML isolation, clean rendering of bracketed placeholders (`[30]`, `[60]`, `[site / office]`, `[Internal Committee contact]`), explicit HR redirection for unuploaded companion policies (**Travel Policy** and **IT Security Policy**), and exact policy citations.
  - Allowlisted official HR resignation email `hr.gauri.sarvatva@gmail.com` in `lib/guardrails.js` so Layer C PII redaction preserves it intact.
  - Updated Quick-Ask presets and preserved policy citations in `app/page.js`.
- **Consolidated 31-Case Live Evaluation & PDF Report (`tests/hr-eval-dataset.json`, `tests/hr-eval-results.json`, `tests/hr-eval-dataset.pdf`, `scripts/run-hr-eval.js`, `scripts/export-eval-pdf.js`)**:
  - Created `tests/hr-eval-dataset.json` combining the 20 core ground-truth evaluation cases (`#1`–`#20`) and the 11 extended multi-policy & shorthand test cases (`#21`–`#31`) with `id`, `policy_source`, `query_type`, `question`, and policy-grounded `expected_keywords` (31 total cases).
  - Built `scripts/run-hr-eval.js` to run all 31 queries live end-to-end through Layer A guardrails, Step 0 normalization, Naive Bayes routing, 3-step Hybrid RAG, `gemini-3.1-flash-lite` generation, and Layer C redaction, scoring each case (`15%` intent + `15%` Top-3 policy retrieval + `70%` ground-truth fact coverage): achieved **100.0% mean accuracy** (**31/31** Top-3 retrieval, **31/31** intent routing, **31/31** 100% answers) stored in `tests/hr-eval-results.json`.
  - Upgraded `scripts/export-eval-pdf.js` to export a formatted 7-page A4 landscape PDF (`tests/hr-eval-dataset.pdf`, `348.3 KB`) featuring executive KPI cards, per-policy averages, Query Type, Source + Top Chunk score, Question, Chatbot's formatted Answer, and Accuracy % per case.
- **End-to-End Policy Evaluation Suite (`lib/system-prompt.js`, `data/policy-test-dataset.json`, `scripts/run-policy-test-suite.js`, `data/policy-test-results.json`)**:
  - Extracted `BASE_SYSTEM_INSTRUCTION` and `formatRetrievedPolicyContext()` into shared `lib/system-prompt.js` (imported by both `app/api/chat/route.js` and `scripts/run-policy-test-suite.js` for zero prompt drift).
  - Created an 11-query evaluation dataset (`data/policy-test-dataset.json`: 2 queries per each of the 5 HR policy files + 1 companion Travel/IT Security Policy edge case) and executed `scripts/run-policy-test-suite.js` end-to-end against live `gemini-3.1-flash-lite` + Layer A/B/C guardrails + Step 0 normalizer + Naive Bayes + Hybrid RAG: **11/11 PASSED (100.0%)**, confirming intact tables, clean placeholder rendering (`30 days` with no raw `[30]`), preserved `hr.gauri.sarvatva@gmail.com`, exact citations, and unuploaded companion-policy redirection to HR.
- **Verification & Build**:
  - Passed `scripts/test-guardrails.js`, `scripts/verify-abbreviations.js`, `scripts/verify-metadata-filter.js`, `scripts/verify-out-of-scope.js` (`29/29` valid HR queries routed to `POLICY_RAG` with `0` false `OUT_OF_SCOPE` blocks; Travel Policy & IT Security Policy retrieve General HR Policies v2 chunks at `0.79`/`0.78`), and `npm run build` (zero TypeScript/JavaScript errors).

#### Issues or Decisions
- The 5 new policy files placed in `private-docs/` were `.docx` files (`Disciplinary Action Policy_v1.docx`, `Exit_Policy_v1.docx`, `General_HR_Policies_v2.docx`, `Late Sitting Policy_v2 (1).docx`, `Prevention of Discrimination and Sexual Harassment Policy_v1.docx`); implemented zero-dependency `.docx` XML parsing alongside `.pdf` support (preferring `.pdf` if both exist for the same policy) so `build-index.js` handles both formats seamlessly while keeping tables 100% intact.
- Added an entity-prefix guard (`tokens[index - 1] === "sarvatva"`) in `lib/query-normalizer.js` so `epc` -> `"sarvatva epc and turnkey delivery"` remains strictly idempotent across repeated normalization passes.

### 2026-12-01 (Part 3 — PRD, Workflow, Agent Logic & Persistent Technical Walkthrough Documentation)

#### Completed
- Created and consolidated the full documentation suite under `docs/`:
  - `docs/PRD.md`: Full Product Requirements Document covering vision, problem statement, 8 supported Studio OS roles, FR-1 through FR-9 functional requirements, NFRs & verified benchmark baselines, API contracts, phase history, and roadmap.
  - `docs/WORKFLOW.md`: Detailed system and operational workflows with Mermaid diagrams for offline PDF indexing, Naive Bayes intent training, the 10-stage `/api/chat` waterfall & 6-path exit matrix, client session/streaming state machine, and maintenance runbook.
  - `docs/AGENT_LOGIC.md`: Complete Waterfall Hybrid Agent specification detailing Layer A input guardrails, Step 0 abbreviation normalization, stopword-preserving Naive Bayes probability/margin routing, context-rewrite gate & durable memory extraction, 3-step category-filtered hybrid RAG formulas, Layer B XML prompt engineering & failover, Layer C atomic PII/secret redaction, and multi-turn execution traces.
  - `docs/Walkthrough.md`: Comprehensive living end-to-end technical walkthrough covering system architecture, offline pipelines, the 10-stage `/api/chat` lifecycle, 3-layer security guardrails, Step 0 query normalization, category-filtered hybrid RAG, frontend popover UX, optional Supabase persistence, verification benchmarks, and operational runbooks.
  - `docs/MINDMAP.md` & `docs/mindmap.html`: Detailed visual Mermaid + hierarchical architecture mindmap and a standalone offline-ready interactive HTML mindmap explorer (pan/zoom, search, Balanced/Tree layouts, Light/Dark theme toggle, Node Inspector) spanning all 8 system pillars.
- Updated `AGENTS.md`, `README.md`, and all `docs/` files with a mandatory 8-file live documentation sync rule so `README.md`, `Brag.md`, `docs/PRD.md`, `docs/WORKFLOW.md`, `docs/AGENT_LOGIC.md`, `docs/Walkthrough.md`, `docs/MINDMAP.md`, and `docs/mindmap.html` are always updated together on every change.

### 2026-11-30 (Part 3 — 3-Layer Guardrail Middleware: Security, PII Redaction & Content Moderation)

#### Completed
- Created zero-latency guardrail middleware `lib/guardrails.js`:
  - **Layer A (`inspectUserInput`)**: Strips zero-width and Unicode tag characters (`[\u200B-\u200D\uFEFF\u{E0000}-\u{E007F}]`), enforces a `1500`-character payload limit (`INPUT_TOO_LONG`), blocks prompt-injection / jailbreak / secret-extraction attempts (`PROMPT_INJECTION`) with an opaque refusal, and blocks abusive/harassing/violent/self-harm prompts (`CONTENT_MODERATION`) with a neutral refusal (`0` embedding or LLM calls).
  - **Layer B (`ANTI_INJECTION_SYSTEM_DIRECTIVE` & `GEMINI_SAFETY_SETTINGS`)**: Wraps retrieved chunks in `<retrieved_policy_context>...</retrieved_policy_context>` and user input in `<user_query>...</user_query>` with an explicit untrusted-data anti-injection directive at the top of `BASE_SYSTEM_INSTRUCTION`, plus explicit Gemini `safetySettings` (`HARM_CATEGORY_HARASSMENT`, `HARM_CATEGORY_HATE_SPEECH`, `HARM_CATEGORY_SEXUALLY_EXPLICIT`, `HARM_CATEGORY_DANGEROUS_CONTENT` at `BLOCK_MEDIUM_AND_ABOVE`).
  - **Layer C (`sanitizeAssistantOutput`)**: Masks Gemini API keys (`AIza...`), JWTs (`eyJ...`), Postgres connection URLs, sensitive env var names (`GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`), Aadhaar numbers (`[REDACTED_AADHAAR]`), PAN numbers (`[REDACTED_PAN]`), Indian mobile numbers (`[REDACTED_PHONE]`), and personal emails (`[REDACTED_EMAIL]`) while preserving official generic support emails and API routes (`/login`, `/api/webhooks/blocker`, `/api/hr/create-user`).
- Wired all three layers into `app/api/chat/route.js` (input guard runs first with server-side `console.warn` audit logging and optional Supabase persistence; post-LLM output redaction runs across the complete assembled reply before streaming to the client and saving to Supabase so secrets/PII split across streamed tokens cannot leak).
- Added and ran `scripts/test-guardrails.js`, passing prompt-injection block, Unicode smuggling & length guard, content-moderation block, full secret + Indian PII output redaction, and zero false positives on valid HR/OS queries (including `"delete a user in /hr"`).

### 2026-11-30 (Part 3 — Fast-Path `OUT_OF_SCOPE` Guardrail & Confidence Margin Exposure)

#### Completed
- Upgraded `classifyIntent()` in `lib/intent-classifier.js` to normalize Naive Bayes scores into positive probabilities (supporting both positive likelihoods and softmax-normalized negative log-likelihoods), export `OUT_OF_SCOPE_MARGIN_THRESHOLD = 1.75`, and return `{ intent, confidence, runnerUpIntent, confidenceMargin, allScores }`.
- Added the `FAST_OUT_OF_SCOPE` short-circuit in `app/api/chat/route.js` immediately after `normalizeUserQuery()` and `classifyIntent()`:
  - When `intent === "OUT_OF_SCOPE"` and `confidenceMargin >= 1.75`, bypasses `gemini-embedding-001`, `searchPolicyChunks()`, and `gemini-3.1-flash-lite` completely, streams a polite randomized deflection response tagged with `route: "FAST_OUT_OF_SCOPE"` (plus `confidence`, `runnerUpIntent`, `confidenceMargin`), and persists both user and assistant messages to Supabase `chatbot_messages`.
  - When `confidenceMargin < 1.75`, safely falls through to `POLICY_RAG` retrieval without false blocking.
- Added `"csv"` and `"comma separated values"` to `CATEGORY_KEYWORDS.hr_admin` in `lib/rag-engine.js` so normalized CSV upload queries pre-filter directly to `hr_admin`.
- Added and ran `scripts/verify-out-of-scope.js`, confirming `FAST_OUT_OF_SCOPE` on `"what is the weather in mumbai today"` (`811.84x`) and `"write a python script to sort an array"` (`434.42x`), `POLICY_RAG` → `hr_admin` → `chunk-10` on `"how do I upload legacy csv records"`, and safe fallthrough to RAG on borderline `"best laptop for cad work"` (`1.50x < 1.75x`).

### 2026-11-30 (Part 3 — Step 0 Abbreviation Normalization, 54-Query RAG Benchmark & Shorthand Retraining)

#### Completed
- Added standalone 54-query RAG evaluation benchmark `scripts/test-metadata-rag.js` (auditing all 18 chunk tags and measuring Category Accuracy, Recall@3 `88.9%`, Rank #1 `77.8%`, MRR `0.8302`, Fallback Rate `3.7%`, and 3 cross-section edge cases with zero LLM generation calls).
- Built Step 0 abbreviation & slang normalization dictionary (`data/abbreviations.json` synced with `data/chatbot_abbreviations_slang_training_reference.md`) and `lib/query-normalizer.js` (`normalizeUserQuery(rawQuery)` -> `{ originalQuery, normalizedQuery }`) covering 9 multi-word phrases (expanded longest-first) and 152 general + Archemist Studio OS domain shorthands while protecting `/routes`, `ctrl+k`, `@mentions`, and `06:30 pm` time suffixes.
- Wired `normalizeUserQuery` across the entire pipeline:
  - `lib/intent-features.js` and `scripts/train-intent.js` (shared training & runtime normalized vocabulary).
  - `lib/rag-engine.js` (re-exported `normalizeUserQuery`, added canonical expanded forms like `"good for construction"`, `"computer aided design"`, `"three dimensional"`, `"session log"` to `CATEGORY_KEYWORDS`, and normalized inputs inside `detectQueryCategory` and `searchPolicyChunksWithMeta`).
  - `app/api/chat/route.js` (Step 0 normalization before `classifyIntent`, `getChitchatReply`, `needsContextRewrite` / `routeAndRewrite`, `searchPolicyChunks`, and Gemini prompt construction while preserving original user text in Supabase `chatbot_messages`).
- Appended 8 balanced shorthand utterances per class into `data/intent-dataset.json` (44 samples/class, 176 total) and retrained/re-serialized `data/intent-model.json` (`1039` learned unigram+bigram features).
- Added and ran `scripts/verify-abbreviations.js`, verifying full dictionary idempotency, protected tokens, `"how r u ?"` -> `"how are you"` (`CHITCHAT`, `1.15ms`), `"chk my cl & sl bal"` -> `"check my casual leave & sick leave balance"` (`DB_LOOKUP`), `"whr to upload dsr photos asap"` -> `site_dsr` (`chunk-11`, `0.8725`), `"gfc rev rules"` -> `architecture_design` (`chunk-13`, `0.8055` + `chunk-14`), and mixed greeting + shorthand guardrail routing to `POLICY_RAG`.

#### Issues or Decisions
- Ensured strict idempotency across all 161 dictionary mappings (no expansion value contains another standalone dictionary key, e.g., `"3d"` -> `"three dimensional"`) and protected special tokens (`ctrl+k`, `/hr`, `@mention`, `06:30 pm`) from accidental single-word expansion (`k`, `hr`, `pm`).

### 2026-11-30 (Part 3 — Archemist Studio OS v1 Category Metadata Filtering)

#### Completed
- Implemented deterministic zero-LLM section-`category` metadata auto-tagging in `lib/rag-engine.js` (`CATEGORY_KEYWORDS`, `detectChunkCategory`, `detectDocVersion`, `buildChunkMetadata`) and `scripts/build-index.js` aligned to the 7 sections of `private-docs/archemist-studio-os-policy.pdf` without role restrictions or `allowedRoles`.
- Regenerated `data/vector-store.json` (18 chunks, `docVersion: "v2.0"`) with structured `metadata: { category, sectionTitle, docVersion }` only:
  - Category distribution: `overview: 1`, `navigation_attendance: 3`, `hr_admin: 6`, `site_dsr: 3`, `architecture_design: 1`, `procurement_vendor: 2`, `troubleshooting_faq: 2`.
- Implemented `detectQueryCategory(query)` and upgraded `searchPolicyChunks(query, options)` / `searchPolicyChunksWithMeta(query, options)` in `lib/rag-engine.js` (`{ topK = 3, minScore = 0.55 }`):
  - Step A: Pre-filters chunks by `chunk.metadata.category === detectedCategory` whenever `detectedCategory !== null`.
  - Step B: Runs 768-dim cosine similarity (`gemini-embedding-001`) + Porter/Jaro-Winkler keyword bonus strictly on the pre-filtered pool.
  - Step C: Safe Fallback Guard automatically re-runs retrieval across all chunks (`category = null`) whenever `detectedCategory !== null` yields `< 2` matches or top score `< minScore`.
- Updated `app/api/chat/route.js` to call `searchPolicyChunks(rewrittenQuery)` directly (zero employee `role` lookups in Supabase) and format `<POLICY_CONTEXT>` entries as `[${chunk.metadata.sectionTitle}] ${chunk.text}` while preserving existing UI components, Naive Bayes routing, and Supabase chat schemas.
- Verified with `scripts/verify-metadata-filter.js`: confirmed zero `allowedRoles` in `data/vector-store.json`, accurate pre-filtering across all 6 operational categories (`navigation_attendance`, `hr_admin`, `site_dsr`, `architecture_design`, `procurement_vendor`, `troubleshooting_faq`), broad multi-section queries (`category: null`), and Safe Fallback Guard recovery on sparse `architecture_design` (`chunk-13` + `chunk-14`).

#### Issues or Decisions
- Kept metadata filtering strictly topic/section-scoped (`category`, `sectionTitle`, `docVersion`) with zero RBAC gating or extra Supabase `role` queries so retrieval remains fast, stateless, and universally accessible across all 18 policy chunks.
- Restricted stem-based category matching in `detectQueryCategory` to single plain alphabetic keywords (`>= 4` chars) while matching multi-word phrases and special tokens (`09:30`, `ctrl+k`, `cmd+k`, `@mention`, `tab close`, `not opening`) via dedicated regexes to prevent stopword-stripped false category collisions.

### 2026-11-28 (Part 3 — PDF-Driven Intent Training Pipeline & Serialized Naive Bayes Model)

#### Completed
- Added shared unigram + bigram Porter-stemmed feature extractor `lib/intent-features.js` (`normalizeIntentText`, `extractIntentFeatures`) used identically at training time and runtime.
- Created `scripts/generate-intent-data.js` (`npm run intent:generate`, using `dotenv` `^18.0.10` and `@google/genai` with `gemini-3.1-flash-lite` structured JSON output) to read all 18 chunks from `data/vector-store.json`, generate 3 realistic employee questions per chunk (short/casual, natural workplace, and specific rule/number — 52 unique raw policy questions), and save a balanced 144-sample 4-class dataset (36 samples each across `POLICY_RAG`, `CHITCHAT`, `DB_LOOKUP`, and `OUT_OF_SCOPE`) to `data/intent-dataset.json`.
- Created `scripts/train-intent.js` (`npm run intent:train`) to train `natural.BayesClassifier` on unigram + bigram stemmed features, serialize the model to `data/intent-model.json`, and print a summary table of per-class sample counts, average features, and top learned vocabulary features.
- Updated `lib/intent-classifier.js` to restore `data/intent-model.json` once at server startup via `natural.BayesClassifier.restore(...)` (exposing `isIntentModelLoadedFromDisk()`), with safe in-memory fallback and runner-up margin guardrails (`>= 2.0x` for `CHITCHAT`, `>= 1.5x` for `OUT_OF_SCOPE`, and `< 1.05` ambiguous default to `POLICY_RAG`).
- Integrated `classifyIntent(question)` into `app/api/chat/route.js` right after optional Supabase auth/session validation with `[IntentRouter]` server logging, an extracted `createChitchatStreamResponse` helper + `DEFAULT_CHITCHAT_REPLY` fallback, a `CHITCHAT` fast-path bypassing `gemini-embedding-001` and `searchPolicyChunks` while persisting user and assistant turns to Supabase `chatbot_messages`, `classifiedIntent` metadata in NDJSON `sources` events, and `buildPriorPolicyMessages` updated to use `classifyIntent` for chitchat filtering.
- Updated project documentation (`README.md`, `Brag.md`, `AGENTS.md`, and `Personal Documentation/`) to reflect the full Part 3 NLP and intent classification pipeline.

#### Issues or Decisions
- Kept stopwords intact inside `lib/intent-features.js` (unlike `lib/nlp-matcher.js`, which strips stopwords for chunk retrieval) so short conversational utterances (`"who are you"`, `"how are you"`) and personal-data pronouns (`"my attendance"`, `"my leave balance"`) retain discriminative unigram and bigram signals.
- Enforced a strict `>= 2.0x` runner-up margin on `CHITCHAT` so mixed messages like `"hi, what does the studio policy say about leaves?"` default safely to `POLICY_RAG` instead of short-circuiting.
- Kept `DB_LOOKUP` and `OUT_OF_SCOPE` passing through to the RAG pipeline for now (`OUT_OF_SCOPE` naturally hits the `0.55` similarity threshold fallback with zero LLM generation cost) until dedicated database lookup handlers and an optional `OUT_OF_SCOPE` fast-path are wired up.

#### In Progress
- Continuing Part 3 retrieval and NLP enhancements (including future `DB_LOOKUP` database hooks).

#### Next Steps
- Wire `DB_LOOKUP` intent handling to live employee attendance/leave queries when Supabase auth is active.
- Add optional `OUT_OF_SCOPE` fast-path reply handling once validated against edge-case policy queries.
- Add automated test cases verifying intent classification accuracy, margin guardrails, and Porter/Jaro-Winkler retrieval scoring.

### 2026-11-27 (Part 3 — Starting Point)

#### Completed
- Finalized and locked all Phase 2 changes as **Checkpoint 2** (`git tag: v2.0-checkpoint` on commit `d0c3e34`).
- Updated `README.md`, `Brag.md`, and `AGENTS.md` to mark Checkpoint 2 as complete and designate all subsequent work as **Part 3 / Phase 3**.
- Added server-side NLP matching helper `lib/nlp-matcher.js` using `natural` (`PorterStemmer`, `WordTokenizer`, and `JaroWinklerDistance`) with stopword filtering and `extractStems(text)`.
- Upgraded `lib/rag-engine.js` to precompute and cache `chunkStems` in memory on first vector-store load (`loadVectorStore` / `saveVectorStore`) and compute `keywordBonus` in `searchPolicyChunks` via exact stem matches or Jaro-Winkler fuzzy similarity (`>= 0.90` for stems of length `>= 4`), preserving the `<= 0.15` bonus cap, hybrid score formula, embedding model, and existing retrieval thresholds.
- Added `"natural"` to `serverExternalPackages` in `next.config.mjs` to keep `natural` strictly server-side with no Next.js bundling conflicts.

#### In Progress
- Continuing Part 3 retrieval and NLP enhancements.

---

## Phase 2 / V2 Checkpoint Archive (Checkpoint 2 — 2026-11-25 to 2026-11-27)

### 2026-11-26 (Checkpoint 2 / Phase 2)

#### Completed
- Updated `app/page.js` so clicking the floating chatbot launcher (or opening/reloading the page) always starts a fresh new chat on the `Chat` tab instead of continuing the previous thread.
- Preserved previous conversations with user messages in the `History` tab (`archemist_hr_chat_sessions_v1`) and retained browser-persistent user memory (`archemist_hr_user_memory`), while preventing untouched empty sessions from accumulating in `History`.
- Expanded deterministic greeting detection in `app/api/chat/route.js` so casual greeting variants (`hi`, `hie`, `hii`, `hello`, `helo`, `hlo`, `hey`, `heyy`, `hiya`, `hy`, `namaste`, `good morning`, etc., with optional punctuation/emojis or addressees like `rohit`/`there`) all bypass policy retrieval and return the same concise reply (`"Hello again! How can I help?"`), while policy questions starting with a greeting still proceed to RAG retrieval.
- Updated `BASE_SYSTEM_INSTRUCTION` in `app/api/chat/route.js` with Adaptive Scope & Zero-Filler Rules plus two contrastive few-shot examples (narrow fact vs. broad policy) and set answer generation `temperature` to `0.1`.
- Tightened RAG retrieval in `lib/rag-engine.js` and `app/api/chat/route.js` to `topK = 3` and `minScore = 0.55`, and added mild chunk-length normalization (`sqrt(400 / len)` floored at `0.6` for chunks > 400 chars) to `computeKeywordOverlapBonus`.
- Updated the popover header in `app/page.js` to display `Personal Assistant` (replacing `Customer Service`) and removed the three-dots (`⋮`) options menu button from the header.

### 2026-11-25 (Checkpoint 2 / Phase 2)

#### Completed
- Marked the pre-popover full-screen RAG dashboard & memory implementation as **V1 (Checkpoint)** (`v1.0-checkpoint`) and started **Phase 2** for the website-integrated popover experience.
- Redesigned `app/page.js` into an embeddable website shell with an interactive floating chatbot popover anchored to the bottom-right corner and a circular avatar launcher button.
- Configured the popover bottom navigation bar with two tabs only (`Chat` and `History`), omitting the `Voice` tab.
- Removed the RAG Inspector and cited-chunk badges from the user-facing UI so users see clean policy answers without raw chunk metadata.
- Added always-visible per-chat delete (trash icon) buttons on every conversation card in the `History` tab, a `Clear All` action, and a `Delete Current Chat` option in the popover header menu.
- Expanded conversational chitchat detection (`"how r u?"`, `"how are you"`, `"who are you"`, `"what can you do"`, greetings, thanks, farewells) and replaced the robotic `"The current policy document does not specify this."` string with natural, helpful conversational responses.
- Updated pause behavior so pausing an active response replaces the assistant turn output with `"paused"` only.
- Made Supabase session persistence optional in `app/api/chat/route.js` when local Supabase environment variables are absent, preserving full local and browser-persistent chat functionality.

---

## Phase 1 / V1 Checkpoint Archive (Pre-2026-11-25)

### 2026-11-23 (V1 Checkpoint)

#### Completed
- Added short-term conversational memory using the most recent chat turns.
- Added Gemini intent routing and standalone query rewriting for follow-up policy questions.
- Added a deterministic rewrite guard to bypass unnecessary query-rewriting calls for self-contained policy questions.
- Added frontend cited-chunk metadata so chitchat and no-match turns are excluded from prior policy history.
- Added regex bypasses for greetings and simple pleasantries.
- Added selective long-term memory extraction through the pre-processing JSON call.
- Added browser-persistent memory under `archemist_hr_user_memory`.
- Added New Chat, Memory count, clear-all, and individual memory removal controls.
- Added rewritten-query and conversational-mode details to the RAG Inspector.
- Added multi-session persistent chat history with active-session restoration across browser restarts.
- Added a collapsible chat-history sidebar with grouped sessions and per-session deletion.
- Added session-scoped chunk inspection and non-destructive New Chat behavior.
- Updated answer generation to receive `<USER_MEMORY>`, `<CHAT_HISTORY>`, and `<POLICY_CONTEXT>`.
- Updated project documentation for the conversational RAG architecture.

#### In Progress
- No implementation work is currently in progress.

#### Known Areas to Review
- Validate memory extraction for ambiguous or repeated user statements.
- Add automated tests for intent routing, query rewriting, memory deduplication, and retrieval fallback.
- Confirm routing behavior across available Gemini model variants.

## Future

### Planned

- [ ] Add automated unit and integration tests.
- [ ] Add a reload or re-ingest action for replacing the policy file through the UI.
- [x] Persist chat history in a database or browser storage (browser `localStorage` + optional Supabase `chatbot_sessions` / `chatbot_messages`).
- [ ] Connect `DB_LOOKUP` intent routing to live employee leave-balance and attendance database queries (see `Personal Documentation/Chatbot Capabilities.md`).
- [ ] Remove the hardcoded `"vaibhavi"` Easter egg in `getChitchatReply()` (`app/api/chat/route.js`) before company-wide rollout.
- [ ] Add a live Token & AI Cost Tracker logging Gemini `usageMetadata` (`promptTokenCount` / `candidatesTokenCount`) into `/admin/insights`.
- [ ] Upload and index the unuploaded companion policies (**Travel Policy** and **IT Security Policy**) once provided by HR.
- [ ] Add source citations that preserve section names without exposing raw chunk formatting.
- [ ] Add an administrator view for policy index status and index rebuild history.
- [ ] Add access control for employee-only deployments.
- [x] Add analytics for unanswered questions and low-confidence retrieval (`chatbot_missed_queries`, `chatbot_query_clusters`, K-Means++ clustering `/api/admin/cluster-misses`, and `/admin/insights`).
- [ ] Improve mobile layout and accessibility.
- [ ] Add CI checks for build, lint, tests, and dependency security.
- [ ] Support deployment to a serverless or container platform.
- [ ] Add configurable retrieval thresholds and model selection.
- [ ] Add versioning for policy PDF updates and vector-store generations.
- [ ] Evaluate a managed vector database for larger policy sets.
