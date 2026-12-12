import { createClient } from '@/lib/supabase/client';
import type { DocumentUploadItem, Flashcard, Subject, Unit } from '@/types';

const PLACEHOLDER_TITLE_PATTERNS = [
  /fundamental concepts?\s*&?\s*core analysis/i,
  /^core concepts?$/i,
  /^key topics?\s*&?\s*shortlist$/i,
  /^syllabus pending/i,
  /^upload notes/i,
  /^unit\s*\d+\s*$/i,
];

const PLACEHOLDER_TOPIC_PATTERNS = [
  /^topic\s*\d+(\.\d+)?\s*:\s*(key principles|methodologies|exam case studies)$/i,
  /^(key principles|methodologies|exam case studies)$/i,
  /^key topics?$/i,
  /^core exam topics?$/i,
];

const ROMAN_MAP: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
  X: 10,
  XI: 11,
  XII: 12,
};

export function isPlaceholderUnitTitle(title?: string): boolean {
  if (!title || !title.trim()) return true;
  const clean = title.trim();
  return PLACEHOLDER_TITLE_PATTERNS.some((p) => p.test(clean));
}

export function isPlaceholderTopic(topic?: string): boolean {
  if (!topic || !topic.trim()) return true;
  const clean = topic.trim();
  return PLACEHOLDER_TOPIC_PATTERNS.some((p) => p.test(clean));
}

export function hasOnlyPlaceholderTopics(topics?: string[]): boolean {
  if (!Array.isArray(topics) || topics.length === 0) return true;
  return topics.every((t) => isPlaceholderTopic(t));
}

/**
 * Matches a document to a subject reliably across IDs, codes, courseCodes, and names.
 */
export function doesDocumentMatchSubject(
  doc: Partial<DocumentUploadItem>,
  subject: Pick<Subject, 'id' | 'code' | 'courseCode' | 'name' | 'title'>
): boolean {
  if (doc.subjectId && subject.id && doc.subjectId === subject.id) {
    return true;
  }

  const docCode = doc.subjectCode?.trim().toLowerCase();
  const subCode = subject.code?.trim().toLowerCase();
  const subCourseCode = subject.courseCode?.trim().toLowerCase();
  if (docCode && !['doc', 'gk101', 'subj', 'general', 'cohort'].includes(docCode)) {
    if ((subCode && docCode === subCode) || (subCourseCode && docCode === subCourseCode)) {
      return true;
    }
  }

  const docName = doc.subjectName?.trim().toLowerCase();
  const subName = (subject.title || subject.name || '').trim().toLowerCase();
  if (
    docName &&
    subName &&
    !['general notes', 'general knowledge', 'course', 'study subject'].includes(docName)
  ) {
    if (docName === subName) return true;
  }

  return false;
}

function parseUnitToken(token: string): number | null {
  const num = Number(token);
  if (!Number.isNaN(num) && num >= 1 && num <= 15) return num;
  const upper = token.toUpperCase();
  return ROMAN_MAP[upper] ?? null;
}

/**
 * Detects a unit/module/chapter number from a filename, unitTitle, or heading string.
 */
export function detectUnitNumberFromText(text?: string): number | null {
  if (!text) return null;
  const normalized = text.replace(/[_-]+/g, ' ');
  const match =
    normalized.match(/\b(?:unit|module|mod|chapter|ch)\s*[:.#-]?\s*(\d{1,2}|XII|XI|IX|X|VIII|VII|VI|IV|V|III|II|I)\b/i) ||
    normalized.match(/\bU(\d{1,2})\b/);
  if (!match) return null;
  return parseUnitToken(match[1]);
}

function cleanLineNoise(line: string): string {
  return line
    .replace(/^[\s•\-\*\u2022\d.)\]]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isBoilerplateLine(line: string): boolean {
  const lower = line.toLowerCase();
  if (line.length < 4 || line.length > 110) return true;
  if (/^(page|slide)\s*\d+/i.test(lower)) return true;
  if (/^\d+\s*(\/|of)\s*\d+$/.test(lower)) return true;
  if (/https?:\/\/|www\./i.test(lower)) return true;
  if (/\b(copyright|all rights reserved|thank you|references|agenda|outline|learning outcomes?)\b/i.test(lower)) {
    return true;
  }
  if (/^(q\.?\s*\d+|attempt any|max\.?\s*marks|time\s*:|semester|university|department of)/i.test(lower)) {
    return true;
  }
  return false;
}

/**
 * Extracts key topic strings from raw document text (slide headings, numbered headings, bullets).
 */
export function extractKeyTopicsFromText(text: string, maxTopics: number = 5): string[] {
  if (!text || text.trim().length < 15) return [];

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const candidates: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    // Prefer lines that look like headings, numbered topics, or short bullet titles
    const looksLikeHeading =
      /^(\d+(\.\d+)?[\.)]\s+|•|\-|\*|unit\s+\d+|module\s+\d+|chapter\s+\d+)/i.test(rawLine) ||
      (rawLine.length >= 6 && rawLine.length <= 70 && !rawLine.endsWith('.') && /^[A-Z]/.test(rawLine));

    if (!looksLikeHeading) continue;

    // Strip leading Unit X: prefix if present so topic pill stays concise
    let cleaned = rawLine
      .replace(/^(?:unit|module|chapter)\s*[:.#-]?\s*(?:\d+|I{1,3}|IV|V|VI{0,3}|IX|X)\s*[:\-–—.]?\s*/i, '')
      .trim();
    cleaned = cleanLineNoise(cleaned);
    // If line has "Topic: description", take the concise label before long explanation
    if (cleaned.includes(':') && cleaned.indexOf(':') < 55) {
      const beforeColon = cleaned.split(':')[0].trim();
      if (beforeColon.length >= 4) cleaned = beforeColon;
    }

    if (isBoilerplateLine(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(cleaned);
    if (candidates.length >= maxTopics) break;
  }

  return candidates;
}

export interface ParsedSyllabusUnit {
  unitNumber: number;
  title: string;
  topics: string[];
}

/**
 * Parses multi-unit syllabus / notes structures from raw text (e.g. "Unit 1: ...").
 */
export function parseSyllabusUnitsFromText(text: string): ParsedSyllabusUnit[] {
  if (!text || text.trim().length < 20) return [];

  const lines = text.split(/\r?\n/);
  const unitMap = new Map<number, { title: string; bodyLines: string[] }>();
  let currentUnit: number | null = null;

  const headerRegex =
    /^(?:unit|module)\s*[:.#\-–—]?\s*(\d{1,2}|XII|XI|IX|X|VIII|VII|VI|IV|V|III|II|I)\b(?:\s*[:\-–—.]?\s*(.+))?$/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const headerMatch = line.match(headerRegex);
    if (headerMatch) {
      const unitNum = parseUnitToken(headerMatch[1]);
      if (unitNum && unitNum >= 1 && unitNum <= 12) {
        currentUnit = unitNum;
        let rawTitle = (headerMatch[2] || '').trim();
        // If "Unit 1:" is alone on the line, check the next non-empty line for the unit title
        if (!rawTitle && i + 1 < lines.length) {
          const nextLine = lines[i + 1].trim();
          if (nextLine && !headerRegex.test(nextLine) && !isBoilerplateLine(nextLine) && nextLine.length <= 80) {
            rawTitle = nextLine;
          }
        }
        const existing = unitMap.get(unitNum);
        if (!existing) {
          unitMap.set(unitNum, {
            title: rawTitle && !isPlaceholderUnitTitle(rawTitle) ? rawTitle : '',
            bodyLines: [],
          });
        } else if (!existing.title && rawTitle && !isPlaceholderUnitTitle(rawTitle)) {
          existing.title = rawTitle;
        }
        continue;
      }
    }

    if (currentUnit !== null) {
      const entry = unitMap.get(currentUnit);
      if (entry && entry.bodyLines.length < 30) {
        entry.bodyLines.push(line);
      }
    }
  }

  const parsed: ParsedSyllabusUnit[] = [];
  for (const [unitNumber, data] of Array.from(unitMap.entries()).sort((a, b) => a[0] - b[0])) {
    const bodyText = data.bodyLines.join('\n');
    const topics = extractKeyTopicsFromText(bodyText, 5);
    const derivedTitle =
      data.title ||
      (topics.length > 0 ? topics.slice(0, 2).join(' & ') : '');
    if (derivedTitle || topics.length > 0) {
      parsed.push({
        unitNumber,
        title: derivedTitle ? `Unit ${unitNumber}: ${derivedTitle.replace(/^unit\s*\d+\s*[:\-–—]\s*/i, '')}` : `Unit ${unitNumber}`,
        topics,
      });
    }
  }

  return parsed;
}

/**
 * Derives a clean unit title from an uploaded document's filename and content.
 */
export function deriveUnitTitleFromDocument(
  doc: Partial<DocumentUploadItem>,
  unitNumber: number,
  subject: Pick<Subject, 'code' | 'name' | 'title'>
): string {
  // 1. Check if rawText has an explicit heading for this unit
  if (doc.rawText) {
    const parsedUnits = parseSyllabusUnitsFromText(doc.rawText);
    const matched = parsedUnits.find((u) => u.unitNumber === unitNumber);
    if (matched && !isPlaceholderUnitTitle(matched.title)) {
      return matched.title;
    }

    const topics = extractKeyTopicsFromText(doc.rawText, 3);
    if (topics.length > 0) {
      const headline = topics[0].slice(0, 60);
      return `Unit ${unitNumber}: ${headline}`;
    }
  }

  // 2. Clean the filename (e.g. "ICS Unit 6 PPT.pdf" -> "ICS Unit 6 PPT")
  const rawName = (doc.title || doc.unitTitle || '')
    .replace(/\.[^/.]+$/, '')
    .replace(/\bModule$/i, '')
    .replace(/[_]+/g, ' ')
    .trim();

  if (rawName) {
    // Strip subject code/acronym & generic noise to see if a descriptive topic remains
    const stripped = rawName
      .replace(new RegExp(`\\b${(subject.code || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'ig'), '')
      .replace(/\b(?:unit|module|mod|chapter|ch)\s*[:.#-]?\s*(?:\d{1,2}|I{1,3}|IV|V|VI{0,3}|IX|X)\b/gi, '')
      .replace(/\b(?:ppt|pptx|pdf|docx|notes?|slides?|lecture)\b/gi, '')
      .replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (stripped.length >= 4) {
      return `Unit ${unitNumber}: ${stripped}`;
    }

    return `Unit ${unitNumber}: ${rawName}`;
  }

  return `Unit ${unitNumber}`;
}

function doesFlashcardMatchSubject(
  card: Flashcard,
  subject: Pick<Subject, 'id' | 'code' | 'courseCode' | 'name' | 'title'>
): boolean {
  if (card.subjectId && card.subjectId === subject.id) return true;
  const cCode = card.subjectCode?.trim().toLowerCase();
  if (cCode && (cCode === subject.code?.toLowerCase() || cCode === subject.courseCode?.toLowerCase())) {
    return true;
  }
  const cName = card.subjectName?.trim().toLowerCase();
  const sName = (subject.title || subject.name || '').trim().toLowerCase();
  return Boolean(cName && sName && cName === sName);
}

/**
 * Synchronizes a Subject's units, titles, topics, and note/flashcard counts
 * from the user's actual uploaded documents & flashcards.
 */
export function syncSubjectWithDocuments(
  subject: Subject,
  allDocuments: DocumentUploadItem[],
  allFlashcards: Flashcard[] = [],
  options?: {
    aiExtractedUnits?: ParsedSyllabusUnit[];
  }
): { updatedSubject: Subject; changed: boolean } {
  const subjectDocs = allDocuments.filter((d) => doesDocumentMatchSubject(d, subject));
  const subjectCards = allFlashcards.filter((c) => doesFlashcardMatchSubject(c, subject));

  const existingUnits = Array.isArray(subject.units) ? subject.units : [];
  const unitMap = new Map<number, Unit>();

  existingUnits.forEach((u, idx) => {
    const unitNum = u.unitNumber || idx + 1;
    unitMap.set(unitNum, {
      ...u,
      unitNumber: unitNum,
      topics: Array.isArray(u.topics) ? [...u.topics] : [],
    });
  });

  // Track docs mapped to each unit
  const docsPerUnit = new Map<number, DocumentUploadItem[]>();
  const subjectWideDocs: DocumentUploadItem[] = [];

  for (const doc of subjectDocs) {
    // Priority: explicit unitTitle unit number -> filename unit number
    const unitFromUnitTitle = detectUnitNumberFromText(doc.unitTitle);
    const unitFromTitle = detectUnitNumberFromText(doc.title);
    const explicitUnitNum = unitFromUnitTitle || unitFromTitle;

    if (explicitUnitNum) {
      const list = docsPerUnit.get(explicitUnitNum) || [];
      list.push(doc);
      docsPerUnit.set(explicitUnitNum, list);
    } else {
      subjectWideDocs.push(doc);
    }
  }

  // Parse multi-unit syllabus structures from all subject docs
  const parsedFromDocs = new Map<number, ParsedSyllabusUnit>();
  for (const doc of subjectDocs) {
    if (!doc.rawText) continue;
    const parsedUnits = parseSyllabusUnitsFromText(doc.rawText);
    for (const pu of parsedUnits) {
      const existing = parsedFromDocs.get(pu.unitNumber);
      if (!existing) {
        parsedFromDocs.set(pu.unitNumber, pu);
      } else {
        const mergedTopics = Array.from(new Set([...existing.topics, ...pu.topics])).slice(0, 6);
        parsedFromDocs.set(pu.unitNumber, {
          unitNumber: pu.unitNumber,
          title: existing.title || pu.title,
          topics: mergedTopics,
        });
      }
    }
  }

  // Merge optional AI-extracted units
  if (options?.aiExtractedUnits) {
    for (const aiUnit of options.aiExtractedUnits) {
      if (!aiUnit.unitNumber) continue;
      parsedFromDocs.set(aiUnit.unitNumber, {
        unitNumber: aiUnit.unitNumber,
        title: aiUnit.title.startsWith(`Unit ${aiUnit.unitNumber}`)
          ? aiUnit.title
          : `Unit ${aiUnit.unitNumber}: ${aiUnit.title}`,
        topics: (aiUnit.topics || []).slice(0, 6),
      });
    }
  }

  // Ensure every unit number seen in docs or parsed syllabus exists in unitMap
  const allUnitNumbers = new Set<number>([
    ...unitMap.keys(),
    ...docsPerUnit.keys(),
    ...parsedFromDocs.keys(),
  ]);

  const sortedUnitNumbers = Array.from(allUnitNumbers).sort((a, b) => a - b);
  const nextUnits: Unit[] = sortedUnitNumbers.map((unitNum) => {
    const existing = unitMap.get(unitNum);
    const unitDocs = docsPerUnit.get(unitNum) || [];
    const parsed = parsedFromDocs.get(unitNum);

    // Determine best title
    let title = existing?.title || `Unit ${unitNum}`;
    const hasPlaceholderTitle = isPlaceholderUnitTitle(title);

    if (hasPlaceholderTitle) {
      if (parsed?.title && !isPlaceholderUnitTitle(parsed.title)) {
        title = parsed.title;
      } else if (unitDocs.length > 0) {
        // Prefer Lecture Notes / Syllabus PPT over Question Bank when naming a unit
        const primaryDoc =
          unitDocs.find((d) => d.category === 'Lecture Notes' || d.category === 'Syllabus / PPT') ||
          unitDocs[0];
        title = deriveUnitTitleFromDocument(primaryDoc, unitNum, subject);
      } else {
        // Never keep legacy "Fundamental Concepts & Core Analysis" placeholder
        title = `Unit ${unitNum}: Syllabus Pending Upload`;
      }
    }

    // Determine best topics
    let topics = existing?.topics ? existing.topics.filter((t) => !isPlaceholderTopic(t)) : [];
    if (topics.length === 0) {
      if (parsed && parsed.topics.length > 0) {
        topics = parsed.topics;
      } else if (unitDocs.length > 0) {
        const extracted: string[] = [];
        for (const d of unitDocs) {
          if (d.rawText) {
            extracted.push(...extractKeyTopicsFromText(d.rawText, 5));
          }
          if (Array.isArray(d.keyTopics)) {
            for (const kt of d.keyTopics) {
              if (
                kt &&
                kt.toLowerCase() !== (subject.name || '').toLowerCase() &&
                !['lecture notes', 'syllabus / ppt', 'question bank / pyq', 'google drive byos', 'cloud storage'].includes(kt.toLowerCase())
              ) {
                extracted.push(kt);
              }
            }
          }
        }
        topics = Array.from(new Set(extracted)).slice(0, 5);
        if (topics.length === 0) {
          topics = unitDocs.map((d) => d.title.replace(/\.[^/.]+$/, '')).slice(0, 4);
        }
      } else if (existing?.topics && existing.topics.length > 0) {
        // Keep existing topics only if no documents exist yet; if docs exist, clear fake placeholder pills
        topics = subjectDocs.length > 0 ? [] : existing.topics;
      }
    }

    // Compute real notesCount & flashcardsCount
    const notesCount = unitDocs.length;
    const unitCardsCount = subjectCards.filter(
      (c) =>
        c.unitNumber === unitNum ||
        (c.unitTitle && detectUnitNumberFromText(c.unitTitle) === unitNum)
    ).length;
    const flashcardsCount =
      subjectCards.length > 0
        ? unitCardsCount
        : existing && existing.flashcardsCount !== 15
        ? existing.flashcardsCount
        : 0;

    // Normalize stale fake `notesCount: 2` when no docs exist for this subject or unit
    const finalNotesCount =
      subjectDocs.length > 0
        ? notesCount
        : existing && existing.notesCount === 2 && hasPlaceholderTitle
        ? 0
        : existing?.notesCount ?? 0;

    return {
      id: existing?.id || `${subject.code.toLowerCase().replace(/\s+/g, '-')}-u${unitNum}`,
      subjectId: subject.id,
      unitNumber: unitNum,
      title,
      topics,
      status: existing?.status || (unitNum === 1 && subjectDocs.length > 0 ? 'in_progress' : 'not_started'),
      progressPercentage: existing?.progressPercentage ?? (unitNum === 1 && subjectDocs.length > 0 ? 25 : 0),
      notesCount: finalNotesCount,
      flashcardsCount,
      description: existing?.description,
    };
  });

  // If there are subject-wide docs (not tagged to any unit, e.g. combined syllabus/PYQ) and units have 0 notes,
  // avoid showing misleading 0 notes if unit 1 exists and has no unit-specific notes? Better: keep exact per-unit count,
  // or if a subject has 1 unit and subjectWideDocs > 0, count them in Unit 1.
  if (nextUnits.length === 1 && subjectWideDocs.length > 0 && nextUnits[0].notesCount === 0) {
    nextUnits[0] = {
      ...nextUnits[0],
      notesCount: subjectWideDocs.length,
    };
  }

  const totalTopics = nextUnits.reduce((acc, u) => acc + (u.topics?.length || 0), 0);
  const completedUnits = nextUnits.filter((u) => u.status === 'mastered').length;

  const updatedSubject: Subject = {
    ...subject,
    units: nextUnits,
    totalUnits: nextUnits.length,
    completedUnits,
    totalTopics,
    currentUnit: nextUnits[0]
      ? {
          unitNumber: nextUnits[0].unitNumber,
          title: nextUnits[0].title,
          progressPercentage: nextUnits[0].progressPercentage,
        }
      : subject.currentUnit,
  };

  const changed = JSON.stringify(subject.units || []) !== JSON.stringify(updatedSubject.units || []);
  return { updatedSubject, changed };
}

/**
 * Fetches stored document chunks from Supabase for a subject when local rawText is missing.
 */
export async function fetchSubjectChunksFromCloud(
  subjectId?: string,
  documentIds: string[] = []
): Promise<string> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  if (!url || url.includes('placeholder')) return '';

  try {
    const supabase = createClient();
    const collected: string[] = [];

    if (subjectId) {
      const { data } = await supabase
        .from('document_chunks')
        .select('document_id, content, chunk_index')
        .eq('subject_id', subjectId)
        .order('chunk_index', { ascending: true })
        .limit(40);
      if (Array.isArray(data) && data.length > 0) {
        data.forEach((row: { document_id: string; content: string }) => {
          collected.push(`[Doc ${row.document_id}]:\n${row.content}`);
        });
      }
    }

    if (collected.length === 0 && documentIds.length > 0) {
      const { data } = await supabase
        .from('document_chunks')
        .select('document_id, content, chunk_index')
        .in('document_id', documentIds.slice(0, 10))
        .order('chunk_index', { ascending: true })
        .limit(40);
      if (Array.isArray(data) && data.length > 0) {
        data.forEach((row: { document_id: string; content: string }) => {
          collected.push(`[Doc ${row.document_id}]:\n${row.content}`);
        });
      }
    }

    return collected.join('\n\n');
  } catch {
    return '';
  }
}
