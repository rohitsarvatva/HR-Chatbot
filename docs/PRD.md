# Product Requirements Document (PRD) — HR Policy RAG Chatbot (`Rohit AI`)

| Field | Value |
| --- | --- |
| **Product Name** | HR Policy RAG Chatbot (`Rohit AI — Personal Assistant`) |
| **Organization / Domain** | **Archemist Business Consultancy Pvt. Ltd.** & **Sarvatva EPC & Turnkey Delivery** (5 HR Policies, effective `2026-12-01`) |
| **Current Phase** | Phase 3 / Part 3 (Multi-Policy 5-Doc RAG, Expanded NLP, 3-Layer Guardrails, Per-User Adaptive Memory & K-Means Policy Gaps Analytics) |
| **Last Updated** | 2026-12-12 |
| **Platform** | Next.js `16.4.6` (App Router) + React `19.3.1` + Google Gemini API + Local `natural` NLP |
| **Related Docs** | [WORKFLOW.md](./WORKFLOW.md) · [AGENT_LOGIC.md](./AGENT_LOGIC.md) · [Walkthrough.md](./Walkthrough.md) · [MINDMAP.md](./MINDMAP.md) · [mindmap.html](./mindmap.html) · [README.md](../README.md) |

---

## 1. Executive Summary & Product Vision

**Rohit AI** is an embeddable, policy-grounded enterprise HR Policy assistant covering the **5 unified HR policy documents** (54 structured, table-preserving chunks, effective **1st December 2026**) that apply equally to **Archemist Business Consultancy Pvt. Ltd.** and **Sarvatva EPC & Turnkey Delivery**:
1. **General HR Policies (`v2.0`)**: Working hours, monsoon 1st/3rd Saturday offs, Monsoon vs. Non-Monsoon late marks, 24 casual/sick leaves, 10 public holidays, carry forward & encashment, sandwich leave, payroll & expenses, attire & site PPE, confidentiality.
2. **Late Sitting Policy (`v2.0`)**: Post-9:00 PM prior approval, ₹200 dinner & ₹300 / per-km travel allowances, standing approval (6/month), safe transport, and Comp-Off rules.
3. **Exit Policy (`v1.0`)**: 3-month / 15-day notice periods, no leave during notice (LOP + extension), absconding (>3 days), 12-month non-solicitation, IT/admin asset return, relieving letter, F&F settlement, and HR contact (`hr.gauri.sarvatva@gmail.com`).
4. **Disciplinary Action Policy (`v1.0`)**: Workplace misconduct, security incidents, 4-tier phishing card penalties (Yellow, Orange ₹1,000, Red 3-day unpaid suspension, 4th termination), and 5-step Manager - HRD procedure.
5. **Prevention of Discrimination & Sexual Harassment Policy (`v1.0`)**: POSH rules, SHCC members (Chair Mrs. Vrushali Kulkarni + 4 members), 3-month filing window, 90-day inquiry timeline, and Appellant Committee (Ar. Jayesh Kulkarni).

The product delivers **instant, concise, hallucination-free answers with exact policy citations** directly inside a lightweight bottom-right floating website popover, without requiring an external vector database and while eliminating unnecessary LLM spend through sub-millisecond local NLP fast-paths and 3-layer security guardrails. Separate referenced policies (**Travel Policy** and **IT Security Policy**) are transparently flagged as not yet uploaded, directing employees to HR. Live end-to-end evaluation across all 5 policies achieves **100.0% mean accuracy** across the consolidated 31-case benchmark (`tests/hr-eval-dataset.json` → `scripts/run-hr-eval.js` → `tests/hr-eval-results.json` & `tests/hr-eval-dataset.pdf`).

---

## 2. Problem Statement

Before Rohit AI, employees across **Archemist Business Consultancy Pvt. Ltd.** and **Sarvatva EPC & Turnkey Delivery** faced four recurring operational bottlenecks:

1. **Manual Policy Friction**: Finding specific operational details across 5 separate policy documents (e.g., Monsoon vs. Non-Monsoon late-mark tables, post-9:00 PM dinner/travel allowances, 3-month vs. 15-day notice rules, 4-tier phishing card penalties, or Appendix A SHCC member names) required manually searching multi-page `.docx`/`.pdf` files.
2. **Hallucination Risk of Generic LLMs**: Unconstrained chat models fabricate HR rules, invent leave allowances, or conflate general Indian labor practices with Archemist & Sarvatva EPC's official policies (effective `2026-12-01`).
3. **High Latency & Cost on Casual / Off-Topic Traffic**: Sending greetings (`"hi"`, `"how r u?"`), abusive inputs, or off-topic prompts (`"weather in mumbai"`) through embedding models and LLMs wastes API quota and introduces multi-second latency.
4. **Noisy Enterprise Shorthand & Typos**: Staff frequently type abbreviations (`"comp off rules"`, `"fnf timeline"`, `"shcc members"`, `"posh filing window"`, `"chk my cl & sl bal"`) and spelling typos (`"attandance"`), which degrade naive keyword search and embedding recall.

---

## 3. Target Users & Supported Organizational Roles

The 5 unified HR policy documents apply equally to all employees across **Archemist Business Consultancy Pvt. Ltd.** and **Sarvatva EPC & Turnkey Delivery** (all **54 indexed policy chunks** are universally accessible without RBAC chunk hiding so any employee can verify official guidelines):

| Persona / Role | Primary Questions & Use Cases |
| --- | --- |
| **All Staff & Probationers** | Working hours, monsoon 1st/3rd Saturday offs, Monsoon vs. Non-Monsoon late-mark deductions, 24 casual/sick leaves, 10 public holidays, sandwich leave, salary date (7th), dress code, POSH & SHCC filing rules |
| **HR & Administration (`hr`, `super_admin`, `executive`)** | Notice period & F&F timelines, absconding (>3 days), non-solicitation, 5-step Manager–HRD disciplinary procedure, Policy Gaps analytics (`/admin/insights`), K-Means++ clustering |
| **Site & EPC Engineers (`site_engineer`, `epc`)** | Site PPE & attire rules, late sitting post-9:00 PM prior approval, ₹200 dinner & ₹300/per-km travel allowances, standing approvals (6/month), safe transport, Comp-Off rules |
| **Managers & Department Heads** | Standing late-sitting approvals, leave approval & carry-forward rules, disciplinary escalation steps, exit handover & asset return |
| **Procurement, Design & Support Teams** | Expense reimbursements, confidentiality, IT/admin clearance during exit, phishing card penalties (Yellow/Orange/Red/Termination) |

---

## 4. Product Goals & Non-Goals

### 4.1 Goals
- **Strict Grounding**: Every factual policy answer must come exclusively from verified retrieved excerpts of the 5 uploaded HR policy documents (effective `2026-12-01`) with exact policy citations.
- **Adaptive Scope & Zero Filler**: Deliver 1–2 crisp sentences for narrow factual questions and concise bullets/tables for multi-step workflows—never adding filler intros, closing fluff, or unasked adjacent rules.
- **Sub-Millisecond Cost Control**: Resolve greetings, small talk, high-margin out-of-scope prompts, and adversarial/abusive inputs locally in `< 2 ms` with **0 embedding calls and 0 LLM calls**.
- **Shorthand & Typo Resilience**: Understand **169** general + HR/EPC abbreviations (`shcc`, `posh`, `comp off`, `fnf`/`f&f`, `ppe`, `epc`, `lop`, `md`, `hrd`, `cl`, `sl`, `how r u`) and morphological/spelling variations via Porter stemming and Jaro-Winkler fuzzy matching.
- **Conversational Continuity with Clean Memory Separation**: Resolve follow-up pronouns using short-term policy turns while persisting durable employee facts locally (`archemist_hr_user_memory`) and per-user isolated style preferences in Supabase (`chatbot_user_memory` RLS).
- **Enterprise Security & Privacy**: Defend against prompt injection, invisible Unicode smuggling, abuse, secret exfiltration, and Indian/corporate PII leakage while preserving official HR contact `hr.gauri.sarvatva@gmail.com`.

### 4.2 Non-Goals (Current Phase)
- Answering general world-knowledge questions (weather, coding scripts, recipes, sports, finance tips).
- Replacing HRIS/ERP write operations (the bot explains procedures; it does not execute `create-user`, approve leaves, or submit DSRs).
- Exposing internal retrieval diagnostics (chunk IDs, cosine scores, section citations) in the customer-facing chat popover UI.
- Voice chat or audio transcription (bottom navigation is strictly `Chat` and `History`).
- Role-based chunk hiding / RBAC filtering in the vector store (`allowedRoles` is intentionally omitted).

---

## 5. Functional Requirements

### FR-1: Embeddable Floating Popover UI (`app/page.js`)
- **FR-1.1**: Render a circular bottom-right floating Na'vi SVG avatar launcher (`AgentAvatar`) when closed, and an anchored `360px` (`390px` on `sm+`) × `575px` rounded popover widget (with matching `AgentAvatar` header portrait) when open.
- **FR-1.2**: Display header branding `Rohit` + `AI` badge + `Personal Assistant` subtitle and a single Close (`×`) button (no options/three-dots menu).
- **FR-1.3**: Provide exactly **two bottom navigation tabs**: `Chat` and `History` (no `Voice` tab).
- **FR-1.4**: Always start a **fresh conversation** on page load/reload or when clicking the floating launcher, while retaining previous non-empty conversations in `History` and preserving browser-persistent user memory.
- **FR-1.5**: Show 4 preset Quick-Ask chips when a conversation contains only the welcome greeting (`"Hello again! How can I help?"`).
- **FR-1.6**: Support active request cancellation via a `Pause` control that aborts the HTTP stream and replaces the pending assistant message with `"paused"`.
- **FR-1.7**: Render inline markdown (`**bold**`, `` `code` ``, bullet lists) cleanly while stripping any stray `[Section ...]` or `(Section ...)` markers and hiding raw chunk metadata from end users.
- **FR-1.8**: Display each `History` conversation card with the formatted date at the top (`formatHistoryDate`, without repeating `"Rohit:"`), message preview in the middle, and formatted time at the bottom (`formatHistoryTime`, alongside the `Current` dot for the active thread), plus per-session deletion (always-visible trash icon on every card), `Clear All`, and `+ New Chat` controls.

### FR-2: Layer A — Pre-Inference Input Security & Moderation (`lib/guardrails.js`)
- **FR-2.1**: Strip zero-width characters (`\u200B-\u200D`, `\uFEFF`) and Unicode tag characters (`U+E0000–U+E007F`) before inspection.
- **FR-2.2**: Enforce a `1,500`-character maximum input length (`INPUT_TOO_LONG`).
- **FR-2.3**: Detect and block prompt-injection overrides, jailbreak attempts (`DAN`, `developer mode`), and secret/database extraction attempts (`PROMPT_INJECTION`) with an opaque refusal.
- **FR-2.4**: Detect and block severe profanity/abuse, hate speech, violent threats, and self-harm messages (`CONTENT_MODERATION`) with a neutral refusal.
- **FR-2.5**: Incur **zero** embedding or LLM API calls for blocked inputs and emit server-side `[Guardrail]` warning logs.
- **FR-2.6**: Detect accidental keypresses / random keyboard mashes (`detectAccidentalKeypress()`, e.g., `"ihyuoupi"`, `"avhingrneyg n"`, `"259vn843796707v"`, `"']+./lp.yiy[8'"`) immediately after Step 0 normalization and reply in `< 1 ms` (`0` API calls, excluded from miss logs) with `"Looks like an accidental keypress! Let me know if you need any other help."`, verified with `0/475` false positives across real HR, website, chitchat, and shorthand inputs.

### FR-3: Step 0 — Query Abbreviation & Slang Normalization (`lib/query-normalizer.js`)
- **FR-3.1**: Load and cache `data/abbreviations.json` (**10** multi-word phrases + **159** single-word abbreviations = **169** total entries) merged with `data/chatbot_abbreviations_slang_training_reference.md` once at server startup.
- **FR-3.2**: Expand multi-word phrases longest-first, then single-word tokens via $O(1)$ dictionary lookup.
- **FR-3.3**: Protect route paths (`/hr`, `/api/webhooks/blocker`), `@mentions`, keyboard combos (`ctrl+k`), time suffixes (`06:30 pm`), and `"sarvatva epc"` entity prefixes from unintended expansion.
- **FR-3.4**: Guarantee strict idempotency (`normalize(normalize(x)) === normalize(x)`) across all 169 dictionary entries.

### FR-4: 5-Class Naive Bayes Intent Classification & Fast-Paths (`lib/intent-classifier.js`)
- **FR-4.1**: Restore serialized `data/intent-model.json` (**400** balanced samples across 5 classes, **2,483** features) once at server startup via direct `natural` submodules (with safe in-memory fallback) to classify messages into `POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, or `OUT_OF_SCOPE`.
- **FR-4.2**: Expose `{ intent, confidence, runnerUpIntent, confidenceMargin, allScores }`.
- **FR-4.3**: Route `CHITCHAT` to deterministic replies **only** when `confidenceMargin >= 2.0x` so mixed greeting + policy queries route safely to `POLICY_RAG`.
- **FR-4.4**: Route `OUT_OF_SCOPE` to randomized polite deflections (`FAST_OUT_OF_SCOPE`) **only** when `confidence >= 0.55` AND `confidenceMargin >= 1.75x`; route `COMPANY_INFO` strictly to isolated website RAG (`metadata.source === "website"`, **6** chunks including structured Sectors & Project Gallery, `COMPANY_INFO_SYSTEM_INSTRUCTION` with `https://archemist.co.in/#...` and `#gallery?sector=...` deep links) and HR intents strictly to HR policy chunks (`metadata.source !== "website"`).
- **FR-4.5**: Default empty, unseen, or ambiguous (`< 1.05x`) classifications safely to `POLICY_RAG`.

### FR-5: Short-Term Context Rewriting & Selective Long-Term Memory (`app/api/chat/route.js`)
- **FR-5.1**: Send recent `messages` (server trims to last 6) and `longTermMemory` (server trims to last 20) with every `POST /api/chat` request.
- **FR-5.2**: Exclude chitchat turns and zero-chunk responses from `priorPolicyMessages`.
- **FR-5.3**: Invoke the `temperature: 0` JSON routing/rewriting call (`GEMINI_ROUTING_MODEL`) **only** when `needsContextRewrite()` detects prior cited policy context **and** either follow-up/pronoun tokens or a `<= 3`-word query.
- **FR-5.4**: Extract only durable role, department, location, shift-preference, or workflow-responsibility facts into `newMemoryFact`; never store greetings or one-off policy questions.
- **FR-5.5**: Deduplicate saved facts case-insensitively in `localStorage` under `archemist_hr_user_memory` and preserve them across `New Chat`, page reload, and `Clear All`.

### FR-6: 3-Step Category-Filtered Hybrid RAG Engine (`lib/rag-engine.js`, `lib/nlp-matcher.js`)
- **FR-6.1**: Load `data/vector-store.json` (**54** multi-policy chunks) once into server RAM and precompute unique Porter stems (`chunkStems`) per chunk.
- **FR-6.2**: Pre-filter candidate chunks by `metadata.category` when `detectQueryCategory()` unambiguously identifies a single HR policy category (`general_hr`, `late_sitting`, `exit_policy`, `disciplinary_action`, `posh_harassment`).
- **FR-6.3**: Expand short queries (`< 4` words) with HR-policy context, compute 768-dim `gemini-embedding-001` (`RETRIEVAL_QUERY`) with in-memory caching, and combine cosine similarity with a Porter-stemmed + Jaro-Winkler (`>= 0.90` for stems `>= 4` chars) keyword bonus capped at `+0.15`.
- **FR-6.4**: Return up to `topK = 3` chunks meeting `minScore = 0.55`.
- **FR-6.5**: Trigger the **Safe Fallback Guard** (re-scoring all **54** chunks) whenever category pre-filtering produces `< 2` matches or `topScore < 0.55`.
- **FR-6.6**: If 0 chunks meet `0.55`, short-circuit with a natural fallback reply without calling Gemini generation.

### FR-7: Grounded Generation, Failover & Layer B/C Defenses (`app/api/chat/route.js`, `lib/system-prompt.js`, `lib/guardrails.js`)
- **FR-7.1**: Wrap dynamic prompt segments in `<USER_MEMORY>`, `<CHAT_HISTORY>`, `<retrieved_policy_context>`, and `<user_query>` XML tags with `ANTI_INJECTION_SYSTEM_DIRECTIVE` from shared `lib/system-prompt.js`.
- **FR-7.2**: Generate responses at `temperature: 0.1` using failover chain `[GEMINI_CHAT_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash"]` with `BLOCK_MEDIUM_AND_ABOVE` Gemini safety thresholds, clean bracketed-placeholder rendering, HR redirection for unuploaded companion policies (**Travel Policy** and **IT Security Policy**), and exact policy citations.
- **FR-7.3**: Run Layer C `sanitizeAssistantOutput()` across the complete generated reply before delivering the `text` NDJSON frame or saving to Supabase—masking Gemini API keys, JWTs, Postgres URIs, sensitive env var names, Aadhaar, PAN, Indian mobile numbers, and personal emails while preserving official HR resignation contact `hr.gauri.sarvatva@gmail.com`, `@archemist.*` / `@sarvatva.*` addresses, and app routes.

### FR-8: Dual Local & Optional Supabase Persistence
- **FR-8.1**: Operate 100% locally using browser `localStorage` when Supabase environment variables are absent.
- **FR-8.2**: When `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are configured and a verified staff `userEmail` + `sessionId` are supplied, persist sessions and messages (`cited_chunks`, `rewritten_query`, `model_used`, `is_chitchat`) in `chatbot_sessions` and `chatbot_messages`, and expose `/api/history` CRUD endpoints.

### FR-9: Offline Indexing & Model Training CLI Tooling
- **FR-9.1**: `npm run build:index` parses the 5 HR policy documents (`.docx`/`.pdf`), preserves tables, performs section-aware chunking (`<= 1,200` chars, `~150` overlap), assigns deterministic zero-LLM metadata (`policy_name`, `version`, `effective_date`, `applicable_entities`, `category`, `sectionTitle`, `docVersion`), embeds via `gemini-embedding-001`, and writes `data/vector-store.json`.
- **FR-9.2**: `npm run intent:generate` and `npm run intent:train` generate a balanced 5-class dataset (`data/intent-dataset.json`, `400` samples: `80 × 5`) and serialize the unigram+bigram Naive Bayes model (`data/intent-model.json`, `2,483` features).
- **FR-9.3**: `npm run ingest:website` fetches `https://archemist.co.in/` once via Jina Reader, merges structured Sectors & Project Gallery (`#gallery?sector=...`) overrides, and refreshes ONLY `metadata.source === "website"` chunks (`6` chunks) while keeping all `54` HR chunks untouched (`60` total).

### FR-10: Non-Blocking Missed Query Analytics & Unsupervised K-Means Policy Gaps (`lib/missed-query-logger.ts`, `lib/kmeans.ts`, `/api/chat/feedback`, `/api/admin/cluster-misses`, `/admin/insights`)
- **FR-10.1**: Log `LOW_SCORE` (`POLICY_RAG` with 0 matched chunks, highest `hybridScore < 0.35`, **or** post-LLM missing-policy fallback replies matched case-insensitively via `isMissingPolicyReply()` without double-logging), `OUT_OF_SCOPE` (excluding Layer A blocked inputs and trivial 1–2 char inputs), and `THUMBS_DOWN` (user feedback button on assistant replies) asynchronously via Next.js `after()` with **0ms added chat latency**, generating 768-dim `gemini-embedding-001` vectors in the background whenever missing.
- **FR-10.2**: Run dependency-free TypeScript K-Means++ clustering (Euclidean distance, max 50 iterations, `K = min(8, max(2, floor(sqrt(N / 2))))`, requiring `>= 6` unresolved embedded queries) via `POST /api/admin/cluster-misses`, label each cluster's top-5 centroid-nearest questions with `gemini-3.1-flash-lite` (`topic_title`, `summary`, `recommended_action` in `ADD_POLICY_DOC | ADD_SHORTFORM_OR_CHUNK | RETRAIN_INTENT_CLASSIFIER`), persist to `chatbot_query_clusters`, and write `cluster_id` back to `chatbot_missed_queries`.
- **FR-10.3**: Expose a clean `/admin/insights` **Policy Gaps** dashboard linked from the main header/popover header showing unresolved counts by `miss_reason`, ranked cluster cards with sample employee questions, a **"Run K-Means Clustering"** trigger, and per-cluster **"Mark Resolved"** (`PATCH /api/admin/cluster-misses`).

### FR-11: Per-User Adaptive Preference & Feedback Memory (`lib/feedback-memory.ts`, `lib/supabaseServer.ts`, `/api/chat/preferences`, `chatbot_user_memory`)
- **FR-11.1**: Resolve each employee's verified `user_id` strictly from Supabase Auth JWT/cookies, verified `user_profiles.email`, or verified `chatbot_sessions.user_id` (zero shared/global fallback; unauthenticated requests skip DB memory safely).
- **FR-11.2**: Detect positive/negative conversational reactions (`< 12` words, plus combined feedback + new question) and explicit Thumbs-Up / Thumbs-Down button clicks; learn up to 5 deduplicated formatting/style rules per employee in `chatbot_user_memory` (removing conflicting rules on negative feedback), return instant warm acknowledgments for standalone positive feedback, and auto-regenerate `previousUserQuery` on standalone negative feedback while still logging `THUMBS_DOWN` to company-wide `chatbot_missed_queries`.
- **FR-11.3**: Inject `getUserMemoryPrompt(userId)` alongside full `user_profiles` metadata (`department`, `designation`, `employment_type`, `work_location`, `role_title`, `role`) on all `POLICY_RAG` turns—keeping strict HR grounding paramount—and provide flexible toggleable 👍/👎 buttons (switchable or undoable anytime) plus a **"My Preferences"** drawer in the chat header (`GET / PATCH / DELETE /api/chat/preferences`) to add, delete, or reset personal rules.

---

## 6. Non-Functional Requirements & Verified Benchmarks

| Dimension | Requirement / Target | Current Verified Baseline |
| --- | --- | --- |
| **Fast-Path Latency** | `< 50 ms` total for Guardrail blocks, `CHITCHAT`, and `FAST_OUT_OF_SCOPE` | Local NLP normalization + Naive Bayes runs in **`~1.15 ms`** (`0` API calls) |
| **Live Multi-Policy Accuracy** | `>= 95%` across all 5 policies (enforced automatically by `npm run verify:all`) | **`99.4%–100.0%`** HR eval (**31/31** retrieval & intent) + **`98.6%`** 20-case ARCHEMIST website eval (`tests/website-eval-report.pdf`: **20/20** `COMPANY_INFO` intent & RAG hit, **0/20** HR leaks) |
| **Agile Quality Gate** | One-command sprint Definition-of-Done check before release | `scripts/verify-all.js` (`verify:fast` in `~7s`, `verify:all` 7-stage gate + `>= 95%` floor + `next build`, `verify:release` + HR PDF, `--offline`) |
| **Unit Cost Efficiency (Paid Tier)** | `< $0.002` per RAG turn | **`~$0.00073`** standard RAG / **`$0.00`** on fast-paths (~**`$0.58/mo`** per 1,000 blended messages; `$0` on Free Tier) |
| **Guardrail False Positives** | `0%` false blocks on legitimate HR/OS operational queries | **`0`** false positives verified (`scripts/test-guardrails.js`, including `"delete a user in /hr"`) |
| **Reliability & Resilience** | Automatic retry on transient `429`/`503` + model fallback | 4-attempt exponential backoff on embeddings; 3-model × 2-attempt failover on generation |
| **Server-Side Isolation** | `natural` and `pdf-parse` must never leak into client bundles and must avoid loading `SentimentAnalyzer`/`afinn-165` on serverless | Enforced via `serverExternalPackages: ["pdf-parse", "natural"]` in `next.config.mjs` plus direct `natural` submodule imports (`porter_stemmer.js`, `regexp_tokenizer.js`, `jaro-winkler_distance.js`, `bayes_classifier.js`) |
| **Serverless Deployability** | Include `data/*` artifacts in traced API bundles | Enforced via `outputFileTracingIncludes: { "/api/**/*": ["./data/**/*"] }` |
| **Data Privacy** | Zero leakage of API keys, JWTs, DB URLs, Aadhaar, PAN, mobile numbers, personal emails | Atomic full-reply Layer C redaction before client emission and DB write |

---

## 7. API Contracts Summary

| Endpoint | Method | Purpose | Response Format |
| --- | --- | --- | --- |
| `/api/chat` | `POST` | Main conversational RAG, guardrail & async miss-logging pipeline | `application/x-ndjson` stream (`sources`, `text`, `error` events) |
| `/api/chat/feedback` | `POST` | Non-blocking `THUMBS_UP` / `THUMBS_DOWN` feedback logger & per-user memory updater | JSON `{ ok: true, sentiment, memoryScoped }` |
| `/api/chat/preferences` | `GET` / `PATCH` / `DELETE` | View, edit/add/remove individual rules, or reset the authenticated employee's own `chatbot_user_memory` | JSON `{ authenticated, preferences, positiveCount, negativeCount }` / `{ ok: true, preferences }` |
| `/api/admin/cluster-misses` | `GET` / `POST` / `PATCH` | Read policy gap clusters, run K-Means++ clustering + Gemini labeling, or mark cluster resolved | JSON `{ clusters, unresolvedTotal, unresolvedByReason }` / `{ ok: true, resolvedCount }` |
| `/api/ingest` | `GET` / `POST` | Warm-up & verify in-memory vector store readiness | JSON `{ status, chunkCount, totalChunks, totalPages }` |
| `/api/history?email=...` | `GET` | List Supabase chat sessions for verified employee | JSON `{ sessions, employee }` |
| `/api/history/session` | `POST` | Create new Supabase chat session | JSON `{ session, employee }` |
| `/api/history/session/[id]?email=...` | `GET` / `DELETE` | Load hydrated session messages or delete session | JSON `{ session, messages }` or `{ success: true }` |

---

## 8. Release History & Future Roadmap

### Completed Milestones
- **Checkpoint 1 (`v1.0-checkpoint`)**: Core Hybrid RAG Engine, PDF indexing, NDJSON streaming, context rewriting, selective `archemist_hr_user_memory`, full-screen RAG Inspector.
- **Checkpoint 2 (`v2.0-checkpoint`, commit `d0c3e34`)**: Embeddable floating popover UI (`Rohit AI`), 2-tab `Chat`/`History`, fresh chat on reload/open, hidden chunk metadata, `topK = 3` / `minScore = 0.55`, Adaptive Scope & Zero-Filler prompting (`temperature: 0.1`).
- **Phase 3 / Part 3 (Current)**: Porter Stemmer + Jaro-Winkler fuzzy matching (`chunkStems` cache), direct `natural` submodule imports, 5-document multi-policy indexing (`54` HR chunks, effective `2026-12-01`) + isolated public website ingestion (`scripts/ingest-website.js`, **6** `archemist.co.in` chunks including structured Sectors & `#gallery?sector=...` Project Gallery deep links = **60** total chunks, `0` cross-source leakage), 5-class serialized Naive Bayes classifier (`400` balanced samples, `2,483` features: `POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE`), 5-category deterministic metadata pre-filtering + Safe Fallback Guard, Step 0 abbreviation normalization (`169` rules), 3-layer Security/PII Guardrail Middleware + sub-millisecond accidental keypress fast-path (`detectAccidentalKeypress`, `0/475` FP), **Per-User Adaptive Feedback Memory** (`chatbot_user_memory` RLS), **Unsupervised K-Means++ Policy Gap Analytics** (`/admin/insights`), **Agile Quality Gate Runner** (`scripts/verify-all.js`), Waterfall Runtime visual PDF (`docs/waterfall-runtime-architecture.pdf`), and 31-case HR (`99.4%–100%`) + 20-case website (`98.6%`) live evaluation PDFs.

### Planned Roadmap
1. **Live `DB_LOOKUP` Integration**: Connect the already-classified `DB_LOOKUP` intent directly to live Supabase queries for authenticated employees' leave balances, attendance logs, and pending approvals (see also `Personal Documentation/Chatbot Capabilities.md` for expanded Read/Write Studio OS workflows).
2. **Pre-Production Cleanup**: Remove the hardcoded `"vaibhavi"` Easter egg branch in `getChitchatReply()` ([app/api/chat/route.js](../app/api/chat/route.js#L262-L264)).
3. **Live Token & AI Cost Tracker**: Capture Gemini `usageMetadata` (`promptTokenCount`, `candidatesTokenCount`) on every API call and surface real-time daily/monthly token spend inside `/admin/insights`.
4. **Incremental Streaming Redaction**: Optionally replace full-response Layer C buffering with a sliding-window token redactor for lower time-to-first-token while maintaining split-token leak protection.
5. **Admin Policy Management & CI Automation**: Add UI policy upload/re-ingestion controls, index rebuild history, formal unit/integration tests, and CI checks for all verification scripts + `npm run build`.
6. **Companion Policy Ingestion**: Upload and index the referenced **Travel Policy** and **IT Security Policy** documents once provided by HR.
