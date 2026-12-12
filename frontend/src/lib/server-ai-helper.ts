import {
  GEMINI_FALLBACK_MODELS,
  GROQ_FALLBACK_MODELS,
  OPENAI_FALLBACK_MODELS,
  buildModelsToTry,
  filterValidGeminiModels,
  isModelUnavailableStatus,
  sortGeminiDiscoveredModels,
} from '@/lib/ai-model-fallbacks';
import { isUsableApiKey } from '@/lib/rag-embeddings';

export type ServerAIProvider = 'gemini' | 'groq' | 'openai' | 'anthropic' | 'ollama';

export interface ServerAICompletionRequest {
  provider?: ServerAIProvider;
  apiKeys?: string[];
  providerKeys?: Partial<Record<ServerAIProvider, string[]>>;
  model?: string;
  systemPrompt: string;
  userPrompt: string;
  ollamaEndpoint?: string;
  ollamaModel?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface ServerAICompletionResult {
  text: string;
  provider: ServerAIProvider;
  model: string;
}

function getEnvKeys(provider: ServerAIProvider): string[] {
  const candidates: Array<string | undefined> = [];
  if (provider === 'gemini') {
    candidates.push(process.env.GEMINI_API_KEY, process.env.NEXT_PUBLIC_GEMINI_API_KEY);
  } else if (provider === 'groq') {
    candidates.push(process.env.GROQ_API_KEY, process.env.NEXT_PUBLIC_GROQ_API_KEY);
  } else if (provider === 'openai') {
    candidates.push(process.env.OPENAI_API_KEY, process.env.NEXT_PUBLIC_OPENAI_API_KEY);
  } else if (provider === 'anthropic') {
    candidates.push(process.env.ANTHROPIC_API_KEY);
  }
  return candidates.filter((k): k is string => isUsableApiKey(k)).map((k) => k.trim());
}

function isLocalhostEndpoint(endpoint?: string): boolean {
  const clean = (endpoint || 'http://localhost:11434').toLowerCase();
  return clean.includes('localhost') || clean.includes('127.0.0.1') || clean.includes('0.0.0.0');
}

async function callGemini(
  keys: string[],
  model: string,
  systemPrompt: string,
  userPrompt: string,
  temperature: number,
  maxTokens: number
): Promise<ServerAICompletionResult | null> {
  const discovered: string[] = [];
  for (const key of keys) {
    try {
      const listRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${key}`,
        { signal: AbortSignal.timeout(3000) }
      );
      if (listRes.ok) {
        const listData = await listRes.json();
        const valid = filterValidGeminiModels(
          (listData.models || [])
            .filter((m: { supportedGenerationMethods?: string[] }) =>
              (m.supportedGenerationMethods || []).some((method) =>
                method.includes('generateContent')
              )
            )
            .map((m: { name: string }) => m.name.replace(/^models\//, ''))
        );
        if (valid.length > 0) {
          discovered.push(...valid);
          break;
        }
      }
    } catch {}
  }

  const baseModels = buildModelsToTry(model || 'gemini-3.5-flash-lite', GEMINI_FALLBACK_MODELS);
  const models = Array.from(
    new Set([...baseModels.slice(0, 1), ...sortGeminiDiscoveredModels(discovered), ...baseModels])
  ).slice(0, 6);
  const invalidKeys = new Set<string>();
  for (const targetModel of models) {
    for (const key of keys) {
      if (invalidKeys.has(key)) continue;
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${key}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(12000),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
              generationConfig: { temperature, maxOutputTokens: maxTokens },
            }),
          }
        );
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          const msg = err?.error?.message || '';
          if (!isModelUnavailableStatus(res.status, msg) && (res.status === 401 || res.status === 403)) {
            invalidKeys.add(key);
          }
          continue;
        }
        const json = await res.json();
        const parts = json?.candidates?.[0]?.content?.parts;
        const text = Array.isArray(parts)
          ? parts.map((p: { text?: string }) => p?.text || '').join('')
          : '';
        if (text.trim()) {
          return { text: text.trim(), provider: 'gemini', model: targetModel };
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}

async function callOpenAICompatible(
  endpoint: string,
  provider: 'groq' | 'openai',
  keys: string[],
  model: string,
  fallbacks: readonly string[],
  systemPrompt: string,
  userPrompt: string,
  temperature: number,
  maxTokens: number
): Promise<ServerAICompletionResult | null> {
  const models = buildModelsToTry(model, fallbacks);
  for (const targetModel of models) {
    for (const key of keys) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`,
          },
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            model: targetModel,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
            temperature,
            max_tokens: maxTokens,
          }),
        });
        if (!res.ok) continue;
        const json = await res.json();
        const text = json?.choices?.[0]?.message?.content;
        if (typeof text === 'string' && text.trim()) {
          return { text: text.trim(), provider, model: targetModel };
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}

async function callAnthropic(
  keys: string[],
  model: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number
): Promise<ServerAICompletionResult | null> {
  const targetModel = model.includes('claude') ? model : 'claude-3-5-sonnet-20241022';
  for (const key of keys) {
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          model: targetModel,
          max_tokens: maxTokens,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        }),
      });
      if (!res.ok) continue;
      const json = await res.json();
      const text = json?.content?.[0]?.text;
      if (typeof text === 'string' && text.trim()) {
        return { text: text.trim(), provider: 'anthropic', model: targetModel };
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function callOllama(
  endpoint: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  temperature: number
): Promise<ServerAICompletionResult | null> {
  const cleanEndpoint = (endpoint || 'http://localhost:11434').replace(/\/+$/, '');
  try {
    const tagsRes = await fetch(`${cleanEndpoint}/api/tags`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!tagsRes.ok) return null;
    const tagsData = await tagsRes.json();
    const installed: string[] = (tagsData.models || [])
      .map((m: { name: string }) => m.name)
      .filter(Boolean);
    const targetModel =
      installed.find((m) => m === model || m.startsWith(model)) || installed[0];
    if (!targetModel) return null;

    const res = await fetch(`${cleanEndpoint}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        model: targetModel,
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        options: { temperature },
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const text = json?.message?.content;
    if (typeof text === 'string' && text.trim()) {
      return { text: text.trim(), provider: 'ollama', model: targetModel };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Attempts non-streaming AI completion across requested provider, env-configured cloud providers, and local Ollama.
 */
export async function completeWithServerAI(
  req: ServerAICompletionRequest
): Promise<ServerAICompletionResult | null> {
  const temperature = req.temperature ?? 0.35;
  const maxTokens = req.maxTokens ?? 2048;

  const order: ServerAIProvider[] = Array.from(
    new Set<ServerAIProvider>([
      req.provider || 'gemini',
      'groq',
      'gemini',
      'openai',
      'anthropic',
      'ollama',
    ])
  );

  for (const prov of order) {
    const perProviderKeys = Array.isArray(req.providerKeys?.[prov])
      ? req.providerKeys![prov]!
      : [];
    const primaryKeys =
      prov === (req.provider || 'gemini') && Array.isArray(req.apiKeys)
        ? req.apiKeys
        : [];
    const clientKeys = [...primaryKeys, ...perProviderKeys]
      .filter((k) => isUsableApiKey(k))
      .map((k) => k.trim());
    const keys = Array.from(new Set([...clientKeys, ...getEnvKeys(prov)]));

    if (prov === 'gemini' && keys.length > 0) {
      const res = await callGemini(keys, req.model || 'gemini-3.5-flash-lite', req.systemPrompt, req.userPrompt, temperature, maxTokens);
      if (res) return res;
    } else if (prov === 'groq' && keys.length > 0) {
      const res = await callOpenAICompatible(
        'https://api.groq.com/openai/v1/chat/completions',
        'groq',
        keys,
        req.model || 'llama-3.1-8b-instant',
        GROQ_FALLBACK_MODELS,
        req.systemPrompt,
        req.userPrompt,
        temperature,
        maxTokens
      );
      if (res) return res;
    } else if (prov === 'openai' && keys.length > 0) {
      const res = await callOpenAICompatible(
        'https://api.openai.com/v1/chat/completions',
        'openai',
        keys,
        req.model || 'gpt-4o-mini',
        OPENAI_FALLBACK_MODELS,
        req.systemPrompt,
        req.userPrompt,
        temperature,
        maxTokens
      );
      if (res) return res;
    } else if (prov === 'anthropic' && keys.length > 0) {
      const res = await callAnthropic(keys, req.model || 'claude-3-5-sonnet-20241022', req.systemPrompt, req.userPrompt, maxTokens);
      if (res) return res;
    } else if (prov === 'ollama') {
      const endpoint = req.ollamaEndpoint || 'http://localhost:11434';
      if (process.env.VERCEL === '1' && isLocalhostEndpoint(endpoint)) {
        continue;
      }
      const res = await callOllama(
        endpoint,
        req.ollamaModel || req.model || 'llama3.2',
        req.systemPrompt,
        req.userPrompt,
        temperature
      );
      if (res) return res;
    }
  }

  return null;
}

/**
 * Extracts JSON array or object from raw LLM output (handles markdown fences).
 */
export function extractJsonFromAiText<T>(rawText: string): T | null {
  const cleaned = rawText
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const arrMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      try {
        return JSON.parse(arrMatch[0]) as T;
      } catch {}
    }
    const objMatch = cleaned.match(/\{[\s\S]*\}/);
    if (objMatch) {
      try {
        return JSON.parse(objMatch[0]) as T;
      } catch {}
    }
  }
  return null;
}
