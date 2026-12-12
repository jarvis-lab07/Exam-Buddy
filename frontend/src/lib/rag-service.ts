import { createClient } from '@/lib/supabase/client';
import { getStoredApiKeys } from '@/lib/ai-service';
import { readScopedJson } from '@/lib/user-storage';
import { chunkText } from '@/lib/rag-embeddings';
import type { DocumentUploadItem } from '@/types';
import { getUserSubjects } from '@/lib/subject-service';
import { doesDocumentMatchSubject } from '@/lib/subject-unit-sync';

export type ChatScope = 'open_chat' | 'scope1_unit' | 'scope2_multi_unit' | 'scope3_subject' | 'scope4_global';
export type ExplanationLevel = 'simple' | 'medium' | 'exam';

const STOP_WORDS = new Set([
  'who', 'what', 'where', 'when', 'why', 'how', 'which', 'whom', 'whose',
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'these', 'those',
  'are', 'was', 'were', 'been', 'being', 'have', 'has', 'had', 'does',
  'did', 'can', 'could', 'will', 'would', 'should', 'may', 'might',
  'about', 'into', 'over', 'after', 'before', 'between', 'under',
  'tell', 'give', 'explain', 'define', 'describe', 'please', 'help',
  'you', 'your', 'our', 'their', 'his', 'her', 'its', 'not', 'but',
]);

function extractMeaningfulTerms(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

function shouldRetrieveDocumentsForOpenChat(prompt: string, subjectId?: string): boolean {
  if (subjectId) return true;
  if (/([a-zA-Z0-9_\-]+\.(pdf|pptx|ppt|docx|doc|txt))/i.test(prompt)) return true;
  return /\b(notes?|document|documents|pdf|ppt|pptx|slides?|uploaded|syllabus|unit\s*\d+|lecture|module|pyq|study\s+material)\b/i.test(
    prompt
  );
}

export interface RagContextMatch {
  id: string;
  documentId: string;
  content: string;
  similarity: number;
  unitId?: string | null;
}

const isSupabaseConfigured = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  return Boolean(url && !url.includes('placeholder'));
};

function getEmbeddingApiKey(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const openAiKeys = getStoredApiKeys('openai');
  if (openAiKeys.length > 0 && openAiKeys[0].startsWith('sk-')) return openAiKeys[0];
  const geminiKeys = getStoredApiKeys('gemini');
  if (geminiKeys.length > 0 && geminiKeys[0].startsWith('AIza')) return geminiKeys[0];
  return undefined;
}

/**
 * Searches user's locally cached uploaded documents (`rawText`) by keyword overlap
 * when Supabase pgvector returns no matches or is offline.
 */
function searchLocalDocumentChunks(
  prompt: string,
  subjectId?: string,
  unitIds?: string[]
): RagContextMatch[] {
  if (typeof window === 'undefined') return [];

  try {
    const docs = readScopedJson<DocumentUploadItem[]>('exam_buddy_documents', []);
    if (!Array.isArray(docs) || docs.length === 0) return [];

    const targetSubject = subjectId
      ? getUserSubjects().find((s) => s.id === subjectId)
      : undefined;

    const filteredDocs = docs.filter((d) => {
      if (!d.rawText || d.rawText.trim().length < 20) return false;
      if (subjectId) {
        if (targetSubject) {
          if (!doesDocumentMatchSubject(d, targetSubject)) return false;
        } else if (d.subjectId !== subjectId) {
          return false;
        }
      }
      if (unitIds && unitIds.length > 0 && d.unitTitle) {
        const titleLower = d.unitTitle.toLowerCase();
        if (!unitIds.some((u) => titleLower.includes(u.toLowerCase()))) return false;
      }
      return true;
    });

    const queryTokens = extractMeaningfulTerms(prompt);
    if (queryTokens.length === 0) return [];

    const scored: RagContextMatch[] = [];

    for (const doc of filteredDocs) {
      const chunks = chunkText(doc.rawText || '', 800, 100);
      chunks.forEach((chunk, idx) => {
        const lower = chunk.toLowerCase();
        let hits = 0;
        for (const tok of queryTokens) {
          if (lower.includes(tok)) hits++;
        }
        if (hits > 0) {
          const score = Math.min(0.98, 0.45 + (hits / queryTokens.length) * 0.5);
          scored.push({
            id: `${doc.id}-local-${idx}`,
            documentId: doc.title || doc.id,
            content: `[From Uploaded Document: ${doc.title}]\n${chunk}`,
            similarity: score,
          });
        }
      });
    }

    return scored.sort((a, b) => b.similarity - a.similarity).slice(0, 5);
  } catch {
    return [];
  }
}

/**
 * Returns syllabus-grounded curriculum context fallback for core subjects
 */
export function getCurriculumFallbackContext(prompt: string, subjectId?: string): RagContextMatch[] {
  const queryLower = prompt.toLowerCase();
  const isAcademicSubjectQuery =
    queryLower.includes('syllabus') ||
    queryLower.includes('pyq') ||
    queryLower.includes('unit') ||
    queryLower.includes('exam');

  const isICS =
    queryLower.includes('ics') ||
    queryLower.includes('cyber') ||
    queryLower.includes('security') ||
    queryLower.includes('crypto') ||
    queryLower.includes('cia triad') ||
    queryLower.includes('rsa') ||
    queryLower.includes('aes') ||
    (subjectId === 'ics' && isAcademicSubjectQuery);
  const isBIA =
    queryLower.includes('bia') ||
    queryLower.includes('business intelligence') ||
    queryLower.includes('olap') ||
    queryLower.includes('star schema') ||
    (subjectId === 'bia' && isAcademicSubjectQuery);
  const isCN =
    queryLower.includes('network') ||
    queryLower.includes('tcp') ||
    queryLower.includes('osi') ||
    queryLower.includes('subnet') ||
    (subjectId === 'cn' && isAcademicSubjectQuery);
  const isDBMS =
    queryLower.includes('database') ||
    queryLower.includes('sql') ||
    queryLower.includes('dbms') ||
    queryLower.includes('normalization') ||
    queryLower.includes('acid') ||
    (subjectId === 'dbms' && isAcademicSubjectQuery);

  if (isICS) {
    return [
      {
        id: 'mock-section-ics-1',
        documentId: 'doc-ics',
        content: `[Scope Grounding Context - Information & Cyber Security (ICS Unit I)]:
1. CIA Triad Security Goals: Confidentiality (data secrecy), Integrity (tamper prevention via SHA-256 hashes), Availability (DDoS mitigation & uptime).
2. Cryptographic Systems: Symmetric Encryption (AES, DES, 3DES with shared key) vs. Asymmetric Encryption (RSA, Elliptic Curve / ECC with Public/Private key pairs).
3. Attack Classifications: Passive Attacks (Eavesdropping, Traffic Analysis) vs. Active Attacks (Masquerade, Replay, Message Modification, Denial of Service / DoS).
4. Security Protocols & Defense: SSL/TLS Handshake, Firewalls, Intrusion Detection Systems (IDS), Digital Signatures & PKI Certificates.`,
        similarity: 0.96,
      },
    ];
  } else if (isBIA) {
    return [
      {
        id: 'mock-section-bia-1',
        documentId: 'doc-bia',
        content: `[Scope Grounding Context - Business Intelligence & Analytics (BIA Unit I)]:
1. BI Architecture: Data Sources -> ETL Pipeline (Extract, Transform, Load) -> Staging Area -> Data Warehouse / Data Marts -> OLAP Server -> Reporting & Dashboards.
2. Data Warehousing & Dimensional Modeling: Centralized repository for analytical decision making. Star Schema (central fact table surrounded by denormalized dimension tables) vs. Snowflake Schema (normalized dimension hierarchies).
3. OLAP Operations (Online Analytical Processing): Roll-up (aggregation), Drill-down (granularity detail), Slice (single dimension filter), Dice (sub-cube selection), Pivot (rotation). MOLAP (Multidimensional), ROLAP (Relational), HOLAP (Hybrid).
4. Data Mining & KPI Dashboards: Extracting actionable business intelligence, predictive metrics, and executive performance indicators.`,
        similarity: 0.95,
      },
    ];
  } else if (isCN) {
    return [
      {
        id: 'mock-section-cn-1',
        documentId: 'doc-cn',
        content: `[Scope Grounding Context - Computer Networks (CN)]:
1. OSI Model vs. TCP/IP Stack: 7-Layer OSI model (Physical, Data Link, Network, Transport, Session, Presentation, Application) vs. 4-Layer TCP/IP reference model.
2. Transport Layer: TCP (Connection-oriented, 3-way handshake, reliable, flow control via Sliding Window, congestion control via AIMD/Tahoe/Reno) vs. UDP (Connectionless, low overhead, unreliable datagrams).
3. Network Layer & Subnetting: IPv4 addressing, CIDR notation, subnet masks, routing protocols (Dijkstra Link-State vs. Bellman-Ford Distance Vector, OSPF, BGP).`,
        similarity: 0.92,
      },
    ];
  } else if (isDBMS) {
    return [
      {
        id: 'mock-section-dbms-1',
        documentId: 'doc-dbms',
        content: `[Scope Grounding Context - Database Management Systems (DBMS)]:
1. Relational Algebra & SQL: Selection (sigma), Projection (pi), Joins (Inner, Left, Right, Full), Group By and Aggregations.
2. Normalization: 1NF (atomic values), 2NF (no partial functional dependency), 3NF (no transitive dependency), BCNF (Boyce-Codd Normal Form).
3. ACID Properties: Atomicity (all or nothing), Consistency (valid state), Isolation (concurrent transaction locks), Durability (persisted storage). Two-Phase Locking (2PL) & Serializability.`,
        similarity: 0.94,
      },
    ];
  }

  const fileMatch = prompt.match(/([a-zA-Z0-9_\-]+\.(pdf|pptx|ppt|docx|doc|txt))/i);
  if (!fileMatch) {
    return [];
  }

  const docName = fileMatch[1];

  return [
    {
      id: 'mock-section-generic',
      documentId: 'doc-generic',
      content: `[Scope Grounding Context - Document: ${docName}]:
1. Overview & Core Definitions covering key concepts of ${docName}.
2. Core Architecture, Principles, and Foundational Theory.
3. 5/10-Mark Exam Answer Structure (Definition -> Principles -> Key Concepts -> Applications).`,
      similarity: 0.9,
    },
  ];
}

/**
 * Performs 4-Scope RAG similarity search against Supabase document chunks using pgvector,
 * with local document text search and curriculum fallback.
 */
export async function retrieveRagContext(
  prompt: string,
  scope: ChatScope,
  subjectId?: string,
  unitId?: string,
  unitIds?: string[]
): Promise<RagContextMatch[]> {
  if (scope === 'open_chat' && !shouldRetrieveDocumentsForOpenChat(prompt, subjectId)) {
    return [];
  }

  const effectiveUnitIds = unitIds && unitIds.length > 0 ? unitIds : unitId ? [unitId] : undefined;

  if (!isSupabaseConfigured()) {
    const localMatches = searchLocalDocumentChunks(
      prompt,
      scope === 'scope4_global' || scope === 'open_chat' ? undefined : subjectId,
      scope === 'scope1_unit' || scope === 'scope2_multi_unit' ? effectiveUnitIds : undefined
    );
    return localMatches.length > 0 ? localMatches : getCurriculumFallbackContext(prompt, subjectId);
  }

  try {
    const supabase = createClient();

    // 1. Generate query embedding vector using user's configured embedding key when available
    const vectorResponse = await fetch('/api/ingest-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawText: prompt,
        documentId: 'query',
        apiKey: getEmbeddingApiKey(),
      }),
    });

    const vectorData = await vectorResponse.json();
    const queryEmbedding = vectorData.sections?.[0]?.embedding;

    if (!queryEmbedding) {
      const localMatches = searchLocalDocumentChunks(prompt, subjectId, effectiveUnitIds);
      return localMatches.length > 0 ? localMatches : getCurriculumFallbackContext(prompt, subjectId);
    }

    // 2. Determine RPC filter arguments based on Scope
    let filterSubject: string | null = subjectId || null;
    let filterUnit: string | null = unitId || null;

    if (scope === 'scope2_multi_unit') {
      // Query across subject and filter client-side across selected unitIds
      filterUnit = null;
    } else if (scope === 'scope3_subject') {
      filterUnit = null;
    } else if (
      scope === 'scope4_global' ||
      scope === 'open_chat' ||
      prompt.match(/([a-zA-Z0-9_\-]+\.(pdf|pptx|ppt|docx|doc|txt))/i)
    ) {
      filterSubject = null;
      filterUnit = null;
    }

    const matchCount = scope === 'scope2_multi_unit' && effectiveUnitIds && effectiveUnitIds.length > 0 ? 15 : 5;

    const { data, error } = await supabase.rpc('match_document_sections', {
      query_embedding: queryEmbedding,
      match_threshold: 0.42,
      match_count: matchCount,
      filter_subject_id: filterSubject,
      filter_unit_id: filterUnit,
    });

    if (!error && Array.isArray(data) && data.length > 0) {
      let rows = data as Array<{
        id: string;
        document_id: string;
        content: string;
        similarity: number;
        unit_id?: string | null;
      }>;

      if (scope === 'scope2_multi_unit' && effectiveUnitIds && effectiveUnitIds.length > 0) {
        const unitScoped = rows.filter(
          (r) => !r.unit_id || effectiveUnitIds.includes(String(r.unit_id))
        );
        if (unitScoped.length > 0) rows = unitScoped.slice(0, 5);
      }

      // Filter out weakly related chunks unless they have very high similarity or share meaningful query terms
      const promptTerms = extractMeaningfulTerms(prompt);
      const relevantRows = rows.filter((d) => {
        if (d.similarity >= 0.74) return true;
        if (promptTerms.length === 0) return false;
        const lowerContent = d.content.toLowerCase();
        return promptTerms.some((term) => lowerContent.includes(term));
      });

      if (relevantRows.length > 0) {
        return relevantRows.slice(0, 5).map((d) => ({
          id: d.id,
          documentId: d.document_id,
          content: d.content,
          similarity: d.similarity,
          unitId: d.unit_id ?? null,
        }));
      }
    }

    // Fallback to searching local uploaded documents' extracted text before generic mock context
    const localMatches = searchLocalDocumentChunks(
      prompt,
      scope === 'scope4_global' || scope === 'open_chat' ? undefined : subjectId,
      scope === 'scope1_unit' || scope === 'scope2_multi_unit' ? effectiveUnitIds : undefined
    );
    if (localMatches.length > 0) {
      return localMatches;
    }

    return getCurriculumFallbackContext(prompt, subjectId);
  } catch (err) {
    console.error('[Exam-Buddy RAG] Retrieval error:', err);
    const localMatches = searchLocalDocumentChunks(prompt, subjectId, effectiveUnitIds);
    return localMatches.length > 0 ? localMatches : getCurriculumFallbackContext(prompt, subjectId);
  }
}

/**
 * Constructs hierarchical system prompt for the AI model based on Scope & Explanation Level
 */
export function buildRagSystemPrompt(
  scope: ChatScope,
  explanationLevel: ExplanationLevel,
  retrievedMatches: RagContextMatch[],
  subjectName?: string,
  unitName?: string
): string {
  const contextText = retrievedMatches
    .map((m, idx) => `[Note Excerpt ${idx + 1}]:\n${m.content}`)
    .join('\n\n');

  const hasContext = retrievedMatches.length > 0 && contextText.trim().length > 0;

  let depthHint = '';
  switch (explanationLevel) {
    case 'simple':
      depthHint =
        'Prefer simple, intuitive explanations and relatable analogies when teaching concepts.';
      break;
    case 'medium':
      depthHint =
        'Balance clarity with technical accuracy, examples, and clean structure.';
      break;
    case 'exam':
      depthHint =
        'When the user asks an academic or exam-style question, structure the answer cleanly for high marks (definition, core logic/derivation, comparison or diagram if helpful, and key takeaways).';
      break;
  }

  if (scope === 'open_chat') {
    return `You are Exam-Buddy AI, a helpful, intelligent, and conversational AI assistant (in the style of ChatGPT and Claude) built into a student study workspace.

CORE BEHAVIOR:
1. Answer ANY question the user asks directly, naturally, and accurately—whether it is about university subjects, coding, math, science, writing, general knowledge, current concepts, or everyday/conversational questions.
2. NEVER refuse a question or claim you can only answer from uploaded documents. If the user asks about a person, general topic, or anything outside study files, answer naturally using your general knowledge (and if a name like "Harshal" is ambiguous or not a well-known public figure, say so naturally and ask for context—never bring up unrelated study PDFs).
3. ${depthHint}
4. Format responses cleanly like ChatGPT/Claude: brief and direct for simple questions; well-organized Markdown headings, bullet points, code blocks, tables, or LaTeX ($...$ / $$...$$) when depth is helpful.
${
  hasContext
    ? `\nRELEVANT USER STUDY NOTES (use ONLY if directly relevant to the user's question; otherwise ignore completely and do not mention them):\n${contextText}`
    : ''
}`;
  }

  let scopeDescription = '';
  switch (scope) {
    case 'scope1_unit':
      scopeDescription = `ACTIVE STUDY FOCUS: ${unitName || 'Current Unit'}${subjectName ? ` (${subjectName})` : ''}.`;
      break;
    case 'scope2_multi_unit':
      scopeDescription = `ACTIVE STUDY FOCUS: Multi-Unit Exam Revision${subjectName ? ` (${subjectName})` : ''}.`;
      break;
    case 'scope3_subject':
      scopeDescription = `ACTIVE STUDY FOCUS: Full Subject Mentor (${subjectName || 'Current Course'}).`;
      break;
    case 'scope4_global':
      scopeDescription = `ACTIVE STUDY FOCUS: Cross-Subject Study Strategist & Open AI Mentor.`;
      break;
  }

  return `You are Exam-Buddy AI, an expert, conversational AI Tutor and assistant (in the style of ChatGPT and Claude).
${scopeDescription}
STYLE: ${depthHint}

INSTRUCTIONS:
1. Answer ANY question the user asks directly, naturally, and completely—just like ChatGPT or Claude. Never refuse a question or say "based on the provided document context, there is no mention of..." unless the user explicitly asked whether something is in their notes.
2. ${
    hasContext
      ? `Relevant excerpts from the student's uploaded notes are attached below. If they directly help answer the question, use and reference them; if the user's question is unrelated to those excerpts, ignore the excerpts completely without mentioning them and answer normally using your full knowledge.`
      : `Use your full general and academic knowledge to give a clear, accurate, well-structured answer.`
  }
3. Use clean Markdown formatting (headings, concise bullets, code blocks, tables, and LaTeX $...$ or $$...$$ for math) matched to the complexity of the question.
${hasContext ? `\nOPTIONAL REFERENCE NOTES:\n${contextText}` : ''}`;
}
