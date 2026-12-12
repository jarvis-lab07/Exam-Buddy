// Client-side BYOK (Bring Your Own Key) & Local Ollama AI Service for Exam-Buddy

import {
  GEMINI_FALLBACK_MODELS,
  GROQ_FALLBACK_MODELS,
  OPENAI_FALLBACK_MODELS,
  buildModelsToTry,
  isModelUnavailableStatus,
} from "@/lib/ai-model-fallbacks";
import { encryptApiKeysAes256, decryptApiKeysAes256 } from "@/lib/crypto-keys";

export type AIProvider = "gemini" | "groq" | "openai" | "ollama" | "anthropic";

export interface ProviderMeta {
  id: AIProvider;
  name: string;
  defaultModel: string;
  popularModels: string[];
  tagline: string;
  isFreeTier: boolean;
  isLocal?: boolean;
  getApiKeyUrl: string;
  placeholder: string;
}

export const AI_PROVIDERS: Record<AIProvider, ProviderMeta> = {
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    defaultModel: "gemini-3.5-flash-lite",
    popularModels: [
      "gemini-3.5-flash-lite",
      "gemini-3.5-flash",
      "gemini-2.5-flash",
      "gemini-2.5-pro",
      "gemini-2.0-flash",
    ],
    tagline: "Free tier with 15 RPM • Fast & accurate",
    isFreeTier: true,
    getApiKeyUrl: "https://aistudio.google.com/app/apikey",
    placeholder: "AIzaSy...",
  },
  groq: {
    id: "groq",
    name: "Groq",
    defaultModel: "llama-3.1-8b-instant",
    popularModels: [
      "llama-3.1-8b-instant",
      "llama-3.3-70b-versatile",
      "llama-3.2-90b-vision-preview",
      "mixtral-8x7b-32768",
      "gemma2-9b-it",
      "qwen-qwq-32b",
      "deepseek-r1-distill-llama-70b",
    ],
    tagline: "Ultra-fast cloud inference (500+ tokens/sec)",
    isFreeTier: true,
    getApiKeyUrl: "https://console.groq.com/keys",
    placeholder: "gsk_...",
  },
  ollama: {
    id: "ollama",
    name: "Ollama (Local AI)",
    defaultModel: "llama3:latest",
    popularModels: [],
    tagline: "100% offline & private on your local GPU/CPU",
    isFreeTier: true,
    isLocal: true,
    getApiKeyUrl: "https://ollama.com",
    placeholder: "http://localhost:11434",
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    defaultModel: "gpt-4o-mini",
    popularModels: [
      "gpt-4o-mini",
      "gpt-4o",
      "gpt-4-turbo",
      "gpt-3.5-turbo",
      "o1-mini",
      "o1-preview",
    ],
    tagline: "High reasoning standard for university exams",
    isFreeTier: false,
    getApiKeyUrl: "https://platform.openai.com/api-keys",
    placeholder: "sk-proj-...",
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic Claude",
    defaultModel: "claude-3-5-sonnet",
    popularModels: ["claude-3-5-sonnet", "claude-3-haiku"],
    tagline: "Superior technical reasoning & academic writing",
    isFreeTier: false,
    getApiKeyUrl: "https://console.anthropic.com/settings/keys",
    placeholder: "sk-ant-...",
  },
};

const STORAGE_KEYS: Record<AIProvider, string> = {
  gemini: "exambuddy_key_gemini",
  groq: "exambuddy_key_groq",
  openai: "exambuddy_key_openai",
  ollama: "exambuddy_ollama_endpoint",
  anthropic: "exambuddy_key_anthropic",
};

// Multi-key storage (arrays of keys for rotation)
const MULTI_KEY_STORAGE: Record<AIProvider, string> = {
  gemini: "exambuddy_keys_gemini",
  groq: "exambuddy_keys_groq",
  openai: "exambuddy_keys_openai",
  ollama: "exambuddy_keys_ollama",
  anthropic: "exambuddy_keys_anthropic",
};

const ENCRYPTED_KEY_STORAGE: Record<AIProvider, string> = {
  gemini: "exambuddy_keys_gemini_enc",
  groq: "exambuddy_keys_groq_enc",
  openai: "exambuddy_keys_openai_enc",
  ollama: "exambuddy_keys_ollama_enc",
  anthropic: "exambuddy_keys_anthropic_enc",
};

const decryptedKeyCache = new Map<AIProvider, string[]>();
let hydrationStarted = false;

export const AI_KEYS_UPDATED_EVENT = "exambuddy_ai_keys_updated";

function notifyAiKeysUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AI_KEYS_UPDATED_EVENT));
  }
}

export async function hydrateEncryptedApiKeys(): Promise<void> {
  if (typeof window === "undefined") return;
  const providers: AIProvider[] = ["gemini", "groq", "openai", "anthropic"];
  let loadedAny = false;

  await Promise.all(
    providers.map(async (provider) => {
      try {
        const encRaw = localStorage.getItem(ENCRYPTED_KEY_STORAGE[provider]);
        if (encRaw) {
          const decrypted = await decryptApiKeysAes256(encRaw);
          decryptedKeyCache.set(provider, decrypted);
          if (decrypted.length > 0) loadedAny = true;
          return;
        }

        // Auto-migrate legacy plaintext keys to AES-256-GCM encrypted storage
        const rawMulti = localStorage.getItem(MULTI_KEY_STORAGE[provider]);
        const legacySingle = localStorage.getItem(STORAGE_KEYS[provider]);
        const parsed: string[] = rawMulti ? JSON.parse(rawMulti) : [];
        if (legacySingle && !parsed.includes(legacySingle)) parsed.unshift(legacySingle);
        const cleaned = parsed.map((k) => k.trim()).filter(Boolean);
        if (cleaned.length > 0) {
          decryptedKeyCache.set(provider, cleaned);
          loadedAny = true;
          const cipher = await encryptApiKeysAes256(cleaned);
          localStorage.setItem(ENCRYPTED_KEY_STORAGE[provider], cipher);
          localStorage.removeItem(MULTI_KEY_STORAGE[provider]);
          localStorage.removeItem(STORAGE_KEYS[provider]);
        }
      } catch {}
    })
  );

  if (loadedAny) {
    notifyAiKeysUpdated();
  }
}

if (typeof window !== "undefined" && !hydrationStarted) {
  hydrationStarted = true;
  void hydrateEncryptedApiKeys();
}

export function getStoredApiKeys(provider: AIProvider): string[] {
  let keys: string[] = [];
  if (typeof window !== "undefined") {
    const cached = decryptedKeyCache.get(provider);
    if (cached && cached.length > 0) {
      keys = [...cached];
    } else {
      try {
        const raw = localStorage.getItem(MULTI_KEY_STORAGE[provider]);
        const parsed: string[] = raw ? JSON.parse(raw) : [];
        const legacy = localStorage.getItem(STORAGE_KEYS[provider]);
        if (legacy && !parsed.includes(legacy)) parsed.unshift(legacy);
        keys = parsed.filter(Boolean);
      } catch {
        const legacy = localStorage.getItem(STORAGE_KEYS[provider]);
        if (legacy) keys = [legacy];
      }
    }
  }

  // Fallback to process.env environment variables if available
  if (provider === "gemini") {
    const envKey = process.env.NEXT_PUBLIC_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
    if (envKey && !envKey.includes("your-") && !envKey.includes("placeholder") && !keys.includes(envKey)) {
      keys.push(envKey.trim());
    }
  } else if (provider === "openai") {
    const envKey = process.env.NEXT_PUBLIC_OPENAI_API_KEY || process.env.OPENAI_API_KEY;
    if (envKey && !keys.includes(envKey)) {
      keys.push(envKey.trim());
    }
  } else if (provider === "groq") {
    const envKey = process.env.NEXT_PUBLIC_GROQ_API_KEY || process.env.GROQ_API_KEY;
    if (envKey && !keys.includes(envKey)) {
      keys.push(envKey.trim());
    }
  }

  return keys;
}

export function saveApiKeys(provider: AIProvider, keys: string[]): void {
  if (typeof window === "undefined") return;
  const cleaned = keys.map((k) => k.trim()).filter(Boolean);
  decryptedKeyCache.set(provider, cleaned);

  // Remove plaintext keys from localStorage and store AES-256-GCM encrypted payload
  localStorage.removeItem(MULTI_KEY_STORAGE[provider]);
  localStorage.removeItem(STORAGE_KEYS[provider]);

  if (cleaned.length === 0) {
    localStorage.removeItem(ENCRYPTED_KEY_STORAGE[provider]);
    notifyAiKeysUpdated();
    return;
  }

  notifyAiKeysUpdated();
  void encryptApiKeysAes256(cleaned).then((cipher) => {
    localStorage.setItem(ENCRYPTED_KEY_STORAGE[provider], cipher);
  });
}

export const OLLAMA_MODEL_KEY = "exambuddy_ollama_model";
const ACTIVE_PROVIDER_KEY = "exambuddy_active_provider";

// Per-provider custom model selection storage
const MODEL_SELECTION_KEY_PREFIX = "exambuddy_model_";

export function getSelectedModel(provider: AIProvider): string {
  if (typeof window === "undefined") return AI_PROVIDERS[provider].defaultModel;
  if (provider === "ollama") return getOllamaModel();
  const stored = localStorage.getItem(`${MODEL_SELECTION_KEY_PREFIX}${provider}`);
  if (
    stored &&
    provider === "gemini" &&
    (stored.includes("3.6") || stored === "gemini-1.5-flash" || stored === "gemini-2.5-flash")
  ) {
    const updated = AI_PROVIDERS.gemini.defaultModel;
    saveSelectedModel("gemini", updated);
    return updated;
  }
  return stored || AI_PROVIDERS[provider].defaultModel;
}

export function saveSelectedModel(provider: AIProvider, model: string): void {
  if (typeof window === "undefined") return;
  if (provider === "ollama") {
    saveOllamaModel(model);
    return;
  }
  const trimmed = model.trim();
  if (trimmed) {
    localStorage.setItem(`${MODEL_SELECTION_KEY_PREFIX}${provider}`, trimmed);
  } else {
    localStorage.removeItem(`${MODEL_SELECTION_KEY_PREFIX}${provider}`);
  }
  notifyAiKeysUpdated();
}

export interface StoredKeys {
  gemini?: string;
  groq?: string;
  openai?: string;
  ollama?: string;
  anthropic?: string;
}

// ----------------- Storage Helpers -----------------

export function getStoredApiKey(provider: AIProvider): string {
  if (provider === "ollama") {
    if (typeof window === "undefined") return "http://localhost:11434";
    return localStorage.getItem(STORAGE_KEYS.ollama) || "http://localhost:11434";
  }
  const keys = getStoredApiKeys(provider);
  return keys[0] || "";
}

export function saveApiKey(provider: AIProvider, key: string): void {
  if (typeof window === "undefined") return;
  if (provider === "ollama") {
    saveOllamaEndpoint(key);
    return;
  }
  const trimmed = key.trim();
  saveApiKeys(provider, trimmed ? [trimmed] : []);
}

export function getOllamaEndpoint(): string {
  if (typeof window === "undefined") return "http://localhost:11434";
  return localStorage.getItem(STORAGE_KEYS.ollama) || "http://localhost:11434";
}

export function saveOllamaEndpoint(endpoint: string): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_KEYS.ollama, endpoint.trim() || "http://localhost:11434");
}

export function getOllamaModel(): string {
  if (typeof window === "undefined") return "llama3:latest";
  return localStorage.getItem(OLLAMA_MODEL_KEY) || "llama3:latest";
}

export function saveOllamaModel(model: string): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(OLLAMA_MODEL_KEY, model.trim());
}

export function getAllStoredKeys(): StoredKeys {
  if (typeof window === "undefined") return {};
  return {
    gemini: getStoredApiKey("gemini") || undefined,
    groq: getStoredApiKey("groq") || undefined,
    openai: getStoredApiKey("openai") || undefined,
    anthropic: getStoredApiKey("anthropic") || undefined,
    ollama: localStorage.getItem(STORAGE_KEYS.ollama) || undefined,
  };
}

export function getActiveProvider(): AIProvider {
  if (typeof window === "undefined") return "gemini";
  const stored = localStorage.getItem(ACTIVE_PROVIDER_KEY) as AIProvider;
  if (stored && AI_PROVIDERS[stored]) {
    return stored;
  }
  for (const prov of ["gemini", "groq", "openai", "anthropic"] as AIProvider[]) {
    if (getStoredApiKey(prov)) return prov;
  }
  if (localStorage.getItem(STORAGE_KEYS.ollama)) return "ollama";
  return "gemini";
}

export function setActiveProvider(provider: AIProvider): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(ACTIVE_PROVIDER_KEY, provider);
  notifyAiKeysUpdated();
}

export function getConfiguredFallbackProviders(
  primaryProvider: AIProvider
): Array<{ provider: AIProvider; model: string; apiKeys: string[] }> {
  const order: AIProvider[] = ["gemini", "groq", "openai", "anthropic", "ollama"];
  const result: Array<{ provider: AIProvider; model: string; apiKeys: string[] }> = [];

  for (const prov of order) {
    if (prov === primaryProvider) continue;
    if (prov === "ollama") {
      if (typeof window !== "undefined" && localStorage.getItem(STORAGE_KEYS.ollama)) {
        result.push({ provider: "ollama", model: getOllamaModel(), apiKeys: [] });
      }
      continue;
    }
    const keys = getStoredApiKeys(prov);
    if (keys.length > 0) {
      result.push({ provider: prov, model: getSelectedModel(prov), apiKeys: keys });
    }
  }

  return result;
}

// ----------------- Validation & Local Inspection -----------------

export async function fetchOllamaModels(endpoint?: string): Promise<{
  success: boolean;
  models: { name: string; sizeMb?: number }[];
  error?: string;
}> {
  try {
    const cleanEndpoint = (endpoint || getOllamaEndpoint()).trim();
    const res = await fetch("/api/ollama", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "tags",
        endpoint: cleanEndpoint,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      return { success: false, models: [], error: data.error || "Failed to reach Ollama" };
    }
    return { success: true, models: data.models || [] };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Network error";
    return { success: false, models: [], error: msg };
  }
}

export async function validateApiKey(
  provider: AIProvider,
  key: string
): Promise<{ valid: boolean; error?: string }> {
  const trimmed = key.trim();

  // Ollama validation
  if (provider === "ollama") {
    try {
      const endpoint = trimmed || getOllamaEndpoint();
      const res = await fetch("/api/ollama", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ping", endpoint }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return {
          valid: false,
          error:
            data.error ||
            "Could not reach Ollama at " +
              endpoint +
              ". Run `ollama serve` in your terminal to start it.",
        };
      }
      return { valid: true };
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : "Connection failed";
      return { valid: false, error: errorMsg };
    }
  }

  if (!trimmed) {
    return { valid: false, error: "API key cannot be empty" };
  }

  try {
    if (provider === "gemini") {
      let lastMessage = "";
      for (const apiVer of ["v1beta", "v1"]) {
        try {
          const listRes = await fetch(`https://generativelanguage.googleapis.com/${apiVer}/models?key=${trimmed}`);
          if (listRes.ok) return { valid: true };
        } catch {}
      }
      const modelsToTry = buildModelsToTry(AI_PROVIDERS.gemini.defaultModel, GEMINI_FALLBACK_MODELS);
      for (const targetModel of modelsToTry) {
        for (const apiVer of ["v1beta", "v1"]) {
          const url = `https://generativelanguage.googleapis.com/${apiVer}/models/${targetModel}:generateContent?key=${trimmed}`;
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: "Hello" }] }],
              generationConfig: { maxOutputTokens: 5 },
            }),
          });
          if (res.ok) return { valid: true };
          const data = await res.json().catch(() => ({}));
          lastMessage = data?.error?.message || `HTTP ${res.status}: Invalid Gemini API Key`;
          if (isModelUnavailableStatus(res.status, lastMessage)) {
            console.warn(`[Gemini ${apiVer}] Model ${targetModel} unavailable (${res.status}): ${lastMessage}`);
            continue;
          }
          return { valid: false, error: lastMessage };
        }
      }
      return { valid: false, error: lastMessage || "All Gemini models failed validation" };
    }

    if (provider === "groq") {
      const modelsToTry = buildModelsToTry(getSelectedModel("groq"), GROQ_FALLBACK_MODELS);
      let lastMessage = "";
      for (const targetModel of modelsToTry) {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${trimmed}`,
          },
          body: JSON.stringify({
            model: targetModel,
            messages: [{ role: "user", content: "hi" }],
            max_tokens: 5,
          }),
        });
        if (res.ok) return { valid: true };
        const data = await res.json().catch(() => ({}));
        lastMessage = data?.error?.message || `HTTP ${res.status}: Invalid Groq API Key`;
        if (isModelUnavailableStatus(res.status)) {
          console.warn(`[Groq] Model ${targetModel} unavailable (${res.status}): ${lastMessage}`);
          continue;
        }
        return { valid: false, error: lastMessage };
      }
      return { valid: false, error: lastMessage || "All Groq models failed validation" };
    }

    if (provider === "openai") {
      const modelsToTry = buildModelsToTry("gpt-4o-mini", OPENAI_FALLBACK_MODELS);
      let lastMessage = "";
      for (const targetModel of modelsToTry) {
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${trimmed}`,
          },
          body: JSON.stringify({
            model: targetModel,
            messages: [{ role: "user", content: "hi" }],
            max_tokens: 5,
          }),
        });
        if (res.ok) return { valid: true };
        const data = await res.json().catch(() => ({}));
        lastMessage = data?.error?.message || `HTTP ${res.status}: Invalid OpenAI API Key`;
        if (isModelUnavailableStatus(res.status)) {
          console.warn(`[OpenAI] Model ${targetModel} unavailable (${res.status}): ${lastMessage}`);
          continue;
        }
        return { valid: false, error: lastMessage };
      }
      return { valid: false, error: lastMessage || "All OpenAI models failed validation" };
    }

    if (provider === "anthropic") {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": trimmed,
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({
          model: "claude-3-5-sonnet-20241022",
          max_tokens: 5,
          messages: [{ role: "user", content: "hi" }],
        }),
      });
      if (res.ok) return { valid: true };
      const data = await res.json().catch(() => ({}));
      return { valid: false, error: data?.error?.message || `HTTP ${res.status}: Invalid Anthropic API Key` };
    }

    return { valid: false, error: "Unknown provider" };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : "Network error during validation";
    return { valid: false, error: errorMsg };
  }
}

// ----------------- AI Search / Tutor Query -----------------

export interface AISearchResult {
  query: string;
  provider: AIProvider;
  model: string;
  scopeTitle: string;
  markdown: string;
  latencyMs: number;
  isMockDemo: boolean;
}

export interface SearchOptions {
  query: string;
  scopeId?: string;
  scopeTitle?: string;
  syllabusContext?: string;
}

export async function executeAISearch(options: SearchOptions): Promise<AISearchResult> {
  const startTime = Date.now();
  await hydrateEncryptedApiKeys();
  const provider = getActiveProvider();
  const primaryKeys = provider === "ollama" ? [] : getStoredApiKeys(provider);
  const fallbackProviders = getConfiguredFallbackProviders(provider);
  const hasAnyKey =
    provider === "ollama" ||
    primaryKeys.length > 0 ||
    fallbackProviders.some((f) => f.provider === "ollama" || f.apiKeys.length > 0);
  const scopeTitle = options.scopeTitle || "Entire Semester Syllabus";

  // Build curriculum system prompt
  const systemPrompt = `You are Exam-Buddy AI Tutor, an elite university academic assistant.
Your goal is to answer student queries with precision, high visual structure, and exam-oriented clarity.

ACTIVE SCOPE: "${scopeTitle}"
${options.syllabusContext ? `RELEVANT COURSE TOPICS:\n${options.syllabusContext}` : ""}

FORMAT YOUR RESPONSE IN CLEAN MARKDOWN WITH THESE EXACT SECTIONS:
### 🎯 Executive Summary
(2-3 punchy sentences defining the concept and core mechanism.)

### 📝 Exam-Ready Solution / Breakdown
(Step-by-step explanation, chemical/mathematical equation or architecture diagram if applicable.)

### ⚡ Key Formulas & Complexity
(Essential formulas, laws, or syntax snippets.)

### ⚠️ Common Exam Pitfalls & Examiner Traps
(2-3 common mistakes students make that lose marks.)

### 💡 Likely Exam Questions (PYQ)
(2 likely exam questions on this topic.)`;

  const effectiveSystemPrompt =
    provider === "ollama"
      ? `You are Exam-Buddy AI Tutor. Provide a direct, exam-oriented explanation for: "${options.query}".
FORMAT IN 4 CONCISE SECTIONS:
### 🎯 Executive Summary
(2-3 clear sentences with definition and function.)

### 📝 Exam-Ready Solution / Breakdown
(Step-by-step explanation, stages, and reactions/working principle.)

### ⚡ Key Formulas & Equations
(Essential equations, chemical reaction formulas, or laws.)

### ⚠️ Common Exam Pitfalls & Mistakes
(Common student misconceptions in university exams.)`
      : systemPrompt;

  try {
    let usedProvider: AIProvider = provider;
    let modelName = getSelectedModel(provider);

    const res = await fetch("/api/ai-stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        apiKeys: primaryKeys,
        model: modelName,
        strictProvider: hasAnyKey,
        fallbackProviders,
        messages: [
          { role: "system", content: effectiveSystemPrompt },
          { role: "user", content: options.query },
        ],
        ollamaEndpoint: getOllamaEndpoint(),
        ollamaModel: getOllamaModel(),
      }),
    });

    if (!res.body) {
      throw new Error("No response body from AI service.");
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let markdown = "";
    let streamError = "";

    const processLine = (line: string) => {
      const raw = line.replace(/^data:\s*/, "").trim();
      if (!raw || raw === "[DONE]") return;
      try {
        const json = JSON.parse(raw);
        if (json.error) {
          streamError = json.error;
        } else if (json.delta) {
          markdown += json.delta;
        } else if (json.meta) {
          if (json.meta.provider) usedProvider = json.meta.provider as AIProvider;
          if (json.meta.model) modelName = json.meta.model;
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

    if (streamError) {
      throw new Error(streamError);
    }

    if (!markdown.trim()) {
      throw new Error("No response was received from the configured AI providers.");
    }

    return {
      query: options.query,
      provider: usedProvider,
      model: modelName,
      scopeTitle,
      markdown: markdown.trim(),
      latencyMs: Date.now() - startTime,
      isMockDemo: !hasAnyKey,
    };
  } catch (error: unknown) {
    console.error("AI Search API failed:", error);
    const errorMsg = error instanceof Error ? error.message : "Unknown API error";
    return {
      query: options.query,
      provider,
      model: `${AI_PROVIDERS[provider].name} (Error)`,
      scopeTitle,
      markdown: `### ⚠️ Could Not Complete AI Query
  
**Error Details:** ${errorMsg}

#### 💡 Troubleshooting:
- If using **Ollama**, verify that Ollama is running in your background (\`ollama serve\`) and that your model is active.
- If using **Cloud Providers** (Gemini, Groq, OpenAI), verify your API key and quota/billing in the top header.
- You can switch to **Google Gemini (Free)** in 1 click using the API Key button in the header.`,
      latencyMs: Date.now() - startTime,
      isMockDemo: true,
    };
  }
}
