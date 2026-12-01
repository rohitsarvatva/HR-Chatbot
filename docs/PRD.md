# Product Requirements Document (PRD) — HR Policy RAG Chatbot (`Rohit AI`)

| Field | Value |
| --- | --- |
| **Product Name** | HR Policy RAG Chatbot (`Rohit AI — Personal Assistant`) |
| **Organization / Domain** | Archemist Studio OS v1 (`archemist-ops`, Policy Manual `v2.0`) |
| **Current Phase** | Phase 3 / Part 3 (Production-Ready NLP, Metadata RAG & 3-Layer Guardrails) |
| **Last Updated** | 2026-12-01 |
| **Platform** | Next.js `16.4.6` (App Router) + React `19.3.1` + Google Gemini API + Local `natural` NLP |
| **Related Docs** | [WORKFLOW.md](./WORKFLOW.md) · [AGENT_LOGIC.md](./AGENT_LOGIC.md) · [Walkthrough.md](./Walkthrough.md) · [MINDMAP.md](./MINDMAP.md) · [mindmap.html](./mindmap.html) · [README.md](../README.md) |

---

## 1. Executive Summary & Product Vision

**Rohit AI** is an embeddable, policy-grounded enterprise HR and Operations assistant built specifically for the **Archemist Studio OS v1** manual (`archemist-studio-os-policy.pdf`, 7 pages, 18 structured chunks). Employees across departments can ask questions in natural language—or rapid chat shorthand—about shift timings, late-arrival rules, browser tab-close auto-logout, multi-tier leave approvals, onboarding/offboarding, Daily Site Reports (DSRs), GFC/CAD drawing revisions, procurement workflows, and troubleshooting.

The product delivers **instant, concise, hallucination-free answers** directly inside a lightweight bottom-right floating website popover, without requiring an external vector database and while eliminating unnecessary LLM spend through sub-millisecond local NLP fast-paths and 3-layer security guardrails.

---

## 2. Problem Statement

Before Rohit AI, employees faced four recurring operational bottlenecks:

1. **Manual Policy Friction**: Finding specific operational details (e.g., exact `09:30:00 AM IST` late threshold, `/api/webhooks/blocker` trigger rules, or leave delegate conflict rules) required manually searching a multi-section PDF manual.
2. **Hallucination Risk of Generic LLMs**: Unconstrained chat models fabricate HR rules, invent leave allowances, or conflate general Indian labor practices with Archemist's specific Studio OS rules.
3. **High Latency & Cost on Casual / Off-Topic Traffic**: Sending greetings (`"hi"`, `"how r u?"`), abusive inputs, or off-topic prompts (`"weather in mumbai"`) through embedding models and LLMs wastes API quota and introduces multi-second latency.
4. **Noisy Enterprise Shorthand & Typos**: Staff frequently type abbreviations (`"whr to upload dsr photos asap"`, `"gfc rev rules"`, `"chk my cl & sl bal"`) and spelling typos (`"attandance"`), which degrade naive keyword search and embedding recall.

---

## 3. Target Users & Supported Organizational Roles

The Archemist Studio OS v1 policy manual serves eight internal access roles (all 18 indexed policy chunks are universally accessible without RBAC gating so any employee can verify cross-department procedures):

| Persona / Role | Primary Questions & Use Cases |
| --- | --- |
| **All Staff** | Login/clock-in rules (`/login`), `09:30 AM – 06:30 PM IST` shift window, tab-close auto-logout vs. page refresh, `Ctrl+K` / `Cmd+K` global command palette, troubleshooting |
| **HR & Administration (`hr`, `super_admin`, `executive`)** | Employee onboarding/offboarding (`/api/hr/create-user`, `/api/hr/delete-user`), attendance calendar, employee dossier & session logs, multi-tier leave approval (`pending_hr`) & delegation, bulk CSV imports (`/admin`, `/api/admin/csv-import`) |
| **Site Engineers (`site_engineer`)** | Multi-photo DSR uploads (`/dsr`), site blocker severity & `/api/webhooks/blocker` webhook escalation, DSR history & lightbox gallery |
| **Architects & Designers (`architect`, `designer`)** | GFC / CAD / 3D drawing revisions, `@mention` cross-department handovers, project activity logging |
| **Procurement & Finance (`procurement`, `finance`)** | Procurement lifecycle (indent → PO → delivery), verified vendor directory & rate management |

---

## 4. Product Goals & Non-Goals

### 4.1 Goals
- **Strict Grounding**: Every factual policy answer must come exclusively from verified retrieved excerpts of the Archemist Studio OS v1 PDF.
- **Adaptive Scope & Zero Filler**: Deliver 1–2 crisp sentences for narrow factual questions and concise bullets for multi-step workflows—never adding filler intros, closing fluff, or unasked adjacent rules.
- **Sub-Millisecond Cost Control**: Resolve greetings, small talk, high-margin out-of-scope prompts, and adversarial/abusive inputs locally in `< 2 ms` with **0 embedding calls and 0 LLM calls**.
- **Shorthand & Typo Resilience**: Understand 161 general + Studio OS abbreviations (`dsr`, `gfc`, `po`, `cl`, `sl`, `comp off`, `how r u`) and morphological/spelling variations via Porter stemming and Jaro-Winkler fuzzy matching.
- **Conversational Continuity with Clean Memory Separation**: Resolve follow-up pronouns using short-term policy turns while persisting only durable employee facts (`role`, `department`, `location`, `shift preference`, `workflow responsibility`) in browser `localStorage`.
- **Enterprise Security & Privacy**: Defend against prompt injection, invisible Unicode smuggling, abuse, secret exfiltration, and Indian/corporate PII leakage.

### 4.2 Non-Goals (Current Phase)
- Answering general world-knowledge questions (weather, coding scripts, recipes, sports, finance tips).
- Replacing HRIS/ERP write operations (the bot explains procedures; it does not execute `create-user`, approve leaves, or submit DSRs).
- Exposing internal retrieval diagnostics (chunk IDs, cosine scores, section citations) in the customer-facing chat popover UI.
- Voice chat or audio transcription (bottom navigation is strictly `Chat` and `History`).
- Role-based chunk hiding / RBAC filtering in the vector store (`allowedRoles` is intentionally omitted).

---

## 5. Functional Requirements

### FR-1: Embeddable Floating Popover UI (`app/page.js`)
- **FR-1.1**: Render a circular bottom-right floating avatar launcher (`AgentAvatar`) when closed, and an anchored `360px` (`390px` on `sm+`) × `575px` rounded popover widget when open.
- **FR-1.2**: Display header branding `Rohit` + `AI` badge + `Personal Assistant` subtitle and a single Close (`×`) button (no options/three-dots menu).
- **FR-1.3**: Provide exactly **two bottom navigation tabs**: `Chat` and `History` (no `Voice` tab).
- **FR-1.4**: Always start a **fresh conversation** on page load/reload or when clicking the floating launcher, while retaining previous non-empty conversations in `History` and preserving browser-persistent user memory.
- **FR-1.5**: Show 4 preset Quick-Ask chips when a conversation contains only the welcome greeting (`"Hello again! How can I help?"`).
- **FR-1.6**: Support active request cancellation via a `Pause` control that aborts the HTTP stream and replaces the pending assistant message with `"paused"`.
- **FR-1.7**: Render inline markdown (`**bold**`, `` `code` ``, bullet lists) cleanly while stripping any stray `[Section ...]` or `(Section ...)` markers and hiding raw chunk metadata from end users.
- **FR-1.8**: Provide per-session deletion (always-visible trash icon on every History card), `Clear All`, and `+ New Chat` controls in `History`.

### FR-2: Layer A — Pre-Inference Input Security & Moderation (`lib/guardrails.js`)
- **FR-2.1**: Strip zero-width characters (`\u200B-\u200D`, `\uFEFF`) and Unicode tag characters (`U+E0000–U+E007F`) before inspection.
- **FR-2.2**: Enforce a `1,500`-character maximum input length (`INPUT_TOO_LONG`).
- **FR-2.3**: Detect and block prompt-injection overrides, jailbreak attempts (`DAN`, `developer mode`), and secret/database extraction attempts (`PROMPT_INJECTION`) with an opaque refusal.
- **FR-2.4**: Detect and block severe profanity/abuse, hate speech, violent threats, and self-harm messages (`CONTENT_MODERATION`) with a neutral refusal.
- **FR-2.5**: Incur **zero** embedding or LLM API calls for blocked inputs and emit server-side `[Guardrail]` warning logs.

### FR-3: Step 0 — Query Abbreviation & Slang Normalization (`lib/query-normalizer.js`)
- **FR-3.1**: Load and cache `data/abbreviations.json` (9 multi-word phrases + 152 single-word abbreviations) merged with `data/chatbot_abbreviations_slang_training_reference.md` once at server startup.
- **FR-3.2**: Expand multi-word phrases longest-first, then single-word tokens via $O(1)$ dictionary lookup.
- **FR-3.3**: Protect route paths (`/hr`, `/api/webhooks/blocker`), `@mentions`, keyboard combos (`ctrl+k`), and time suffixes (`06:30 pm`) from unintended expansion.
- **FR-3.4**: Guarantee strict idempotency (`normalize(normalize(x)) === normalize(x)`) across all dictionary entries.

### FR-4: 4-Class Naive Bayes Intent Classification & Fast-Paths (`lib/intent-classifier.js`)
- **FR-4.1**: Restore serialized `data/intent-model.json` once at server startup (with safe in-memory fallback) to classify messages into `POLICY_RAG`, `CHITCHAT`, `DB_LOOKUP`, or `OUT_OF_SCOPE`.
- **FR-4.2**: Expose `{ intent, confidence, runnerUpIntent, confidenceMargin, allScores }`.
- **FR-4.3**: Route `CHITCHAT` to deterministic replies **only** when `confidenceMargin >= 2.0x` so mixed greeting + policy queries route safely to `POLICY_RAG`.
- **FR-4.4**: Route `OUT_OF_SCOPE` to randomized polite deflections (`FAST_OUT_OF_SCOPE`) **only** when `confidenceMargin >= 1.75x`; let borderline `< 1.75x` queries fall through safely to `POLICY_RAG`.
- **FR-4.5**: Default empty, unseen, or ambiguous (`< 1.05x`) classifications safely to `POLICY_RAG`.

### FR-5: Short-Term Context Rewriting & Selective Long-Term Memory (`app/api/chat/route.js`)
- **FR-5.1**: Send recent `messages` (server trims to last 6) and `longTermMemory` (server trims to last 20) with every `POST /api/chat` request.
- **FR-5.2**: Exclude chitchat turns and zero-chunk responses from `priorPolicyMessages`.
- **FR-5.3**: Invoke the `temperature: 0` JSON routing/rewriting call (`GEMINI_ROUTING_MODEL`) **only** when `needsContextRewrite()` detects prior cited policy context **and** either follow-up/pronoun tokens or a `<= 3`-word query.
- **FR-5.4**: Extract only durable role, department, location, shift-preference, or workflow-responsibility facts into `newMemoryFact`; never store greetings or one-off policy questions.
- **FR-5.5**: Deduplicate saved facts case-insensitively in `localStorage` under `archemist_hr_user_memory` and preserve them across `New Chat`, page reload, and `Clear All`.

### FR-6: 3-Step Category-Filtered Hybrid RAG Engine (`lib/rag-engine.js`, `lib/nlp-matcher.js`)
- **FR-6.1**: Load `data/vector-store.json` once into server RAM and precompute unique Porter stems (`chunkStems`) per chunk.
- **FR-6.2**: Pre-filter candidate chunks by `metadata.category` when `detectQueryCategory()` unambiguously identifies a single Studio OS operational section.
- **FR-6.3**: Expand short queries (`< 4` words) with HR-policy context, compute 768-dim `gemini-embedding-001` (`RETRIEVAL_QUERY`) with in-memory caching, and combine cosine similarity with a Porter-stemmed + Jaro-Winkler (`>= 0.90` for stems `>= 4` chars) keyword bonus capped at `+0.15`.
- **FR-6.4**: Return up to `topK = 3` chunks meeting `minScore = 0.55`.
- **FR-6.5**: Trigger the **Safe Fallback Guard** (re-scoring all 18 chunks) whenever category pre-filtering produces `< 2` matches or `topScore < 0.55`.
- **FR-6.6**: If 0 chunks meet `0.55`, short-circuit with a natural fallback reply without calling Gemini generation.

### FR-7: Grounded Generation, Failover & Layer B/C Defenses (`app/api/chat/route.js`, `lib/guardrails.js`)
- **FR-7.1**: Wrap dynamic prompt segments in `<USER_MEMORY>`, `<CHAT_HISTORY>`, `<retrieved_policy_context>`, and `<user_query>` XML tags with `ANTI_INJECTION_SYSTEM_DIRECTIVE`.
- **FR-7.2**: Generate responses at `temperature: 0.1` using failover chain `[GEMINI_CHAT_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash"]` with `BLOCK_MEDIUM_AND_ABOVE` Gemini safety thresholds.
- **FR-7.3**: Run Layer C `sanitizeAssistantOutput()` across the complete generated reply before delivering the `text` NDJSON frame or saving to Supabase—masking Gemini API keys, JWTs, Postgres URIs, sensitive env var names, Aadhaar, PAN, Indian mobile numbers, and personal emails while preserving official `@archemist.*` support addresses and Studio OS routes.

### FR-8: Dual Local & Optional Supabase Persistence
- **FR-8.1**: Operate 100% locally using browser `localStorage` when Supabase environment variables are absent.
- **FR-8.2**: When `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are configured and a verified staff `userEmail` + `sessionId` are supplied, persist sessions and messages (`cited_chunks`, `rewritten_query`, `model_used`, `is_chitchat`) in `chatbot_sessions` and `chatbot_messages`, and expose `/api/history` CRUD endpoints.

### FR-9: Offline Indexing & Model Training CLI Tooling
- **FR-9.1**: `npm run build:index` parses the policy PDF, normalizes custom PUA glyphs, performs section-aware chunking (`600–900` chars), assigns deterministic zero-LLM metadata (`category`, `sectionTitle`, `docVersion`), embeds via `gemini-embedding-001`, and writes `data/vector-store.json`.
- **FR-9.2**: `npm run intent:generate` and `npm run intent:train` generate a balanced 4-class dataset (`data/intent-dataset.json`) and serialize the unigram+bigram Naive Bayes model (`data/intent-model.json`).

---

## 6. Non-Functional Requirements & Verified Benchmarks

| Dimension | Requirement / Target | Current Verified Baseline |
| --- | --- | --- |
| **Fast-Path Latency** | `< 50 ms` total for Guardrail blocks, `CHITCHAT`, and `FAST_OUT_OF_SCOPE` | Local NLP normalization + Naive Bayes runs in **`~1.15 ms`** (`0` API calls) |
| **Retrieval Quality (Recall@3)** | `>= 85%` across policy question styles | **`88.9%`** Recall@3 on 54-query benchmark (`scripts/test-metadata-rag.js`) |
| **Retrieval Ranking (Rank #1 & MRR)** | `>= 75%` Rank #1, `>= 0.80` MRR | **`77.8%`** Rank #1, **`0.8302`** MRR, **`3.7%`** Fallback Rate |
| **Guardrail False Positives** | `0%` false blocks on legitimate HR/OS operational queries | **`0`** false positives verified (`scripts/test-guardrails.js`, including `"delete a user in /hr"`) |
| **Reliability & Resilience** | Automatic retry on transient `429`/`503` + model fallback | 4-attempt exponential backoff on embeddings; 3-model × 2-attempt failover on generation |
| **Server-Side Isolation** | `natural` and `pdf-parse` must never leak into client bundles | Enforced via `serverExternalPackages: ["pdf-parse", "natural"]` in `next.config.mjs` |
| **Serverless Deployability** | Include `data/*` artifacts in traced API bundles | Enforced via `outputFileTracingIncludes: { "/api/**/*": ["./data/**/*"] }` |
| **Data Privacy** | Zero leakage of API keys, JWTs, DB URLs, Aadhaar, PAN, mobile numbers, personal emails | Atomic full-reply Layer C redaction before client emission and DB write |

---

## 7. API Contracts Summary

| Endpoint | Method | Purpose | Response Format |
| --- | --- | --- | --- |
| `/api/chat` | `POST` | Main conversational RAG & guardrail pipeline | `application/x-ndjson` stream (`sources`, `text`, `error` events) |
| `/api/ingest` | `GET` / `POST` | Warm-up & verify in-memory vector store readiness | JSON `{ status, chunkCount, totalChunks, totalPages }` |
| `/api/history?email=...` | `GET` | List Supabase chat sessions for verified employee | JSON `{ sessions, employee }` |
| `/api/history/session` | `POST` | Create new Supabase chat session | JSON `{ session, employee }` |
| `/api/history/session/[id]?email=...` | `GET` / `DELETE` | Load hydrated session messages or delete session | JSON `{ session, messages }` or `{ success: true }` |

---

## 8. Release History & Future Roadmap

### Completed Milestones
- **Checkpoint 1 (`v1.0-checkpoint`)**: Core Hybrid RAG Engine, PDF indexing, NDJSON streaming, context rewriting, selective `archemist_hr_user_memory`, full-screen RAG Inspector.
- **Checkpoint 2 (`v2.0-checkpoint`, commit `d0c3e34`)**: Embeddable floating popover UI (`Rohit AI`), 2-tab `Chat`/`History`, fresh chat on reload/open, hidden chunk metadata, `topK = 3` / `minScore = 0.55`, Adaptive Scope & Zero-Filler prompting (`temperature: 0.1`).
- **Phase 3 / Part 3 (Current)**: Porter Stemmer + Jaro-Winkler fuzzy matching (`chunkStems` cache), 4-class PDF-driven serialized Naive Bayes classifier with `CHITCHAT` (`>= 2.0x`) and `FAST_OUT_OF_SCOPE` (`>= 1.75x`) fast-paths, 7-category deterministic metadata pre-filtering + Safe Fallback Guard, Step 0 abbreviation normalization (`161` rules), and 3-layer Security/PII Guardrail Middleware.

### Planned Roadmap
1. **Live `DB_LOOKUP` Integration**: Connect the already-classified `DB_LOOKUP` intent directly to live Supabase queries for employee leave balances, attendance logs, and pending approvals.
2. **Pre-Production Cleanup**: Remove the hardcoded `"vaibhavi"` Easter egg branch in `getChitchatReply()` ([app/api/chat/route.js](../app/api/chat/route.js#L165-L167)).
3. **Incremental Streaming Redaction**: Optionally replace full-response Layer C buffering with a sliding-window token redactor for lower time-to-first-token while maintaining split-token leak protection.
4. **Admin & Observability Suite**: Add UI policy re-ingestion controls, unanswered-query analytics, and CI automation for all verification scripts + `npm run build`.
