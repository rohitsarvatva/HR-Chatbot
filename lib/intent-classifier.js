import fs from "fs";
import path from "path";
import BayesClassifier from "natural/lib/natural/classifiers/bayes_classifier.js";
import { extractIntentFeatures } from "./intent-features.js";

const MODEL_PATH = path.join(process.cwd(), "data", "intent-model.json");
export const CHITCHAT_MARGIN_THRESHOLD = 2.0;
export const OUT_OF_SCOPE_MARGIN_THRESHOLD = 1.75;
export const OUT_OF_SCOPE_CONFIDENCE_THRESHOLD = 0.55;
const AMBIGUOUS_MARGIN_THRESHOLD = 1.05;

/**
 * Fallback balanced training corpus used only if data/intent-model.json
 * has not been generated yet.
 */
const FALLBACK_TRAINING_DATA = {
  CHITCHAT: [
    "hi",
    "hie",
    "hello",
    "hey",
    "hey there",
    "good morning",
    "good afternoon",
    "good evening",
    "thanks",
    "thank you so much",
    "bye",
    "goodbye",
    "see you later",
    "who are you",
    "what can you do",
    "help me",
    "how are you",
    "nice to meet you",
  ],
  DB_LOOKUP: [
    "how many leaves do i have left",
    "check my leave balance",
    "show my attendance",
    "my duty calendar",
    "remaining paid leaves",
    "late marks this month",
    "my attendance record",
    "how many sick leaves are left for me",
    "check my pending requests",
    "my attendance summary",
    "show my absence history",
    "how many casual leaves remaining",
    "am i marked late today",
    "my monthly attendance report",
    "check my remaining earned days",
    "my login time today",
    "my approved time off this year",
    "when was my last check in",
  ],
  POLICY_RAG: [
    "what is the casual and sick leave policy 24 leaves",
    "monsoon vs non monsoon late marks and 4th late mark half day",
    "official working hours 9 30 am to 6 30 pm and 1st 3rd saturday offs",
    "10 public holidays carry forward 10 days and sandwich leave 3 week notice",
    "salary credit date 7th of month and expense reimbursement within 30 days",
    "expense claim above 10000 rupees md approval",
    "dress code business casuals sales formals saturday casuals and site ppe",
    "late sitting past 9 pm dinner allowance 200 and travel allowance 300 or per km",
    "standing approval 6 occurrences per month and safe transport home",
    "comp off rules 4 extra hours half day and 8 extra hours full day",
    "exit notice period 3 months confirmed 15 days probation",
    "no leave during notice period loss of pay and absconding more than 3 days",
    "12 month non solicitation asset return relieving letter and fnf settlement",
    "phishing disciplinary actions yellow card orange card 1000 fine red card suspension",
    "disciplinary procedure timeline manager hrd and written warnings",
    "posh shcc members vrushali kulkarni gauri potekar supriya sawant sarang alandkar",
    "3 month posh complaint filing window 90 day inquiry and appellant committee jayesh kulkarni",
    "travel policy and it security policy hr guidelines",
  ],
  COMPANY_INFO: [
    "tell me about archemist company overview",
    "what does archemist do and when was it founded",
    "who is the founder and managing director of archemist",
    "what services does archemist offer",
    "architecture structural engineering peb and turnkey epc services",
    "which industrial sectors does archemist serve",
    "what industries do you build facilities for",
    "show me archemist clients and completed projects",
    "who are your major client organisations",
    "what is archemist delivery discipline",
    "how many projects has archemist delivered",
    "are there open roles or careers at archemist",
    "how can i apply for a job at archemist",
    "careers and hiring opportunities at archemist",
    "where is the archemist office located",
    "what is archemist headquarters address in navi mumbai",
    "how can i contact archemist for a project inquiry",
    "what are archemist office schedule and business hours",
    "cbd belapur hilton centre office directions and connectivity",
    "what is archemist website link for contact and consultation",
  ],
  OUT_OF_SCOPE: [
    "what is the weather in mumbai today",
    "who won the cricket match yesterday",
    "tell me a funny joke",
    "write a python script to sort a list",
    "what is the current bitcoin price",
    "recommend a good movie to watch tonight",
    "how do i make pasta carbonara",
    "translate bonjour into spanish",
    "who is the prime minister of india",
    "give me stock market tips for tomorrow",
    "book a flight ticket to delhi",
    "what is the capital of australia",
    "solve this quadratic equation for me",
    "write a short poem about rain",
    "best restaurants near bandra west",
    "explain quantum computing in simple terms",
    "convert 100 usd to indian rupees",
    "order pizza online for dinner",
  ],
};

let cachedClassifier = null;
let loadedFromDisk = false;

/**
 * Trains a fallback in-memory Naive Bayes classifier if data/intent-model.json
 * is absent or unreadable.
 */
function buildFallbackClassifier() {
  const classifier = new BayesClassifier();
  for (const [label, utterances] of Object.entries(FALLBACK_TRAINING_DATA)) {
    for (const utterance of utterances) {
      const features = extractIntentFeatures(utterance);
      if (features.length > 0) {
        classifier.addDocument(features, label);
      }
    }
  }
  classifier.train();
  return classifier;
}

/**
 * Loads the pre-trained serialized model from data/intent-model.json once at
 * server startup using natural.BayesClassifier.restore(...), falling back safely
 * to in-memory training if the file does not exist yet.
 */
function getClassifier() {
  if (cachedClassifier) {
    return cachedClassifier;
  }

  if (fs.existsSync(MODEL_PATH)) {
    try {
      const raw = fs.readFileSync(MODEL_PATH, "utf-8");
      const parsed = JSON.parse(raw);
      cachedClassifier = BayesClassifier.restore(parsed);
      loadedFromDisk = true;
      return cachedClassifier;
    } catch (error) {
      console.error(
        "[IntentClassifier] Failed to restore data/intent-model.json; using in-memory fallback:",
        error,
      );
    }
  }

  cachedClassifier = buildFallbackClassifier();
  loadedFromDisk = false;
  return cachedClassifier;
}

// Load or train once on module initialization so request latency stays sub-millisecond.
getClassifier();

export function isIntentModelLoadedFromDisk() {
  return loadedFromDisk;
}

/**
 * Converts raw Naive Bayes classification scores (positive likelihoods or negative
 * log-likelihoods) into normalized positive probabilities summing to 1.
 *
 * @param {Array<{ label: string, value: number }>} classifications
 * @returns {Array<{ label: string, prob: number, rawValue: number }>}
 */
function normalizeClassScores(classifications) {
  const numericItems = classifications.map((item) => ({
    label: item?.label || "POLICY_RAG",
    rawValue:
      typeof item?.value === "number" && Number.isFinite(item.value)
        ? item.value
        : 0,
  }));

  const hasNegativeLogLikes = numericItems.some((item) => item.rawValue < 0);

  if (hasNegativeLogLikes) {
    const maxLog = Math.max(...numericItems.map((item) => item.rawValue));
    const exps = numericItems.map((item) => Math.exp(item.rawValue - maxLog));
    const expSum = exps.reduce((sum, val) => sum + val, 0);
    return numericItems.map((item, idx) => ({
      label: item.label,
      prob: expSum > 0 ? exps[idx] / expSum : 0,
      rawValue: item.rawValue,
    }));
  }

  const total = numericItems.reduce((sum, item) => sum + item.rawValue, 0);
  return numericItems.map((item) => ({
    label: item.label,
    prob: total > 0 ? item.rawValue / total : 0,
    rawValue: item.rawValue,
  }));
}

/**
 * Classifies a user message into CHITCHAT, DB_LOOKUP, POLICY_RAG, COMPANY_INFO, or OUT_OF_SCOPE
 * using the restored Naive Bayes model (unigram + bigram stemmed features) with
 * confidence & margin guardrails.
 *
 * - Exposes `intent`, `confidence`, `runnerUpIntent`, `confidenceMargin`, and `allScores`.
 * - Only returns CHITCHAT when CHITCHAT is the top class AND beats the
 *   runner-up by at least 2.0x, ensuring mixed queries like
 *   "hi, what does the studio policy say about leaves?" route safely to POLICY_RAG.
 * - Preserves OUT_OF_SCOPE with its exact `confidenceMargin` so callers (e.g. /api/chat)
 *   can enforce `confidenceMargin >= OUT_OF_SCOPE_MARGIN_THRESHOLD` (1.75x) for fast-path deflection
 *   while letting borderline queries fall through safely to POLICY_RAG.
 * - Defaults safely to POLICY_RAG on empty, unseen, or ambiguous inputs.
 *
 * @param {string} message
 * @returns {{
 *   intent: "CHITCHAT" | "DB_LOOKUP" | "POLICY_RAG" | "COMPANY_INFO" | "OUT_OF_SCOPE",
 *   confidence: number,
 *   runnerUpIntent: string | null,
 *   confidenceMargin: number,
 *   allScores: Record<string, number>
 * }}
 */
export function classifyIntent(message) {
  const emptyResult = {
    intent: "POLICY_RAG",
    confidence: 0,
    runnerUpIntent: null,
    confidenceMargin: 1,
    allScores: {},
  };

  const features = extractIntentFeatures(message);
  if (features.length === 0) {
    return emptyResult;
  }

  const classifier = getClassifier();
  const classifications = classifier.getClassifications(features);

  if (!Array.isArray(classifications) || classifications.length === 0) {
    return emptyResult;
  }

  const normalized = normalizeClassScores(classifications).sort(
    (a, b) => b.prob - a.prob,
  );

  const top = normalized[0];
  const second = normalized[1];
  const topScore = top?.prob ?? 0;
  const runnerUpScore = second?.prob ?? 0;
  const runnerUpIntent = second?.label ?? null;
  const confidenceMargin =
    runnerUpScore > 0
      ? topScore / runnerUpScore
      : topScore > 0
        ? Infinity
        : 1;

  const allScores = Object.fromEntries(
    normalized.map((item) => [item.label, Number(item.prob.toFixed(6))]),
  );

  if (top.label === "CHITCHAT") {
    const resolvedIntent =
      topScore > 0 && confidenceMargin >= CHITCHAT_MARGIN_THRESHOLD
        ? "CHITCHAT"
        : "POLICY_RAG";
    return {
      intent: resolvedIntent,
      confidence: topScore,
      runnerUpIntent,
      confidenceMargin,
      allScores,
    };
  }

  if (top.label === "OUT_OF_SCOPE") {
    return {
      intent: "OUT_OF_SCOPE",
      confidence: topScore,
      runnerUpIntent,
      confidenceMargin,
      allScores,
    };
  }

  if (confidenceMargin < AMBIGUOUS_MARGIN_THRESHOLD) {
    return {
      intent: "POLICY_RAG",
      confidence: topScore,
      runnerUpIntent,
      confidenceMargin,
      allScores,
    };
  }

  return {
    intent: top.label || "POLICY_RAG",
    confidence: topScore,
    runnerUpIntent,
    confidenceMargin,
    allScores,
  };
}
