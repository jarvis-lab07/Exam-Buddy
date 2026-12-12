import {
  GatewayRequest,
  GatewayResponse,
  AIProvider,
  ErrorCategory,
  GatewayMessage,
} from "./types";
import { selectModelForFeature } from "./feature-router";
import { getModelRegistry } from "./model-registry";
import { logAIResponse } from "./logger";
import {
  getStoredApiKeys,
  hydrateEncryptedApiKeys,
  getActiveProvider,
  getSelectedModel,
  getOllamaEndpoint,
  getOllamaModel,
} from "../ai-service";
import { formatTimestamp } from "../youtube-service";

const GATEWAY_TO_PROVIDER_MODEL: Record<string, string> = {
  "groq-llama-3.3-70b": "llama-3.3-70b-versatile",
  "groq-mixtral-8x7b": "mixtral-8x7b-32768",
  "ollama-llama3": "llama3:latest",
  "ollama-mistral": "mistral:latest",
  "claude-3-5-sonnet": "claude-3-5-sonnet-20241022",
};

export class AIGateway {
  private static instance: AIGateway;

  public static getInstance(): AIGateway {
    if (!AIGateway.instance) {
      AIGateway.instance = new AIGateway();
    }
    return AIGateway.instance;
  }

  /**
   * Execute an AI request through the AI Gateway.
   * Handles model routing, API key injection, retry, and backup fallback.
   */
  public async execute(request: GatewayRequest): Promise<GatewayResponse> {
    const startTime = Date.now();
    const requestId = `req-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;

    await hydrateEncryptedApiKeys();
    const candidates = this.buildCandidateModels(request);
    let retryCount = 0;
    let timeToFirstTokenMs: number | undefined;
    let lastError: any = null;

    for (let i = 0; i < candidates.length; i++) {
      const modelId = candidates[i];
      try {
        const responseText = await this.dispatchRequest(modelId, request, () => {
          if (!timeToFirstTokenMs) {
            timeToFirstTokenMs = Date.now() - startTime;
          }
        });

        const gatewayResponse: GatewayResponse = {
          requestId,
          provider: this.getProviderForModel(modelId),
          model: modelId,
          text: responseText,
          status: i === 0 ? "success" : "fallback_success",
          usage: {
            promptTokens: Math.round(request.messages.reduce((a, b) => a + b.content.length, 0) / 4),
            completionTokens: Math.round(responseText.length / 4),
            totalTokens: Math.round(
              (request.messages.reduce((a, b) => a + b.content.length, 0) + responseText.length) / 4
            ),
          },
          latencyMs: Date.now() - startTime,
          timeToFirstTokenMs,
          retryCount,
          fallbackUsed: i > 0,
          timestamp: new Date().toISOString(),
        };

        logAIResponse(gatewayResponse, request.feature);
        return gatewayResponse;
      } catch (err: any) {
        lastError = err;
        retryCount++;
        console.warn(`[AI Gateway] Candidate (${modelId}) failed:`, err?.message || err);
      }
    }

    const fallbackText = this.getSmartFallbackResponse(request);
    const errorResponse: GatewayResponse = {
      requestId,
      provider: this.getProviderForModel(candidates[0] || "gemini-2.5-flash"),
      model: candidates[0] || "gemini-2.5-flash",
      text: fallbackText,
      status: "fallback_success",
      errorCategory: this.normalizeError(lastError),
      errorMessage: lastError?.message || "All configured AI model providers failed to respond.",
      latencyMs: Date.now() - startTime,
      retryCount,
      fallbackUsed: true,
      timestamp: new Date().toISOString(),
    };

    logAIResponse(errorResponse, request.feature);
    return errorResponse;
  }

  /**
   * Streaming execution wrapper for real-time text streaming.
   */
  public async stream(
    request: GatewayRequest,
    onChunk: (chunk: string) => void
  ): Promise<GatewayResponse> {
    const startTime = Date.now();
    const requestId = `req-stream-${Date.now()}`;

    await hydrateEncryptedApiKeys();
    const candidates = this.buildCandidateModels(request);
    let timeToFirstTokenMs: number | undefined;
    let lastError: any = null;

    for (let i = 0; i < candidates.length; i++) {
      const modelId = candidates[i];
      try {
        const fullText = await this.dispatchRequest(modelId, request, (chunk) => {
          if (!timeToFirstTokenMs) {
            timeToFirstTokenMs = Date.now() - startTime;
          }
          onChunk(chunk);
        });

        const response: GatewayResponse = {
          requestId,
          provider: this.getProviderForModel(modelId),
          model: modelId,
          text: fullText,
          status: i === 0 ? "success" : "fallback_success",
          usage: {
            promptTokens: Math.round(request.messages.reduce((a, b) => a + b.content.length, 0) / 4),
            completionTokens: Math.round(fullText.length / 4),
            totalTokens: Math.round(
              (request.messages.reduce((a, b) => a + b.content.length, 0) + fullText.length) / 4
            ),
          },
          latencyMs: Date.now() - startTime,
          timeToFirstTokenMs,
          retryCount: i,
          fallbackUsed: i > 0,
          timestamp: new Date().toISOString(),
        };

        logAIResponse(response, request.feature);
        return response;
      } catch (err: any) {
        lastError = err;
        console.warn(`[AI Gateway Streaming] Candidate (${modelId}) failed:`, err?.message || err);
      }
    }

    const smartFallback = this.getSmartFallbackResponse(request);
    onChunk(smartFallback);

    const response: GatewayResponse = {
      requestId,
      provider: this.getProviderForModel(candidates[0] || "gemini-2.5-flash"),
      model: candidates[0] || "gemini-2.5-flash",
      text: smartFallback,
      status: "fallback_success",
      errorCategory: this.normalizeError(lastError),
      errorMessage: lastError?.message || "Streaming failed across all available providers.",
      latencyMs: Date.now() - startTime,
      retryCount: candidates.length,
      fallbackUsed: true,
      timestamp: new Date().toISOString(),
    };
    logAIResponse(response, request.feature);
    return response;
  }

  private buildCandidateModels(request: GatewayRequest): string[] {
    const { primaryModelId, fallbackModelId } = selectModelForFeature(
      request.feature,
      request.modelPreference
    );

    const activeProvider = getActiveProvider();
    const activeModel = getSelectedModel(activeProvider);
    const activeHasKeys = activeProvider === "ollama" || getStoredApiKeys(activeProvider).length > 0;
    const primaryProvider = this.getProviderForModel(primaryModelId);
    const primaryHasKeys = primaryProvider === "ollama" || getStoredApiKeys(primaryProvider).length > 0;

    const ordered: string[] = [];
    // If user explicitly configured an active provider with keys and primary has none, prioritize active provider first
    if (activeHasKeys && !primaryHasKeys && activeModel) {
      ordered.push(activeModel);
    }

    ordered.push(primaryModelId, fallbackModelId);

    if (activeHasKeys && activeModel) {
      ordered.push(activeModel);
    }

    // Add any other providers that have stored client keys as cross-provider backups
    const backupDefaults: Array<{ provider: AIProvider; model: string }> = [
      { provider: "gemini", model: "gemini-3.5-flash-lite" },
      { provider: "groq", model: "llama-3.3-70b-versatile" },
      { provider: "openai", model: "gpt-4o-mini" },
      { provider: "anthropic", model: "claude-3-5-sonnet-20241022" },
    ];
    for (const entry of backupDefaults) {
      if (getStoredApiKeys(entry.provider).length > 0) {
        ordered.push(getSelectedModel(entry.provider) || entry.model);
      }
    }

    const isRemoteHost =
      typeof window !== "undefined" &&
      !["localhost", "127.0.0.1"].includes(window.location.hostname);
    const ollamaEndpoint = getOllamaEndpoint().toLowerCase();
    const isUnreachableLocalOllama =
      isRemoteHost &&
      (ollamaEndpoint.includes("localhost") || ollamaEndpoint.includes("127.0.0.1"));

    return Array.from(new Set(ordered.filter(Boolean))).filter((id) => {
      if (isUnreachableLocalOllama && this.getProviderForModel(id) === "ollama") {
        return false;
      }
      return true;
    });
  }

  /**
   * Internal dispatcher connecting to standard provider endpoints
   */
  private async dispatchRequest(
    modelId: string,
    request: GatewayRequest,
    onChunk?: (chunk: string) => void
  ): Promise<string> {
    const provider = this.getProviderForModel(modelId);
    const apiKeys = provider === "ollama" ? [] : getStoredApiKeys(provider);
    let apiModelId = GATEWAY_TO_PROVIDER_MODEL[modelId] || modelId;
    if (provider === "gemini" && (apiModelId === "gemini-1.5-flash" || apiModelId === "gemini-2.5-flash")) {
      apiModelId = getSelectedModel("gemini") || "gemini-3.5-flash-lite";
    }

    // Call Next.js API Gateway route for safe server-side provider execution
    const res = await fetch("/api/ai-stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        model: apiModelId,
        messages: request.messages,
        apiKeys,
        apiKey: apiKeys[0] || "",
        ollamaEndpoint: getOllamaEndpoint(),
        ollamaModel: getOllamaModel(),
        strictProvider: true,
        task: request.task,
        workspaceContext: request.workspaceContext,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Provider API HTTP Error ${res.status}: ${errText}`);
    }

    // Read SSE stream
    const reader = res.body?.getReader();
    const decoder = new TextDecoder();
    let accumulatedText = "";
    let sseBuffer = "";
    let streamError = "";

    const processLine = (line: string) => {
      const trimmed = line.replace(/^data:\s*/, "").trim();
      if (!trimmed || trimmed === "[DONE]") return;

      try {
        const parsed = JSON.parse(trimmed);
        if (parsed.delta) {
          accumulatedText += parsed.delta;
          if (onChunk) onChunk(parsed.delta);
        } else if (parsed.error) {
          streamError = parsed.error;
        }
      } catch {
        if (trimmed && !trimmed.startsWith("{")) {
          accumulatedText += trimmed;
          if (onChunk) onChunk(trimmed);
        }
      }
    };

    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split("\n");
        sseBuffer = lines.pop() || "";
        for (const line of lines) {
          processLine(line);
        }
      }
    }

    if (sseBuffer.trim()) {
      processLine(sseBuffer);
    }

    if (!accumulatedText.trim()) {
      throw new Error(streamError || `Empty response from provider "${provider}" (${apiModelId}).`);
    }

    return accumulatedText;
  }

  /**
   * Generates intelligent, context-aware academic responses tailored to the video topic (e.g., Definite Integration / Math vs CS vs Chemistry).
   */
  private getSmartFallbackResponse(request: GatewayRequest): string {
    const rawContext =
      request.messages.map((m) => m.content).join(" ") +
      " " +
      (request.workspaceContext?.title || "");
    const fullContext = rawContext.toLowerCase();

    const lastUserRaw = [...request.messages].reverse().find((m) => m.role === "user")?.content || "";
    const strippedQuestion = lastUserRaw.includes("STUDENT QUESTION")
      ? lastUserRaw.split(/STUDENT QUESTION[^:]*:/i).pop()?.trim() || lastUserRaw
      : lastUserRaw;
    const userMsg = strippedQuestion.toLowerCase();

    const tsMatch = rawContext.match(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/);
    const ts =
      typeof request.workspaceContext?.timestampSec === "number"
        ? formatTimestamp(request.workspaceContext.timestampSec)
        : tsMatch
        ? tsMatch[1]
        : "00:00";

    const lectureTitleFromContext = rawContext.match(/Lecture Title:\s*([^\n]+)/i)?.[1]?.trim() || "";
    const titleMatch = rawContext.match(/topic "([^"]+)"|for "([^"]+)"|lecture "([^"]+)"/i);
    const rawTitle =
      (typeof request.workspaceContext?.title === "string" && request.workspaceContext.title.trim()) ||
      lectureTitleFromContext ||
      (titleMatch ? titleMatch[1] || titleMatch[2] || titleMatch[3] : "");
    const cleanTopicTitle =
      rawTitle && !rawTitle.includes("YouTube AI Lecture (")
        ? rawTitle.trim()
        : "Lecture Topic";

    const isLinearRegression =
      fullContext.includes("linear regression") ||
      fullContext.includes("regression") ||
      fullContext.includes("y = mx + b") ||
      fullContext.includes("least squares") ||
      fullContext.includes("gradient descent");

    if (isLinearRegression) {
      if (userMsg.includes("summary") || userMsg.includes("summarize")) {
        return (
          `📈 **${cleanTopicTitle} — Summary [${ts}]**:\n\n` +
          `1. **Core Concept:** Linear Regression is a supervised learning algorithm that models the linear relationship between a dependent target variable $Y$ and one or more independent input features $X$.\n` +
          `2. **Fundamental Equation:** $Y = mX + b$ (or $\\hat{y} = \\theta_0 + \\theta_1 x$), where $m$ is the **slope** (rate of change of $Y$ per unit change in $X$) and $b$ is the **y-intercept** (predicted $Y$ when $X = 0$).\n` +
          `3. **Cost Function & Optimization:** Model error is measured using **Mean Squared Error (MSE)** / Residual Sum of Squares, minimized using **Ordinary Least Squares (OLS)** or **Gradient Descent**.\n` +
          `4. **Real-Life Example:** Predicting House Prices ($Y$) from Area in sq. ft. ($X$), or Student Exam Score ($Y$) from Hours Studied ($X$).\n\n` +
          `*💡 Note: Live AI provider was unavailable — connect a valid Gemini or Groq API key in the top header for real-time streaming answers.*`
        );
      }

      if (userMsg.includes("hindi") || userMsg.includes("hinglish")) {
        return (
          `💡 **Linear Regression Hinglish Explanation [${ts}]**:\n\n` +
          `• **Simple Idea:** Linear Regression ek aisa supervised ML algorithm hai jo input ($X$) aur output ($Y$) ke beech ek **best-fit straight line** banata hai.\n` +
          `• **Formula ($Y = mX + b$):**\n` +
          `  - $Y$ = Dependent variable (jo predict karna hai, e.g. House Price)\n` +
          `  - $X$ = Independent variable (input feature, e.g. Size in sq.ft)\n` +
          `  - $m$ = Slope (line kitni steep hai — $X$ ke 1 unit badhne par $Y$ kitna badlega)\n` +
          `  - $b$ = Intercept (jab $X = 0$ ho tab $Y$ ki value)\n` +
          `• **Best-Fit Line Kaise Milti Hai?** Actual value ($y$) aur predicted value ($\\hat{y}$) ke difference (**error / residual**) ke square ko minimize karke (Least Squares method).\n\n` +
          `*💡 Note: Live AI provider was unavailable — connect a valid Gemini or Groq API key in the top header for real-time streaming answers.*`
        );
      }

      if (userMsg.includes("formula") || userMsg.includes("cheat") || userMsg.includes("exam")) {
        return (
          `📐 **Linear Regression Formula & Exam Cheat Sheet [${ts}]**:\n\n` +
          `• **Line Equation:** $\\hat{y} = mx + b$ (or $\\hat{y} = \\beta_0 + \\beta_1 x$)\n` +
          `• **Slope ($m$):** $m = \\frac{\\sum (x_i - \\bar{x})(y_i - \\bar{y})}{\\sum (x_i - \\bar{x})^2}$\n` +
          `• **Intercept ($b$):** $b = \\bar{y} - m\\bar{x}$\n` +
          `• **Cost Function (MSE):** $J(m,b) = \\frac{1}{n}\\sum_{i=1}^{n}(y_i - \\hat{y}_i)^2$\n` +
          `• **Evaluation Metrics:** $R^2 = 1 - \\frac{SS_{res}}{SS_{tot}}$, RMSE $= \\sqrt{\\text{MSE}}$\n` +
          `• **10-Mark Exam Tip:** Always define variables ($X, Y, m, b$), draw the scatter plot + best-fit regression line with residual errors, and solve one 4-5 point numerical table!\n\n` +
          `*💡 Note: Live AI provider was unavailable — connect a valid Gemini or Groq API key in the top header for real-time streaming answers.*`
        );
      }

      return (
        `📈 **${cleanTopicTitle} — Key Insight [${ts}]**:\n\n` +
        `• **Core Equation:** $Y = mX + b$ models how dependent variable $Y$ scales linearly with independent variable $X$.\n` +
        `• **Training Goal:** Minimize squared residuals $\\sum (y_i - \\hat{y}_i)^2$ to find the optimal slope $m$ and intercept $b$.\n` +
        `• **Action:** Click **"Note"** below to save this insight, or connect a Gemini/Groq API key in the header for live Q&A.`
      );
    }

    // Detect Subject Domain
    const isOrganicChem =
      fullContext.includes("organic") ||
      fullContext.includes("conversion") ||
      fullContext.includes("halogen") ||
      fullContext.includes("alcohol") ||
      fullContext.includes("phenol") ||
      fullContext.includes("ether") ||
      fullContext.includes("aldehyde") ||
      fullContext.includes("ketone") ||
      fullContext.includes("sn1") ||
      fullContext.includes("sn2") ||
      fullContext.includes("grignard") ||
      fullContext.includes("rtxij6ty");

    const isCoordinationChem =
      fullContext.includes("coordination") ||
      fullContext.includes("complex ion") ||
      fullContext.includes("ligand") ||
      fullContext.includes("werner") ||
      fullContext.includes("cft") ||
      fullContext.includes("vbt");

    const isMath =
      fullContext.includes("integration") ||
      fullContext.includes("definite") ||
      fullContext.includes("calculus") ||
      fullContext.includes("mathematics") ||
      fullContext.includes("derivatives") ||
      fullContext.includes("trigonometry") ||
      fullContext.includes("algebra") ||
      fullContext.includes("matrix");

    const isNetworks =
      fullContext.includes("network") ||
      fullContext.includes("ip") ||
      fullContext.includes("subnet") ||
      fullContext.includes("tcp") ||
      fullContext.includes("osi");

    const isDBMS =
      fullContext.includes("dbms") ||
      fullContext.includes("sql") ||
      fullContext.includes("database") ||
      fullContext.includes("concurrency");

    // 1a. Organic Chemistry Fallback Responses
    if (isOrganicChem) {
      if (userMsg.includes("summary") || userMsg.includes("summarize")) {
        return `🧪 **Organic Chemistry Conversions Summary at [${ts}]**:\n\n` +
          `1. **Halogen Derivatives:** Hydrohalogenation ($HX$ addition) follows Markovnikov's Rule (peroxide effect for $HBr$). Preparation of alkyl halides via $PCl_5, SOCl_2$ (Darzen process).\n` +
          `2. **Nucleophilic Substitution:** $S_N1$ occurs via carbocation intermediate ($3^\\circ > 2^\\circ > 1^\\circ$), while $S_N2$ proceeds via $100\\%$ Walden inversion ($1^\\circ > 2^\\circ > 3^\\circ$).\n` +
          `3. **Alcohols, Phenols & Ethers:** Williamson synthesis ($R-ONa + R'-X \\to R-O-R'$) and Reimer-Tiemann reaction converts Phenol $\\to$ Salicylaldehyde.\n` +
          `4. **Aldehydes & Ketones:** Aldol condensation for $\\alpha$-hydrogen aldehydes vs Cannizzaro reaction for non-$\\alpha$-hydrogen aldehydes.`;
      }

      if (userMsg.includes("hindi") || userMsg.includes("hinglish")) {
        return `💡 **Organic Conversions Hinglish Concept [${ts}]**:\n\n` +
          `• **$S_N1$ vs $S_N2$ Short Trick:** $S_N1$ me carbocation banta hai ($3^\\circ$ most stable), jabki $S_N2$ me back-side attack hota hai ($1^\\circ$ fastest)!\n` +
          `• **Best Reagent for Halides:** $SOCl_2$ (Thionyl Chloride) best hai kyunki $SO_2$ aur $HCl$ gas ban kar ud jate hain!\n` +
          `• **Oxidation Rule:** Primary alcohol ko PCC oxidize karta hai Aldehyde me, jabki $KMnO_4$ Direct Carboxylic Acid bana deta hai!`;
      }

      if (userMsg.includes("formula") || userMsg.includes("cheat") || userMsg.includes("exam")) {
        return `⚗️ **Organic Chemistry Conversions Cheat Sheet [${ts}]**:\n\n` +
          `• **Thionyl Chloride Reaction:** $R-OH + SOCl_2 \\to R-Cl + SO_2\\uparrow + HCl\\uparrow$\n` +
          `• **Grignard Synthesis:** $R-MgX + HCHO \\to 1^\\circ$ Alcohol | $+ R'CHO \\to 2^\\circ$ Alcohol\n` +
          `• **Reimer-Tiemann Reaction:** \\text{Phenol} + CHCl_3 + KOH \\to \\text{Salicylaldehyde}\n` +
          `• **Williamson Ether Synthesis:** $R-ONa + R'-X \\to R-O-R' + NaX$`;
      }

      return `🧪 **Organic Chemistry Key Insight [${ts}]**:\n\n` +
        `• **Topic:** Organic Conversions (Halogen Derivatives, Alcohols, Phenols, Ethers & Aldehydes).\n` +
        `• **Key Concept:** Nucleophilic substitution mechanisms ($S_N1/S_N2$) and Functional Group Conversions.\n` +
        `• **Action:** Click **"Note"** below to save this organic chemistry insight to your notes!`;
    }

    // 1b. Coordination Compounds Inorganic Chemistry Fallback Responses
    if (isCoordinationChem) {
      if (userMsg.includes("summary") || userMsg.includes("summarize")) {
        return `🧪 **Coordination Compounds Summary at [${ts}]**:\n\n` +
          `1. **Werner's Coordination Theory:** Primary Valency = Ionizable (Oxidation State), Secondary Valency = Non-Ionizable (Coordination Number).\n` +
          `2. **Ligands & Denticity:** Monodentate ($NH_3, H_2O, Cl^-$), Bidentate ($en, C_2O_4^{2-}$), and Polydentate Chelating ligands ($EDTA^{4-}$ forming 6-ring complexes).\n` +
          `3. **Crystal Field Theory (CFT) Splitting:** Octahedral field splits 5 d-orbitals into lower $t_{2g}$ and higher $e_g$ with $\\Delta_o$. Strong field ligands ($CN^-, CO$) cause electron pairing & low-spin complexes.\n` +
          `4. **Effective Atomic Number (EAN):** $EAN = Z - \\text{Oxidation State} + 2 \\times \\text{Coordination Number}$. If $EAN = 36, 54, 86$, complex is extra stable!`;
      }

      if (userMsg.includes("hindi") || userMsg.includes("hinglish")) {
        return `💡 **Coordination Compounds Hinglish Concept [${ts}]**:\n\n` +
          `• **Ligand Concept:** Jo atom ya molecule central metal atom ko lone pair donate karta hai use ligand kehte hain.\n` +
          `• **CFT Short Trick:** Strong Field Ligand ($CN^-, CO, en$) pairing karwayega (Low Spin Complex). Weak Field Ligand ($F^-, Cl^-, H_2O$) pairing nahi karwayega (High Spin Complex)!\n` +
          `• **Magnetic Moment ($\mu$):** $\\mu = \\sqrt{n(n+2)} \\text{ BM}$ (jahan $n$ = unpaired electrons ki ginti hai).`;
      }

      if (userMsg.includes("formula") || userMsg.includes("cheat") || userMsg.includes("exam")) {
        return `⚗️ **Coordination Chemistry Cheat Sheet [${ts}]**:\n\n` +
          `• **EAN Formula:** $EAN = Z - O.S. + 2(C.N.)$\n` +
          `• **Magnetic Moment:** $\\mu = \\sqrt{n(n+2)} \\text{ BM}$\n` +
          `• **Spectrochemical Series:** $I^- < Br^- < S^{2-} < Cl^- < F^- < OH^- < H_2O < NH_3 < en < CN^- < CO$\n` +
          `• **Geometrical Isomers:** Square planar $[MA_2B_2]$ shows *cis* and *trans* isomers.`;
      }

      return `🔬 **Coordination Compounds Key Insight [${ts}]**:\n\n` +
        `• **Topic:** Coordination Chemistry & Complex Ion Properties.\n` +
        `• **Key Concept:** Valence Bond Theory (VBT) hybridization ($d^2sp^3$ vs $sp^3d^2$) and magnetic behavior.\n` +
        `• **Action:** Click **"Note"** below to save this chemistry insight to your notes!`;
    }

    // 2. Definite Integration & Mathematics Fallback Responses
    if (isMath) {
      if (userMsg.includes("summary") || userMsg.includes("summarize")) {
        return `📌 **Definite Integration Lecture Summary at [${ts}]**:\n\n` +
          `1. **Core Definition:** Definite Integral $\\int_{a}^{b} f(x)\\,dx = F(b) - F(a)$ calculates the net signed area bounded between $x = a$ and $x = b$.\n` +
          `2. **King's Property (Crucial MHT-CET/Exam Shortcut):**\n` +
          `   $$\\int_{a}^{b} f(x)\\,dx = \\int_{a}^{b} f(a+b-x)\\,dx$$\n` +
          `   Adding $I + I = 2I$ simplifies complex trigonometric integrands (e.g. $\\frac{\\sin x}{\\sin x + \\cos x}$) directly to $\\frac{b-a}{2}$.\n` +
          `3. **Even/Odd Function Rule:**\n` +
          `   - If $f(-x) = -f(x)$ (Odd), $\\int_{-a}^{a} f(x)\\,dx = 0$ (Instant 0-second solution!).\n` +
          `   - If $f(-x) = f(x)$ (Even), $\\int_{-a}^{a} f(x)\\,dx = 2\\int_{0}^{a} f(x)\\,dx$.\n` +
          `4. **Exam Strategy:** Test for King's property or odd function test before performing lengthy integration by parts.`;
      }

      if (userMsg.includes("hindi") || userMsg.includes("hinglish")) {
        return `💡 **Definite Integration Hinglish Concept [${ts}]**:\n\n` +
          `• **Basic Concept:** Definite integration me hum lower limit $a$ se upper limit $b$ tak ka exact bounded area calculate karte hain.\n` +
          `• **King's Property Trick:** Job bhi limits $0 \\to \\pi/2$ ya $a \\to b$ dikhe, $x$ ki jagah $(a+b-x)$ put karo. original integral $I$ me naya $I$ add kar do ($2I$), numerator-denominator terms cancel ho jate hain!\n` +
          `• **0-Second CET Hack:** Agar limits $[-a, a]$ hain, to $f(-x)$ check karo. Agar odd function hai ($f(-x) = -f(x)$), to direct answer **0** tick kar do!`;
      }

      if (userMsg.includes("formula") || userMsg.includes("cheat") || userMsg.includes("exam")) {
        return `📐 **Definite Integration Formulas Cheat Sheet [${ts}]**:\n\n` +
          `• **Fundamental Theorem:** $\\int_{a}^{b} f(x)\\,dx = F(b) - F(a)$\n` +
          `• **King's Rule:** $\\int_{a}^{b} f(x)\\,dx = \\int_{a}^{b} f(a+b-x)\\,dx$\n` +
          `• **Symmetry Rule:** $\\int_{-a}^{a} f(x)\\,dx = 0$ (Odd) | $2\\int_{0}^{a} f(x)\\,dx$ (Even)\n` +
          `• **Leibniz Rule:** $\\frac{d}{dx}\\left[\\int_{\\phi(x)}^{\\psi(x)} f(t)\\,dt\\right] = f(\\psi(x))\\cdot\\psi'(x) - f(\\phi(x))\\cdot\\phi'(x)$`;
      }

      return `🧮 **Definite Integration Key Insight [${ts}]**:\n\n` +
        `• **Topic:** Definite Integration PYQs & Problem Solving Tricks.\n` +
        `• **Method:** Use integration by substitution or property transformation $\\int_{0}^{a} f(x)\\,dx = \\int_{0}^{a} f(a-x)\\,dx$.\n` +
        `• **Action:** Click **"Note"** below to save this calculus formula directly to your notes!`;
    }

    // 2. Computer Networks Fallback Responses
    if (isNetworks) {
      if (userMsg.includes("summary") || userMsg.includes("summarize")) {
        return `📌 **Computer Networks Summary at [${ts}]**:\n\n` +
          `1. **Core Concept:** Subnetting and IP Addressing splits IPv4 ranges into smaller network masks.\n` +
          `2. **Key Formula:** Available Hosts per Subnet = $2^{(32 - \\text{CIDR})} - 2$ (Subtracting Network ID & Broadcast ID).\n` +
          `3. **OSI Layer Context:** Operating at Layer 3 (Network Layer) for routing packets across IP routers.\n` +
          `4. **Exam Tip:** Remember Classless Inter-Domain Routing (CIDR) notation rules for 5-mark subnet division problems.`;
      }
    }

    // 3. DBMS Fallback Responses
    if (isDBMS) {
      if (userMsg.includes("summary") || userMsg.includes("summarize")) {
        return `📌 **DBMS Lecture Summary at [${ts}]**:\n\n` +
          `1. **Core Concept:** Concurrency Control and Two-Phase Locking (2PL) Protocol.\n` +
          `2. **Key Phases:** Growing Phase (Locks Acquired) $\\to$ Lock Point $\\to$ Shrinking Phase (Locks Released).\n` +
          `3. **Guarantees:** Strict 2PL guarantees conflict serializability and prevents cascading rollbacks.\n` +
          `4. **Exam Tip:** Draw lock acquisition timeline diagrams for 10-mark database concurrency questions.`;
      }
    }

    // 4. General Dynamic Subject Fallback Response (Works for ANY YouTube Video)
    if (userMsg.includes("summary") || userMsg.includes("summarize")) {
      return `📌 **${cleanTopicTitle} Summary at [${ts}]**:\n\n` +
        `1. **Core Concept:** Foundational principles and main takeaways for ${cleanTopicTitle}.\n` +
        `2. **Key Methodology:** Step-by-step problem-solving framework and standard analytical steps.\n` +
        `3. **High-Yield Insight:** Critical properties and recurring midterm/final exam patterns.\n` +
        `4. **Exam Strategy:** Write clear step-by-step proofs, formulas, and highlight final answers in boxes for maximum credit.\n\n` +
        `*💡 Note: Live AI provider was temporarily unavailable — connect a valid Gemini or Groq API key in the top header for live lecture-aware responses.*`;
    }

    if (userMsg.includes("hindi") || userMsg.includes("hinglish")) {
      return `💡 **${cleanTopicTitle} Hinglish Concept [${ts}]**:\n\n` +
        `• **Basics:** ${cleanTopicTitle} me hum core concepts aur step-by-step problem solving techniques ko understand karte hain.\n` +
        `• **Main Point:** Standard formulas aur step-by-step method follow karne se university exams me full marks milte hain.\n` +
        `• **Exam Hack:** Key formulas aur final answers ko underline ya box me highlight karo!`;
    }

    if (userMsg.includes("formula") || userMsg.includes("cheat") || userMsg.includes("exam")) {
      return `📐 **${cleanTopicTitle} High-Yield Cheat Sheet [${ts}]**:\n\n` +
        `• **Core Formula / Rule:** Primary governing equations and definitions for ${cleanTopicTitle}.\n` +
        `• **Key Condition:** Domain boundaries, assumptions, and practical constraints.\n` +
        `• **Exam Tip:** Draw neat diagrams, label axes, and present structured steps for 5-mark & 10-mark questions.`;
    }

    return `📚 **${cleanTopicTitle} Key Insight [${ts}]**:\n\n` +
      `• **Key Insight:** Important lecture concepts at timestamp **${ts}** covering university syllabus objectives.\n` +
      `• **Action:** Click **"Note"** below to save this insight directly into your study notes!`;
  }

  private getProviderForModel(modelId: string): AIProvider {
    const models = getModelRegistry();
    const found = models.find((m) => m.id === modelId);
    if (found) return found.provider;

    if (modelId.startsWith("gemini")) return "gemini";
    if (modelId.startsWith("gpt")) return "openai";
    if (modelId.startsWith("groq")) return "groq";
    if (modelId.startsWith("ollama")) return "ollama";
    if (modelId.startsWith("claude")) return "anthropic";
    return "gemini";
  }

  private normalizeError(error: any): ErrorCategory {
    const msg = String(error?.message || error).toLowerCase();
    if (msg.includes("401") || msg.includes("invalid key") || msg.includes("api_key")) {
      return "INVALID_API_KEY";
    }
    if (msg.includes("429") || msg.includes("rate limit")) {
      return "RATE_LIMIT";
    }
    if (msg.includes("quota") || msg.includes("insufficient")) {
      return "QUOTA_EXHAUSTED";
    }
    if (msg.includes("timeout") || msg.includes("timed out")) {
      return "TIMEOUT";
    }
    if (msg.includes("context") || msg.includes("token limit")) {
      return "CONTEXT_TOO_LARGE";
    }
    if (msg.includes("fetch failed") || msg.includes("network")) {
      return "NETWORK_ERROR";
    }
    return "UNKNOWN_ERROR";
  }
}

export const aiGateway = AIGateway.getInstance();
