import type { Env } from "./env";

export const EMBEDDING_DIMS = 1024;
export const EMBEDDING_MODEL = "@cf/baai/bge-m3";

function fnv1a(str: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministic 1,024-dimensional unit vector for offline unit tests and CI.
 * Uses unigrams + character trigrams so related words share cosine similarity
 * while unrelated topics remain near-orthogonal.
 */
export function deterministicEmbed(text: string): number[] {
  const vec = new Float64Array(EMBEDDING_DIMS);
  const normalized = text.toLowerCase().replace(/[^a-z0-9\s%]/g, " ");
  const tokens = normalized.split(/\s+/).filter(Boolean);

  for (const tok of tokens) {
    const idx = fnv1a(tok) % EMBEDDING_DIMS;
    vec[idx] += 2.0;

    if (tok.length >= 3) {
      for (let i = 0; i <= tok.length - 3; i++) {
        const tri = tok.slice(i, i + 3);
        const triIdx = fnv1a(tri, 374761393) % EMBEDDING_DIMS;
        vec[triIdx] += 0.6;
      }
    }
  }

  let norm = 0;
  for (let i = 0; i < EMBEDDING_DIMS; i++) {
    norm += vec[i]! * vec[i]!;
  }
  norm = Math.sqrt(norm);
  if (norm === 0) {
    vec[0] = 1;
    return Array.from(vec);
  }
  for (let i = 0; i < EMBEDDING_DIMS; i++) {
    vec[i] = vec[i]! / norm;
  }
  return Array.from(vec);
}

export async function embedTexts(
  env: Pick<Env, "AI" | "USE_TEST_EMBEDDER">,
  texts: string[],
): Promise<number[][]> {
  if (texts.length === 0) return [];

  if (env.USE_TEST_EMBEDDER === "1" || !env.AI) {
    return texts.map((t) => {
      const v = deterministicEmbed(t);
      if (v.length !== EMBEDDING_DIMS) {
        throw new Error(`Expected ${EMBEDDING_DIMS} dims, got ${v.length}`);
      }
      return v;
    });
  }

  const res = (await env.AI.run(EMBEDDING_MODEL, { text: texts })) as {
    data?: number[][];
  };
  const vectors = res?.data;
  if (!Array.isArray(vectors) || vectors.length !== texts.length) {
    throw new Error("Workers AI bge-m3 returned an unexpected embedding payload.");
  }
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== EMBEDDING_DIMS) {
      throw new Error(
        `Embedding dimension mismatch: expected ${EMBEDDING_DIMS}, got ${v?.length}`,
      );
    }
  }
  return vectors;
}

export function toPgVector(vec: number[]): string {
  if (vec.length !== EMBEDDING_DIMS) {
    throw new Error(`Vector must have ${EMBEDDING_DIMS} dimensions.`);
  }
  return `[${vec.join(",")}]`;
}

