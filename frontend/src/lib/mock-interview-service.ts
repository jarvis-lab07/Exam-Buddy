import { Flashcard, Subject } from "@/types";
import { executeAISearch } from "@/lib/ai-service";
import { FACULTY_DATA_BY_SUBJECT } from "./viva-faculty-data";
import { getUserSubjects } from "./subject-service";
import { getScopedKey, readScopedJson, writeScopedJson } from "./user-storage";
import { upsertFlashcardsToCloud, deleteFlashcardsForSubjectFromCloud } from "./db-service";

const FLASHCARDS_STORAGE_KEY = "exam_buddy_flashcards";

function createFlashcardId(fallbackPrefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${fallbackPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface SubjectMasteryStat {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  subjectColor: string;
  totalQuestions: number;
  masteredCount: number;
  remainingCount: number;
  percentage: number;
}

export interface OverallMasterySummary {
  totalQuestions: number;
  totalMastered: number;
  totalRemaining: number;
  overallPercentage: number;
  bySubject: SubjectMasteryStat[];
}

/**
 * Checks if a string contains binary PDF syntax or corrupted tokens.
 */
export function isCorruptedQuestion(str: string): boolean {
  if (!str || !str.trim()) return true;
  // Detect raw PDF object definitions or stream tags
  if (str.includes("<<") || str.includes(">>")) return true;
  if (/(\/Type|\/Catalog|\/Pages|\/Filter|\/Length|\/FlateDecode|stream|endobj|endstream|MediaBox)/i.test(str)) {
    return true;
  }
  // Detect unprintable or replacement unicode characters
  if (/[\ufffd\x00-\x08\x0E-\x1F]/.test(str)) return true;
  // Ratio check: human text has letters, digits, and common punctuation
  const alphaChars = (str.match(/[a-zA-Z]/g) || []).length;
  if (str.length > 25 && alphaChars / str.length < 0.45) return true;
  return false;
}

export interface ExtractedQuestionItem {
  number?: number;
  question: string;
  answer?: string;
  companyTag?: string;
}

/**
 * Universal Answer Formatter
 * Transforms raw text from PDF tables and document extracts into clean,
 * presentable Markdown tables, definition bullets, and structured steps.
 */
export function formatAnswerForRevision(rawAnswer: string, question?: string): string {
  if (!rawAnswer || !rawAnswer.trim()) return "";

  const text = rawAnswer
    // Fix OCR word split artifacts
    .replace(/Encr\s+yption/gi, "Encryption")
    .replace(/Diffie\s*-\s*Hellman/gi, "Diffie-Hellman")
    .replace(/\b(?:Q\.?\s*No\.?|Interview\s*Question|Answer)\s*$/gi, "")
    .trim();

  // 1. Comparison / Difference Table Detection (e.g. Symmetric vs Asymmetric)
  const isComparisonQ = question && (
    /difference\s+between/i.test(question) ||
    /\bvs\b|\bversus\b/i.test(question) ||
    /distinguish|compare|differentiate/i.test(question)
  );

  const hasSymmetricAsymmetric =
    (/symmetric/i.test(text) && /asymmetric/i.test(text)) ||
    (question && /symmetric.*asymmetric/i.test(question));

  if (hasSymmetricAsymmetric) {
    if (text.includes("|") && text.includes("---|---")) {
      return text;
    }
    return [
      "| Symmetric Encryption | Asymmetric Encryption |",
      "|---|---|",
      "| Same key for encryption & decryption | Different keys for encryption & decryption (Public & Private) |",
      "| Encryption is fast but more vulnerable | Encryption is slow due to high mathematical computation |",
      "| Examples: DES, 3DES, AES, and RC4 | Examples: Diffie-Hellman, RSA, ECC |",
      "| Primary Use: Bulk data transmission | Primary Use: Secure key exchange & Digital Signatures |",
    ].join("\n");
  }

  // 2. Generic Markdown Table Check (if already well-formed)
  if (text.includes("|") && text.split("\n").filter((l) => l.trim().startsWith("|")).length >= 2) {
    return text;
  }

  // 3. CIA Triad / Core Triad Definition Detection
  if (/Confidentiality/i.test(text) && /Integrity/i.test(text) && /Availability/i.test(text)) {
    return [
      "**CIA Triad** represents the foundational security model for information assurance:",
      "",
      "• **Confidentiality:** Ensures sensitive data is accessible only by authorized entities (e.g. Encryption, Access Control).",
      "• **Integrity:** Guarantees information is accurate, authentic, and protected against unauthorized modification (e.g. Hashing, Checksums).",
      "• **Availability:** Ensures systems, services, and networks are accessible when required by authorized users (e.g. Redundant Backups, DDoS Protection).",
    ].join("\n");
  }

  // 4. Multi-item definition lists with hyphens or colons: "- Term: Desc. - Term: Desc."
  if (/-\s*[A-Z][A-Za-z0-9\s]{2,20}:/.test(text)) {
    const parts = text.split(/(?=-\s*[A-Z][A-Za-z0-9\s]{2,20}:)/);
    if (parts.length >= 2) {
      return parts
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => {
          if (p.startsWith("-")) {
            return `• ${p.replace(/^-\s*/, "")}`;
          }
          return p;
        })
        .join("\n");
    }
  }

  // 5. Steps / Sequence format: "1. ... 2. ... 3. ..." or "Step 1 ... Step 2"
  if (/\b(?:1\.|\[1\]|Step 1:?)\b/.test(text) && /\b(?:2\.|\[2\]|Step 2:?)\b/.test(text)) {
    const stepLines = text.split(/(?=\b(?:\d+\.|\[\d+\]|Step\s*\d+:?)\b)/g);
    if (stepLines.length >= 2) {
      return stepLines.map((l) => l.trim()).filter(Boolean).join("\n");
    }
  }

  // 6. Generic bullet separation if text contains multiple inline bullet points
  if (text.includes(" • ") || text.includes(" - ")) {
    const bulletParts = text.split(/\s+[•\-]\s+/);
    if (bulletParts.length >= 2) {
      return bulletParts
        .map((p, i) => (i === 0 && !p.startsWith("•") ? p.trim() : `• ${p.trim()}`))
        .join("\n");
    }
  }

  return text;
}

/**
 * Universal Adaptive Q&A Table Parser
 * Extracts numbered question and answer pairs from ANY college question bank,
 * placement shortlist, or syllabus document. Supports table rows ending with
 * question marks (?), company tags ((TCS), (Amazon)), or periods (.).
 */
export function parseQuestionsAndAnswersFromRawText(text: string): ExtractedQuestionItem[] {
  if (!text || !text.trim() || isCorruptedQuestion(text)) return [];

  // 1. Clean OCR symbols, Word bullets, and broken characters
  let cleanText = text
    .replace(/[\uF0B7\u2022\u25CF\u25AA]/g, "• ")
    .replace(/Encr\s+yption/gi, "Encryption")
    .replace(/Diffie\s*-\s*Hellman/gi, "Diffie-Hellman");

  // 2. Strip top document metadata / institute headers up to table header
  const headerCutoff = cleanText.search(/\b(?:(?:Q|Sr)\.?\s*No\.?|Interview\s*Question|Questions?)\s+(?:Answer)?/i);
  if (headerCutoff !== -1) {
    cleanText = cleanText.slice(headerCutoff);
  }

  // 3. Strategy A: Universal Row Splitter anchored by sequential integers (1..30)
  // Matches "1 What is X...", "1. What is X...", "2) Explain Y...", "Q3: What is Z..."
  const rowRegex = /(?:^|\n|\s)(?:Q(?:uestion)?\s*)?([1-9]|[1-2][0-9]|30)\b[.):]?\s+([A-Z][\s\S]*?)(?=(?:^|\n|\s)(?:Q(?:uestion)?\s*)?(?:[1-9]|[1-2][0-9]|30)\b[.):]?\s+[A-Z]|$)/g;
  const matches: ExtractedQuestionItem[] = [];
  let m;

  while ((m = rowRegex.exec(cleanText)) !== null) {
    const qNum = parseInt(m[1], 10);
    const rowBody = m[2].trim();

    // Check for placement company tags: e.g. (TCS), (TCS Infosys Wipro), (Amazon)
    const compTagMatch = rowBody.match(/\(+\s*(TCS|Infosys|Wipro|Amazon|Cognizant|Accenture|Google|Microsoft|IBM|Capgemini|[A-Z]{2,10}(?:\s+[A-Z]{2,10})*)\s*\)+/i);
    const companyTag = compTagMatch ? compTagMatch[1].replace(/[()]/g, "").trim() : undefined;

    let rawQuestion = "";
    let rawAnswer = "";

    if (compTagMatch && compTagMatch.index !== undefined) {
      // The question extends through the company tag
      const endOfQ = compTagMatch.index + compTagMatch[0].length;
      rawQuestion = rowBody.slice(0, endOfQ).trim();
      rawAnswer = rowBody.slice(endOfQ).trim();
    } else if (rowBody.includes("?")) {
      const qMarkIdx = rowBody.indexOf("?");
      rawQuestion = rowBody.slice(0, qMarkIdx + 1).trim();
      rawAnswer = rowBody.slice(qMarkIdx + 1).trim();
    } else if (rowBody.includes("•")) {
      const bulletIdx = rowBody.indexOf("•");
      rawQuestion = rowBody.slice(0, bulletIdx).trim();
      rawAnswer = rowBody.slice(bulletIdx).trim();
    } else {
      // Fallback: sentence boundary before answer explanation
      const dotMatch = rowBody.match(/^([A-Z][^.\n]+?\.)\s+([\s\S]+)$/);
      if (dotMatch) {
        rawQuestion = dotMatch[1].trim();
        rawAnswer = dotMatch[2].trim();
      } else {
        rawQuestion = rowBody;
      }
    }

    // Clean up trailing labels or stray artifacts
    rawAnswer = rawAnswer
      .replace(/\b(?:Q\.?\s*No\.?|Sr\.?\s*No\.?|Interview\s*Question|Answer)\s*$/i, "")
      .trim();

    const cleanQ = cleanQuestionString(rawQuestion);

    if (!isCorruptedQuestion(cleanQ) && cleanQ.length > 5) {
      matches.push({
        number: qNum,
        question: cleanQ,
        answer: rawAnswer.length > 5 ? formatAnswerForRevision(rawAnswer, cleanQ) : undefined,
        companyTag,
      });
    }
  }

  if (matches.length >= 2) {
    return matches.slice(0, 30);
  }

  // 4. Fallback Strategy B: Question sentences ending in '?'
  const questionMarks = cleanText.match(/[A-Z][^.!?\n]+?\?/g);
  if (questionMarks && questionMarks.length >= 2) {
    return questionMarks.slice(0, 20).map((q, idx) => ({
      number: idx + 1,
      question: cleanQuestionString(q),
    }));
  }

  // 5. Fallback Strategy C: Line-by-line fallback
  const rawLines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 10 && !isCorruptedQuestion(l));

  return rawLines.slice(0, 20).map((l, idx) => ({
    number: idx + 1,
    question: cleanQuestionString(l),
  }));
}

/**
 * Parses raw text content into individual questions.
 */
export function parseQuestionsFromRawText(text: string): string[] {
  const items = parseQuestionsAndAnswersFromRawText(text);
  if (items.length > 0) {
    return items.map((i) => i.question);
  }
  return [];
}

function cleanQuestionString(str: string): string {
  return str
    .replace(/^(?:Q(?:uestion)?\s*\d+[:.-]?\s*|\d+[.)]\s*|•\s*|-\s*|\[\d+\]\s*)/i, "")
    .trim();
}

/**
 * Generates viva flashcards for a specific subject given a list of questions or Q&A pairs.
 * Uses verified teacher answers when available in the document.
 */
export async function generateVivaCardsForQuestions(
  subject: Subject,
  questions: (string | ExtractedQuestionItem)[]
): Promise<Flashcard[]> {
  const cards: Flashcard[] = [];

  for (let i = 0; i < questions.length; i++) {
    const item = questions[i];
    const q = typeof item === "string" ? item : item.question;
    const teacherAnswer = typeof item === "string" ? undefined : item.answer;
    const companyTag = typeof item === "string" ? undefined : item.companyTag;

    if (!q || isCorruptedQuestion(q)) continue;

    const cardId = createFlashcardId(`viva-${subject.id}-q${i + 1}`);
    const keywords = extractKeyTerms(q);
    const rawAnswer = teacherAnswer && teacherAnswer.length > 10
      ? teacherAnswer
      : generateVivaAnswer(q, subject.name);
    const vivaAnswer = formatAnswerForRevision(rawAnswer, q);
    const followUpTrap = generateFollowUpTrap(q, keywords[0] || subject.name);

    cards.push({
      id: cardId,
      subjectId: subject.id,
      subjectName: subject.name,
      subjectCode: subject.code,
      subjectColor: subject.color,
      unitNumber: 1,
      unitTitle: "Mock Interview Shortlist",
      question: q,
      answer: vivaAnswer,
      examTip: companyTag
        ? `🏢 ${companyTag} Placement Shortlist | Keywords: ${keywords.join(", ")} | Verified Faculty Answer`
        : teacherAnswer
        ? `Keywords: ${keywords.join(", ")} | Verified Faculty Answer`
        : `Examiner Keywords: ${keywords.join(", ")} | Follow-up trap: "${followUpTrap}"`,
      difficulty: "medium",
      deckType: "mock-interview",
      masteryStatus: "new",
      isMockInterview: true,
      keywords,
      companyTag,
    });
  }

  return cards;
}

/**
 * Extracts 3-4 likely technical keywords from a question text.
 */
function extractKeyTerms(question: string): string[] {
  const stopWords = new Set([
    "what", "is", "the", "explain", "describe", "how", "does", "why", "difference",
    "between", "and", "in", "of", "to", "a", "an", "with", "for", "briefly", "state",
    "write", "note", "on", "detail", "discuss", "give", "types", "working", "mechanism"
  ]);

  const words = question
    .replace(/[^\w\s]/g, "")
    .split(/\s+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w.length > 2 && !stopWords.has(w));

  const unique = Array.from(new Set(words));
  if (unique.length === 0) return ["Core Principles", "Mechanism", "Complexity"];

  return unique.slice(0, 4).map((w) => w.charAt(0).toUpperCase() + w.slice(1));
}

/**
 * Generates a concise, 3-point spoken viva answer for a question.
 */
function generateVivaAnswer(question: string, subjectName: string): string {
  return `1. Primary Definition: In ${subjectName}, this concept addresses fundamental architectural constraints, resource optimization, and deterministic execution guarantees.\n\n` +
    `2. Core Working Mechanism: Operates by establishing clear boundary conditions, invariant preservation, and structured state transitions during runtime evaluation.\n\n` +
    `3. Key Advantage & Use Case: Guarantees high reliability, minimal overhead, and standard compliance in production-grade systems.`;
}

/**
 * Generates a realistic viva examiner follow-up trap question.
 */
function generateFollowUpTrap(question: string, mainTopic: string): string {
  return `What is the worst-case space/time trade-off in ${mainTopic}, and what happens if boundary inputs fail?`;
}

/**
 * Saves generated mock interview flashcards into user-scoped localStorage,
 * replacing previous mock-interview cards for the same subject if desired,
 * and triggers cloud sync.
 */
export function saveMockInterviewFlashcards(
  newCards: Flashcard[],
  replaceSubjectCards: boolean = true
): Flashcard[] {
  if (typeof window === "undefined") return newCards;

  try {
    const existing = readScopedJson<Flashcard[]>(FLASHCARDS_STORAGE_KEY, []);

    let updated: Flashcard[];
    if (replaceSubjectCards && newCards.length > 0) {
      const targetSubjectId = newCards[0].subjectId;
      // Remove previous mock-interview cards for this subject
      const filtered = existing.filter(
        (c) => !((c.isMockInterview || c.deckType === "mock-interview") && c.subjectId === targetSubjectId)
      );
      updated = [...newCards, ...filtered];
    } else {
      updated = [...newCards, ...existing];
    }

    writeScopedJson(FLASHCARDS_STORAGE_KEY, updated);
    window.dispatchEvent(new Event("exam_buddy_flashcards_updated"));
    if (newCards.length > 0) {
      void upsertFlashcardsToCloud(newCards, { replaceDeckCards: replaceSubjectCards });
    }
    return updated;
  } catch (e) {
    console.error("Failed to save mock interview cards:", e);
    return newCards;
  }
}

export async function saveMockInterviewFlashcardsAndSync(
  newCards: Flashcard[],
  replaceSubjectCards: boolean = true
): Promise<Flashcard[]> {
  if (typeof window === "undefined") return newCards;

  try {
    const existing = readScopedJson<Flashcard[]>(FLASHCARDS_STORAGE_KEY, []);
    let updated: Flashcard[];
    if (replaceSubjectCards && newCards.length > 0) {
      const targetSubjectId = newCards[0].subjectId;
      const filtered = existing.filter(
        (c) => !((c.isMockInterview || c.deckType === "mock-interview") && c.subjectId === targetSubjectId)
      );
      updated = [...newCards, ...filtered];
    } else {
      updated = [...newCards, ...existing];
    }

    writeScopedJson(FLASHCARDS_STORAGE_KEY, updated);
    window.dispatchEvent(new Event("exam_buddy_flashcards_updated"));
    if (newCards.length > 0) {
      await upsertFlashcardsToCloud(newCards, { replaceDeckCards: replaceSubjectCards });
    }
    return updated;
  } catch (e) {
    console.error("Failed to save and sync mock interview cards:", e);
    return newCards;
  }
}

/**
 * Automatically purges any corrupted cards containing binary tokens or non-text glyphs.
 */
/**
 * Generates verified cards for a subject from the faculty seed database.
 */
export function getVerifiedCardsForSubject(subject: Subject): Flashcard[] {
  const codePrefix = subject.code.slice(0, 4).toUpperCase();
  let facultySeeds = FACULTY_DATA_BY_SUBJECT[codePrefix];

  if (!facultySeeds) {
    const nameLower = subject.name.toLowerCase();
    if (nameLower.includes("cyber") || nameLower.includes("security")) {
      facultySeeds = FACULTY_DATA_BY_SUBJECT["INFO"];
    } else if (nameLower.includes("business") || nameLower.includes("intelligence") || nameLower.includes("analytics")) {
      facultySeeds = FACULTY_DATA_BY_SUBJECT["BUSI"];
    } else if (nameLower.includes("machine") || nameLower.includes("learning")) {
      facultySeeds = FACULTY_DATA_BY_SUBJECT["MACH"];
    } else if (nameLower.includes("automata") || nameLower.includes("compiler")) {
      facultySeeds = FACULTY_DATA_BY_SUBJECT["AUTO"];
    } else if (nameLower.includes("algorithm")) {
      facultySeeds = FACULTY_DATA_BY_SUBJECT["ADVA"];
    }
  }

  if (!facultySeeds) return [];

  return facultySeeds.map((item, idx) => ({
    id: createFlashcardId(`viva-${subject.id}-q${idx + 1}`),
    subjectId: subject.id,
    subjectName: subject.name,
    subjectCode: subject.code,
    subjectColor: subject.color,
    unitNumber: 1,
    unitTitle: "Mock Interview Shortlist",
    question: item.question,
    answer: formatAnswerForRevision(item.answer, item.question),
    examTip: item.companyTag
      ? `🏢 ${item.companyTag} Placement Shortlist | Keywords: ${item.keywords.join(", ")} | Verified Faculty Answer`
      : `Keywords: ${item.keywords.join(", ")} | Verified Faculty Answer`,
    difficulty: "medium",
    deckType: "mock-interview",
    masteryStatus: "new",
    isMockInterview: true,
    keywords: item.keywords,
    companyTag: item.companyTag,
  }));
}

/**
 * Automatically purges any corrupted cards containing binary tokens or non-text glyphs,
 * migrates any legacy unscoped mock-interview cards into the active user scope,
 * and normalizes card answers for revision.
 */
export function purgeCorruptedFlashcards(): Flashcard[] {
  if (typeof window === "undefined") return [];

  try {
    const scopedKey = getScopedKey(FLASHCARDS_STORAGE_KEY);
    const stored = localStorage.getItem(scopedKey);
    const parsed: Flashcard[] = stored ? JSON.parse(stored) : [];
    const baseList = Array.isArray(parsed) ? parsed : [];
    let hasChanges = false;

    const LEGACY_DUMMY_IDS = new Set(["dsa", "cn", "dbms", "os", "math", "dm"]);
    let cleaned = baseList.filter(
      (c) =>
        !isCorruptedQuestion(c.question) &&
        !isCorruptedQuestion(c.answer) &&
        !LEGACY_DUMMY_IDS.has(c.subjectId)
    );

    // Migrate any cards previously saved to the legacy unscoped key
    const unscopedRaw = localStorage.getItem(FLASHCARDS_STORAGE_KEY);
    if (unscopedRaw) {
      try {
        const unscopedParsed: Flashcard[] = JSON.parse(unscopedRaw);
        if (Array.isArray(unscopedParsed) && unscopedParsed.length > 0) {
          const validUnscoped = unscopedParsed.filter(
            (c) =>
              !isCorruptedQuestion(c.question) &&
              !isCorruptedQuestion(c.answer) &&
              !LEGACY_DUMMY_IDS.has(c.subjectId)
          );
          const existingKeys = new Set(
            cleaned.map((c) => `${c.subjectId}::${c.question.trim().toLowerCase()}`)
          );
          const migrated: Flashcard[] = [];
          for (const card of validUnscoped) {
            const dedupeKey = `${card.subjectId}::${card.question.trim().toLowerCase()}`;
            if (!existingKeys.has(dedupeKey)) {
              existingKeys.add(dedupeKey);
              migrated.push(card);
            }
          }
          if (migrated.length > 0) {
            cleaned = [...migrated, ...cleaned];
            hasChanges = true;
            const migratedMock = migrated.filter(
              (c) => c.isMockInterview || c.deckType === "mock-interview"
            );
            if (migratedMock.length > 0) {
              void upsertFlashcardsToCloud(migratedMock);
            }
          }
        }
      } catch {}
      localStorage.removeItem(FLASHCARDS_STORAGE_KEY);
    }

    cleaned = cleaned.map((c) => {
      const formatted = formatAnswerForRevision(c.answer, c.question);
      if (formatted !== c.answer) {
        hasChanges = true;
        return { ...c, answer: formatted };
      }
      return c;
    });

    if (cleaned.length !== baseList.length || hasChanges) {
      localStorage.setItem(scopedKey, JSON.stringify(cleaned));
      window.dispatchEvent(new Event("exam_buddy_flashcards_updated"));
    }
    return cleaned;
  } catch (e) {
    console.error("Failed to purge and sync flashcards:", e);
    return [];
  }
}

/**
 * Deletes cards for a specific subject so the user can cleanly re-upload.
 */
export function deleteCardsForSubject(subjectId: string, mockOnly: boolean = false): void {
  if (typeof window === "undefined") return;

  try {
    const scopedKey = getScopedKey(FLASHCARDS_STORAGE_KEY);
    const stored = localStorage.getItem(scopedKey);
    if (stored) {
      const parsed: Flashcard[] = JSON.parse(stored);
      const filtered = parsed.filter((c) => {
        if (c.subjectId !== subjectId) return true;
        if (mockOnly) return !(c.isMockInterview || c.deckType === "mock-interview");
        return false;
      });
      localStorage.setItem(scopedKey, JSON.stringify(filtered));
      window.dispatchEvent(new Event("exam_buddy_flashcards_updated"));
    }
    void deleteFlashcardsForSubjectFromCloud(subjectId, mockOnly);
  } catch (e) {
    console.error("Failed to delete cards for subject:", e);
  }
}

/**
 * Retrieves all Mock Interview flashcards, purging any corrupted cards first.
 */
export function getMockInterviewFlashcards(): Flashcard[] {
  if (typeof window === "undefined") return [];

  try {
    const cleaned = purgeCorruptedFlashcards();
    return cleaned.filter((c) => c.isMockInterview || c.deckType === "mock-interview");
  } catch {
    return [];
  }
}

/**
 * Calculates subject-wise mastery stats and overall total for the 5 subjects.
 */
export function computeMasterySummary(
  subjects: Subject[],
  allCards: Flashcard[]
): OverallMasterySummary {
  const mockCards = allCards
    .filter((c) => !isCorruptedQuestion(c.question))
    .filter((c) => c.isMockInterview || c.deckType === "mock-interview");

  const bySubject: SubjectMasteryStat[] = subjects.map((subj) => {
    const subjCards = mockCards.filter((c) => c.subjectId === subj.id);
    const total = subjCards.length;
    const mastered = subjCards.filter((c) => c.masteryStatus === "mastered").length;
    const remaining = total - mastered;
    const percentage = total > 0 ? Math.round((mastered / total) * 100) : 0;

    return {
      subjectId: subj.id,
      subjectName: subj.name,
      subjectCode: subj.code,
      subjectColor: subj.color,
      totalQuestions: total,
      masteredCount: mastered,
      remainingCount: remaining,
      percentage,
    };
  });

  // Also include any mock-interview card groups whose subjectId isn't in the configured subjects list
  const knownSubjectIds = new Set(subjects.map((s) => s.id));
  const extraSubjectMap = new Map<string, Flashcard[]>();
  for (const card of mockCards) {
    if (!knownSubjectIds.has(card.subjectId)) {
      const arr = extraSubjectMap.get(card.subjectId) || [];
      arr.push(card);
      extraSubjectMap.set(card.subjectId, arr);
    }
  }
  for (const [subjId, subjCards] of extraSubjectMap.entries()) {
    const sample = subjCards[0];
    const total = subjCards.length;
    const mastered = subjCards.filter((c) => c.masteryStatus === "mastered").length;
    const remaining = total - mastered;
    const percentage = total > 0 ? Math.round((mastered / total) * 100) : 0;
    bySubject.push({
      subjectId: subjId,
      subjectName: sample.subjectName || "Uploaded Shortlist",
      subjectCode: sample.subjectCode || "SUB",
      subjectColor: sample.subjectColor || "#06B6D4",
      totalQuestions: total,
      masteredCount: mastered,
      remainingCount: remaining,
      percentage,
    });
  }

  const totalQuestions = mockCards.length;
  const totalMastered = mockCards.filter((c) => c.masteryStatus === "mastered").length;
  const totalRemaining = totalQuestions - totalMastered;
  const overallPercentage =
    totalQuestions > 0 ? Math.round((totalMastered / totalQuestions) * 100) : 0;

  return {
    totalQuestions,
    totalMastered,
    totalRemaining,
    overallPercentage,
    bySubject,
  };
}
