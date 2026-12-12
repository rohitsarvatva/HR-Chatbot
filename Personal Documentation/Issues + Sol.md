##### **ChatBot** 

( https://hr-chatbot-lime.vercel.app/ )



Prb-1
- Its very slow , taking long time to ans .
- Unnecessary Query Rewritting
Sol
- Added "Need Query Rewritting" function.  

\- Only rewrite the query if context is missing , else NO.
- added Gemini-flash models to answer fast.




Prb-2

\- Vercel deployement :-	-Gemini api key missing

&#x09;		-could not parse / read Pdf properly

&#x09;		-wrong AI Model.

&#x09;		-large Chunking







Prb-3

\- Unnecessary Long Answers.

\- flash models directly ans without thinking, thus giving unnecessary info.

Sol
- **Dynamic Formatting** - Ans according to the que
short direct ans = 1-2 line crisp answer 
long context ans = Context based answer





Prb-4

**- Passing Marks (minScore)**
Set too low at 0.35. Because your Step 1 prefix adds "Archemist HR policy rules..." to every query
, almost every paragraph in the PDF looked slightly related and passed the filter.
**- Seat Limit (topK)**
Set to 5. For a simple question like "office timing", Gemini was handed 5 different 
policy paragraphs and felt pressured to summarize all of them.
**- Gemini's Writing Style
-** Without strict scope rules, Gemini treated the retrieved paragraph like a checklist—dumping office timings, login rules, and late-mark penalties all at once.

Sol
**- Passing Marks (minScore)**
Raised to 0.55. Weak, loosely related paragraphs are blocked immediately, so only truly relevant sections reach Gemini.
**- Seat Limit (topK)**

Lowered to 3. Gemini only receives the top 1–3 strongest matches, cutting out background noise.
**- Gemini's Writing Style**
Set temperature: 0.1 and added Adaptive Scope rules: Gemini now extracts only the exact lines answering your 
question—giving 1–2 lines for simple facts and bullet points only when a full process is asked.



Prb-5 (Part 3 — NLP & Routing)
- Plain keyword matching missed grammatical variations ("deducting" vs "deductions") and fast-typing typos ("attandance", "reimbursemnt").
- Fragile regex-only chitchat detection could not cleanly separate general small-talk, policy questions, personal DB queries, and out-of-scope prompts.

Sol
- **Porter Stemming + Jaro-Winkler Fuzzy Matching (`lib/nlp-matcher.js`)**: Precomputed `chunkStems` on vector-store load and upgraded hybrid keyword scoring (capped at `+0.15`) to match exact stems or fuzzy similarity `>= 0.90` (for stems `>= 4` chars).
- **Serialized Naive Bayes Intent Classifier (`lib/intent-classifier.js`)**: Built a multi-policy + website 5-class training pipeline (`npm run intent:generate` + `npm run intent:train`) using shared unigram + bigram stemmed features (`lib/intent-features.js`) across `POLICY_RAG`, `COMPANY_INFO`, `CHITCHAT`, `DB_LOOKUP`, and `OUT_OF_SCOPE` (400 balanced samples, 2,483 features), restored from `data/intent-model.json` at startup. Confirmed `CHITCHAT` (`>= 2.0x` margin) and `FAST_OUT_OF_SCOPE` (`conf >= 0.55` & `margin >= 1.75x`) fast-path in < 2 ms without calling embeddings or Gemini.

Prb-6 (Part 3 — Vercel Serverless Cold-Start, Security & Policy Gaps)
- Importing root `natural` loaded `SentimentAnalyzer`/`afinn-165`, risking Vercel serverless crashes and slower cold starts.
- Needed defense against prompt injections, invisible Unicode smuggling, and Indian PII/secret leaks, plus visibility into unanswered policy topics and per-user tone preferences.

Sol
- **Direct `natural` Submodule Imports**: Switched `lib/nlp-matcher.js`, `lib/intent-features.js`, `lib/intent-classifier.js`, and `scripts/train-intent.js` to import `porter_stemmer.js`, `regexp_tokenizer.js`, `jaro-winkler_distance.js`, and `bayes_classifier.js` directly (`0` `sentiment`/`afinn` modules loaded).
- **3-Layer Guardrails (`lib/guardrails.js`)**: Added Layer A input firewall (`< 1ms`), Layer B XML untrusted-context isolation, and Layer C atomic secret & Indian PII redaction (preserving `hr.gauri.sarvatva@gmail.com` and official `@archemist.co.in` emails).
- **Policy Gaps & Per-User Adaptive Memory**: Added 0ms `after()` missed-query logging + K-Means++ clustering (`/admin/insights`) and RLS-isolated `chatbot_user_memory` (`lib/feedback-memory.ts` + My Preferences drawer).

Prb-7 (Part 3 — Public Website Knowledge Isolation, Client-Side Hash Gallery & Accidental Keypresses)
- Needed general company knowledge from `https://archemist.co.in/` without contaminating internal HR PDF answers; Jina Reader didn't capture client-side `#gallery?sector=...` cards; `.co.in` two-part TLD emails risked Layer C redaction; and random accidental keyboard mashes (`ihyuoupi`, `avhingrneyg n`, `259vn843796707v`, `']+./lp.yiy[8'`) wasted embeddings/LLM calls and polluted miss logs.

Sol
- **Isolated Single-Fetch Website Ingestion (`scripts/ingest-website.js`, `npm run ingest:website`)**: Fetches `https://archemist.co.in/` once via Jina Reader, merges structured `sectors` & `projects` (`#gallery?sector=...`) overrides, stores `6` `source: "website"` chunks alongside `54` untouched HR chunks (`60` total), and enforces strict bidirectional source isolation in `lib/rag-engine.js` (`0` cross-source leaks, **98.6%** across 20 live website cases in `tests/website-eval-report.pdf`).
- **Accidental Keypress Fast-Path (`detectAccidentalKeypress` in `lib/guardrails.js`)**: Runs right after Step 0 normalization (`< 1 ms`, `0` API calls, excluded from miss logs), catching `12/12` gibberish/keyboard-mash patterns with **0/475** false positives across all HR, website, chitchat, and shorthand queries.
- **Automated Agile Quality Gate (`scripts/verify-all.js`)**: Added `npm run policy:sync`, `npm run verify:fast`, `npm run verify:all` (enforcing `>= 95%` live accuracy + `next build`), and `npm run verify:release`.


