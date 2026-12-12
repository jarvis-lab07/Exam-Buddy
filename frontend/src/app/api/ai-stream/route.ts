import { NextRequest } from "next/server";
import {
  GEMINI_FALLBACK_MODELS,
  GROQ_FALLBACK_MODELS,
  OLLAMA_FALLBACK_MODELS,
  OPENAI_FALLBACK_MODELS,
  buildModelsToTry,
  filterValidGeminiModels,
  sortGeminiDiscoveredModels,
  isModelUnavailableStatus,
} from "@/lib/ai-model-fallbacks";
import { generateUniversalAcademicResponse } from "@/lib/universal-academic-engine";
import { isUsableApiKey } from "@/lib/rag-embeddings";

export const runtime = "edge";

type ProviderId = "gemini" | "groq" | "openai" | "ollama" | "anthropic";

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface FallbackProviderEntry {
  provider: ProviderId;
  model?: string;
  apiKeys?: string[];
}

interface StreamAttemptResult {
  ok: boolean;
  error?: string;
  model?: string;
}

function getLatestUserMessage(messages: ChatMessage[]): string {
  return [...messages].reverse().find((m) => m.role === "user")?.content || "";
}

const encoder = new TextEncoder();

function sseChunk(text: string): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify({ delta: text })}\n\n`);
}

function sseMeta(provider: ProviderId, model: string, fallbackFrom?: ProviderId): Uint8Array {
  return encoder.encode(
    `data: ${JSON.stringify({ meta: { provider, model, ...(fallbackFrom ? { fallbackFrom } : {}) } })}\n\n`
  );
}

function sseDone(): Uint8Array {
  return encoder.encode(`data: [DONE]\n\n`);
}

function sseError(msg: string): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify({ error: msg })}\n\n`);
}

const GEMINI_SAFETY_SETTINGS = [
  { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" },
];

function isDeadKeyError(status: number, msg: string): boolean {
  if (status === 401 || status === 403) return true;
  const lower = msg.toLowerCase();
  return (
    lower.includes("insufficient_quota") ||
    lower.includes("exceeded your current quota") ||
    lower.includes("billing") ||
    lower.includes("invalid api key") ||
    lower.includes("incorrect api key") ||
    lower.includes("api_key_invalid")
  );
}

function getServerEnvKeys(provider: ProviderId): string[] {
  const candidates: Array<string | undefined> = [];
  if (provider === "gemini") {
    candidates.push(process.env.GEMINI_API_KEY, process.env.NEXT_PUBLIC_GEMINI_API_KEY);
  } else if (provider === "groq") {
    candidates.push(process.env.GROQ_API_KEY, process.env.NEXT_PUBLIC_GROQ_API_KEY);
  } else if (provider === "openai") {
    candidates.push(process.env.OPENAI_API_KEY, process.env.NEXT_PUBLIC_OPENAI_API_KEY);
  } else if (provider === "anthropic") {
    candidates.push(process.env.ANTHROPIC_API_KEY);
  }
  return candidates.filter((k): k is string => isUsableApiKey(k)).map((k) => k.trim());
}

function buildOpenAICompatiblePayload(
  provider: "groq" | "openai",
  targetModel: string,
  messages: ChatMessage[]
) {
  const isReasoning =
    provider === "openai" && /^(o1|o3|o4|gpt-5)/i.test(targetModel.trim());

  if (!isReasoning) {
    return {
      model: targetModel,
      messages,
      temperature: 0.6,
      max_tokens: 2048,
      stream: true,
    };
  }

  // OpenAI reasoning models (o1-mini, o1-preview, o3, etc.) reject temperature != 1 and max_tokens
  const isLegacyO1 = /^o1-(mini|preview)/i.test(targetModel.trim());
  const normalizedMessages = isLegacyO1
    ? messages.map((m) =>
        m.role === "system"
          ? { role: "user" as const, content: `[System Instructions]: ${m.content}` }
          : m
      )
    : messages;

  return {
    model: targetModel,
    messages: normalizedMessages,
    max_completion_tokens: 2048,
    stream: true,
  };
}

async function streamOpenAICompatible(
  provider: "groq" | "openai",
  endpoint: string,
  apiKeys: string[],
  model: string,
  fallbacks: readonly string[],
  messages: ChatMessage[],
  controller: ReadableStreamDefaultController<Uint8Array>
): Promise<StreamAttemptResult> {
  if (apiKeys.length === 0) {
    return { ok: false, error: `No ${provider} API key configured.` };
  }

  const errors: string[] = [];
  const modelsToTry = buildModelsToTry(model, fallbacks);
  const invalidKeys = new Set<string>();

  for (const targetModel of modelsToTry) {
    if (invalidKeys.size >= apiKeys.length) break;

    for (const key of apiKeys) {
      if (invalidKeys.has(key)) continue;

      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${key.trim()}`,
          },
          signal: AbortSignal.timeout(12000),
          body: JSON.stringify(buildOpenAICompatiblePayload(provider, targetModel, messages)),
        });

        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          const msg = err?.error?.message || `HTTP ${res.status}`;
          if (isDeadKeyError(res.status, msg)) {
            invalidKeys.add(key);
            errors.push(`${provider.toUpperCase()} (${targetModel}): ${msg}`);
            continue;
          }
          if (isModelUnavailableStatus(res.status, msg)) {
            console.warn(`[${provider}] Model ${targetModel} unavailable (${res.status}): ${msg}`);
            errors.push(`Model ${targetModel}: ${msg}`);
            break;
          }
          if (res.status === 429) {
            errors.push(`Key ...${key.slice(-4)}: ${msg}`);
            continue;
          }
          errors.push(`${provider.toUpperCase()} (${targetModel}): ${msg}`);
          break;
        }

        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let deltasEnqueued = 0;

        const processLine = (line: string) => {
          const trimmed = line.replace(/^data:\s*/, "").trim();
          if (!trimmed || trimmed === "[DONE]") return;
          try {
            const json = JSON.parse(trimmed);
            const delta = json?.choices?.[0]?.delta?.content;
            if (delta) {
              controller.enqueue(sseChunk(delta));
              deltasEnqueued++;
            }
          } catch {}
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() || "";
          for (const line of lines) {
            processLine(line);
          }
        }

        if (buf.trim()) {
          processLine(buf);
        }

        if (deltasEnqueued > 0) {
          return { ok: true, model: targetModel };
        }
        errors.push(`${provider.toUpperCase()} (${targetModel}): Empty stream response`);
      } catch (err: unknown) {
        errors.push(err instanceof Error ? err.message : "Unknown error");
      }
    }
  }

  return { ok: false, error: errors[0] || `${provider} request failed` };
}

async function streamGemini(
  apiKeys: string[],
  model: string,
  messages: ChatMessage[],
  controller: ReadableStreamDefaultController<Uint8Array>
): Promise<StreamAttemptResult> {
  if (apiKeys.length === 0) {
    return { ok: false, error: "No Gemini API key configured." };
  }

  const errors: string[] = [];
  const systemMsg = messages.find((m) => m.role === "system");
  const chatMsgs = messages.filter((m) => m.role !== "system");
  const contents = chatMsgs.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  // Clean model name - default to current recommended model and auto-upgrade legacy placeholders
  let cleanModel = (model || "gemini-3.5-flash-lite").replace(/^models\//, "").trim();
  if (!cleanModel || cleanModel.includes("3.6")) {
    cleanModel = "gemini-3.5-flash-lite";
  }

  // Dynamic model discovery for keys (filtered & prioritized so newest flash models run first)
  const discoveredModels: string[] = [];
  for (const key of apiKeys) {
    try {
      const listRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${key.trim()}`,
        { signal: AbortSignal.timeout(3000) }
      );
      if (listRes.ok) {
        const listData = await listRes.json();
        const valid = filterValidGeminiModels(
          (listData.models || [])
            .filter((m: any) =>
              (m.supportedGenerationMethods || []).some((method: string) =>
                method.includes("generateContent") || method.includes("streamGenerateContent")
              )
            )
            .map((m: any) => m.name.replace(/^models\//, ""))
        );
        if (valid.length > 0) {
          discoveredModels.push(...valid);
          break;
        }
      }
    } catch {}
  }

  // Prioritize cleanModel, then live-discovered models for this key, then known fallbacks
  const sortedDiscovered = sortGeminiDiscoveredModels(discoveredModels);
  const baseFallbacks = buildModelsToTry(cleanModel, GEMINI_FALLBACK_MODELS);
  const modelsToTry = Array.from(
    new Set([cleanModel, ...sortedDiscovered, ...baseFallbacks])
  ).slice(0, 8);
  const invalidKeys = new Set<string>();

  for (const targetModel of modelsToTry) {
    if (invalidKeys.size >= apiKeys.length) break;

    for (const key of apiKeys) {
      if (invalidKeys.has(key)) continue;
      for (const apiVer of ["v1beta", "v1"]) {
        try {
          const url = `https://generativelanguage.googleapis.com/${apiVer}/models/${targetModel}:streamGenerateContent?alt=sse&key=${key.trim()}`;

          // Format contents according to API version:
          // v1beta supports systemInstruction; v1 requires system instructions prepended to contents.
          const isV1 = apiVer === "v1";
          const requestContents = isV1 && systemMsg
            ? [
                { role: "user", parts: [{ text: `[System Instructions]: ${systemMsg.content}` }] },
                { role: "model", parts: [{ text: "Understood. I will strictly follow the academic guidelines." }] },
                ...contents,
              ]
            : contents;

          const requestBody: any = {
            contents: requestContents,
            safetySettings: GEMINI_SAFETY_SETTINGS,
            generationConfig: { temperature: 0.6, maxOutputTokens: 2048 },
          };

          if (!isV1 && systemMsg) {
            requestBody.systemInstruction = { parts: [{ text: systemMsg.content }] };
          }

          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(12000),
            body: JSON.stringify(requestBody),
          });

          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            const msg = err?.error?.message || `HTTP ${res.status}`;
            if (isModelUnavailableStatus(res.status, msg)) {
              console.warn(`[Gemini ${apiVer}] Model ${targetModel} unavailable (${res.status}): ${msg}`);
              errors.push(`Model ${targetModel} (${apiVer}): ${msg}`);
              if (msg.toLowerCase().includes("no longer available")) {
                break;
              }
              continue;
            }
            if (isDeadKeyError(res.status, msg) || msg.toLowerCase().includes("api key")) {
              invalidKeys.add(key);
              errors.push(`Gemini: ${msg}`);
              break;
            }
            if (res.status === 429) {
              errors.push(`Gemini (${targetModel}): ${msg}`);
              break;
            }
            errors.push(`Gemini (${targetModel} ${apiVer}): ${msg}`);
            continue;
          }

          const reader = res.body!.getReader();
          const decoder = new TextDecoder();
          let buf = "";
          let deltasEnqueued = 0;

          const processLine = (line: string) => {
            const trimmed = line.replace(/^data:\s*/, "").trim();
            if (!trimmed || trimmed === "[DONE]") return;
            try {
              const json = JSON.parse(trimmed);
              const parts = json?.candidates?.[0]?.content?.parts;
              if (Array.isArray(parts)) {
                for (const part of parts) {
                  if (part?.text) {
                    controller.enqueue(sseChunk(part.text));
                    deltasEnqueued++;
                  }
                }
              }
            } catch {}
          };

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split("\n");
            buf = lines.pop() || "";
            for (const line of lines) {
              processLine(line);
            }
          }

          if (buf.trim()) {
            processLine(buf);
          }

          // If stream yielded output, success!
          if (deltasEnqueued > 0) {
            return { ok: true, model: targetModel };
          }

          // Defensive fallback: If stream returned 200 OK but produced 0 text tokens
          // (documented Gemini empty candidate bug / silent STOP anomaly), call non-streaming generateContent!
          console.warn(`[Gemini] Stream returned 0 deltas for ${targetModel} (${apiVer}). Falling back to non-streaming generateContent.`);
          const directUrl = `https://generativelanguage.googleapis.com/${apiVer}/models/${targetModel}:generateContent?key=${key.trim()}`;
          const directRes = await fetch(directUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(10000),
            body: JSON.stringify(requestBody),
          });

          if (directRes.ok) {
            const directData = await directRes.json();
            const parts = directData?.candidates?.[0]?.content?.parts;
            const fullText = Array.isArray(parts)
              ? parts.map((p: any) => p?.text || "").join("")
              : "";
            if (fullText) {
              controller.enqueue(sseChunk(fullText));
              return { ok: true, model: targetModel };
            }
          }
        } catch (err: unknown) {
          errors.push(err instanceof Error ? err.message : "Unknown error");
        }
      }
    }
  }

  return { ok: false, error: errors[0] || "Gemini request failed" };
}

async function streamAnthropic(
  apiKeys: string[],
  model: string,
  messages: ChatMessage[],
  controller: ReadableStreamDefaultController<Uint8Array>
): Promise<StreamAttemptResult> {
  if (apiKeys.length === 0) {
    return { ok: false, error: "No Anthropic API key configured." };
  }

  const errors: string[] = [];
  const systemMsg = messages.find((m) => m.role === "system");
  const chatMsgs = messages.filter((m) => m.role !== "system");
  const targetModel = model.includes("claude") ? model : "claude-3-5-sonnet-20241022";

  for (const key of apiKeys) {
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": key.trim(),
          "anthropic-version": "2023-06-01",
        },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          model: targetModel,
          max_tokens: 2048,
          messages: chatMsgs.map((m) => ({ role: m.role, content: m.content })),
          ...(systemMsg ? { system: systemMsg.content } : {}),
          stream: true,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        const msg = err?.error?.message || `HTTP ${res.status}`;
        errors.push(`Anthropic: ${msg}`);
        continue;
      }

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let deltasEnqueued = 0;

      const processLine = (line: string) => {
        const trimmed = line.replace(/^data:\s*/, "").trim();
        if (!trimmed) return;
        try {
          const json = JSON.parse(trimmed);
          if (json.type === "content_block_delta" && json.delta?.text) {
            controller.enqueue(sseChunk(json.delta.text));
            deltasEnqueued++;
          }
        } catch {}
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const line of lines) {
          processLine(line);
        }
      }

      if (buf.trim()) {
        processLine(buf);
      }

      if (deltasEnqueued > 0) return { ok: true, model: targetModel };
    } catch (err: unknown) {
      errors.push(err instanceof Error ? err.message : "Unknown error");
    }
  }

  return { ok: false, error: errors[0] || "Anthropic request failed" };
}

async function streamOllama(
  endpoint: string,
  model: string,
  messages: ChatMessage[],
  controller: ReadableStreamDefaultController<Uint8Array>
): Promise<StreamAttemptResult> {
  const cleanEndpoint = (endpoint || "http://localhost:11434").replace(/\/+$/, "");
  const isLocalhost =
    cleanEndpoint.toLowerCase().includes("localhost") ||
    cleanEndpoint.toLowerCase().includes("127.0.0.1") ||
    cleanEndpoint.toLowerCase().includes("0.0.0.0");
  if (process.env.VERCEL === "1" && isLocalhost) {
    return { ok: false, error: "Local Ollama is unreachable from hosted deployment." };
  }
  let installed: string[] = [];
  try {
    const tagsRes = await fetch(`${cleanEndpoint}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });
    if (tagsRes.ok) {
      const data = await tagsRes.json();
      installed = (data.models || []).map((m: { name: string }) => m.name).filter(Boolean);
    }
  } catch {}

  let modelsToTry: string[] = [];
  if (installed.length > 0) {
    const requestedMatch = installed.find((m) => m === model || m.startsWith(model));
    modelsToTry = requestedMatch ? [requestedMatch, ...installed] : installed;
  } else {
    modelsToTry = Array.from(new Set([model, ...OLLAMA_FALLBACK_MODELS])).filter(Boolean);
  }

  let lastErr = "";
  for (const targetModel of modelsToTry) {
    try {
      const res = await fetch(`${cleanEndpoint}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          model: targetModel,
          messages,
          stream: true,
          options: {
            temperature: 0.6,
            num_predict: 1024,
          },
        }),
      });

      if (!res.ok) {
        lastErr = `Ollama HTTP ${res.status}`;
        continue;
      }

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let deltasEnqueued = 0;

      const processLine = (line: string) => {
        if (!line.trim()) return;
        try {
          const json = JSON.parse(line);
          const delta = json?.message?.content;
          if (delta) {
            controller.enqueue(sseChunk(delta));
            deltasEnqueued++;
          }
        } catch {}
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const line of lines) {
          processLine(line);
        }
      }

      if (buf.trim()) {
        processLine(buf);
      }

      if (deltasEnqueued > 0) return { ok: true, model: targetModel };
    } catch (err: unknown) {
      lastErr = err instanceof Error ? err.message : "Ollama connection failed";
    }
  }

  return { ok: false, error: lastErr || "Ollama is not responding." };
}

async function attemptProviderStream(
  provider: ProviderId,
  keys: string[],
  model: string,
  messages: ChatMessage[],
  ollamaEndpoint: string,
  ollamaModel: string,
  controller: ReadableStreamDefaultController<Uint8Array>
): Promise<StreamAttemptResult> {
  if (provider === "groq") {
    return streamOpenAICompatible(
      "groq",
      "https://api.groq.com/openai/v1/chat/completions",
      keys,
      model || "llama-3.1-8b-instant",
      GROQ_FALLBACK_MODELS,
      messages,
      controller
    );
  }
  if (provider === "openai") {
    return streamOpenAICompatible(
      "openai",
      "https://api.openai.com/v1/chat/completions",
      keys,
      model || "gpt-4o-mini",
      OPENAI_FALLBACK_MODELS,
      messages,
      controller
    );
  }
  if (provider === "gemini") {
    return streamGemini(keys, model, messages, controller);
  }
  if (provider === "anthropic") {
    return streamAnthropic(keys, model, messages, controller);
  }
  if (provider === "ollama") {
    return streamOllama(ollamaEndpoint, ollamaModel || model, messages, controller);
  }
  return { ok: false, error: `Unknown provider "${provider}"` };
}

export async function POST(req: NextRequest) {
  const body: any = await req.json();
  const {
    provider,
    apiKeys = [],
    apiKey,
    model,
    messages,
    ollamaEndpoint,
    ollamaModel,
    strictProvider = false,
    fallbackProviders = [],
  } = body;

  const resolveKeys = (prov: ProviderId, clientKeys?: string[]): string[] => {
    const cleaned = (Array.isArray(clientKeys) ? clientKeys : [])
      .filter((k): k is string => isUsableApiKey(k))
      .map((k) => k.trim());
    return Array.from(new Set([...cleaned, ...getServerEnvKeys(prov)]));
  };

  const primaryClientKeys: string[] = Array.isArray(apiKeys) && apiKeys.length > 0
    ? apiKeys
    : apiKey
    ? [apiKey]
    : [];

  const attempts: Array<{ provider: ProviderId; model: string; keys: string[] }> = [
    {
      provider,
      model: model || "",
      keys: resolveKeys(provider, primaryClientKeys),
    },
  ];

  if (Array.isArray(fallbackProviders)) {
    for (const fb of fallbackProviders as FallbackProviderEntry[]) {
      if (!fb?.provider || fb.provider === provider) continue;
      const fbKeys = resolveKeys(fb.provider, fb.apiKeys);
      if (fb.provider === "ollama" || fbKeys.length > 0) {
        attempts.push({
          provider: fb.provider,
          model: fb.model || "",
          keys: fbKeys,
        });
      }
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const failureReasons: string[] = [];
        let streamed = false;

        for (let i = 0; i < attempts.length; i++) {
          const attempt = attempts[i];
          const res = await attemptProviderStream(
            attempt.provider,
            attempt.keys,
            attempt.model,
            messages,
            ollamaEndpoint || "http://localhost:11434",
            ollamaModel || attempt.model,
            controller
          );

          if (res.ok) {
            controller.enqueue(
              sseMeta(
                attempt.provider,
                res.model || attempt.model,
                i > 0 ? provider : undefined
              )
            );
            streamed = true;
            break;
          }

          if (res.error) {
            failureReasons.push(res.error);
          }
        }

        if (!streamed) {
          if (strictProvider) {
            const detail = failureReasons.filter(Boolean).join(" | ");
            controller.enqueue(
              sseError(
                detail || `Live provider "${provider}" unavailable or missing valid API key.`
              )
            );
          } else {
            const userMsg = getLatestUserMessage(messages);
            controller.enqueue(sseChunk(generateUniversalAcademicResponse(userMsg)));
          }
        }
      } catch (err: unknown) {
        controller.enqueue(sseError(err instanceof Error ? err.message : "Stream error"));
      } finally {
        controller.enqueue(sseDone());
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
