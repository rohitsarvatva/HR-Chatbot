"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

type MissReason = "LOW_SCORE" | "OUT_OF_SCOPE" | "THUMBS_DOWN";

type RecommendedAction =
  | "ADD_POLICY_DOC"
  | "ADD_SHORTFORM_OR_CHUNK"
  | "RETRAIN_INTENT_CLASSIFIER";

interface ClusterRecord {
  id: number;
  topic_title: string;
  summary: string;
  recommended_action: RecommendedAction | string;
  query_count: number;
  avg_score: number | null;
  dominant_miss_reason: MissReason | string | null;
  sample_queries: string[] | unknown;
  created_at: string | null;
}

interface UnresolvedCounts {
  LOW_SCORE: number;
  OUT_OF_SCOPE: number;
  THUMBS_DOWN: number;
}

interface ToastMessage {
  type: "success" | "error";
  text: string;
}

const MISS_REASON_STYLES: Record<
  string,
  { label: string; badgeClass: string; dotClass: string }
> = {
  LOW_SCORE: {
    label: "LOW_SCORE",
    badgeClass: "bg-amber-50 text-amber-800 border border-amber-200/90",
    dotClass: "bg-amber-500",
  },
  OUT_OF_SCOPE: {
    label: "OUT_OF_SCOPE",
    badgeClass: "bg-indigo-50 text-indigo-800 border border-indigo-200/90",
    dotClass: "bg-indigo-500",
  },
  THUMBS_DOWN: {
    label: "THUMBS_DOWN",
    badgeClass: "bg-rose-50 text-rose-800 border border-rose-200/90",
    dotClass: "bg-rose-500",
  },
};

const ACTION_STYLES: Record<string, { label: string; badgeClass: string }> = {
  ADD_POLICY_DOC: {
    label: "Add Policy Doc",
    badgeClass: "bg-emerald-50 text-emerald-800 border border-emerald-200",
  },
  ADD_SHORTFORM_OR_CHUNK: {
    label: "Add Shortform / Chunk",
    badgeClass: "bg-amber-50 text-amber-800 border border-amber-200",
  },
  RETRAIN_INTENT_CLASSIFIER: {
    label: "Retrain Intent Classifier",
    badgeClass: "bg-violet-50 text-violet-800 border border-violet-200",
  },
};

function normalizeSampleQueries(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  }
  return [];
}

function formatAvgScore(score: number | null | undefined): string {
  if (typeof score !== "number" || !Number.isFinite(score)) {
    return "0.00";
  }
  return score.toFixed(2);
}

export default function AdminInsightsPage() {
  const [clusters, setClusters] = useState<ClusterRecord[]>([]);
  const [unresolvedTotal, setUnresolvedTotal] = useState<number>(0);
  const [unresolvedByReason, setUnresolvedByReason] = useState<UnresolvedCounts>({
    LOW_SCORE: 0,
    OUT_OF_SCOPE: 0,
    THUMBS_DOWN: 0,
  });

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isClustering, setIsClustering] = useState<boolean>(false);
  const [resolvingId, setResolvingId] = useState<number | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const loadInsights = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/admin/cluster-misses", {
        method: "GET",
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Failed to load policy gaps.");
      }
      setClusters(Array.isArray(data.clusters) ? data.clusters : []);
      setUnresolvedTotal(Number(data.unresolvedTotal) || 0);
      setUnresolvedByReason({
        LOW_SCORE: Number(data.unresolvedByReason?.LOW_SCORE) || 0,
        OUT_OF_SCOPE: Number(data.unresolvedByReason?.OUT_OF_SCOPE) || 0,
        THUMBS_DOWN: Number(data.unresolvedByReason?.THUMBS_DOWN) || 0,
      });
    } catch (err) {
      setToast({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load policy gaps.",
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInsights();
  }, [loadInsights]);

  async function handleRunClustering() {
    setIsClustering(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/cluster-misses", {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        const suffix =
          typeof data?.unresolvedCount === "number"
            ? ` (currently ${data.unresolvedCount} with embeddings)`
            : "";
        throw new Error((data?.error || "Clustering failed.") + suffix);
      }
      setClusters(Array.isArray(data.clusters) ? data.clusters : []);
      if (typeof data.unresolvedTotal === "number") {
        setUnresolvedTotal(data.unresolvedTotal);
      }
      if (data.unresolvedByReason) {
        setUnresolvedByReason({
          LOW_SCORE: Number(data.unresolvedByReason.LOW_SCORE) || 0,
          OUT_OF_SCOPE: Number(data.unresolvedByReason.OUT_OF_SCOPE) || 0,
          THUMBS_DOWN: Number(data.unresolvedByReason.THUMBS_DOWN) || 0,
        });
      }
      const clusterCount = Array.isArray(data.clusters) ? data.clusters.length : 0;
      const clusteredCount = Number(data.clusteredCount) || 0;
      setToast({
        type: "success",
        text: `Clustered ${clusteredCount} unresolved queries into ${clusterCount} policy gap${clusterCount === 1 ? "" : "s"}.`,
      });
    } catch (err) {
      setToast({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to run K-Means clustering.",
      });
    } finally {
      setIsClustering(false);
    }
  }

  async function handleMarkResolved(clusterId: number, topicTitle: string) {
    setResolvingId(clusterId);
    setToast(null);
    try {
      const res = await fetch("/api/admin/cluster-misses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clusterId }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Failed to resolve cluster.");
      }
      setClusters((prev) => prev.filter((item) => item.id !== clusterId));
      if (typeof data.unresolvedTotal === "number") {
        setUnresolvedTotal(data.unresolvedTotal);
      }
      if (data.unresolvedByReason) {
        setUnresolvedByReason({
          LOW_SCORE: Number(data.unresolvedByReason.LOW_SCORE) || 0,
          OUT_OF_SCOPE: Number(data.unresolvedByReason.OUT_OF_SCOPE) || 0,
          THUMBS_DOWN: Number(data.unresolvedByReason.THUMBS_DOWN) || 0,
        });
      }
      setToast({
        type: "success",
        text: `Marked "${topicTitle}" resolved (${data.resolvedCount ?? 0} queries cleared).`,
      });
    } catch (err) {
      setToast({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to resolve cluster.",
      });
    } finally {
      setResolvingId(null);
    }
  }

  return (
    <div className="h-dvh w-screen overflow-y-auto bg-[#F3F4F9] text-[#0B2149]">
      {/* Top Header */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200/80 px-4 sm:px-8 py-3.5">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3B558E] hover:text-[#0A1F44] px-2.5 py-1.5 rounded-lg bg-[#F3F4F9] hover:bg-[#E7E9F5] transition-colors shrink-0"
            >
              <svg
                className="w-3.5 h-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15 19l-7-7 7-7"
                />
              </svg>
              <span>Chatbot</span>
            </Link>

            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-[#0A1F44] truncate">
                Policy Gaps &amp; Missed Query Insights
              </h1>
              <p className="text-xs text-[#555A8B] truncate">
                Unsupervised K-Means clustering on 768-dim missed employee queries
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadInsights()}
            disabled={isLoading || isClustering}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#3B558E] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
          >
            <svg
              className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
            <span>Refresh</span>
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-8 py-6 space-y-5">
        {/* Summary Strip */}
        <section
          aria-label="Unresolved Query Summary"
          className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4"
        >
          <div className="space-y-2.5">
            <div className="flex items-baseline gap-2.5">
              <span className="text-3xl font-bold tracking-tight text-[#0A1F44]">
                {isLoading ? "—" : unresolvedTotal}
              </span>
              <span className="text-sm font-semibold text-[#4C6299]">
                Unresolved Missed Queries
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(["LOW_SCORE", "OUT_OF_SCOPE", "THUMBS_DOWN"] as MissReason[]).map(
                (reason) => {
                  const style = MISS_REASON_STYLES[reason];
                  return (
                    <span
                      key={reason}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${style.badgeClass}`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${style.dotClass}`}
                      />
                      <span>{style.label}:</span>
                      <span>{isLoading ? "—" : unresolvedByReason[reason]}</span>
                    </span>
                  );
                }
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void handleRunClustering()}
              disabled={isClustering}
              className="w-full md:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0066CC] hover:bg-[#0055B3] disabled:opacity-60 text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
            >
              {isClustering ? (
                <>
                  <span className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Running K-Means...</span>
                </>
              ) : (
                <>
                  <svg
                    className="w-4 h-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z"
                    />
                  </svg>
                  <span>Run K-Means Clustering</span>
                </>
              )}
            </button>
          </div>
        </section>

        {/* Status / Error Toast */}
        {toast && (
          <div
            role="status"
            className={`rounded-xl px-4 py-3 text-sm font-medium flex items-center justify-between gap-3 border ${
              toast.type === "error"
                ? "bg-rose-50 text-rose-800 border-rose-200"
                : "bg-emerald-50 text-emerald-800 border-emerald-200"
            }`}
          >
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss message"
              className="text-xs font-semibold opacity-70 hover:opacity-100 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Cluster Cards */}
        <section aria-label="Identified Policy Gap Clusters" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wide text-[#555A8B]">
              Identified Policy Gap Clusters ({clusters.length})
            </h2>
            {clusters.length > 0 && (
              <span className="text-xs text-[#6D7797]">
                Ranked by query volume
              </span>
            )}
          </div>

          {isLoading ? (
            <div className="space-y-3">
              {[1, 2].map((skeleton) => (
                <div
                  key={skeleton}
                  className="bg-white rounded-2xl border border-slate-200/80 p-5 animate-pulse space-y-3"
                >
                  <div className="h-5 w-48 bg-slate-200 rounded" />
                  <div className="h-4 w-3/4 bg-slate-100 rounded" />
                  <div className="h-20 w-full bg-slate-100 rounded-xl" />
                </div>
              ))}
            </div>
          ) : clusters.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-2.5">
              <div className="mx-auto w-11 h-11 rounded-2xl bg-[#ECEDF5] text-[#64699A] flex items-center justify-center">
                <svg
                  className="w-5 h-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                  />
                </svg>
              </div>
              <h3 className="text-base font-bold text-[#0A1F44]">
                No Policy Gap Clusters Yet
              </h3>
              <p className="text-sm text-[#4C6299] max-w-md mx-auto">
                Unanswered HR questions, out-of-scope deflections, and thumbs-down
                feedback are logged automatically in the background. Once at least 6
                unresolved queries accumulate, click{" "}
                <strong className="text-[#0A1F44]">Run K-Means Clustering</strong>{" "}
                to group them into actionable policy gaps.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {clusters.map((cluster, idx) => {
                const samples = normalizeSampleQueries(cluster.sample_queries);
                const reasonKey = String(cluster.dominant_miss_reason || "LOW_SCORE");
                const reasonStyle =
                  MISS_REASON_STYLES[reasonKey] || MISS_REASON_STYLES.LOW_SCORE;
                const actionKey = String(cluster.recommended_action || "ADD_POLICY_DOC");
                const actionStyle = ACTION_STYLES[actionKey] || {
                  label: actionKey,
                  badgeClass: "bg-slate-100 text-slate-800 border border-slate-200",
                };
                const isResolving = resolvingId === cluster.id;

                return (
                  <article
                    key={cluster.id}
                    className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-3.5"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                      <div className="space-y-2 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md bg-[#142149] text-white text-xs font-bold">
                            #{idx + 1}
                          </span>
                          <h3 className="text-base sm:text-lg font-bold text-[#0A1F44]">
                            {cluster.topic_title}
                          </h3>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#ECEDF5] text-[#142149] font-semibold">
                            {cluster.query_count}{" "}
                            {cluster.query_count === 1 ? "query" : "queries"}
                          </span>

                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-100 text-[#3B558E] font-semibold">
                            Avg Score: {formatAvgScore(cluster.avg_score)}
                          </span>

                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-semibold ${reasonStyle.badgeClass}`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${reasonStyle.dotClass}`}
                            />
                            {reasonStyle.label}
                          </span>

                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full font-semibold ${actionStyle.badgeClass}`}
                          >
                            {actionStyle.label}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          void handleMarkResolved(cluster.id, cluster.topic_title)
                        }
                        disabled={isResolving || isClustering}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 text-xs font-semibold text-[#142149] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                      >
                        {isResolving ? (
                          <>
                            <span className="h-3.5 w-3.5 border-2 border-[#3B558E] border-t-transparent rounded-full animate-spin" />
                            <span>Resolving...</span>
                          </>
                        ) : (
                          <>
                            <svg
                              className="w-3.5 h-3.5"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M5 13l4 4L19 7"
                              />
                            </svg>
                            <span>Mark Resolved</span>
                          </>
                        )}
                      </button>
                    </div>

                    <p className="text-sm text-[#3B558E] leading-relaxed">
                      {cluster.summary}
                    </p>

                    {samples.length > 0 && (
                      <div className="rounded-xl bg-[#F7F8FC] border border-slate-200/70 px-4 py-3">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#64699A] mb-2">
                          Sample Employee Questions
                        </p>
                        <ul className="space-y-1.5 text-sm text-[#142149]">
                          {samples.map((sample, sampleIdx) => (
                            <li
                              key={`${cluster.id}-sample-${sampleIdx}`}
                              className="flex items-start gap-2"
                            >
                              <span className="text-[#64699A] font-bold select-none">
                                &bull;
                              </span>
                              <span>&ldquo;{sample}&rdquo;</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
