/** Provider model fallback chains used by streaming + search so deprecated IDs never hard-fail. */

export const GROQ_FALLBACK_MODELS = [
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "gemma2-9b-it",
  "mixtral-8x7b-32768",
] as const;

export const GEMINI_FALLBACK_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash-lite",
  "gemini-2.5-pro",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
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
  if (status === 400) {
    if (errorMsg) {
      const lower = errorMsg.toLowerCase();
      if (
        lower.includes("api key") ||
        lower.includes("api_key") ||
        lower.includes("permission") ||
        lower.includes("unauthorized") ||
        lower.includes("quota")
      ) {
        return false;
      }
    }
    return true;
  }
  return false;
}
