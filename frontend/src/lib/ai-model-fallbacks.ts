/** Provider model fallback chains used by streaming + search so deprecated IDs never hard-fail. */

export const GROQ_FALLBACK_MODELS = [
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "gemma2-9b-it",
  "mixtral-8x7b-32768",
] as const;

export const GEMINI_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-3-flash-preview",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
  "gemini-2.5-pro",
] as const;

const EXCLUDED_GEMINI_MODEL_FRAGMENTS = [
  "embedding",
  "imagen",
  "veo",
  "tts",
  "audio",
  "aqa",
  "robotics",
  "computer-use",
  "learnlm",
  "gemma",
  "gemini-1.0",
];

export function filterValidGeminiModels(models: string[]): string[] {
  return models.filter((name) => {
    const lower = name.toLowerCase();
    return (
      lower.startsWith("gemini") &&
      !EXCLUDED_GEMINI_MODEL_FRAGMENTS.some((frag) => lower.includes(frag))
    );
  });
}

function getGeminiModelPriority(name: string): number {
  const lower = name.toLowerCase();
  if (lower.includes("3.5-flash-lite")) return 100;
  if (lower.includes("3.5-flash")) return 95;
  if (lower.includes("3.5")) return 90;
  if (lower.includes("3-flash") || lower.includes("3.0-flash")) return 85;
  if (lower.includes("3-") || lower.includes("3.0")) return 80;
  if (lower.includes("2.5-flash-lite")) return 70;
  if (lower.includes("2.5-flash")) return 65;
  if (lower.includes("2.5")) return 60;
  if (lower.includes("2.0-flash")) return 50;
  if (lower.includes("flash")) return 40;
  return 10;
}

export function sortGeminiDiscoveredModels(models: string[]): string[] {
  return Array.from(new Set(models)).sort(
    (a, b) => getGeminiModelPriority(b) - getGeminiModelPriority(a)
  );
}

export const OPENAI_FALLBACK_MODELS = ["gpt-4o-mini", "gpt-3.5-turbo", "gpt-4o"] as const;

export const OLLAMA_FALLBACK_MODELS = ["llama3:latest", "llama3.2:latest", "mistral:latest"] as const;

export function buildModelsToTry(
  requested: string | undefined,
  fallbacks: readonly string[]
): string[] {
  return Array.from(new Set([requested, ...fallbacks].filter(Boolean) as string[]));
}

export function isModelUnavailableStatus(status: number, errorMsg?: string): boolean {
  if (status === 404) return true;
  if (errorMsg) {
    const lower = errorMsg.toLowerCase();
    if (
      lower.includes("no longer available") ||
      lower.includes("deprecated") ||
      lower.includes("is not found") ||
      lower.includes("not supported for generatecontent") ||
      lower.includes("model not found") ||
      lower.includes("does not exist")
    ) {
      return true;
    }
    if (status === 400) {
      if (
        lower.includes("api key") ||
        lower.includes("api_key") ||
        lower.includes("permission") ||
        lower.includes("unauthorized") ||
        lower.includes("quota")
      ) {
        return false;
      }
      return true;
    }
  } else if (status === 400) {
    return true;
  }
  return false;
}
