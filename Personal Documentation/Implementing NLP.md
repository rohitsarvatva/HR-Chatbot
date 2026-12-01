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





##### **Implemented Naive Bayes Classification Algorithm (Part 3)**

**4-Class PDF-Driven Training Pipeline:**

1. `scripts/generate-intent-data.js` (`npm run intent:generate`) reads all 18 chunks from `data/vector-store.json`, asks `gemini-3.1-flash-lite` to generate 3 realistic employee questions per chunk (short, natural, and specific rule), and saves a balanced 144-sample dataset (`data/intent-dataset.json`: 36 samples each across `POLICY\_RAG`, `CHITCHAT`, `DB\_LOOKUP`, and `OUT\_OF\_SCOPE`).
2. `lib/intent-features.js` extracts shared **Porter-stemmed unigram + bigram** features (keeping stopwords so short phrases like `"who are you"` and `"my leave balance"` keep their discriminative signal).
3. `scripts/train-intent.js` (`npm run intent:train`) trains `natural.BayesClassifier` on those features and serializes the model to `data/intent-model.json`.
4. `lib/intent-classifier.js` restores `data/intent-model.json` once at server startup (`natural.BayesClassifier.restore(...)`, with safe in-memory fallback) and applies runner-up margin guardrails (`>= 2.0x` for `CHITCHAT`, `>= 1.5x` for `OUT\_OF\_SCOPE`, `< 1.05` ambiguous default to `POLICY\_RAG`).

**How they work together in a single system — Sequential / Waterfall (What Your Bot Does Right Now):**

Your Naive Bayes model runs first (< 1 ms) as a bouncer at the door inside `app/api/chat/route.js` (`\[IntentRouter]`):

* **If it's `CHITCHAT`** (with `>= 2.0x` margin): Naive Bayes handles it immediately on a fast-path and stops there—neither `gemini-embedding-001`, vector search, nor `gemini-3.1-flash-lite` runs.
* **If it's `POLICY\_RAG`** (or a mixed greeting + policy question like `"hi, what does the studio policy say about leaves?"`): Naive Bayes hands the baton over to `gemini-embedding-001` + hybrid retrieval + `gemini-3.1-flash-lite`, so both models collaborate—Naive Bayes classifies the intent, and Gemini generates the grounded answer.
* **If it's `DB\_LOOKUP`**: Currently passes through to RAG while logging `\[IntentRouter] intent=DB\_LOOKUP`—ready to hook directly into Supabase employee attendance/leave queries next.
* **If it's `OUT\_OF\_SCOPE`**: Classified and logged with a `>= 1.5x` margin; currently passes through to hybrid search where the `0.55` threshold blocks irrelevant chunks and returns the natural fallback without invoking Gemini answer generation.

An LLM can do classification, retrieval, and writing all by itself—but making an LLM act as a greeting detector is like hiring a senior architect to open the office front door. Using your tiny Naive Bayes model for instant routing and reserving Gemini for reasoning and writing gives you sub-50ms replies on simple turns, lower API costs, and full LLM intelligence whenever real policy synthesis is needed.


	


**Metadata Filtering — High Priority** (Implement This)
---

**Why it is important**: Pure vector similarity struggles when two policy sections use identical wording for different contexts (e.g., Intern vs. Full-Time leave rules, 2025 vs. 2026 policy updates, or HR vs. Finance rules). Metadata filtering acts as a strict gatekeeper before scoring chunks.



###### **How it helps your system specifically:**

* **Zero-Cost Precision Boost**: Right now, searchPolicyChunks scans all chunks in vector-store.json. If you tag each chunk during indexing (build-index.js) with fields like category (leave, payroll, conduct), role (intern, full-time, all), and effective\_year (2026), your Naive Bayes intent router or keyword detector can filter out irrelevant chunks before cosine similarity runs.
* **Role-Based Access Control (RBAC)**: When you connect employee profiles from Supabase (emp\_id), you can automatically pass role or department as a hard filter so an intern doesn't accidentally get managerial reimbursement rules.
* **Speed \& Latency:** Filtering a JSON array or Supabase pgvector table by metadata shrinks the candidate pool first, making retrieval faster without extra LLM API calls.
* **Verdict:** Low effort, zero runtime token cost, immediate accuracy gain. Add metadata tags to scripts/build-index.js first.



###### **Core Requirements**

Metadata Schema (Standardized Tags per Chunk): Every chunk inside vector-store.json needs a metadata object attached during indexing so rag-engine.js can filter deterministically without calling an LLM:

category (String): Policy domain extracted from headings/keywords (e.g., "leave", "attendance", "payroll", "conduct", "it\_security", "benefits", "general").

audience (Array of Strings): Who the rule applies to (e.g., \["all"], \["intern"], \["full-time"], \["manager"]). Defaulting to \["all"] ensures shared policies are never hidden.

sectionTitle (String): The exact heading/section from archemist-studio-os-policy.pdf (also doubles as clean citation metadata later).

effectiveYear (Number): Policy version year (e.g., 2026).



**Two Filter Sources at Query Time:**

1. **User-Level Context (Hard Filter via Supabase)**: When an employee logs in or passes their emp\_id, fetch their employment\_type (intern vs. full-time vs. manager). This strictly blocks chunks meant only for other roles.
2. **Query-Level Intent/Topic (Soft/Smart Filter via Local NLP)**: Infer category from the user's message using fast keyword/stemming rules (or your existing local classifier) only when confidence is high.



Safe Fallback Mechanism (Zero-Result Guard):

If a metadata filter narrows down the chunks too aggressively (e.g., filteredChunks.length < 2 or top similarity score drops below 0.35), automatically fall back to searching all role-permitted chunks so the bot never gives a false "Policy not found" reply due to an over-strict tag.

