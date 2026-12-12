/**
 * Shared Edge-compatible text chunking and vector embedding utilities for RAG.
 */

export function isUsableApiKey(key?: string | null): key is string {
  if (!key) return false;
  const trimmed = key.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return (
    !lower.includes('placeholder') &&
    !lower.startsWith('your-') &&
    !lower.startsWith('your_') &&
    !lower.includes('your-api') &&
    !lower.includes('your_api') &&
    !lower.includes('insert-') &&
    trimmed.length > 10
  );
}

/**
 * Sliding-window text chunker (~500 tokens / 800 chars with overlap).
 */
export function chunkText(text: string, chunkSize: number = 800, overlap: number = 100): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];

  const chunks: string[] = [];
  let startIndex = 0;

  while (startIndex < clean.length) {
    const endIndex = Math.min(startIndex + chunkSize, clean.length);
    const slice = clean.slice(startIndex, endIndex).trim();
    if (slice.length > 0) {
      chunks.push(slice);
    }
    if (endIndex >= clean.length) break;
    startIndex += Math.max(1, chunkSize - overlap);
  }

  return chunks;
}

/**
 * L2-normalizes a vector so cosine similarity (<=> in pgvector) behaves reliably.
 */
function normalizeVector(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

/**
 * Deterministic normalized hashed-trigram 1536d embedding fallback when no embedding API key is set.
 * Preserves lexical token overlap for cosine similarity.
 */
export function deterministicTextEmbedding(text: string): number[] {
  const vector = new Array<number>(1536).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  if (tokens.length === 0) {
    vector[0] = 1;
    return vector;
  }

  for (const token of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % 1536;
    vector[idx] += 1;

    // Also add character bigrams for partial-word matching
    for (let i = 0; i < token.length - 1; i++) {
      const biHash = (token.charCodeAt(i) * 31 + token.charCodeAt(i + 1)) % 1536;
      vector[biHash] += 0.35;
    }
  }

  return normalizeVector(vector);
}

/**
 * Generates a 1536-dimensional embedding vector using OpenAI, Gemini, or normalized lexical fallback.
 */
export async function generateEmbedding(text: string, apiKey?: string): Promise<number[]> {
  // 1. OpenAI text-embedding-3-small (native 1536d)
  const openAiKey =
    (isUsableApiKey(apiKey) && apiKey.startsWith('sk-') ? apiKey.trim() : null) ||
    (isUsableApiKey(process.env.OPENAI_API_KEY) ? process.env.OPENAI_API_KEY!.trim() : null);

  if (openAiKey) {
    try {
      const response = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openAiKey}`,
        },
        body: JSON.stringify({
          model: 'text-embedding-3-small',
          input: text.slice(0, 8000),
        }),
      });

      if (response.ok) {
        const json = await response.json();
        const emb = json?.data?.[0]?.embedding;
        if (Array.isArray(emb) && emb.length === 1536) {
          return emb;
        }
      }
    } catch {
      console.warn('[RAG Embeddings] OpenAI embedding failed, attempting Gemini fallback');
    }
  }

  // 2. Google Gemini text-embedding-004 (768d padded & normalized to 1536d)
  const geminiKey =
    (isUsableApiKey(apiKey) && apiKey.startsWith('AIza') ? apiKey.trim() : null) ||
    (isUsableApiKey(process.env.GEMINI_API_KEY) ? process.env.GEMINI_API_KEY!.trim() : null) ||
    (isUsableApiKey(process.env.NEXT_PUBLIC_GEMINI_API_KEY) ? process.env.NEXT_PUBLIC_GEMINI_API_KEY!.trim() : null);

  if (geminiKey) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${geminiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'models/text-embedding-004',
            content: { parts: [{ text: text.slice(0, 8000) }] },
          }),
        }
      );
      if (response.ok) {
        const json = await response.json();
        const geminiVector = json?.embedding?.values;
        if (Array.isArray(geminiVector) && geminiVector.length > 0) {
          const padded = new Array<number>(1536).fill(0);
          const limit = Math.min(geminiVector.length, 1536);
          for (let i = 0; i < limit; i++) {
            padded[i] = geminiVector[i];
          }
          return normalizeVector(padded);
        }
      }
    } catch {
      console.warn('[RAG Embeddings] Gemini embedding failed, using deterministic lexical fallback');
    }
  }

  // 3. Normalized lexical hash fallback
  return deterministicTextEmbedding(text);
}
