#### **How NLP Makes Your Chatbot Smarter**



###### Implement It in Next.js / Node.js



**npm install compromise natural**

compromise (\~250 KB): Rule-based parser that extracts dates, numbers, nouns, and verbs with zero model files.

natural: Classic Node NLP toolkit providing Porter/Lancaster stemmers, tokenizers, TF-IDF, Jaro-Winkler fuzzy spell-matching, and Naive Bayes classifiers.





**Upgrade Keyword Scoring with Stemming \& Fuzzy Matching**

Replace raw string matching with Porter Stemming + Fuzzy Distance:



1. **Porter Stemming** (Chopping Words Down to Their Root)

A fast, rule-based algorithm that strips common suffixes (-ing, -ed, -s, -es, -ation, -ly) off words to reduce variations to a single root "stem."

eg : -	"leaves", "leaving", "leaved" --> "**leave**"

&#x09;"deductions", "deducted", "deducting" --> "**deduct**"

**Why it helps your RAG bot:** If your HR policy says "Leave deductions apply after 3 late marks" and a colleague types "Are they deducting my leaves?",

plain string matching sees zero overlap ("deducting", "deductions", "leaves", "leave"). After Porter Stemming, both turn into \["deduct", "leave"]—giving you a 100% match.



**2. Fuzzy Distance** (Catching Typos \& Spelling Slip-Ups)

What it is: A mathematical score measuring how similar two strings are character-by-character, allowing small typos to still count as a match.

How it scores real typos:"attendanc" (stemmed from "attandance") vs "attend" --> \~0.89

&#x09;		 "reimburs" (stemmed from "reimbursemnt") vs "reimburs" --> 1.00

&#x09;		 "leave" vs "lunch" --> \~0.53 (rejected cleanly)

**Why it helps your RAG bot**: People typing fast on Slack or mobile web apps regularly mistype words like "attandance", "probabtion", or "reimbursemnt".

Stemming alone can't fix a typo because "attandance" doesn't follow normal suffix rules—so Jaro-Winkler catches it right after stemming.



Step 1 Stemming solves grammar variations (plurals, tenses).

Step 2 Fuzzy Distance solves human spelling errors on whatever stems didn't match exactly.





##### **Implemented Naive Bayes Classification Algorithm (Part 3 — Current State as of 2026-12-08)**

**4-Class Multi-Policy Training Pipeline:**

1. `scripts/generate-intent-data.js` (`npm run intent:generate`) reads all **54 chunks** across the **5 official HR policy documents** in `data/vector-store.json`, combines curated 5-policy utterances with 5 batched `gemini-3.1-flash-lite` structured JSON calls, and saves a balanced **320-sample** dataset (`data/intent-dataset.json`: **80 samples each** across `POLICY_RAG`, `CHITCHAT`, `DB_LOOKUP`, and `OUT_OF_SCOPE`).
2. `lib/query-normalizer.js` (Step 0) expands **169** abbreviations/slang entries (`10` multi-word + `159` single-word, including `shcc`, `posh`, `comp off`, `fnf`/`f&f`, `ppe`, `epc`, `lop`, `md`, `hrd`) identically during training and runtime.
3. `lib/intent-features.js` extracts shared **Porter-stemmed unigram + bigram** features via direct `natural` submodule imports (`porter_stemmer.js`), keeping stopwords so short phrases like `"who are you"` and `"my leave balance"` keep their discriminative signal.
4. `scripts/train-intent.js` (`npm run intent:train`) trains `BayesClassifier` (direct `natural/lib/natural/classifiers/bayes_classifier.js` import so `SentimentAnalyzer`/`afinn-165` is never loaded on Vercel serverless) and serializes **2,063 learned features** to `data/intent-model.json`.
5. `lib/intent-classifier.js` restores `data/intent-model.json` once at server startup (with safe in-memory fallback) and applies confidence & runner-up margin guardrails (`>= 2.0x` for `CHITCHAT`, `confidence >= 0.55` AND `>= 1.75x` for `FAST_OUT_OF_SCOPE`, `< 1.05` ambiguous default to `POLICY_RAG`).

**How they work together in a single system — Sequential / Waterfall (What Your Bot Does Right Now):**

Your Naive Bayes model runs first (< 2 ms) right after Layer A Guardrails and Step 0 normalization inside `app/api/chat/route.js` (`[IntentRouter]`):

* **If it's `CHITCHAT`** (`>= 2.0x` margin): Naive Bayes handles it immediately on a fast-path and stops there—neither `gemini-embedding-001`, vector search, nor `gemini-3.1-flash-lite` runs (`$0.00`).
* **If it's `OUT_OF_SCOPE`** (`conf >= 0.55` & `margin >= 1.75x`): Deflected immediately via `FAST_OUT_OF_SCOPE` (`0` LLM calls, `0/29` false blocks on HR policies) and logged asynchronously via `after()` to Policy Gaps.
* **If it's `POLICY_RAG`** (or a mixed greeting + policy question): Hands off to 3-step category-filtered hybrid RAG (`54` chunks across 5 HR policy categories) + `gemini-3.1-flash-lite` (`temp: 0.1`), achieving **31/31 (100.0%)** live evaluation accuracy.
* **If it's `DB_LOOKUP`**: Classified accurately (`"chk my cl & sl bal"`) and currently falls through safely to RAG—ready to hook directly into live Supabase employee attendance/leave queries next.

An LLM can do classification, retrieval, and writing all by itself—but making an LLM act as a greeting detector is like hiring a senior architect to open the office front door. Using your tiny Naive Bayes model for instant routing and reserving Gemini for reasoning and writing gives you sub-50ms replies on simple turns, lower API costs (~`$0.00058` blended/message), and full LLM intelligence whenever real policy synthesis is needed.

---

**Metadata Filtering — Implemented (5 HR Policy Categories + Safe Fallback Guard)**
---

Implemented in `scripts/build-index.js` and `lib/rag-engine.js` with zero LLM overhead and zero RBAC chunk hiding:
* **5 Deterministic Policy Categories**: `general_hr` (10), `late_sitting` (7), `exit_policy` (6), `disciplinary_action` (10), and `posh_harassment` (21) — **54 chunks total** (`effective_date: "2026-12-01"`, dual entities Archemist & Sarvatva EPC).
* **Safe Fallback Guard**: Automatically re-scores all 54 chunks whenever category pre-filtering yields `< 2` matches or `topScore < 0.55`.

