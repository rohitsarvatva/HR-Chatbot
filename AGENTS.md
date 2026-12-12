<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Project Agent Guidance

- Preserve the local JSON vector index, `gemini-embedding-001` embeddings, and NDJSON streaming protocol.
- Keep `natural` strictly server-side (`serverExternalPackages` in `next.config.mjs`) and keep `lib/intent-features.js` shared between training (`scripts/train-intent.js`) and runtime (`lib/intent-classifier.js`).
- Keep greeting and pleasantry handling separate from policy retrieval (`CHITCHAT` fast-path with `>= 2.0x` runner-up margin guardrail so mixed greeting + policy queries route safely to `POLICY_RAG`).
- Re-run `npm run policy:sync` (`build:index` -> `intent:generate` -> `intent:train`) whenever `data/vector-store.json` is rebuilt from a modified HR policy doc, and `npm run ingest:website` whenever `https://archemist.co.in/` changes (preserving bidirectional `source: "hr_policy"` vs. `source: "website"` isolation).
- Keep accidental keypress detection (`detectAccidentalKeypress` in `lib/guardrails.js`) right after Step 0 normalization (`0` API calls, excluded from miss logs) and keep `npm run verify:fast` / `npm run verify:all` green.
- Send recent `messages` and `longTermMemory` with chat requests.
- Use short-term history to resolve follow-ups; do not expose it as durable memory.
- Extract only durable role, department, location, shift-preference, or workflow-context facts.
- Never extract greetings or one-off policy questions into long-term memory.
- Keep persistent memory in `archemist_hr_user_memory` and deduplicate facts.
- Preserve New Chat behavior: clear short-term messages, but keep browser-persistent memory.
- Ground factual answers exclusively in `<POLICY_CONTEXT>`.
- Use `<USER_MEMORY>` and `<CHAT_HISTORY>` only for continuity and tailoring.
- Run `npm run build` after code changes.
- **Mandatory Live Documentation Sync**: Whenever any code, config, prompt, model, or data change is completed, keep ALL 8 living documentation files updated and in sync together: `README.md`, `Brag.md`, `docs/PRD.md`, `docs/WORKFLOW.md`, `docs/AGENT_LOGIC.md`, `docs/Walkthrough.md`, `docs/MINDMAP.md`, and `docs/mindmap.html`.

## Project Checkpoints & Phases

- **Checkpoint 1 (`v1.0-checkpoint`, pre-2026-11-25)**: Core Hybrid RAG Engine, section-aware PDF indexing, NDJSON streaming, short-term context rewriting, selective long-term user memory, and full-screen RAG Inspector dashboard.
- **Checkpoint 2 (`v2.0-checkpoint`, 2026-11-25 to 2026-11-27 / commit `d0c3e34`)**: Embeddable floating popover UI (`Rohit AI • Personal Assistant`, 2-tab `Chat`/`History`, no `Voice` or options menu), fresh chat on launcher open/reload with preserved non-empty history and user memory, hidden chunk metadata, expanded deterministic greeting/small-talk and natural fallbacks, tightened retrieval (`topK = 3`, `minScore = 0.55`, chunk-length normalization), and Adaptive Scope & Zero-Filler prompting (`temperature: 0.1`).
- **Part 3 / Phase 3 (Current)**: Everything after Checkpoint 2 (`v2.0-checkpoint`) is Part 3 — including Porter Stemmer + Jaro-Winkler fuzzy keyword matching (`lib/nlp-matcher.js`), precomputed `chunkStems` caching, direct `natural` submodule imports, Step 0 shorthand normalization (`169` rules), 3-layer Guardrails + accidental-keypress fast-path (`lib/guardrails.js`), the 5-class serialized Naive Bayes intent pipeline (`POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, `OUT_OF_SCOPE` — `400` balanced samples, `2,483` features), isolated `https://archemist.co.in/` website ingestion (`scripts/ingest-website.js`, `6` website chunks + `54` HR chunks = `60` total) with `#gallery?sector=...` deep links, per-user adaptive feedback memory (`chatbot_user_memory` RLS), K-Means++ Policy Gaps (`/admin/insights`), Agile quality gate (`scripts/verify-all.js`), and live HR (31-case) + website (20-case) evaluation PDFs. Log all new work under Phase 3 / Part 3 and keep `README.md`, `Brag.md`, `docs/PRD.md`, `docs/WORKFLOW.md`, `docs/AGENT_LOGIC.md`, `docs/Walkthrough.md`, `docs/MINDMAP.md`, and `docs/mindmap.html` continuously synced.
