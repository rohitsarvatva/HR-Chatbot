/**
 * Dependency-free K-Means clustering with K-Means++ initialization and Euclidean distance.
 * Pure TypeScript — zero native bindings so Vercel serverless builds cleanly.
 */

export interface KMeansResult {
  assignments: number[];
  centroids: number[][];
  inertia: number;
  iterations: number;
}

/**
 * Parses a pgvector embedding returned by Supabase (either a string like "[0.12,-0.34,...]"
 * or a numeric array) into a validated `number[]`.
 */
export function parsePgVector(raw: unknown): number[] | null {
  if (Array.isArray(raw)) {
    if (
      raw.length > 0 &&
      raw.every((value) => typeof value === "number" && Number.isFinite(value))
    ) {
      return raw as number[];
    }
    return null;
  }

  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (
        Array.isArray(parsed) &&
        parsed.length > 0 &&
        parsed.every((value) => typeof value === "number" && Number.isFinite(value))
      ) {
        return parsed as number[];
      }
    } catch {
      const stripped = trimmed.replace(/^\[/, "").replace(/\]$/, "");
      if (!stripped) return null;
      const parts = stripped.split(",").map((part) => Number(part.trim()));
      if (parts.length > 0 && parts.every((value) => Number.isFinite(value))) {
        return parts;
      }
    }
  }

  return null;
}

export function euclideanDistanceSquared(a: number[], b: number[]): number {
  let sum = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return sum;
}

export function euclideanDistance(a: number[], b: number[]): number {
  return Math.sqrt(euclideanDistanceSquared(a, b));
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function initCentroidsKMeansPlusPlus(
  vectors: number[][],
  k: number,
  rand: () => number
): number[][] {
  const n = vectors.length;
  const centroids: number[][] = [];

  const firstIdx = Math.floor(rand() * n);
  centroids.push([...vectors[firstIdx]]);

  const minDistSq = new Array<number>(n).fill(Infinity);

  for (let c = 1; c < k; c += 1) {
    const latestCentroid = centroids[c - 1];
    let totalWeight = 0;

    for (let i = 0; i < n; i += 1) {
      const dSq = euclideanDistanceSquared(vectors[i], latestCentroid);
      if (dSq < minDistSq[i]) {
        minDistSq[i] = dSq;
      }
      totalWeight += minDistSq[i];
    }

    if (totalWeight <= 0) {
      const fallbackIdx = Math.floor(rand() * n);
      centroids.push([...vectors[fallbackIdx]]);
      continue;
    }

    let threshold = rand() * totalWeight;
    let chosenIdx = n - 1;
    for (let i = 0; i < n; i += 1) {
      threshold -= minDistSq[i];
      if (threshold <= 0) {
        chosenIdx = i;
        break;
      }
    }
    centroids.push([...vectors[chosenIdx]]);
  }

  return centroids;
}

function runSingleKMeans(
  vectors: number[][],
  k: number,
  maxIterations: number,
  seed: number
): KMeansResult {
  const n = vectors.length;
  const dim = vectors[0].length;
  const rand = createSeededRandom(seed);

  const centroids = initCentroidsKMeansPlusPlus(vectors, k, rand);
  const assignments = new Array<number>(n).fill(0);

  let iterations = 0;

  for (let iter = 0; iter < maxIterations; iter += 1) {
    iterations = iter + 1;
    let changed = false;

    // Assignment step: assign each vector to nearest centroid (Euclidean)
    for (let i = 0; i < n; i += 1) {
      let bestCluster = 0;
      let bestDistSq = Infinity;

      for (let c = 0; c < k; c += 1) {
        const dSq = euclideanDistanceSquared(vectors[i], centroids[c]);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestCluster = c;
        }
      }

      if (assignments[i] !== bestCluster) {
        assignments[i] = bestCluster;
        changed = true;
      }
    }

    // Update step: recompute centroids as mean of assigned points
    const sums = Array.from({ length: k }, () => new Array<number>(dim).fill(0));
    const counts = new Array<number>(k).fill(0);

    for (let i = 0; i < n; i += 1) {
      const clusterIdx = assignments[i];
      counts[clusterIdx] += 1;
      const vec = vectors[i];
      const sumVec = sums[clusterIdx];
      for (let d = 0; d < dim; d += 1) {
        sumVec[d] += vec[d];
      }
    }

    for (let c = 0; c < k; c += 1) {
      if (counts[c] === 0) {
        // Re-seed empty cluster with the point farthest from its currently assigned centroid
        let farthestIdx = 0;
        let maxDistSq = -1;
        for (let i = 0; i < n; i += 1) {
          const dSq = euclideanDistanceSquared(vectors[i], centroids[assignments[i]]);
          if (dSq > maxDistSq) {
            maxDistSq = dSq;
            farthestIdx = i;
          }
        }
        centroids[c] = [...vectors[farthestIdx]];
        assignments[farthestIdx] = c;
        changed = true;
      } else {
        const inv = 1 / counts[c];
        const sumVec = sums[c];
        const nextCentroid = new Array<number>(dim);
        for (let d = 0; d < dim; d += 1) {
          nextCentroid[d] = sumVec[d] * inv;
        }
        centroids[c] = nextCentroid;
      }
    }

    if (!changed) {
      break;
    }
  }

  let inertia = 0;
  for (let i = 0; i < n; i += 1) {
    inertia += euclideanDistanceSquared(vectors[i], centroids[assignments[i]]);
  }

  return { assignments, centroids, inertia, iterations };
}

/**
 * Runs K-Means++ clustering with Euclidean distance (max 50 iterations by default).
 * Uses up to 3 seeded restarts on moderate datasets and keeps the lowest-inertia solution
 * for stable, high-quality clusters.
 */
export function runKMeans(
  vectors: number[][],
  k: number,
  maxIterations = 50
): KMeansResult {
  if (!Array.isArray(vectors) || vectors.length === 0) {
    return { assignments: [], centroids: [], inertia: 0, iterations: 0 };
  }

  const safeK = Math.max(1, Math.min(Math.floor(k), vectors.length));
  const restarts = vectors.length <= 1000 ? 3 : 1;

  let best: KMeansResult | null = null;
  for (let r = 0; r < restarts; r += 1) {
    const seed = 104729 + r * 7919 + vectors.length * 31 + safeK * 17;
    const candidate = runSingleKMeans(vectors, safeK, maxIterations, seed);
    if (!best || candidate.inertia < best.inertia) {
      best = candidate;
    }
  }

  return best!;
}
