import { GoogleGenAI } from "@google/genai";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

export type MissReason = "LOW_SCORE" | "OUT_OF_SCOPE" | "THUMBS_DOWN";

export interface LogMissedQueryParams {
  queryText: string;
  rewrittenQuery?: string | null;
  missReason: MissReason;
  detectedIntent?: string | null;
  topScore?: number | null;
  embedding?: number[] | null;
}

const EMBEDDING_MODEL = "gemini-embedding-001";
const EMBEDDING_DIMENSION = 768;

function isValidEmbeddingVector(vec: unknown): vec is number[] {
  return (
    Array.isArray(vec) &&
    vec.length === EMBEDDING_DIMENSION &&
    vec.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

async function generateMissedQueryEmbedding(text: string): Promise<number[] | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "your_api_key_here") {
    return null;
  }

  const cleaned = text.trim();
  if (!cleaned) {
    return null;
  }

  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: cleaned,
    config: {
      taskType: "RETRIEVAL_QUERY",
      outputDimensionality: EMBEDDING_DIMENSION,
    },
  });

  const values =
    response?.embeddings?.[0]?.values ??
    (response as { embedding?: { values?: number[] } })?.embedding?.values;

  if (!isValidEmbeddingVector(values)) {
    return null;
  }

  return values;
}

/**
 * Formats a 768-dimensional float vector into the canonical Postgres pgvector
 * string representation (`[0.123,-0.456,...]`) accepted by Supabase PostgREST.
 */
export function formatPgVector(embedding: number[] | null | undefined): string | null {
  if (!isValidEmbeddingVector(embedding)) {
    return null;
  }
  return JSON.stringify(embedding);
}

/**
 * Non-blocking logger for missed / unresolved employee queries.
 * Designed to be invoked via `after(() => logMissedQuery(...))` or `void logMissedQuery(...)`
 * so it adds 0ms latency to chat responses and never throws into callers.
 */
export async function logMissedQuery({
  queryText,
  rewrittenQuery = null,
  missReason,
  detectedIntent = null,
  topScore = 0,
  embedding = null,
}: LogMissedQueryParams): Promise<void> {
  try {
    const cleanedQuery = typeof queryText === "string" ? queryText.trim() : "";
    if (!cleanedQuery) {
      return;
    }

    if (
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY
    ) {
      return;
    }

    const cleanedRewritten =
      typeof rewrittenQuery === "string" && rewrittenQuery.trim()
        ? rewrittenQuery.trim()
        : null;

    let resolvedEmbedding: number[] | null = isValidEmbeddingVector(embedding)
      ? embedding
      : null;

    if (!resolvedEmbedding) {
      try {
        const textToEmbed = cleanedRewritten || cleanedQuery;
        resolvedEmbedding = await generateMissedQueryEmbedding(textToEmbed);
      } catch (embedErr) {
        console.warn(
          "[MissedQueryLogger] Embedding generation failed; logging without vector:",
          embedErr instanceof Error ? embedErr.message : embedErr
        );
      }
    }

    const numericScore =
      typeof topScore === "number" && Number.isFinite(topScore)
        ? Number(Math.max(0, Math.min(1, topScore)).toFixed(4))
        : 0;

    const supabase = getSupabaseServerClient();
    const { error } = await supabase.from("chatbot_missed_queries").insert({
      query_text: cleanedQuery,
      rewritten_query: cleanedRewritten,
      miss_reason: missReason,
      detected_intent: detectedIntent || null,
      top_score: numericScore,
      embedding: formatPgVector(resolvedEmbedding),
      is_resolved: false,
    });

    if (error) {
      console.warn(
        `[MissedQueryLogger] Supabase insert failed (${missReason}):`,
        error.message
      );
    }
  } catch (err) {
    console.warn(
      "[MissedQueryLogger] Unexpected logging error:",
      err instanceof Error ? err.message : err
    );
  }
}
