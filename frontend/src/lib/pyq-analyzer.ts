import type { Unit } from '@/types';

/**
 * PYQ (Previous Year Question) Frequency Analyzer & Mistake Notebook Utility
 */

export interface PyqTopicAnalysis {
  topicId: string;
  topicName: string;
  subjectCode: string;
  yearFrequencies: { year: number; appearances: number; markValue: 5 | 10 }[];
  totalAppearances: number;
  probabilityRating: 'High Probability (90%+)' | 'Medium Frequency (60%)' | 'Occasional (30%)';
  recommendedPreparation: string;
}

export interface MistakeLogEntry {
  id: string;
  subjectCode: string;
  subjectId?: string;
  topicName: string;
  question: string;
  userWrongAnswer: string;
  correctAnswer: string;
  explanation: string;
  loggedAt: string;
  reviewed: boolean;
}

export interface PyqDeterministicParams {
  subjectCode: string;
  subjectTitle?: string;
  ragContext?: string;
  units?: Unit[];
  documentTitles?: string[];
}

const STOPWORDS = new Set([
  'what', 'which', 'when', 'where', 'with', 'from', 'that', 'this', 'these', 'those',
  'explain', 'define', 'describe', 'discuss', 'compare', 'differentiate', 'between',
  'write', 'short', 'note', 'notes', 'detail', 'detailed', 'brief', 'briefly', 'about',
  'list', 'state', 'mention', 'give', 'example', 'examples', 'suitable', 'diagram',
  'marks', 'mark', 'question', 'questions', 'attempt', 'answer', 'following', 'unit',
  'module', 'paper', 'exam', 'year', 'university', 'semester', 'comp', 'time', 'hours',
  'total', 'maximum', 'solve', 'find', 'show', 'prove', 'derive', 'calculate', 'using',
]);

function extractYearsFromLine(line: string): number[] {
  const matches = line.match(/\b(201[5-9]|202[0-9])\b/g);
  if (!matches) return [];
  return Array.from(new Set(matches.map(Number)));
}

function extractMarkValue(line: string): 5 | 10 {
  const m = line.match(/[\[\(]?\s*(5|10)\s*(?:m|marks?)\s*[\]\)]?/i);
  if (m && m[1] === '5') return 5;
  if (m && m[1] === '10') return 10;
  if (/\b(?:5\s*marks?|short\s*note)\b/i.test(line)) return 5;
  return 10;
}

function cleanQuestionTopic(line: string): string {
  return line
    .replace(/^\[From[^\]]+\]:?\s*/i, '')
    .replace(/^Q\.?\s*\d+[a-z]?[\.\):\-]?\s*/i, '')
    .replace(/^[a-z]\)\s*/i, '')
    .replace(/^\d+[\.\)]\s*/, '')
    .replace(/[\[\(]?\s*(?:\d{1,2})\s*(?:m|marks?)\s*[\]\)]?/gi, '')
    .replace(/\b(201[5-9]|202[0-9])\b/g, '')
    .replace(/\b(?:dec|december|may|june|nov|november|jan|january|apr|april)\s*[-/]?\s*(?:\d{2,4})?\b/gi, '')
    .replace(/^(?:explain|define|describe|discuss|write\s+(?:a\s+)?short\s+notes?\s+on|what\s+is(?:\s+meant\s+by)?|state\s+and\s+explain|list\s+(?:and\s+explain)?)\s+/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:,.]+|[\s\-–—:,.]+$/g, '')
    .trim();
}

function tokenizeKeywords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const x of setA) {
    if (setB.has(x)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

function isUsefulPyqLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 10 || trimmed.length > 260) return false;
  if (/^(page|slide)\s*\d+/i.test(trimmed)) return false;
  if (/^(note|instructions?|n\.b\.|max\.?\s*marks|time\s*:|seat\s*no|total\s*marks)/i.test(trimmed)) return false;
  if (/^\[(?:Doc|From)/i.test(trimmed)) return false;
  return true;
}

/**
 * Deterministically analyzes actual uploaded PYQ / Notes content and subject syllabus units
 * without ever returning unrelated hardcoded mock subjects.
 */
export function analyzePyqContentDeterministically(
  params: PyqDeterministicParams
): PyqTopicAnalysis[] {
  const { subjectCode, subjectTitle = 'this subject', ragContext = '', units = [] } = params;
  const cleanContext = ragContext.trim();

  if (cleanContext.length >= 30) {
    const lines = cleanContext.split(/\r?\n/).map((l) => l.trim()).filter(isUsefulPyqLine);
    const contextYears = extractYearsFromLine(cleanContext);
    const defaultYear = contextYears[0] || new Date().getFullYear();

    interface Cluster {
      topicName: string;
      keywords: string[];
      years: Map<number, { appearances: number; markValue: 5 | 10 }>;
      totalAppearances: number;
    }

    const clusters: Cluster[] = [];

    for (const line of lines) {
      const isQuestionOrHeading =
        /\?$/.test(line) ||
        /^Q\.?\s*\d+/i.test(line) ||
        /^\d+[\.\)]\s+/.test(line) ||
        /^[a-z]\)\s+/i.test(line) ||
        /\b(explain|define|describe|compare|differentiate|discuss|write short note|what is|marks?|5m|10m)\b/i.test(line) ||
        (line.length >= 12 && line.length <= 75 && /^[A-Z]/.test(line));

      if (!isQuestionOrHeading) continue;

      const cleaned = cleanQuestionTopic(line);
      if (cleaned.length < 6) continue;
      const keywords = tokenizeKeywords(cleaned);
      if (keywords.length === 0) continue;

      const lineYears = extractYearsFromLine(line);
      const targetYears = lineYears.length > 0 ? lineYears : [defaultYear];
      const markValue = extractMarkValue(line);

      let matchedCluster: Cluster | null = null;
      for (const c of clusters) {
        if (jaccardSimilarity(c.keywords, keywords) >= 0.45) {
          matchedCluster = c;
          break;
        }
      }

      if (!matchedCluster) {
        matchedCluster = {
          topicName: cleaned.length > 90 ? `${cleaned.slice(0, 87)}...` : cleaned,
          keywords,
          years: new Map(),
          totalAppearances: 0,
        };
        clusters.push(matchedCluster);
      }

      for (const yr of targetYears) {
        const prev = matchedCluster.years.get(yr);
        if (prev) {
          prev.appearances += 1;
          if (markValue === 10) prev.markValue = 10;
        } else {
          matchedCluster.years.set(yr, { appearances: 1, markValue });
        }
        matchedCluster.totalAppearances += 1;
      }
    }

    if (clusters.length > 0) {
      const sorted = clusters
        .sort((a, b) => b.totalAppearances - a.totalAppearances)
        .slice(0, 5);

      const maxApp = sorted[0]?.totalAppearances || 1;
      return sorted.map((c, idx) => {
        const ratio = c.totalAppearances / maxApp;
        const probabilityRating: PyqTopicAnalysis['probabilityRating'] =
          c.totalAppearances >= 3 || ratio >= 0.75
            ? 'High Probability (90%+)'
            : c.totalAppearances === 2 || ratio >= 0.45
            ? 'Medium Frequency (60%)'
            : 'Occasional (30%)';

        const yearFrequencies = Array.from(c.years.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([year, info]) => ({
            year,
            appearances: info.appearances,
            markValue: info.markValue,
          }));

        return {
          topicId: `pyq-doc-${idx + 1}`,
          topicName: c.topicName,
          subjectCode,
          yearFrequencies,
          totalAppearances: c.totalAppearances,
          probabilityRating,
          recommendedPreparation: `Extracted directly from uploaded ${subjectTitle} PYQs/notes. Practice structured definitions, key mechanisms, and 5/10-mark exam diagrams for "${c.topicName}".`,
        };
      });
    }
  }

  // Fallback to this subject's own non-placeholder units & topics (never unrelated subjects)
  const validUnitTopics = units
    .filter((u) => !/fundamental concepts?\s*&?\s*core analysis/i.test(u.title))
    .flatMap((u) => {
      const realTopics = (u.topics || []).filter(
        (t) => !/^(topic\s*\d+(\.\d+)?\s*:|key principles|methodologies|exam case studies|key topics|core exam topics)/i.test(t)
      );
      if (realTopics.length > 0) {
        return realTopics.slice(0, 2).map((t) => ({ unitTitle: u.title, topic: t }));
      }
      return [{ unitTitle: u.title, topic: u.title }];
    })
    .slice(0, 5);

  if (validUnitTopics.length > 0) {
    const currentYear = new Date().getFullYear();
    return validUnitTopics.map((item, idx) => ({
      topicId: `pyq-unit-${idx + 1}`,
      topicName: item.topic,
      subjectCode,
      yearFrequencies: [{ year: currentYear, appearances: 1, markValue: idx < 2 ? 10 : 5 }],
      totalAppearances: 1,
      probabilityRating: idx < 2 ? 'High Probability (90%+)' : 'Medium Frequency (60%)',
      recommendedPreparation: `Derived from ${subjectTitle} (${item.unitTitle}). Upload question papers under "Question Bank / PYQ" for multi-year frequency counts.`,
    }));
  }

  return [];
}

/**
 * Subject-scoped PYQ analysis helper (no hardcoded unrelated subjects).
 */
export function getPyqAnalysisForSubject(
  subjectCode: string,
  subjectTitle?: string,
  ragContext?: string,
  units?: Unit[]
): PyqTopicAnalysis[] {
  return analyzePyqContentDeterministically({
    subjectCode,
    subjectTitle,
    ragContext,
    units,
  });
}

/**
 * Mistake Notebook starts clean (no fake CS301/CS302 sample entries).
 */
export function getSampleMistakeNotebook(): MistakeLogEntry[] {
  return [];
}
