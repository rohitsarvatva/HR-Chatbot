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
- [ ] Connect `DB_LOOKUP` intent routing to live employee leave-balance and attendance database queries.
- [ ] Add source citations that preserve section names without exposing raw chunk formatting.
- [ ] Add an administrator view for policy index status and index rebuild history.
- [ ] Add access control for employee-only deployments.
- [ ] Add analytics for unanswered questions and low-confidence retrieval.
- [ ] Improve mobile layout and accessibility.
- [ ] Add CI checks for build, lint, tests, and dependency security.
- [ ] Support deployment to a serverless or container platform.
- [ ] Add configurable retrieval thresholds and model selection.
- [ ] Add versioning for policy PDF updates and vector-store generations.
- [ ] Evaluate a managed vector database for larger policy sets.
