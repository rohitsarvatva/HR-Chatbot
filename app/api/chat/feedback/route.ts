import { after, NextResponse } from "next/server";
import { inspectUserInput } from "@/lib/guardrails";
import { logMissedQuery } from "@/lib/missed-query-logger";
import {
  processExplicitFeedbackMemory,
  undoExplicitFeedbackMemory,
  type FeedbackSentiment,
} from "@/lib/feedback-memory";
import {
  getSupabaseServerClient,
  hasSupabaseServerConfig,
  resolveAuthenticatedUser,
} from "@/lib/supabaseServer";

function scheduleBackgroundWork(work: () => Promise<void>) {
  try {
    after(async () => {
      await work();
    });
  } catch {
    void work();
  }
}

async function removeRecentThumbsDownLog(queryText: string) {
  if (!hasSupabaseServerConfig() || !queryText.trim()) return;
  try {
    const supabase = getSupabaseServerClient();
    const { data } = await supabase
      .from("chatbot_missed_queries")
      .select("id")
      .eq("query_text", queryText.trim())
      .eq("miss_reason", "THUMBS_DOWN")
      .eq("is_resolved", false)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (data?.id) {
      await supabase
        .from("chatbot_missed_queries")
        .delete()
        .eq("id", data.id);
    }
  } catch {
    // Non-fatal cleanup
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const rawQueryText =
      typeof body?.queryText === "string" ? body.queryText.trim() : "";

    if (!rawQueryText) {
      return NextResponse.json(
        { error: "Please provide a valid 'queryText' in the request body." },
        { status: 400 }
      );
    }

    const inputCheck = inspectUserInput(rawQueryText);
    if (!inputCheck.allowed || inputCheck.sanitizedText.trim().length <= 2) {
      return NextResponse.json({ ok: true, memoryScoped: false });
    }

    const rawMissReason = String(body?.missReason || "").toUpperCase();
    const rawSentiment = String(body?.sentiment || "").toLowerCase();
    const rawPrev = String(body?.previousSentiment || "").toLowerCase();
    const previousSentiment: FeedbackSentiment | null =
      rawPrev === "positive" || rawPrev === "negative" ? rawPrev : null;

    const isClearAction = rawSentiment === "none" || rawMissReason === "NONE";
    const sentiment: FeedbackSentiment | "none" = isClearAction
      ? "none"
      : rawSentiment === "positive" || rawMissReason === "THUMBS_UP"
      ? "positive"
      : "negative";

    const assistantReply =
      typeof body?.assistantReply === "string" ? body.assistantReply.trim() : "";
    const rewrittenQuery =
      typeof body?.rewrittenQuery === "string" && body.rewrittenQuery.trim()
        ? body.rewrittenQuery.trim()
        : null;
    const detectedIntent =
      typeof body?.detectedIntent === "string" && body.detectedIntent.trim()
        ? body.detectedIntent.trim()
        : "POLICY_RAG";
    const topScore =
      typeof body?.topScore === "number" && Number.isFinite(body.topScore)
        ? body.topScore
        : 0;

    const userEmail =
      typeof body?.userEmail === "string" ? body.userEmail.trim() : "";
    const sessionId =
      typeof body?.sessionId === "string" ? body.sessionId.trim() : "";

    // Strictly resolve authenticated employee user_id (never uses a global/shared fallback)
    const authContext = await resolveAuthenticatedUser(request, {
      userEmail,
      sessionId,
    });
    const authenticatedUserId = authContext.userId;

    const cleanQuery = inputCheck.sanitizedText.trim();

    if (sentiment === "none") {
      if (previousSentiment === "negative") {
        scheduleBackgroundWork(async () => {
          await removeRecentThumbsDownLog(cleanQuery);
        });
      }
      if (authenticatedUserId && previousSentiment) {
        scheduleBackgroundWork(async () => {
          await undoExplicitFeedbackMemory({
            userId: authenticatedUserId,
            previousSentiment,
          });
        });
      }
      return NextResponse.json({
        ok: true,
        sentiment: "none",
        memoryScoped: Boolean(authenticatedUserId),
      });
    }

    if (sentiment === "negative") {
      // Log company-wide missed query for /admin/insights K-Means clustering
      scheduleBackgroundWork(async () => {
        await logMissedQuery({
          queryText: cleanQuery,
          rewrittenQuery,
          missReason: "THUMBS_DOWN",
          detectedIntent,
          topScore,
          embedding: null,
        });
      });
    } else if (previousSentiment === "negative") {
      // User changed their mind from thumbs-down -> thumbs-up; remove the accidental THUMBS_DOWN log
      scheduleBackgroundWork(async () => {
        await removeRecentThumbsDownLog(cleanQuery);
      });
    }

    // Strictly per-user adaptive memory update (skipped cleanly if unauthenticated)
    if (authenticatedUserId) {
      scheduleBackgroundWork(async () => {
        await processExplicitFeedbackMemory({
          userId: authenticatedUserId,
          sentiment,
          previousSentiment,
          previousUserQuery: cleanQuery,
          previousAssistantReply: assistantReply,
        });
      });
    }

    return NextResponse.json({
      ok: true,
      sentiment,
      memoryScoped: Boolean(authenticatedUserId),
    });
  } catch (error) {
    console.error("Error in /api/chat/feedback:", error);
    return NextResponse.json(
      { error: "Failed to record feedback." },
      { status: 500 }
    );
  }
}
