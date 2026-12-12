import { after, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import {
  normalizeUserQuery,
  searchPolicyChunksWithMeta,
} from "@/lib/rag-engine";
import {
  classifyIntent,
  OUT_OF_SCOPE_CONFIDENCE_THRESHOLD,
  OUT_OF_SCOPE_MARGIN_THRESHOLD,
} from "@/lib/intent-classifier";
import {
  detectAccidentalKeypress,
  GEMINI_SAFETY_SETTINGS,
  inspectUserInput,
  sanitizeAssistantOutput,
} from "@/lib/guardrails";
import {
  formatEmployeeProfileContext,
  getSupabaseServerClient,
  resolveAuthenticatedUser,
} from "@/lib/supabaseServer";
import {
  BASE_SYSTEM_INSTRUCTION,
  COMPANY_INFO_SYSTEM_INSTRUCTION,
  formatRetrievedPolicyContext,
  formatRetrievedWebsiteContext,
} from "@/lib/system-prompt";
import { logMissedQuery } from "@/lib/missed-query-logger";
import {
  detectAndProcessFeedback,
  detectFeedbackSignal,
  getUserMemoryPrompt,
} from "@/lib/feedback-memory";

const LOW_SCORE_LOG_THRESHOLD = 0.35;

const POSITIVE_FEEDBACK_ACKNOWLEDGEMENTS = [
  "Glad that helped! Let me know if you have any other HR policy questions.",
  "Happy to help! Feel free to ask anytime you need another policy detail.",
  "You're welcome! Reach out whenever you have another HR question.",
];

function getPositiveFeedbackAck() {
  return POSITIVE_FEEDBACK_ACKNOWLEDGEMENTS[
    Math.floor(Math.random() * POSITIVE_FEEDBACK_ACKNOWLEDGEMENTS.length)
  ];
}

function scheduleBackgroundTask(work) {
  try {
    after(async () => {
      await work();
    });
  } catch {
    void work();
  }
}

async function resolveLastExchange({
  history,
  supabase,
  ownedSessionId,
  authenticatedUserId,
}) {
  // Prefer prior turns from request history (excluding the latest user message if appended at the end)
  const prior =
    history.length > 0 && history[history.length - 1]?.role === "user"
      ? history.slice(0, -1)
      : history;

  for (let i = prior.length - 1; i >= 1; i -= 1) {
    const msg = prior[i];
    if (msg?.role !== "assistant" || !msg.content) continue;
    // Skip initial welcome greeting
    if (
      msg.id?.startsWith("welcome-") ||
      msg.content === SHORT_GREETING_REPLY
    ) {
      continue;
    }
    for (let j = i - 1; j >= 0; j -= 1) {
      if (prior[j]?.role === "user" && prior[j]?.content) {
        return {
          previousUserQuery: prior[j].content,
          previousAssistantReply: msg.content,
        };
      }
    }
  }

  // Fallback to Supabase chatbot_messages strictly scoped to this employee's owned session
  if (supabase && ownedSessionId && authenticatedUserId) {
    try {
      const { data, error } = await supabase
        .from("chatbot_messages")
        .select("role, content")
        .eq("session_id", ownedSessionId)
        .eq("user_id", authenticatedUserId)
        .order("created_at", { ascending: false })
        .limit(6);

      if (!error && Array.isArray(data) && data.length >= 2) {
        const chronological = [...data].reverse();
        for (let i = chronological.length - 1; i >= 1; i -= 1) {
          const msg = chronological[i];
          if (msg?.role !== "assistant" || !msg.content) continue;
          for (let j = i - 1; j >= 0; j -= 1) {
            if (chronological[j]?.role === "user" && chronological[j]?.content) {
              return {
                previousUserQuery: chronological[j].content,
                previousAssistantReply: msg.content,
              };
            }
          }
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  return { previousUserQuery: null, previousAssistantReply: null };
}

const MISSING_POLICY_FALLBACK_PHRASES = [
  "do not contain information",
  "does not contain information",
  "not mentioned in the uploaded",
  "no information regarding",
  "please check with hr for clarification",
  "please check with hr for further clarification",
  "do not have that detail in the uploaded",
  "don't have that detail in the uploaded",
  "do not have that specific detail in the",
  "don't have that specific detail in the",
  "do not have information regarding",
  "don't have information regarding",
  "not been uploaded to this assistant",
  "not covered in the uploaded",
  "not available in the uploaded",
];

function isMissingPolicyReply(replyText) {
  if (typeof replyText !== "string" || !replyText.trim()) return false;
  const normalized = replyText.toLowerCase();
  return MISSING_POLICY_FALLBACK_PHRASES.some((phrase) =>
    normalized.includes(phrase),
  );
}

function scheduleMissedQueryLog(payload) {
  try {
    after(async () => {
      await logMissedQuery(payload);
    });
  } catch {
    void logMissedQuery(payload);
  }
}

const NO_MATCH_FALLBACK =
  "I don't have that specific detail in the 5 uploaded HR policy documents. Please check with HR (hr.gauri.sarvatva@gmail.com) for further clarification.";

const COMPANY_INFO_NO_MATCH_FALLBACK =
  "I don't have that specific company detail on hand from the website. You can explore more or reach our team directly at https://archemist.co.in/#contact.";

const SHORT_GREETING_REPLY = "Hello again! How can I help?";

const DEFAULT_CHITCHAT_REPLY =
  "Hello! I'm Rohit, your HR Policy Assistant for Archemist Business Consultancy Pvt. Ltd. and Sarvatva EPC & Turnkey Delivery. Ask me about working hours, leave rules, late sitting & Comp-Off, exit procedures, disciplinary policies, or POSH guidelines.";

const OUT_OF_SCOPE_DEFLECTIONS = [
  "I'm the internal HR Policy Assistant for Archemist Business Consultancy Pvt. Ltd. and Sarvatva EPC & Turnkey Delivery, so I can only help with company HR policies, leave rules, late sitting & Comp-Off, exit procedures, disciplinary rules, and POSH guidelines.",
  "That falls outside what I'm trained for! Ask me anything about working hours, monsoon late marks, leave & holiday rules, late sitting allowances, notice periods, disciplinary actions, or SHCC/POSH procedures.",
  "I only cover HR policies for Archemist Business Consultancy Pvt. Ltd. and Sarvatva EPC & Turnkey Delivery. Try asking about casual/sick leaves, payroll & expenses, dress code, Comp-Off, exit formalities, or POSH guidelines.",
  "That's outside my scope as your internal HR Policy Assistant. I'm happy to help with General HR Policies, Late Sitting & Comp-Off, Exit Policy, Disciplinary Action Policy, or POSH Policy questions.",
];

function getOutOfScopeReply() {
  const index = Math.floor(Math.random() * OUT_OF_SCOPE_DEFLECTIONS.length);
  return OUT_OF_SCOPE_DEFLECTIONS[index];
}

const GREETING_TOKEN_PATTERN =
  "(?:hi+(?:e+|y[ao]*)?|hy+[ea]*|he+y+(?:a+|o+)?|ha+y+a*|h[aeu]l+o+w*|hl+o+|ello+|ho+l+a+|namast+e+y?|namaskar|yo+|howdy+|greetings?|good\\s+(?:morning|afternoon|evening|day)|morning|afternoon|evening|gm|ga|ge)";

const GREETING_ADDRESSEE_PATTERN =
  "(?:there|rohit|bot|ai|assistant|team|everyone|all|folks|guys|sir|ma'?am|mam|buddy|friend|mate|bro|dude|dear)";

const PURE_GREETING_REGEX = new RegExp(
  `^${GREETING_TOKEN_PATTERN}(?:\\s+(?:${GREETING_TOKEN_PATTERN}|${GREETING_ADDRESSEE_PATTERN}))*$`,
  "i",
);

const LEADING_GREETING_REGEX = new RegExp(
  `^${GREETING_TOKEN_PATTERN}(?:\\s+${GREETING_ADDRESSEE_PATTERN})*\\s+`,
  "i",
);

// Use the existing configured chat model for both routing and answer generation.
const CHAT_MODEL = process.env.GEMINI_CHAT_MODEL || "gemini-3.1-flash-lite";
const ROUTING_MODEL = process.env.GEMINI_ROUTING_MODEL || CHAT_MODEL;

const STREAM_MODELS = [CHAT_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash"];

function getChitchatReply(question) {
  const text = question
    .toLowerCase()
    .replace(/[?!.,]+$/g, "")
    .trim();

  const normalized = question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (normalized && PURE_GREETING_REGEX.test(normalized)) {
    return SHORT_GREETING_REPLY;
  }

  const withoutLeadingGreeting = normalized.replace(LEADING_GREETING_REGEX, "");
  const chitchatCandidate =
    withoutLeadingGreeting && withoutLeadingGreeting !== normalized
      ? withoutLeadingGreeting
      : text;

  if (
    /^(how r u|how are u|how are you|how are you doing|how's it going|hows it going|how do you do|whats up|what's up|what is up|what about you|sup)\b/i.test(
      chitchatCandidate,
    )
  ) {
    return "I'm doing great, thank you for asking! How can I help you today?";
  }

  if (
    /^(who are you|what is your name|what's your name|are you a bot|are you an ai|what can you do|how can you help|help)\b/i.test(
      chitchatCandidate,
    )
  ) {
    return "I'm Rohit, your AI HR Policy Assistant for Archemist Business Consultancy Pvt. Ltd. and Sarvatva EPC & Turnkey Delivery! What policy question can I help you with?";
  }

  if (
    /^(thanks|thank you|thx|ty|many thanks|appreciate it|never mind thanks|by the way thanks)\b/i.test(
      chitchatCandidate,
    )
  ) {
    return "You're welcome! Let me know if there's anything else I can help with.";
  }

  if (
    /^(bye|goodbye|see ya|see you|take care|good night|got to go|be right back)\b/i.test(
      chitchatCandidate,
    )
  ) {
    return "Goodbye! Have a great day, and feel free to reach out anytime.";
  }

  if (
    /^(ok|okay|got it|understood|cool|nice|great|awesome|alright|no problem|never mind)\b/i.test(
      text,
    )
  ) {
    return "Glad I could help!";
  }
  if (/^(I'm Vaibhavi|Im Vaibhavi|vaibhavi)\b$/i.test(text)) {
    return "Get Lost, Dont waste my time ! ";
  }

  return null;
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter(
      (message) =>
        (message?.role === "user" || message?.role === "assistant") &&
        (typeof message?.content === "string" ||
          typeof message?.text === "string"),
    )
    .slice(-6)
    .map((message) => ({
      role: message.role,
      content: (message.content || message.text || "").trim(),
      id: typeof message?.id === "string" ? message.id : null,
      intent: typeof message?.intent === "string" ? message.intent : null,
      matchedChunks: Array.isArray(message?.matchedChunks)
        ? message.matchedChunks
        : null,
    }))
    .filter((message) => message.content);
}

function buildPriorPolicyMessages(messages) {
  if (!Array.isArray(messages) || messages.length <= 1) return [];

  const priorMessages = messages.slice(0, -1);
  const priorPolicyMessages = [];

  for (let index = 0; index < priorMessages.length; index += 1) {
    const message = priorMessages[index];
    if (message.role !== "user") continue;

    const nextAssistant = priorMessages[index + 1];
    const hasCitedPolicyChunks =
      nextAssistant?.role === "assistant" &&
      Array.isArray(nextAssistant.matchedChunks) &&
      nextAssistant.matchedChunks.length > 0;
    const isChitchat =
      nextAssistant?.intent === "CHITCHAT" ||
      classifyIntent(message.content).intent === "CHITCHAT";

    if (!hasCitedPolicyChunks || isChitchat) continue;

    priorPolicyMessages.push({
      role: "user",
      content: message.content,
    });
    priorPolicyMessages.push({
      role: "assistant",
      content: nextAssistant.content,
    });
  }

  return priorPolicyMessages;
}

function needsContextRewrite(latestQuery, priorPolicyMessages) {
  if (priorPolicyMessages.length === 0) return false;

  const q = latestQuery.trim().toLowerCase();
  // Strip polite prefixes like "tell me about", "can you explain", "what is"
  const stripped = q.replace(
    /^(tell me about|can you explain|please explain|what are|what is|give me)\s+/i,
    "",
  );

  // Only rewrite if it has pronouns, follow-up phrases, or is very short (<= 3 words)
  const hasPronounOrFollowup =
    /\b(it|its|this|that|these|those|they|them|their|he|she|same|above|previous|step \d+|what if|how about|and what)\b/i.test(
      stripped,
    );
  const isVeryShort = stripped.split(/\s+/).length <= 3;

  return hasPronounOrFollowup || isVeryShort;
}

function parseJsonResponse(text) {
  try {
    const cleaned = String(text || "")
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

async function routeAndRewrite(ai, question, chatHistory) {
  const historyText = chatHistory
    .map(
      (message) =>
        `${message.role === "user" ? "Employee" : "Assistant"}: ${message.content}`,
    )
    .join("\n");
  const response = await ai.models.generateContent({
    model: ROUTING_MODEL,
    contents: `Analyze this HR chatbot turn.\n\nRecent conversation:\n${historyText || "(none)"}\n\nLatest employee message:\n${question}\n\nReturn only valid JSON with exactly these fields:\n{"intent":"CHITCHAT"|"POLICY","rewrittenQuery":"standalone search query","newMemoryFact":"concise durable user fact or null"}\n\nRules:\n- CHITCHAT is greeting, pleasantry, thanks, or meta-question.\n- POLICY is any policy, leave, shift, attendance, onboarding, or workflow question.\n- Rewrite pronouns and follow-ups into a standalone vector search query. For CHITCHAT, rewrittenQuery is the latest message.\n- newMemoryFact is durable only for an explicitly shared role, department, location/shift preference, or workflow responsibility. Ignore greetings and one-off policy questions. Return null otherwise.`,
    config: {
      temperature: 0,
      responseMimeType: "application/json",
      safetySettings: GEMINI_SAFETY_SETTINGS,
    },
  });
  const parsed = parseJsonResponse(response?.text);
  if (!parsed) return null;
  return {
    intent: parsed.intent === "CHITCHAT" ? "CHITCHAT" : "POLICY",
    rewrittenQuery:
      typeof parsed.rewrittenQuery === "string" && parsed.rewrittenQuery.trim()
        ? parsed.rewrittenQuery.trim()
        : question,
    newMemoryFact:
      typeof parsed.newMemoryFact === "string" && parsed.newMemoryFact.trim()
        ? parsed.newMemoryFact.trim()
        : null,
  };
}

function formatApiError(error) {
  const raw =
    error?.message || "Failed to process chat request against HR policy.";
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error?.message) {
      return parsed.error.message;
    }
  } catch {
    // Not a JSON string, return as-is
  }
  return raw;
}

async function openGenerateStreamWithRetry(ai, prompt, systemInstruction) {
  let lastError = null;

  for (const modelName of STREAM_MODELS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const stream = await ai.models.generateContentStream({
          model: modelName,
          contents: prompt,
          config: {
            systemInstruction,
            temperature: 0.1,
            safetySettings: GEMINI_SAFETY_SETTINGS,
          },
        });
        return { stream, modelUsed: modelName };
      } catch (err) {
        lastError = err;
        const msg = String(err?.message || err || "");

        if (
          msg.includes("no longer available") ||
          msg.includes("NOT_FOUND") ||
          msg.includes("INVALID_ARGUMENT")
        ) {
          break;
        }

        const isTransient =
          msg.includes("503") ||
          msg.includes("UNAVAILABLE") ||
          msg.includes("high demand") ||
          msg.includes("429") ||
          msg.includes("RESOURCE_EXHAUSTED");

        if (!isTransient || attempt === 2) {
          break;
        }

        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }
  }

  throw lastError;
}

function createChitchatStreamResponse({
  text,
  question,
  classifiedIntent,
  newMemoryFact = null,
  supabase,
  employee,
  sessionId,
}) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(
        encoder.encode(
          JSON.stringify({
            type: "sources",
            chunks: [],
            intent: "CHITCHAT",
            classifiedIntent,
            rewrittenQuery: question,
            newMemoryFact,
            modelUsed: null,
          }) + "\n",
        ),
      );
      controller.enqueue(
        encoder.encode(
          JSON.stringify({ type: "text", content: text }) + "\n",
        ),
      );
      if (supabase && employee) {
        await supabase.from("chatbot_messages").insert({
          session_id: sessionId,
          user_id: employee.id,
          role: "assistant",
          content: text,
          cited_chunks: [],
          rewritten_query: question,
          model_used: null,
          is_chitchat: true,
        });
        await supabase
          .from("chatbot_sessions")
          .update({ updated_at: new Date().toISOString() })
          .eq("id", sessionId)
          .eq("user_id", employee.id);
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

function createOutOfScopeStreamResponse({
  text,
  question,
  classification,
  supabase,
  employee,
  sessionId,
}) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(
        encoder.encode(
          JSON.stringify({
            type: "sources",
            chunks: [],
            intent: "OUT_OF_SCOPE",
            classifiedIntent: classification.intent,
            route: "FAST_OUT_OF_SCOPE",
            confidence: classification.confidence,
            runnerUpIntent: classification.runnerUpIntent,
            confidenceMargin: Number.isFinite(classification.confidenceMargin)
              ? Number(classification.confidenceMargin.toFixed(4))
              : null,
            rewrittenQuery: question,
            newMemoryFact: null,
            modelUsed: null,
          }) + "\n",
        ),
      );
      controller.enqueue(
        encoder.encode(
          JSON.stringify({ type: "text", content: text }) + "\n",
        ),
      );
      if (supabase && employee) {
        await supabase.from("chatbot_messages").insert({
          session_id: sessionId,
          user_id: employee.id,
          role: "assistant",
          content: text,
          cited_chunks: [],
          rewritten_query: question,
          model_used: null,
          is_chitchat: false,
        });
        await supabase
          .from("chatbot_sessions")
          .update({ updated_at: new Date().toISOString() })
          .eq("id", sessionId)
          .eq("user_id", employee.id);
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

function createGuardrailBlockedStreamResponse({
  text,
  blockedReason,
  supabase,
  employee,
  sessionId,
}) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(
        encoder.encode(
          JSON.stringify({
            type: "sources",
            chunks: [],
            intent: "BLOCKED",
            classifiedIntent: blockedReason,
            route: blockedReason,
            blockedReason,
            rewrittenQuery: null,
            newMemoryFact: null,
            modelUsed: null,
          }) + "\n",
        ),
      );
      controller.enqueue(
        encoder.encode(
          JSON.stringify({ type: "text", content: text }) + "\n",
        ),
      );
      if (supabase && employee) {
        await supabase.from("chatbot_messages").insert({
          session_id: sessionId,
          user_id: employee.id,
          role: "assistant",
          content: text,
          cited_chunks: [],
          rewritten_query: null,
          model_used: null,
          is_chitchat: false,
        });
        await supabase
          .from("chatbot_sessions")
          .update({ updated_at: new Date().toISOString() })
          .eq("id", sessionId)
          .eq("user_id", employee.id);
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

export async function POST(request) {
  try {
    const body = await request.json();
    const rawQuestion = typeof body?.question === "string" ? body.question : "";
    const userEmail = String(body?.userEmail || "").trim();
    const sessionId = String(body?.sessionId || "").trim();
    const history = normalizeMessages(
      Array.isArray(body?.messages) ? body.messages : body?.history,
    );
    const priorPolicyMessages = buildPriorPolicyMessages(history);
    const longTermMemory = Array.isArray(body?.longTermMemory)
      ? body.longTermMemory
          .filter((fact) => typeof fact === "string" && fact.trim())
          .slice(-20)
          .map((fact) => fact.trim())
      : [];

    if (!rawQuestion.trim()) {
      return NextResponse.json(
        { error: "Please provide a valid 'question' in the request body." },
        { status: 400 },
      );
    }

    // Layer A: Input Security, Prompt Injection & Moderation Guard (runs FIRST, 0 API calls)
    const inputCheck = inspectUserInput(rawQuestion);

    // Strictly resolve authenticated employee user_id (never uses a global/shared fallback)
    const authContext = await resolveAuthenticatedUser(request, {
      userEmail,
      sessionId,
    });
    const authenticatedUserId = authContext.userId;
    const employee = authContext.employee;
    const ownedSessionId = authContext.ownedSessionId;
    const supabase =
      ownedSessionId && employee ? getSupabaseServerClient() : null;

    if (!inputCheck.allowed) {
      console.warn(
        `[Guardrail] blockedReason=${inputCheck.blockedReason} timestamp=${new Date().toISOString()}`,
      );
      if (supabase && employee) {
        await supabase.from("chatbot_messages").insert({
          session_id: ownedSessionId,
          user_id: employee.id,
          role: "user",
          content: `[BLOCKED:${inputCheck.blockedReason}]`,
          cited_chunks: [],
          rewritten_query: null,
          model_used: null,
          is_chitchat: false,
        });
      }
      return createGuardrailBlockedStreamResponse({
        text: inputCheck.safeReply,
        blockedReason: inputCheck.blockedReason,
        supabase,
        employee,
        sessionId: ownedSessionId,
      });
    }

    const question = inputCheck.sanitizedText;
    if (!question) {
      return NextResponse.json(
        { error: "Please provide a valid 'question' in the request body." },
        { status: 400 },
      );
    }

    // Adaptive Per-User Feedback Detection & Memory Processing
    let queryForPipeline = question;
    let isNegativeFeedbackRegen = false;
    let negativeFeedbackCorrectionRule = null;
    let negativeFeedbackText = null;

    const { previousUserQuery, previousAssistantReply } =
      await resolveLastExchange({
        history,
        supabase,
        ownedSessionId,
        authenticatedUserId,
      });

    if (previousUserQuery && previousAssistantReply) {
      const quickSignal = detectFeedbackSignal(question);
      if (quickSignal.detected && quickSignal.sentiment) {
        const feedbackResult = await detectAndProcessFeedback({
          userId: authenticatedUserId,
          currentMessage: question,
          previousUserQuery,
          previousAssistantReply,
          scheduleBackground: scheduleBackgroundTask,
          awaitNegativeRule:
            quickSignal.sentiment === "negative" && quickSignal.isStandalone,
        });

        console.log(
          `[FeedbackMemory] sentiment=${feedbackResult.sentiment} standalone=${feedbackResult.isStandalone} scopedUser=${Boolean(authenticatedUserId)}`,
        );

        // Standalone Positive Feedback -> warm instant acknowledgment, 0 vector search calls
        if (
          feedbackResult.sentiment === "positive" &&
          feedbackResult.isStandalone
        ) {
          if (supabase && employee) {
            await supabase.from("chatbot_messages").insert({
              session_id: ownedSessionId,
              user_id: employee.id,
              role: "user",
              content: question,
              cited_chunks: [],
              rewritten_query: null,
              model_used: null,
              is_chitchat: true,
            });
          }
          return createChitchatStreamResponse({
            text: getPositiveFeedbackAck(),
            question,
            classifiedIntent: "CHITCHAT",
            newMemoryFact: null,
            supabase,
            employee,
            sessionId: ownedSessionId,
          });
        }

        // Standalone Negative Feedback -> immediately regenerate previousUserQuery with the learned correction rule
        if (
          feedbackResult.sentiment === "negative" &&
          feedbackResult.isStandalone
        ) {
          isNegativeFeedbackRegen = true;
          negativeFeedbackCorrectionRule = feedbackResult.extractedRule;
          negativeFeedbackText = question;
          queryForPipeline = previousUserQuery;
        } else if (
          !feedbackResult.isStandalone &&
          feedbackResult.remainingQuery
        ) {
          // Combined feedback + new question (e.g., "thanks, now what is the sick leave rule?")
          // Feedback already scheduled asynchronously (0ms); send remaining question through normal RAG
          queryForPipeline = feedbackResult.remainingQuery;
        }
      }
    }

    // Step 0: Expand chat shorthands & domain abbreviations before intent routing, rewriting, and RAG
    const { originalQuery, normalizedQuery } =
      normalizeUserQuery(queryForPipeline);
    const effectiveQuestion = normalizedQuery || originalQuery;
    if (effectiveQuestion !== originalQuery.toLowerCase()) {
      console.log(
        `[QueryNormalizer] "${originalQuery}" -> "${effectiveQuestion}"`,
      );
    }

    // Fast-Path for Accidental Keypresses / Random Keyboard Mash (< 1 ms, 0 API calls, excluded from miss logs)
    if (!isNegativeFeedbackRegen) {
      const accidentalCheck = detectAccidentalKeypress(
        originalQuery,
        effectiveQuestion,
      );
      if (accidentalCheck.isAccidental) {
        console.log(
          `[AccidentalKeypress] reason=${accidentalCheck.reason} input="${originalQuery.slice(0, 40)}"`,
        );
        if (supabase && employee) {
          await supabase.from("chatbot_messages").insert({
            session_id: ownedSessionId,
            user_id: employee.id,
            role: "user",
            content: originalQuery,
            cited_chunks: [],
            rewritten_query: null,
            model_used: null,
            is_chitchat: true,
          });
        }
        return createChitchatStreamResponse({
          text: accidentalCheck.reply,
          question: originalQuery,
          classifiedIntent: "ACCIDENTAL_KEYPRESS",
          newMemoryFact: null,
          supabase,
          employee,
          sessionId: ownedSessionId,
        });
      }
    }

    const classification = isNegativeFeedbackRegen
      ? {
          intent: "POLICY_RAG",
          confidence: 1,
          runnerUpIntent: null,
          confidenceMargin: Infinity,
          allScores: { POLICY_RAG: 1 },
        }
      : classifyIntent(effectiveQuestion);
    const { intent, confidence, runnerUpIntent, confidenceMargin } =
      classification;
    const marginLabel = Number.isFinite(confidenceMargin)
      ? `${confidenceMargin.toFixed(2)}x`
      : "Inf";
    console.log(
      `[IntentRouter] intent=${intent} confidence=${confidence.toFixed(4)} runnerUp=${runnerUpIntent ?? "none"} margin=${marginLabel}`,
    );

    if (supabase && employee) {
      await supabase.from("chatbot_messages").insert({
        session_id: ownedSessionId,
        user_id: employee.id,
        role: "user",
        content: isNegativeFeedbackRegen ? question : originalQuery,
        cited_chunks: [],
        rewritten_query: isNegativeFeedbackRegen ? originalQuery : null,
        model_used: null,
        is_chitchat: intent === "CHITCHAT",
      });
    }

    // Fast-Path for CHITCHAT: skip embeddings and vector search completely.
    if (!isNegativeFeedbackRegen && intent === "CHITCHAT") {
      const text =
        getChitchatReply(effectiveQuestion) ||
        getChitchatReply(originalQuery) ||
        DEFAULT_CHITCHAT_REPLY;
      return createChitchatStreamResponse({
        text,
        question: effectiveQuestion,
        classifiedIntent: intent,
        newMemoryFact: null,
        supabase,
        employee,
        sessionId: ownedSessionId,
      });
    }

    // Fast-Path for High-Confidence, High-Margin OUT_OF_SCOPE: deflect immediately with zero embedding or LLM calls.
    if (
      !isNegativeFeedbackRegen &&
      intent === "OUT_OF_SCOPE" &&
      confidence >= OUT_OF_SCOPE_CONFIDENCE_THRESHOLD &&
      confidenceMargin >= OUT_OF_SCOPE_MARGIN_THRESHOLD
    ) {
      console.log(
        `[IntentRouter] route=FAST_OUT_OF_SCOPE confidence=${confidence.toFixed(4)} (>= ${OUT_OF_SCOPE_CONFIDENCE_THRESHOLD}) margin=${marginLabel} (>= ${OUT_OF_SCOPE_MARGIN_THRESHOLD}x)`,
      );
      if (originalQuery.trim().length > 2) {
        scheduleMissedQueryLog({
          queryText: originalQuery,
          rewrittenQuery: effectiveQuestion,
          missReason: "OUT_OF_SCOPE",
          detectedIntent: intent,
          topScore: 0,
          embedding: null,
        });
      }
      return createOutOfScopeStreamResponse({
        text: getOutOfScopeReply(),
        question: effectiveQuestion,
        classification,
        supabase,
        employee,
        sessionId: ownedSessionId,
      });
    }

    // Determine whether this turn targets isolated public website info (COMPANY_INFO) vs internal HR policies
    const lastCitedTurn = [...priorPolicyMessages]
      .reverse()
      .find((m) => m.role === "assistant" && Array.isArray(m.chunks) && m.chunks.length > 0);
    const lastTurnWasWebsite = Boolean(
      lastCitedTurn?.chunks?.some((c) => c?.metadata?.source === "website"),
    );

    let routedIntent = intent === "COMPANY_INFO" ? "COMPANY_INFO" : "POLICY";
    let rewrittenQuery = effectiveQuestion;
    let newMemoryFact = null;
    let usedContextRewrite = false;

    if (
      !isNegativeFeedbackRegen &&
      needsContextRewrite(effectiveQuestion, priorPolicyMessages)
    ) {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === "your_api_key_here") {
        throw new Error(
          "Missing or placeholder GEMINI_API_KEY in environment variables (.env.local).",
        );
      }
      try {
        const ai = new GoogleGenAI({ apiKey });
        const routing = await routeAndRewrite(
          ai,
          effectiveQuestion,
          history.slice(-4),
        );
        if (routing) {
          usedContextRewrite = true;
          routedIntent =
            routing.intent === "CHITCHAT"
              ? "CHITCHAT"
              : intent === "COMPANY_INFO" || lastTurnWasWebsite
                ? "COMPANY_INFO"
                : "POLICY";
          rewrittenQuery =
            normalizeUserQuery(routing.rewrittenQuery).normalizedQuery ||
            routing.rewrittenQuery;
          newMemoryFact = routing.newMemoryFact;
        }
      } catch (routingError) {
        console.error("Intent routing failed:", routingError);
      }
    }

    if (routedIntent === "CHITCHAT") {
      const text =
        getChitchatReply(effectiveQuestion) ||
        getChitchatReply(originalQuery) ||
        DEFAULT_CHITCHAT_REPLY;
      return createChitchatStreamResponse({
        text,
        question: effectiveQuestion,
        classifiedIntent: intent,
        newMemoryFact,
        supabase,
        employee,
        sessionId: ownedSessionId,
      });
    }

    const isCompanyInfoQuery =
      routedIntent === "COMPANY_INFO" ||
      (isNegativeFeedbackRegen && lastTurnWasWebsite) ||
      (!usedContextRewrite && intent === "COMPANY_INFO");

    if (
      (routedIntent === "POLICY" || routedIntent === "COMPANY_INFO") &&
      supabase &&
      employee
    ) {
      const cleanTitle = originalQuery
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 40)
        .trim();
      if (cleanTitle) {
        await supabase
          .from("chatbot_sessions")
          .update({ title: cleanTitle, updated_at: new Date().toISOString() })
          .eq("id", ownedSessionId)
          .eq("user_id", employee.id);
      }
    }

    // Isolated Hybrid Search: COMPANY_INFO -> website chunks ONLY; HR intents -> HR policy chunks ONLY
    const { chunks: retrievedChunks, filterInfo } =
      await searchPolicyChunksWithMeta(
        rewrittenQuery,
        isCompanyInfoQuery
          ? { source: "website", topK: 3, minScore: 0.45 }
          : { source: "hr_policy", topK: 3, minScore: 0.55 },
      );

    console.log(
      `[MetadataFilter] source=${filterInfo.source} detectedCategory=${filterInfo.detectedCategory ?? "null"} preFiltered=${filterInfo.preFilteredCount}/${filterInfo.totalChunks} fallback=${filterInfo.usedFallback} matched=${retrievedChunks.length}`,
    );

    const highestHybridScore =
      retrievedChunks[0]?.score ?? filterInfo.bestScore ?? 0;

    const isLowScoreMiss =
      (intent === "POLICY_RAG" || isCompanyInfoQuery) &&
      (retrievedChunks.length === 0 ||
        highestHybridScore < LOW_SCORE_LOG_THRESHOLD);
    const isBorderlineOutOfScopeMiss =
      intent === "OUT_OF_SCOPE" && retrievedChunks.length === 0;

    let alreadyLoggedMissedQuery = false;

    if (
      originalQuery.trim().length > 2 &&
      (isLowScoreMiss || isBorderlineOutOfScopeMiss)
    ) {
      alreadyLoggedMissedQuery = true;
      scheduleMissedQueryLog({
        queryText: originalQuery,
        rewrittenQuery,
        missReason: isBorderlineOutOfScopeMiss ? "OUT_OF_SCOPE" : "LOW_SCORE",
        detectedIntent: intent,
        topScore: highestHybridScore,
        embedding: filterInfo.queryEmbedding ?? null,
      });
    }

    const matchedChunks = retrievedChunks.map((chunk) => ({
      id: chunk.id,
      section: chunk.metadata?.sectionTitle || chunk.section,
      metadata: chunk.metadata,
      score: chunk.score,
      matchPercent: chunk.matchPercent,
      text: chunk.text,
    }));

    // Keep serverless lifecycle alive for any post-LLM fallback log without adding latency to the stream
    let settleDeferredLog = () => {};
    let deferredLogSettled = false;
    const deferredLogPromise = new Promise((resolve) => {
      settleDeferredLog = (pendingWork) => {
        if (deferredLogSettled) return;
        deferredLogSettled = true;
        resolve(pendingWork);
      };
    });
    try {
      after(async () => {
        await deferredLogPromise;
      });
    } catch {
      // Outside Next.js request scope; background promise still runs independently
    }

    const encoder = new TextEncoder();

    const stream = new ReadableStream({
      async start(controller) {
        const enqueueEvent = (payload) => {
          controller.enqueue(encoder.encode(JSON.stringify(payload) + "\n"));
        };

        try {
          // 1. Immediately stream the retrieved Top-K sources so the RAG Inspector updates instantly
          enqueueEvent({
            type: "sources",
            chunks: matchedChunks,
            intent: isCompanyInfoQuery ? "COMPANY_INFO" : "POLICY",
            classifiedIntent: intent,
            topScore: highestHybridScore,
            rewrittenQuery,
            newMemoryFact,
            modelUsed: null,
          });

          // 2. Early exit without calling LLM if no chunks matched
          if (matchedChunks.length === 0) {
            settleDeferredLog();
            const defaultFallback = isCompanyInfoQuery
              ? COMPANY_INFO_NO_MATCH_FALLBACK
              : NO_MATCH_FALLBACK;
            const fallbackText = isNegativeFeedbackRegen
              ? isCompanyInfoQuery
                ? "Sorry the previous answer wasn't what you needed. Could you clarify which company topic (about, services, sectors, projects, careers, or contact) you'd like me to check?"
                : "Sorry the previous answer wasn't what you needed. Would you like a shorter bulleted breakdown, or could you clarify which HR policy topic you'd like me to check?"
              : defaultFallback;
            enqueueEvent({
              type: "text",
              content: fallbackText,
            });
            if (supabase && employee) {
              await supabase.from("chatbot_messages").insert({
                session_id: ownedSessionId,
                user_id: employee.id,
                role: "assistant",
                content: fallbackText,
                cited_chunks: [],
                rewritten_query: rewrittenQuery,
                model_used: null,
                is_chitchat: false,
              });
              await supabase
                .from("chatbot_sessions")
                .update({ updated_at: new Date().toISOString() })
                .eq("id", ownedSessionId)
                .eq("user_id", employee.id);
            }
            controller.close();
            return;
          }

          const apiKey = process.env.GEMINI_API_KEY;
          if (!apiKey || apiKey === "your_api_key_here") {
            throw new Error(
              "Missing or placeholder GEMINI_API_KEY in environment variables (.env.local).",
            );
          }

          const ai = new GoogleGenAI({ apiKey });

          const excerptsText = isCompanyInfoQuery
            ? formatRetrievedWebsiteContext(matchedChunks)
            : formatRetrievedPolicyContext(matchedChunks);

          const historyText = history
            .slice(-6)
            .map(
              (message) =>
                `${message.role === "user" ? "Employee" : "Assistant"}: ${message.content}`,
            )
            .join("\n");
          const memoryText =
            longTermMemory.length > 0
              ? longTermMemory.map((fact) => `- ${fact}`).join("\n")
              : "(No saved user facts)";
          const questionBlock =
            rewrittenQuery.toLowerCase() !== originalQuery.toLowerCase()
              ? `${rewrittenQuery}\n(Original message: ${originalQuery})`
              : rewrittenQuery;
          const prompt =
            `<USER_MEMORY>\n${memoryText}\n</USER_MEMORY>\n\n` +
            `<CHAT_HISTORY>\n${historyText || "(No recent conversation)"}\n</CHAT_HISTORY>\n\n` +
            `<retrieved_policy_context>\n${excerptsText}\n</retrieved_policy_context>\n\n` +
            `<user_query>\n${questionBlock}\n</user_query>`;

          // 3. Stream tokens from fast non-thinking Flash-Lite model with anti-injection, employee profile, and per-user adaptive preferences
          const profileInstruction = formatEmployeeProfileContext(employee);
          const userMemoryPrompt = await getUserMemoryPrompt(authenticatedUserId);
          const userMemoryBlock = userMemoryPrompt
            ? `\n\n${userMemoryPrompt}`
            : "";
          const regenCorrectionBlock =
            isNegativeFeedbackRegen && negativeFeedbackCorrectionRule
              ? `\n\nIMMEDIATE REGENERATION CORRECTION (The employee reacted "${negativeFeedbackText || "not helpful"}" to the previous answer. Regenerate a clearly improved reply following this rule strictly while remaining 100% grounded in <retrieved_policy_context> and never inventing facts):\n- ${negativeFeedbackCorrectionRule}`
              : "";

          const baseInstruction = isCompanyInfoQuery
            ? COMPANY_INFO_SYSTEM_INSTRUCTION
            : BASE_SYSTEM_INSTRUCTION;

          const streamedResult = await openGenerateStreamWithRetry(
            ai,
            prompt,
            `${baseInstruction}${profileInstruction}${userMemoryBlock}${regenCorrectionBlock}`,
          );
          const responseStream = streamedResult.stream;
          const modelUsed = streamedResult.modelUsed;

          let accumulatedText = "";
          for await (const chunk of responseStream) {
            if (request.signal?.aborted) {
              break;
            }
            const textPiece = chunk?.text;
            if (textPiece) {
              accumulatedText += textPiece;
            }
          }

          // Layer C: Post-LLM Output PII & Secret Redaction before sending to client or saving to Supabase
          const cleanReply = accumulatedText.trim()
            ? sanitizeAssistantOutput(accumulatedText)
            : NO_MATCH_FALLBACK;

          if (!request.signal?.aborted) {
            enqueueEvent({
              type: "text",
              content: cleanReply,
            });
          }

          // Log LLM missing-policy fallback replies asynchronously (0ms latency) if not already logged
          if (
            !alreadyLoggedMissedQuery &&
            intent === "POLICY_RAG" &&
            originalQuery.trim().length > 2 &&
            isMissingPolicyReply(cleanReply)
          ) {
            alreadyLoggedMissedQuery = true;
            const backgroundLog = logMissedQuery({
              queryText: originalQuery,
              rewrittenQuery,
              missReason: "LOW_SCORE",
              detectedIntent: "POLICY_RAG",
              topScore: highestHybridScore,
              embedding: filterInfo.queryEmbedding ?? null,
            });
            void backgroundLog;
            settleDeferredLog(backgroundLog);
          } else {
            settleDeferredLog();
          }

          const savedAssistantText = cleanReply;

          if (supabase && employee) {
            await supabase.from("chatbot_messages").insert({
              session_id: ownedSessionId,
              user_id: employee.id,
              role: "assistant",
              content: savedAssistantText,
              cited_chunks: matchedChunks.map((chunk) => ({
                id: chunk.id,
                score: chunk.score,
              })),
              rewritten_query: rewrittenQuery,
              model_used: modelUsed,
              is_chitchat: false,
            });
            await supabase
              .from("chatbot_sessions")
              .update({ updated_at: new Date().toISOString() })
              .eq("id", ownedSessionId)
              .eq("user_id", employee.id);
          }
          controller.close();
        } catch (streamError) {
          settleDeferredLog();
          if (!request.signal?.aborted) {
            enqueueEvent({
              type: "error",
              content: formatApiError(streamError),
            });
          }
          controller.close();
        } finally {
          settleDeferredLog();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    console.error("Error in /api/chat:", error);
    return NextResponse.json(
      {
        error: formatApiError(error),
      },
      { status: 500 },
    );
  }
}
