import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import { GEMINI_SAFETY_SETTINGS } from "@/lib/guardrails";
import { euclideanDistance, parsePgVector, runKMeans } from "@/lib/kmeans";
import type { MissReason } from "@/lib/missed-query-logger";

type RecommendedAction =
  | "ADD_POLICY_DOC"
  | "ADD_SHORTFORM_OR_CHUNK"
  | "RETRAIN_INTENT_CLASSIFIER";

interface MissedQueryRow {
  id: string;
  query_text: string;
  rewritten_query: string | null;
  miss_reason: MissReason;
  detected_intent: string | null;
  top_score: number | null;
  embedding: unknown;
  cluster_id: number | null;
  is_resolved: boolean | null;
  created_at: string | null;
}

interface ValidMissedQuery extends MissedQueryRow {
  vector: number[];
}

interface ClusterLabelResult {
  topic_title: string;
  summary: string;
  recommended_action: RecommendedAction;
}

const VALID_ACTIONS = new Set<RecommendedAction>([
  "ADD_POLICY_DOC",
  "ADD_SHORTFORM_OR_CHUNK",
  "RETRAIN_INTENT_CLASSIFIER",
]);

const LABEL_MODELS = [
  process.env.GEMINI_CHAT_MODEL || "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
];

const MIN_QUERIES_FOR_CLUSTERING = 6;
const EXPECTED_EMBEDDING_DIM = 768;

function computeDominantMissReason(rows: ValidMissedQuery[]): MissReason {
  const counts: Record<MissReason, number> = {
    LOW_SCORE: 0,
    OUT_OF_SCOPE: 0,
    THUMBS_DOWN: 0,
  };
  for (const row of rows) {
    if (row.miss_reason in counts) {
      counts[row.miss_reason] += 1;
    }
  }
  const priority: MissReason[] = ["LOW_SCORE", "THUMBS_DOWN", "OUT_OF_SCOPE"];
  let best: MissReason = "LOW_SCORE";
  let bestCount = -1;
  for (const reason of priority) {
    if (counts[reason] > bestCount) {
      bestCount = counts[reason];
      best = reason;
    }
  }
  return best;
}

function selectRepresentativeQueries(
  sortedRows: ValidMissedQuery[],
  limit = 5
): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();

  for (const row of sortedRows) {
    const cleaned = row.query_text.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(cleaned);
      if (unique.length >= limit) break;
    }
  }

  return unique;
}

function fallbackRecommendedAction(
  avgScore: number,
  dominantMissReason: MissReason
): RecommendedAction {
  if (dominantMissReason === "OUT_OF_SCOPE") {
    return "RETRAIN_INTENT_CLASSIFIER";
  }
  if (avgScore >= 0.25 && avgScore <= 0.34) {
    return "ADD_SHORTFORM_OR_CHUNK";
  }
  return "ADD_POLICY_DOC";
}

function buildFallbackClusterLabel(
  sampleQueries: string[],
  avgScore: number,
  dominantMissReason: MissReason
): ClusterLabelResult {
  const firstSample = sampleQueries[0] || "Unanswered HR Query";
  const words = firstSample
    .replace(/[^a-zA-Z0-9\s-]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5);
  const topicTitle =
    words.length > 0
      ? words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")
      : "Unresolved HR Policy Gap";

  return {
    topic_title: topicTitle,
    summary: `Employees are asking questions related to "${firstSample.slice(0, 100)}" that are currently unanswered.`,
    recommended_action: fallbackRecommendedAction(avgScore, dominantMissReason),
  };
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

async function labelClusterWithGemini(
  ai: GoogleGenAI | null,
  sampleQueries: string[],
  avgScore: number,
  dominantMissReason: MissReason
): Promise<ClusterLabelResult> {
  const fallback = buildFallbackClusterLabel(
    sampleQueries,
    avgScore,
    dominantMissReason
  );

  if (!ai) {
    return fallback;
  }

  const prompt = `You are an HR Knowledge Base Analyst reviewing a K-Means cluster of missed/unresolved employee questions from our internal HR Policy RAG chatbot.

Cluster telemetry:
- dominant_miss_reason: ${dominantMissReason}
- avg_score: ${avgScore.toFixed(4)}
- Representative employee questions (closest to cluster centroid):
${sampleQueries.map((q, idx) => `${idx + 1}. "${q}"`).join("\n")}

Return ONLY valid JSON with exactly these three keys:
{
  "topic_title": "3 to 5 word HR topic label (e.g. 'WFH Wi-Fi Reimbursement', 'Paternity Leave Policy')",
  "summary": "1 concise sentence describing what employees are asking about",
  "recommended_action": "ADD_POLICY_DOC" | "ADD_SHORTFORM_OR_CHUNK" | "RETRAIN_INTENT_CLASSIFIER"
}

Decision rules for recommended_action:
- Use "ADD_SHORTFORM_OR_CHUNK" when avg_score is between 0.25 and 0.34 (partial semantic overlap indicating missing abbreviations/shortforms or chunking gaps).
- Use "RETRAIN_INTENT_CLASSIFIER" when dominant_miss_reason is "OUT_OF_SCOPE" AND the sample questions are actually valid workplace/HR queries misrouted as out-of-scope.
- Use "ADD_POLICY_DOC" when the topic appears missing from the uploaded HR policy documents (or for low-score/thumbs-down gaps outside 0.25-0.34).`;

  const uniqueModels = Array.from(new Set(LABEL_MODELS.filter(Boolean)));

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

      const rawTitle =
        typeof parsed.topic_title === "string" ? parsed.topic_title.trim() : "";
      const rawSummary =
        typeof parsed.summary === "string" ? parsed.summary.trim() : "";
      const rawAction =
        typeof parsed.recommended_action === "string"
          ? (parsed.recommended_action.trim().toUpperCase() as RecommendedAction)
          : fallback.recommended_action;

      return {
        topic_title: rawTitle || fallback.topic_title,
        summary: rawSummary || fallback.summary,
        recommended_action: VALID_ACTIONS.has(rawAction)
          ? rawAction
          : fallback.recommended_action,
      };
    } catch (err) {
      console.warn(
        `[ClusterMisses] Gemini labeling failed on ${modelName}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return fallback;
}

async function fetchUnresolvedReasonCounts() {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("chatbot_missed_queries")
    .select("miss_reason")
    .eq("is_resolved", false);

  if (error) {
    throw new Error(`Failed to fetch unresolved query counts: ${error.message}`);
  }

  const counts: Record<MissReason, number> = {
    LOW_SCORE: 0,
    OUT_OF_SCOPE: 0,
    THUMBS_DOWN: 0,
  };

  for (const row of data || []) {
    const reason = row.miss_reason as MissReason;
    if (reason in counts) {
      counts[reason] += 1;
    }
  }

  const total = counts.LOW_SCORE + counts.OUT_OF_SCOPE + counts.THUMBS_DOWN;
  return { total, counts };
}

/**
 * GET /api/admin/cluster-misses
 * Returns current policy gap clusters ordered by query_count DESC plus unresolved counts by miss_reason.
 */
export async function GET() {
  try {
    const supabase = getSupabaseServerClient();

    const [{ data: clusters, error: clustersError }, unresolvedStats] =
      await Promise.all([
        supabase
          .from("chatbot_query_clusters")
          .select("*")
          .order("query_count", { ascending: false })
          .order("id", { ascending: true }),
        fetchUnresolvedReasonCounts(),
      ]);

    if (clustersError) {
      throw new Error(`Failed to load clusters: ${clustersError.message}`);
    }

    return NextResponse.json({
      clusters: clusters || [],
      unresolvedTotal: unresolvedStats.total,
      unresolvedByReason: unresolvedStats.counts,
    });
  } catch (error) {
    console.error("Error in GET /api/admin/cluster-misses:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load policy gap insights.",
      },
      { status: 500 }
    );
  }
}

/**
 * POST /api/admin/cluster-misses
 * Runs dependency-free K-Means++ clustering over unresolved 768-dim missed query embeddings,
 * labels each cluster with gemini-3.1-flash-lite, refreshes chatbot_query_clusters,
 * and updates cluster_id on chatbot_missed_queries.
 */
export async function POST() {
  try {
    const supabase = getSupabaseServerClient();

    const { data: rawRows, error: fetchError } = await supabase
      .from("chatbot_missed_queries")
      .select(
        "id, query_text, rewritten_query, miss_reason, detected_intent, top_score, embedding, cluster_id, is_resolved, created_at"
      )
      .eq("is_resolved", false)
      .not("embedding", "is", null);

    if (fetchError) {
      throw new Error(
        `Failed to fetch unresolved missed queries: ${fetchError.message}`
      );
    }

    const validRows: ValidMissedQuery[] = [];
    for (const row of (rawRows || []) as MissedQueryRow[]) {
      const vec = parsePgVector(row.embedding);
      if (vec && vec.length === EXPECTED_EMBEDDING_DIM) {
        validRows.push({ ...row, vector: vec });
      }
    }

    if (validRows.length < MIN_QUERIES_FOR_CLUSTERING) {
      return NextResponse.json(
        {
          error: "Collect at least 6 missed queries before running clustering.",
          unresolvedCount: validRows.length,
        },
        { status: 400 }
      );
    }

    const k = Math.min(
      8,
      Math.max(2, Math.floor(Math.sqrt(validRows.length / 2)))
    );

    const vectors = validRows.map((row) => row.vector);
    const { assignments, centroids, iterations } = runKMeans(vectors, k, 50);

    // Group rows by assigned cluster index
    const grouped = new Map<number, ValidMissedQuery[]>();
    for (let i = 0; i < validRows.length; i += 1) {
      const clusterIdx = assignments[i];
      const bucket = grouped.get(clusterIdx);
      if (bucket) {
        bucket.push(validRows[i]);
      } else {
        grouped.set(clusterIdx, [validRows[i]]);
      }
    }

    const apiKey = process.env.GEMINI_API_KEY;
    const ai =
      apiKey && apiKey !== "your_api_key_here"
        ? new GoogleGenAI({ apiKey })
        : null;

    const preparedClusters = await Promise.all(
      Array.from(grouped.entries())
        .filter(([, members]) => members.length > 0)
        .map(async ([clusterIdx, members]) => {
          const centroid = centroids[clusterIdx];
          const sortedByCentroid = [...members].sort(
            (a, b) =>
              euclideanDistance(a.vector, centroid) -
              euclideanDistance(b.vector, centroid)
          );

          const sampleQueries = selectRepresentativeQueries(sortedByCentroid, 5);
          const queryCount = members.length;
          const totalScore = members.reduce((sum, item) => {
            const score =
              typeof item.top_score === "number" && Number.isFinite(item.top_score)
                ? item.top_score
                : 0;
            return sum + score;
          }, 0);
          const avgScore = Number((totalScore / queryCount).toFixed(4));
          const dominantMissReason = computeDominantMissReason(members);

          const label = await labelClusterWithGemini(
            ai,
            sampleQueries,
            avgScore,
            dominantMissReason
          );

          return {
            memberIds: members.map((m) => m.id),
            record: {
              topic_title: label.topic_title,
              summary: label.summary,
              recommended_action: label.recommended_action,
              query_count: queryCount,
              avg_score: avgScore,
              dominant_miss_reason: dominantMissReason,
              sample_queries: sampleQueries,
            },
          };
        })
    );

    // Order clusters by query_count DESC (tie-break by avg_score ASC)
    preparedClusters.sort((a, b) => {
      if (b.record.query_count !== a.record.query_count) {
        return b.record.query_count - a.record.query_count;
      }
      return a.record.avg_score - b.record.avg_score;
    });

    // Clear existing rows in chatbot_query_clusters
    const { error: deleteError } = await supabase
      .from("chatbot_query_clusters")
      .delete()
      .gte("id", 0);

    if (deleteError) {
      throw new Error(
        `Failed to clear previous clusters: ${deleteError.message}`
      );
    }

    // Reset cluster_id on currently unresolved queries before assigning new IDs
    const { error: resetError } = await supabase
      .from("chatbot_missed_queries")
      .update({ cluster_id: null })
      .eq("is_resolved", false);

    if (resetError) {
      throw new Error(
        `Failed to reset missed query cluster assignments: ${resetError.message}`
      );
    }

    // Insert newly generated clusters in descending query_count order
    const { data: insertedClusters, error: insertError } = await supabase
      .from("chatbot_query_clusters")
      .insert(preparedClusters.map((c) => c.record))
      .select("*");

    if (insertError || !insertedClusters) {
      throw new Error(
        `Failed to save generated clusters: ${insertError?.message || "No rows returned"}`
      );
    }

    // Update cluster_id on corresponding rows in chatbot_missed_queries
    await Promise.all(
      insertedClusters.map(async (clusterRow, idx) => {
        const memberIds = preparedClusters[idx]?.memberIds || [];
        if (memberIds.length === 0) return;

        const { error: assignError } = await supabase
          .from("chatbot_missed_queries")
          .update({ cluster_id: clusterRow.id })
          .in("id", memberIds);

        if (assignError) {
          throw new Error(
            `Failed to assign cluster_id=${clusterRow.id}: ${assignError.message}`
          );
        }
      })
    );

    const unresolvedStats = await fetchUnresolvedReasonCounts();

    return NextResponse.json({
      clusters: insertedClusters,
      clusteredCount: validRows.length,
      k,
      iterations,
      unresolvedTotal: unresolvedStats.total,
      unresolvedByReason: unresolvedStats.counts,
    });
  } catch (error) {
    console.error("Error in POST /api/admin/cluster-misses:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to run K-Means clustering.",
      },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/admin/cluster-misses
 * Marks all missed queries in the given cluster as resolved and deletes the cluster card.
 */
export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const clusterId = Number(body?.clusterId);

    if (!Number.isInteger(clusterId) || clusterId <= 0) {
      return NextResponse.json(
        { error: "A valid positive integer 'clusterId' is required." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseServerClient();

    const { data: resolvedRows, error: updateError } = await supabase
      .from("chatbot_missed_queries")
      .update({ is_resolved: true })
      .eq("cluster_id", clusterId)
      .select("id");

    if (updateError) {
      throw new Error(
        `Failed to mark missed queries as resolved: ${updateError.message}`
      );
    }

    const { error: deleteError } = await supabase
      .from("chatbot_query_clusters")
      .delete()
      .eq("id", clusterId);

    if (deleteError) {
      throw new Error(
        `Failed to delete resolved cluster card: ${deleteError.message}`
      );
    }

    const unresolvedStats = await fetchUnresolvedReasonCounts();

    return NextResponse.json({
      ok: true,
      clusterId,
      resolvedCount: resolvedRows?.length ?? 0,
      unresolvedTotal: unresolvedStats.total,
      unresolvedByReason: unresolvedStats.counts,
    });
  } catch (error) {
    console.error("Error in PATCH /api/admin/cluster-misses:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to resolve cluster.",
      },
      { status: 500 }
    );
  }
}
