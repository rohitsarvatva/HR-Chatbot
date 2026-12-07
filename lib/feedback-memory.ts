import { GoogleGenAI } from "@google/genai";
import { GEMINI_SAFETY_SETTINGS } from "@/lib/guardrails";
import { logMissedQuery } from "@/lib/missed-query-logger";
import {
  getSupabaseServerClient,
  hasSupabaseServerConfig,
  isUuid,
} from "@/lib/supabaseServer";

export type FeedbackSentiment = "positive" | "negative";

export interface UserMemoryRecord {
  user_id: string;
  preferences: string[];
  positive_count: number;
  negative_count: number;
  updated_at: string | null;
}

export interface FeedbackSignal {
  detected: boolean;
  sentiment: FeedbackSentiment | null;
  isStandalone: boolean;
  matchedPhrase: string | null;
  remainingQuery: string | null;
}

export interface DetectAndProcessFeedbackParams {
  userId?: string | null;
  currentMessage: string;
  previousUserQuery?: string | null;
  previousAssistantReply?: string | null;
  scheduleBackground?: (work: () => Promise<void>) => void;
  awaitNegativeRule?: boolean;
}

export interface DetectAndProcessFeedbackResult extends FeedbackSignal {
  extractedRule: string | null;
}

const MAX_PREFERENCES = 5;
const MAX_STANDALONE_WORDS = 11;
const MAX_COMBINED_WORDS = 24;

const EXTRACTION_MODELS = [
  process.env.GEMINI_CHAT_MODEL || "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
];

// Multi-word phrases first so longest matches take priority
const POSITIVE_PHRASES = [
  "thank you so much",
  "thanks a lot",
  "thank you",
  "makes sense",
  "very helpful",
  "super helpful",
  "really helpful",
  "great answer",
  "good answer",
  "that helps",
  "got it",
  "thanks",
  "helpful",
  "perfect",
  "awesome",
  "great",
  "good",
  "nice",
  "thx",
  "ty",
];

const NEGATIVE_PHRASES = [
  "that's not what i asked",
  "thats not what i asked",
  "not what i asked",
  "didn't answer my question",
  "didnt answer my question",
  "not like this",
  "bad answer",
  "not helpful",
  "try again",
  "too long",
  "too short",
  "too wordy",
  "confusing",
  "incorrect",
  "wrong",
  "nope",
  "no",
];

const STANDALONE_LEADIN_REGEX =
  /^(?:oh\s+|ok(?:ay)?\s+|alright\s+|well\s+|umm?\s+|hey\s+|rohit\s+)?(?:(?:that(?:'s|\s+is|\s+was)|this(?:\s+is|\s+was)|it(?:'s|\s+is|\s+was)|your\s+answer(?:\s+is|\s+was)|the\s+answer(?:\s+is|\s+was)|answer(?:\s+is|\s+was)|response(?:\s+is|\s+was))\s+)?(?:(?:so|very|really|super|way|a\s+bit|too\s+much|pretty|quite)\s+)?/i;

const STANDALONE_TRAILING_REGEX =
  /(?:\s+(?:rohit|bot|ai|assistant|man|bro|buddy|friend|please|pls|plz|again|answer|response|explanation|job|work|stuff|info|details?))*$/i;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function stripEdgePunctuation(text: string): string {
  return text
    .replace(/^[\s.,!?;:\-—–]+/, "")
    .replace(/[\s.,!?;:\-—–]+$/, "")
    .trim();
}

function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

/**
 * Deterministically detects positive or negative user feedback/reactions (< 12 words for standalone,
 * or leading feedback + new question such as "thanks, now what is the sick leave rule?").
 * Guarded against false positives on normal HR questions like "is there no leave during notice?".
 */
export function detectFeedbackSignal(currentMessage: string): FeedbackSignal {
  const empty: FeedbackSignal = {
    detected: false,
    sentiment: null,
    isStandalone: false,
    matchedPhrase: null,
    remainingQuery: null,
  };

  const trimmed = typeof currentMessage === "string" ? currentMessage.trim() : "";
  if (!trimmed) return empty;

  const words = countWords(trimmed);
  if (words === 0 || words > MAX_COMBINED_WORDS) {
    return empty;
  }

  const normalized = normalizeForMatch(trimmed);
  const noEdgePunct = stripEdgePunctuation(normalized);

  // 1. Standalone reaction check (strictly under 12 words, no question mark unless "try again?")
  if (words <= MAX_STANDALONE_WORDS) {
    const core = stripEdgePunctuation(
      noEdgePunct
        .replace(STANDALONE_LEADIN_REGEX, "")
        .replace(STANDALONE_TRAILING_REGEX, "")
    );

    const hasQuestionMark = trimmed.includes("?");

    if (!hasQuestionMark) {
      for (const phrase of NEGATIVE_PHRASES) {
        if (noEdgePunct === phrase || core === phrase) {
          return {
            detected: true,
            sentiment: "negative",
            isStandalone: true,
            matchedPhrase: phrase,
            remainingQuery: null,
          };
        }
      }

      for (const phrase of POSITIVE_PHRASES) {
        if (noEdgePunct === phrase || core === phrase) {
          return {
            detected: true,
            sentiment: "positive",
            isStandalone: true,
            matchedPhrase: phrase,
            remainingQuery: null,
          };
        }
      }
    } else if (/^(?:try\s+again|too\s+long|too\s+short)\??$/i.test(noEdgePunct)) {
      return {
        detected: true,
        sentiment: "negative",
        isStandalone: true,
        matchedPhrase: noEdgePunct,
        remainingQuery: null,
      };
    }
  }

  // 2. Combined feedback + new question check
  //    e.g., "thanks, now what is the sick leave rule?"
  //    e.g., "wrong, what is the probation notice period?"
  //    e.g., "too long, give me just the numbers"
  //    Requires a clear boundary (punctuation or explicit transition) so normal HR phrases
  //    like "no leave during notice period?" are never falsely flagged.
  const allLeadingCandidates: Array<{
    sentiment: FeedbackSentiment;
    phrase: string;
    strictPunctuationOnly: boolean;
  }> = [
    ...NEGATIVE_PHRASES.map((phrase) => ({
      sentiment: "negative" as const,
      phrase,
      strictPunctuationOnly: phrase === "no" || phrase === "nope",
    })),
    ...POSITIVE_PHRASES.map((phrase) => ({
      sentiment: "positive" as const,
      phrase,
      strictPunctuationOnly:
        phrase === "good" || phrase === "nice" || phrase === "great",
    })),
  ];

  for (const { sentiment, phrase, strictPunctuationOnly } of allLeadingCandidates) {
    const escaped = escapeRegex(phrase);
    const separatorPattern = strictPunctuationOnly
      ? `(?:[,!.;—–-]+\\s*(?:(?:now|also|and|but|actually|wait|then)\\s+)?)`
      : `(?:[,!.;—–-]+\\s*(?:(?:now|also|and|but|actually|wait|then)\\s+)?|\\s+(?:now|also|but|actually)\\s+)`;

    const regex = new RegExp(`^${escaped}${separatorPattern}(.+)$`, "i");
    const match = trimmed.match(regex);
    if (!match || !match[1]) continue;

    const remainder = match[1].trim();
    const remainderWords = countWords(remainder);
    if (remainderWords < 2) continue;

    // If the remainder is ALSO just a standalone feedback phrase (e.g., "great, very helpful!",
    // "no, too long", "thanks, got it!"), treat the entire message as standalone feedback.
    const remainderCore = stripEdgePunctuation(
      normalizeForMatch(remainder)
        .replace(STANDALONE_LEADIN_REGEX, "")
        .replace(STANDALONE_TRAILING_REGEX, "")
    );
    const remainderIsAlsoFeedback =
      !remainder.includes("?") &&
      (POSITIVE_PHRASES.includes(remainderCore) ||
        NEGATIVE_PHRASES.includes(remainderCore));

    if (remainderIsAlsoFeedback) {
      return {
        detected: true,
        sentiment,
        isStandalone: true,
        matchedPhrase: `${phrase}, ${remainderCore}`,
        remainingQuery: null,
      };
    }

    // Require that the entire combined message is reasonably concise or has a clear question/request
    if (words < 12 || remainder.includes("?") || remainderWords >= 3) {
      return {
        detected: true,
        sentiment,
        isStandalone: false,
        matchedPhrase: phrase,
        remainingQuery: remainder,
      };
    }
  }

  return empty;
}

function parseJsonSafe(rawText: string | undefined): Record<string, unknown> | null {
  if (!rawText) return null;
  try {
    const cleaned = rawText
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function getDeterministicFallbackRule(
  sentiment: FeedbackSentiment,
  feedbackMessage: string
): string {
  const lower = feedbackMessage.toLowerCase();

  if (sentiment === "negative") {
    if (lower.includes("too long") || lower.includes("wordy") || lower.includes("shorter")) {
      return "Keep answers concise and brief, leading with key rules in 2-3 short bullet points.";
    }
    if (lower.includes("too short") || lower.includes("more detail")) {
      return "Provide thorough explanations covering all relevant policy conditions and exceptions.";
    }
    if (lower.includes("confusing")) {
      return "Explain policy steps clearly in plain, simple bullet points with direct numbers first.";
    }
    if (lower.includes("not what i asked") || lower.includes("wrong") || lower.includes("incorrect")) {
      return "Answer the exact question asked first with direct facts before mentioning any secondary context.";
    }
    return "Avoid long paragraphs; present direct numbers, rules, and policy citations clearly upfront.";
  }

  if (lower.includes("bullet") || lower.includes("short") || lower.includes("concise")) {
    return "Prefers concise bullet-point answers with exact policy citations.";
  }
  return "Prefers clear, direct policy answers with exact figures and policy citations.";
}

function isConflictingRulePair(existingRule: string, newRule: string): boolean {
  const a = existingRule.toLowerCase();
  const b = newRule.toLowerCase();

  const aShort = /\b(concise|brief|short|shorter|avoid long|fewer words|2-3)\b/.test(a);
  const bShort = /\b(concise|brief|short|shorter|avoid long|fewer words|2-3)\b/.test(b);
  const aDetailed = /\b(detailed|thorough|comprehensive|elaborate|in-depth|full explanation)\b/.test(a);
  const bDetailed = /\b(detailed|thorough|comprehensive|elaborate|in-depth|full explanation)\b/.test(b);

  if ((aShort && bDetailed) || (aDetailed && bShort)) {
    return true;
  }

  const aBullets = /\b(bullet|bullets|bulleted|list)\b/.test(a);
  const bNoBullets = /\b(no bullet|paragraph|prose instead of bullet)\b/.test(b);
  const bBullets = /\b(bullet|bullets|bulleted|list)\b/.test(b);
  const aNoBullets = /\b(no bullet|paragraph|prose instead of bullet)\b/.test(a);

  if ((aBullets && bNoBullets) || (aNoBullets && bBullets)) {
    return true;
  }

  return false;
}

async function extractPreferenceRuleWithGemini({
  sentiment,
  feedbackMessage,
  previousUserQuery,
  previousAssistantReply,
  existingPreferences,
}: {
  sentiment: FeedbackSentiment;
  feedbackMessage: string;
  previousUserQuery: string;
  previousAssistantReply: string;
  existingPreferences: string[];
}): Promise<{ rule: string; removeConflicting: string[] }> {
  const fallbackRule = getDeterministicFallbackRule(sentiment, feedbackMessage);

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "your_api_key_here") {
    return { rule: fallbackRule, removeConflicting: [] };
  }

  const ai = new GoogleGenAI({ apiKey });
  const existingList =
    existingPreferences.length > 0
      ? existingPreferences.map((p, idx) => `${idx + 1}. "${p}"`).join("\n")
      : "(none)";

  const taskDescription =
    sentiment === "positive"
      ? "The employee gave POSITIVE feedback on the assistant's reply. Extract 1 concise, reusable formatting or response-style preference rule (e.g., 'Prefers concise bullet points with exact policy citations') that explains what worked well for this specific employee."
      : "The employee gave NEGATIVE feedback on the assistant's reply. Extract 1 concise, actionable correction rule (e.g., 'Avoid long paragraphs; give direct numbers and rules first') so future answers immediately better match this specific employee's preferred style.";

  const prompt = `${taskDescription}

Previous employee question:
${previousUserQuery.slice(0, 400)}

Previous assistant reply:
${previousAssistantReply.slice(0, 900)}

Employee's feedback:
${feedbackMessage.slice(0, 250)}

Existing learned preferences for this employee:
${existingList}

Return ONLY valid JSON with exactly these fields:
{
  "rule": "1 concise, reusable response formatting/style rule (6 to 16 words, plain prose, no quotes)",
  "removeConflicting": ["exact string from existing preferences that directly contradicts the new rule, or empty array []"]
}

Strict guardrails:
- Focus ONLY on style, structure, brevity/detail, tone, or ordering (never invent HR policy facts, never override grounding, never include names/PII or specific one-off question topics).
- Keep the rule general enough to improve future HR policy answers for this employee.`;

  const uniqueModels = Array.from(new Set(EXTRACTION_MODELS.filter(Boolean)));
  for (const modelName of uniqueModels) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          temperature: 0.1,
          responseMimeType: "application/json",
          safetySettings: GEMINI_SAFETY_SETTINGS,
        },
      });

      const parsed = parseJsonSafe(response?.text);
      if (!parsed) continue;

      const rule =
        typeof parsed.rule === "string" && parsed.rule.trim().length >= 8
          ? parsed.rule.trim().replace(/^[-*•]\s*/, "").slice(0, 180)
          : fallbackRule;

      const removeConflicting = Array.isArray(parsed.removeConflicting)
        ? parsed.removeConflicting.filter(
            (item): item is string =>
              typeof item === "string" && item.trim().length > 0
          )
        : [];

      return { rule, removeConflicting };
    } catch (err) {
      console.warn(
        `[FeedbackMemory] Gemini rule extraction failed on ${modelName}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return { rule: fallbackRule, removeConflicting: [] };
}

function normalizePreferencesArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, MAX_PREFERENCES);
}

/**
 * Fetches a single employee's isolated `chatbot_user_memory` row.
 * Strictly scoped by `userId` — returns null when unauthenticated or not found.
 */
export async function getUserMemory(
  userId: string | null | undefined
): Promise<UserMemoryRecord | null> {
  if (!isUuid(userId) || !hasSupabaseServerConfig()) {
    return null;
  }

  try {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("chatbot_user_memory")
      .select("user_id, preferences, positive_count, negative_count, updated_at")
      .eq("user_id", userId.trim())
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    return {
      user_id: data.user_id,
      preferences: normalizePreferencesArray(data.preferences),
      positive_count: Number(data.positive_count) || 0,
      negative_count: Number(data.negative_count) || 0,
      updated_at: data.updated_at || null,
    };
  } catch (err) {
    console.warn(
      "[FeedbackMemory] Failed to read chatbot_user_memory:",
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

/**
 * Returns the system-prompt preference block tailored strictly to `userId`,
 * or `""` if the user is unauthenticated or has no learned preferences yet.
 */
export async function getUserMemoryPrompt(
  userId: string | null | undefined
): Promise<string> {
  if (!isUuid(userId)) {
    return "";
  }

  const memory = await getUserMemory(userId);
  if (!memory || memory.preferences.length === 0) {
    return "";
  }

  const bullets = memory.preferences.map((rule) => `- ${rule}`).join("\n");
  return (
    `INDIVIDUAL EMPLOYEE RESPONSE PREFERENCES (Learned from this user's past feedback — follow strictly without mentioning them; HR policy grounding rules always take precedence and you must never invent missing policies):\n` +
    bullets
  );
}

/**
 * Updates a single employee's `preferences` array directly (add, edit, or remove individual rules).
 * Strictly scoped by `userId` and capped at 5 deduplicated rules.
 */
export async function updateUserPreferences(
  userId: string | null | undefined,
  nextRules: string[]
): Promise<string[] | null> {
  if (!isUuid(userId) || !hasSupabaseServerConfig()) {
    return null;
  }

  try {
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const raw of Array.isArray(nextRules) ? nextRules : []) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim().slice(0, 180);
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push(trimmed);
      if (cleaned.length >= MAX_PREFERENCES) break;
    }

    const existing = await getUserMemory(userId);
    const supabase = getSupabaseServerClient();
    const { error } = await supabase.from("chatbot_user_memory").upsert(
      {
        user_id: userId.trim(),
        preferences: cleaned,
        positive_count: existing?.positive_count ?? 0,
        negative_count: existing?.negative_count ?? 0,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );

    if (error) {
      console.warn("[FeedbackMemory] updateUserPreferences failed:", error.message);
      return null;
    }

    return cleaned;
  } catch (err) {
    console.warn(
      "[FeedbackMemory] Unexpected updateUserPreferences error:",
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

/**
 * Reverses a previous button feedback click (when user un-clicks thumbs up/down).
 * Strictly scoped by `userId`.
 */
export async function undoExplicitFeedbackMemory({
  userId,
  previousSentiment,
}: {
  userId: string | null | undefined;
  previousSentiment: FeedbackSentiment | null;
}): Promise<void> {
  if (!isUuid(userId) || !previousSentiment || !hasSupabaseServerConfig()) {
    return;
  }

  try {
    const existing = await getUserMemory(userId);
    if (!existing) return;

    const nextPositive =
      previousSentiment === "positive"
        ? Math.max(0, existing.positive_count - 1)
        : existing.positive_count;
    const nextNegative =
      previousSentiment === "negative"
        ? Math.max(0, existing.negative_count - 1)
        : existing.negative_count;

    const supabase = getSupabaseServerClient();
    await supabase
      .from("chatbot_user_memory")
      .update({
        positive_count: nextPositive,
        negative_count: nextNegative,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId.trim());
  } catch (err) {
    console.warn(
      "[FeedbackMemory] Undo feedback error:",
      err instanceof Error ? err.message : err
    );
  }
}

/**
 * Resets a single employee's learned preferences and counts in `chatbot_user_memory`.
 * Strictly scoped by `userId`.
 */
export async function resetUserMemory(
  userId: string | null | undefined
): Promise<boolean> {
  if (!isUuid(userId) || !hasSupabaseServerConfig()) {
    return false;
  }

  try {
    const supabase = getSupabaseServerClient();
    const { error } = await supabase
      .from("chatbot_user_memory")
      .upsert(
        {
          user_id: userId.trim(),
          preferences: [],
          positive_count: 0,
          negative_count: 0,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );

    if (error) {
      console.warn("[FeedbackMemory] Reset failed:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(
      "[FeedbackMemory] Unexpected reset error:",
      err instanceof Error ? err.message : err
    );
    return false;
  }
}

function mergePreferences({
  existingPreferences,
  newRule,
  removeConflicting,
  sentiment,
}: {
  existingPreferences: string[];
  newRule: string;
  removeConflicting: string[];
  sentiment: FeedbackSentiment;
}): string[] {
  const removeLower = new Set(removeConflicting.map((r) => r.trim().toLowerCase()));
  const newLower = newRule.trim().toLowerCase();

  const filtered = existingPreferences.filter((existing) => {
    const lower = existing.trim().toLowerCase();
    if (!lower || lower === newLower) return false;
    if (removeLower.has(lower)) return false;
    if (sentiment === "negative" && isConflictingRulePair(existing, newRule)) {
      return false;
    }
    return true;
  });

  // Prepend newest rule (most recent / highest-priority correction first) and cap at 5
  return [newRule.trim(), ...filtered].slice(0, MAX_PREFERENCES);
}

async function upsertFeedbackRule({
  userId,
  sentiment,
  previousSentiment = null,
  feedbackMessage,
  previousUserQuery,
  previousAssistantReply,
}: {
  userId: string;
  sentiment: FeedbackSentiment;
  previousSentiment?: FeedbackSentiment | null;
  feedbackMessage: string;
  previousUserQuery: string;
  previousAssistantReply: string;
}): Promise<string | null> {
  if (!isUuid(userId) || !hasSupabaseServerConfig()) {
    return null;
  }

  try {
    const existing = await getUserMemory(userId);
    const existingPrefs = existing?.preferences || [];

    const { rule, removeConflicting } = await extractPreferenceRuleWithGemini({
      sentiment,
      feedbackMessage,
      previousUserQuery,
      previousAssistantReply,
      existingPreferences: existingPrefs,
    });

    const nextPreferences = mergePreferences({
      existingPreferences: existingPrefs,
      newRule: rule,
      removeConflicting,
      sentiment,
    });

    const basePositive =
      previousSentiment === "positive"
        ? Math.max(0, (existing?.positive_count ?? 0) - 1)
        : (existing?.positive_count ?? 0);
    const baseNegative =
      previousSentiment === "negative"
        ? Math.max(0, (existing?.negative_count ?? 0) - 1)
        : (existing?.negative_count ?? 0);

    const nextPositive = basePositive + (sentiment === "positive" ? 1 : 0);
    const nextNegative = baseNegative + (sentiment === "negative" ? 1 : 0);

    const supabase = getSupabaseServerClient();
    const { error } = await supabase.from("chatbot_user_memory").upsert(
      {
        user_id: userId.trim(),
        preferences: nextPreferences,
        positive_count: nextPositive,
        negative_count: nextNegative,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );

    if (error) {
      console.warn(
        `[FeedbackMemory] Upsert failed for user ${userId}:`,
        error.message
      );
      return rule;
    }

    return rule;
  } catch (err) {
    console.warn(
      "[FeedbackMemory] Unexpected upsert error:",
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

/**
 * Processes explicit button clicks (Thumbs Up / Thumbs Down) from `/api/chat/feedback`
 * strictly for the authenticated `userId`. Safe to run inside `after()` or `void`.
 */
export async function processExplicitFeedbackMemory({
  userId,
  sentiment,
  previousSentiment = null,
  previousUserQuery,
  previousAssistantReply = "",
  feedbackNote,
}: {
  userId: string | null | undefined;
  sentiment: FeedbackSentiment;
  previousSentiment?: FeedbackSentiment | null;
  previousUserQuery: string;
  previousAssistantReply?: string | null;
  feedbackNote?: string;
}): Promise<string | null> {
  if (!isUuid(userId)) {
    return null;
  }

  const note =
    feedbackNote ||
    (sentiment === "positive"
      ? "Employee clicked Thumbs Up on this answer."
      : "Employee clicked Thumbs Down on this answer.");

  return upsertFeedbackRule({
    userId,
    sentiment,
    previousSentiment,
    feedbackMessage: note,
    previousUserQuery: previousUserQuery.trim(),
    previousAssistantReply: String(previousAssistantReply || "").trim(),
  });
}

/**
 * Detects natural-language positive/negative feedback on the previous assistant reply
 * and updates ONLY `userId`'s `chatbot_user_memory` (and logs `THUMBS_DOWN` to
 * `chatbot_missed_queries` on negative feedback so HR/IT K-Means clusters stay updated).
 */
export async function detectAndProcessFeedback({
  userId,
  currentMessage,
  previousUserQuery,
  previousAssistantReply,
  scheduleBackground,
  awaitNegativeRule = false,
}: DetectAndProcessFeedbackParams): Promise<DetectAndProcessFeedbackResult> {
  const prevQuery = typeof previousUserQuery === "string" ? previousUserQuery.trim() : "";
  const prevReply =
    typeof previousAssistantReply === "string" ? previousAssistantReply.trim() : "";

  if (!prevQuery || !prevReply) {
    return {
      detected: false,
      sentiment: null,
      isStandalone: false,
      matchedPhrase: null,
      remainingQuery: null,
      extractedRule: null,
    };
  }

  const signal = detectFeedbackSignal(currentMessage);
  if (!signal.detected || !signal.sentiment) {
    return { ...signal, extractedRule: null };
  }

  const runAsync = (work: () => Promise<void>) => {
    if (typeof scheduleBackground === "function") {
      scheduleBackground(work);
    } else {
      void work();
    }
  };

  if (signal.sentiment === "positive") {
    if (isUuid(userId)) {
      runAsync(async () => {
        await upsertFeedbackRule({
          userId,
          sentiment: "positive",
          feedbackMessage: currentMessage.trim(),
          previousUserQuery: prevQuery,
          previousAssistantReply: prevReply,
        });
      });
    }
    return { ...signal, extractedRule: null };
  }

  // Negative feedback: always log to company-wide chatbot_missed_queries asynchronously
  if (prevQuery.length > 2) {
    runAsync(async () => {
      await logMissedQuery({
        queryText: prevQuery,
        rewrittenQuery: prevQuery,
        missReason: "THUMBS_DOWN",
        detectedIntent: "POLICY_RAG",
        topScore: 0,
        embedding: null,
      });
    });
  }

  // Standalone negative feedback can await the extracted correction rule so we can
  // immediately regenerate `previousUserQuery` with the new style constraint.
  if (awaitNegativeRule) {
    let extractedRule: string | null = null;
    if (isUuid(userId)) {
      extractedRule = await upsertFeedbackRule({
        userId,
        sentiment: "negative",
        feedbackMessage: currentMessage.trim(),
        previousUserQuery: prevQuery,
        previousAssistantReply: prevReply,
      });
    } else {
      const extracted = await extractPreferenceRuleWithGemini({
        sentiment: "negative",
        feedbackMessage: currentMessage.trim(),
        previousUserQuery: prevQuery,
        previousAssistantReply: prevReply,
        existingPreferences: [],
      });
      extractedRule = extracted.rule;
    }

    return {
      ...signal,
      extractedRule,
    };
  }

  // Combined negative feedback + new question -> 0ms async background memory update
  if (isUuid(userId)) {
    runAsync(async () => {
      await upsertFeedbackRule({
        userId,
        sentiment: "negative",
        feedbackMessage: currentMessage.trim(),
        previousUserQuery: prevQuery,
        previousAssistantReply: prevReply,
      });
    });
  }

  return { ...signal, extractedRule: null };
}
