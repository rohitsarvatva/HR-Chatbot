# System Mindmap — HR Policy RAG Chatbot (`Rohit AI`)

This document provides a complete visual and hierarchical mindmap of the **HR Policy RAG Chatbot (`Rohit AI`)** for **Archemist Business Consultancy Pvt. Ltd.** and **Sarvatva EPC & Turnkey Delivery** (5 HR Policies, effective `2026-12-01`), organized across its 8 architectural pillars.

> **Companion Docs**: [PRD.md](./PRD.md) · [WORKFLOW.md](./WORKFLOW.md) · [AGENT_LOGIC.md](./AGENT_LOGIC.md) · [Walkthrough.md](./Walkthrough.md) · [mindmap.html](./mindmap.html)

---

## 1. Visual Architecture Mindmap

```mermaid
flowchart LR
    ROOT["Rohit AI — HR Policy RAG Chatbot (Archemist & Sarvatva EPC · 5 Policies · 2026-12-01)"]

    %% Pillar 1: Frontend
    ROOT --> P1["1. Frontend & Popover UX (app/page.js)"]
    P1 --> P1A["Floating Popover (360/390x575px) + Circular AgentAvatar Launcher"]
    P1 --> P1B["2 Tabs Only: Chat & History (No Voice / No Options Menu)"]
    P1 --> P1C["Fresh Chat on Reload & Launcher Open + Silent GET /api/ingest Warm-Up"]
    P1 --> P1D["NDJSON Stream Reader + Pause ('paused') + 4 Multi-Policy Quick-Ask Chips + Thumbs-Up/Down Feedback + My Preferences Drawer + Policy Gaps Link"]
    P1 --> P1E["localStorage: sessions_v1, active_session_id, user_memory, user_email"]

    %% Pillar 2: Guardrails
    ROOT --> P2["2. 3-Layer Security Guardrails (lib/guardrails.js)"]
    P2 --> P2A["Layer A Input Guard (<1ms, 0 API calls): 1500 chars, Invisible Unicode Strip, 13 Injection + 4 Moderation Rules"]
    P2 --> P2B["Layer B Structural Defense: XML Untrusted Tags + Anti-Injection Directive + Gemini BLOCK_MEDIUM_AND_ABOVE"]
    P2 --> P2C["Layer C Atomic Output Redactor: Secrets & Indian PII (Preserves hr.gauri.sarvatva@gmail.com & @archemist/@sarvatva)"]

    %% Pillar 3: Step 0 Normalizer
    ROOT --> P3["3. Step 0 Query Normalizer (lib/query-normalizer.js)"]
    P3 --> P3A["169 Rules: 10 Multi-Word (Longest-First) + 159 Single-Word O(1) Lookups (shcc, posh, comp-off, fnf/f&f, ppe, epc, lop, md, hrd)"]
    P3 --> P3B["Protected Tokens: /routes, @mention, ctrl+k, 06:30 pm, 'sarvatva epc' prefix"]
    P3 --> P3C["100% Idempotent · Shared Across Training, Intent, Category & RAG"]

    %% Pillar 4: Naive Bayes Router
    ROOT --> P4["4. Naive Bayes Intent Router (lib/intent-classifier.js)"]
    P4 --> P4A["Serialized Model (320 Balanced Samples = 80x4, 2,063 Unigram+Bigram Features, Keeps Stopwords)"]
    P4 --> P4B["CHITCHAT Fast-Path (>= 2.0x Margin -> 0 API Calls)"]
    P4 --> P4C["FAST_OUT_OF_SCOPE (conf >= 0.55 & Margin >= 1.75x -> 4 Deflections, 0/29 Policy FP)"]
    P4 --> P4D["POLICY_RAG & DB_LOOKUP (< 1.05x Ambiguity Defaults Safely to POLICY_RAG)"]

    %% Pillar 5: Context & Memory
    ROOT --> P5["5. Context & Selective Memory (app/api/chat/route.js)"]
    P5 --> P5A["Short-Term Purity: Last 6 Turns, Excludes Chitchat & Zero-Chunk Turns"]
    P5 --> P5B["Zero-Latency Rewrite Guard: Triggers Only on Pronouns/Follow-Ups or <=3 Words"]
    P5 --> P5C["routeAndRewrite() (Temp 0 JSON): Standalone Query + Durable newMemoryFact"]
    P5 --> P5D["Long-Term Memory: Role/Dept/Shift/Location Only (Max 20, Survives New Chat)"]
    P5 --> P5E["Per-User Adaptive Feedback Memory (lib/feedback-memory.ts -> chatbot_user_memory RLS, Max 5 Editable Style Rules per user_id, Switchable/Undoable Thumbs, Standalone Negative Auto-Regen, GET/PATCH/DELETE /api/chat/preferences)"]

    %% Pillar 6: Hybrid RAG
    ROOT --> P6["6. Category-Filtered Hybrid RAG (lib/rag-engine.js + lib/nlp-matcher.js)"]
    P6 --> P6A["Step A Category Pre-Filter: 5 Policy Categories (general_hr, late_sitting, exit_policy, disciplinary_action, posh_harassment)"]
    P6 --> P6B["Step B Hybrid Score: Short-Query Expand (<4w) + Cached 768-Dim Cosine + Porter/Jaro-Winkler (>=0.90, +0.15 cap)"]
    P6 --> P6C["Step C Safe Fallback Guard: Re-Scores All 54 Chunks if <2 Matches or Top <0.55"]
    P6 --> P6D["Top-3 >= 0.55 Threshold · 0 Matches -> Natural HR Fallback (0 LLM Calls)"]

    %% Pillar 7: Synthesis & Persistence
    ROOT --> P7["7. Grounded Synthesis & DB (app/api/chat/route.js + lib/supabaseServer.ts)"]
    P7 --> P7A["Dual-Entity 2026-12-01 Prompt (Temp 0.1, Clean Placeholders, Travel/IT Security HR Redirect, Exact Policy Citations)"]
    P7 --> P7B["3-Model Failover: CHAT_MODEL -> gemini-3.5-flash-lite -> gemini-3.8-flash"]
    P7 --> P7C["NDJSON Wire Protocol: sources, text, error"]
    P7 --> P7D["Optional Supabase: user_profiles, chatbot_sessions, chatbot_messages, /api/history/*"]
    P7 --> P7E["Missed Query & K-Means Policy Gaps: lib/missed-query-logger.ts (0ms after()), lib/kmeans.ts (K-Means++), /api/chat/feedback, /api/admin/cluster-misses, /admin/insights"]

    %% Pillar 8: Offline & Verification
    ROOT --> P8["8. Offline Pipelines & Verification (scripts/ + data/)"]
    P8 --> P8A["build-index.js: Multi-DOCX/PDF Table-Preserving Chunker (<=1200, 150 overlap) -> 54 Chunks (5 Policies)"]
    P8 --> P8B["generate-intent-data.js + train-intent.js -> 320 Samples & 2,063 Features"]
    P8 --> P8C["6 Verifiers + 31-Case Live Eval PDF: 31/31 (100% Mean Accuracy, Retrieval & Intent), 169 Shorthands, tests/hr-eval-dataset.pdf"]
```

---

## 2. Runtime Decision Branch Mindmap (`POST /api/chat`)

```mermaid
flowchart TD
    IN["Incoming User Message"] --> L1{"Layer A: inspectUserInput()"}
    L1 -->|"Len > 1500 / Injection / Abuse"| E1["EXIT 1: BLOCKED (0 API calls)"]
    L1 -->|"Allowed"| N0["Step 0: normalizeUserQuery() (161 Rules)"]
    N0 --> NB{"Naive Bayes classifyIntent()"}
    NB -->|"CHITCHAT (>= 2.0x)"| E2["EXIT 2: Deterministic Chitchat (0 API calls)"]
    NB -->|"OUT_OF_SCOPE (>= 1.75x)"| E3["EXIT 3: FAST_OUT_OF_SCOPE Deflection (0 API calls)"]
    NB -->|"POLICY_RAG / DB_LOOKUP / Borderline"| RW{"needsContextRewrite()?"}
    RW -->|"Yes (Prior Policy + Pronoun/Short)"| LLM1["routeAndRewrite() (Temp 0 JSON + Memory Fact)"]
    RW -->|"No (Self-Contained)"| RAG["3-Step Category-Filtered Hybrid RAG"]
    LLM1 -->|"Re-routed CHITCHAT"| E2
    LLM1 -->|"POLICY"| RAG
    RAG -->|"0 Chunks >= 0.55"| E4["EXIT 4: Natural No-Match Fallback (0 LLM calls)"]
    RAG -->|"1-3 Chunks >= 0.55"| GEN["Layer B: XML Prompt + Gemini Failover Stream (Temp 0.1)"]
    GEN --> RED["Layer C: sanitizeAssistantOutput() (Secrets + Indian PII)"]
    RED --> E5["EXIT 5: Grounded NDJSON Reply + Supabase Log"]
```

---

## 3. Complete Hierarchical Outline

- **Rohit AI — HR Policy RAG Chatbot (`Archemist Studio OS v1`, `v2.0`)**
  - **1. Frontend & Embeddable Popover UX** ([app/page.js](../app/page.js))
    - **Widget Shell**: Bottom-right circular `AgentAvatar` launcher (`64×64px`) → `360px`/`390px × 575px` popover, slate-indigo header (`Rohit AI • Personal Assistant`, Close `×` only)
    - **Navigation**: Strictly 2 bottom tabs (`Chat` and `History`, no `Voice` tab)
    - **Session Lifecycle**: Fresh chat on page reload & launcher click; non-empty threads preserved in `History`; silent `GET /api/ingest` cache warm-up on mount
    - **Clean Output**: Internal chunk IDs, match scores, and `[Section ...]` citations hidden from UI; renders `**bold**`, `` `code` ``, and bullet lists
    - **Controls**: 4 Quick-Ask presets, active `Pause` (`reader.cancel()` + `AbortController.abort()` → `"paused"`), per-card trash delete, `Clear All`, `+ New Chat`
    - **Local Persistence**: `archemist_hr_chat_sessions_v1`, `archemist_hr_active_session_id`, `archemist_hr_user_memory`, `archemist_chatbot_user_email`
  - **2. 3-Layer Security & Privacy Guardrails** ([lib/guardrails.js](../lib/guardrails.js))
    - **Layer A — Input Firewall (`inspectUserInput`)**: Strips zero-width & Unicode Tag characters (`\u200B-\u200D`, `\uFEFF`, `U+E0000–U+E007F`); enforces `1,500`-char limit; blocks 13 prompt-injection/jailbreak/secret-extraction patterns and 4 moderation families (`0` API calls)
    - **Layer B — Structural Prompt Defense**: Wraps untrusted content in `<retrieved_policy_context>` and `<user_query>`, prepends `ANTI_INJECTION_SYSTEM_DIRECTIVE`, enforces Gemini `BLOCK_MEDIUM_AND_ABOVE` safety thresholds
    - **Layer C — Atomic Output Redactor (`sanitizeAssistantOutput`)**: Buffers full reply to block split-token leaks; masks Gemini keys (`AIza...`), JWTs (`eyJ...`), Postgres URIs, env var names, Aadhaar (before 10-digit phone), PAN, Indian mobile numbers, and personal emails while preserving generic `@archemist.*` addresses and Studio OS routes (`/login`, `/api/webhooks/blocker`, `/api/hr/create-user`)
  - **3. Step 0 Query Normalization** ([lib/query-normalizer.js](../lib/query-normalizer.js), [data/abbreviations.json](../data/abbreviations.json))
    - **Dictionary**: 9 multi-word phrases (longest-first regex lookarounds) + 152 single-word abbreviations ($O(1)$ lookup) synced with markdown reference
    - **Protected Tokens**: Skips `/routes`, `@mentions`, `ctrl+k` shortcuts, and `06:30 pm` time suffixes
    - **Guarantees**: 100% idempotent across all 161 entries; original user text preserved for Supabase logging
  - **4. Sub-Millisecond Naive Bayes Intent Router** ([lib/intent-classifier.js](../lib/intent-classifier.js), [lib/intent-features.js](../lib/intent-features.js))
    - **Model**: Serialized `data/intent-model.json` restored once at startup via direct `natural` submodules (`bayes_classifier.js`, `porter_stemmer.js` — bypassing `SentimentAnalyzer`/`afinn-165` for serverless cold-start safety) (`320` balanced samples = `80 × 4` classes, `2,063` Porter-stemmed unigram + bigram features, **retaining stopwords**)
    - **Probability & Margin**: Normalizes positive likelihoods or log-likelihoods (softmax) to compute `confidenceMargin = P(top) / P(runnerUp)`
    - **Routing Guardrails**: `CHITCHAT >= 2.0x` (zero-cost deterministic reply), `FAST_OUT_OF_SCOPE >= 1.75x` (4 randomized deflections, zero API calls), `< 1.05x` ambiguity defaults to `POLICY_RAG`, `DB_LOOKUP` classified and ready for future live Supabase lookup hooks
  - **5. Conversational Context & Selective Memory** ([app/api/chat/route.js](../app/api/chat/route.js))
    - **Short-Term History**: Last 6 turns sent; `buildPriorPolicyMessages()` strips chitchat and zero-chunk turns
    - **Zero-Latency Rewrite Gate**: `needsContextRewrite()` triggers only when prior cited policy exists AND query has pronouns/follow-ups or `<= 3` words
    - **Pre-Processor (`routeAndRewrite`)**: Temperature-0 JSON call (`GEMINI_ROUTING_MODEL`) for intent refinement, standalone query rewriting, and durable `newMemoryFact` extraction
    - **Long-Term Memory**: Durable role, department, location, shift-preference, or workflow-responsibility facts only; case-insensitive deduplication; survives `New Chat` and page reloads
  - **6. 3-Step Category-Filtered Hybrid RAG** ([lib/rag-engine.js](../lib/rag-engine.js), [lib/nlp-matcher.js](../lib/nlp-matcher.js))
    - **Step A — Category Pre-Filter**: `detectQueryCategory()` matches 6 operational sections (`navigation_attendance`, `hr_admin`, `site_dsr`, `architecture_design`, `procurement_vendor`, `troubleshooting_faq`) using regex (`+2.0`) and single-word stems (`+1.5`); pre-filters only when exactly 1 category matches (zero RBAC/`allowedRoles`)
    - **Step B — Hybrid Scoring**: Short-query expansion (`< 4` words) → RAM-cached 768-dim `gemini-embedding-001` cosine similarity + Porter Stemmer / Jaro-Winkler (`>= 0.90` for stems `>= 4` chars) keyword bonus capped at `+0.15` using RAM-cached `chunkStems`
    - **Step C — Safe Fallback Guard**: Re-scores all 18 chunks if filtered pool yields `< 2` matches or `topScore < 0.55`; Top-3 `>= 0.55` threshold; `0` matches exits with natural fallback (`0` LLM calls)
  - **7. Grounded Synthesis, Streaming & Persistence** ([app/api/chat/route.js](../app/api/chat/route.js), [lib/supabaseServer.ts](../lib/supabaseServer.ts))
    - **Prompting**: Adaptive Scope & Zero-Filler Rules (`temperature: 0.1`), contrastive few-shot examples, optional `EMPLOYEE_CONTEXT` (`Name`, `Department`)
    - **Failover**: `STREAM_MODELS = [CHAT_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash"]` (2 retries per model on `429`/`503`)
    - **Wire Protocol**: `application/x-ndjson` events (`sources`, `text`, `error`)
    - **Optional Supabase**: `user_profiles`, `chatbot_sessions`, `chatbot_messages`, `/api/history` CRUD endpoints with chunk hydration from RAM vector store, plus `/api/ingest` warm-up
    - **Missed Query Analytics & K-Means++ Policy Gaps** ([lib/missed-query-logger.ts](../lib/missed-query-logger.ts), [lib/kmeans.ts](../lib/kmeans.ts), [app/api/chat/feedback/route.ts](../app/api/chat/feedback/route.ts), [app/api/admin/cluster-misses/route.ts](../app/api/admin/cluster-misses/route.ts), [app/admin/insights/page.tsx](../app/admin/insights/page.tsx)): Non-blocking `after()` logging for `LOW_SCORE` (both retrieval `< 0.35`/0-chunk misses and post-LLM missing-policy fallback replies via `isMissingPolicyReply`), `OUT_OF_SCOPE` (excluding blocked & `<= 2` char inputs), and `THUMBS_DOWN` with 768-dim `pgvector` embeddings; dependency-free K-Means++ clustering (`K = min(8, max(2, floor(sqrt(N / 2))))`, Euclidean, max 50 iterations) + `gemini-3.1-flash-lite` gap labeling (`ADD_POLICY_DOC`, `ADD_SHORTFORM_OR_CHUNK`, `RETRAIN_INTENT_CLASSIFIER`) + `/admin/insights` Policy Gaps dashboard with one-click **Mark Resolved**
  - **8. Offline Pipelines & Verification Suite** ([scripts/](../scripts/), [data/](../data/))
    - **PDF Indexing (`npm run build:index`)**: `pdf-parse` → `normalizePdfGlyphs()` → `chunkText(750, 900)` → zero-LLM 7-category metadata → `gemini-embedding-001` → `data/vector-store.json` (`18` chunks, `7` pages, `v2.0`)
    - **Intent Training (`npm run intent:generate` + `npm run intent:train`)**: Per-chunk structured JSON question generation → balanced 176-sample dataset → serialized Naive Bayes model (`1,039` features)
    - **Verification & Benchmarks**: `test-guardrails.js` (0 FP), `verify-abbreviations.js` (161-entry idempotency), `verify-out-of-scope.js`, `verify-metadata-filter.js`, and 54-query `test-metadata-rag.js` (**Recall@3 `88.9%`**, **Rank #1 `77.8%`**, **MRR `0.8302`**, **Fallback `3.7%`**)
