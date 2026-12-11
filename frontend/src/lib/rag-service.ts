import { createClient } from '@/lib/supabase/client';
import { getStoredApiKeys } from '@/lib/ai-service';
import { readScopedJson } from '@/lib/user-storage';
import { chunkText } from '@/lib/rag-embeddings';
import type { DocumentUploadItem } from '@/types';
import { getUserSubjects } from '@/lib/subject-service';
import { doesDocumentMatchSubject } from '@/lib/subject-unit-sync';

export type ChatScope = 'scope1_unit' | 'scope2_multi_unit' | 'scope3_subject' | 'scope4_global';
export type ExplanationLevel = 'simple' | 'medium' | 'exam';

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

    const queryTokens = prompt
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3);

    const scored: RagContextMatch[] = [];

    for (const doc of filteredDocs) {
      const chunks = chunkText(doc.rawText || '', 800, 100);
      chunks.forEach((chunk, idx) => {
        const lower = chunk.toLowerCase();
        let hits = 0;
        for (const tok of queryTokens) {
          if (lower.includes(tok)) hits++;
        }
        if (hits > 0 || queryTokens.length === 0) {
          const score = queryTokens.length > 0 ? Math.min(0.98, 0.45 + (hits / queryTokens.length) * 0.5) : 0.5;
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
  const isICS = queryLower.includes('ics') || queryLower.includes('cyber') || queryLower.includes('security') || queryLower.includes('crypto') || subjectId === 'ics';
  const isBIA = queryLower.includes('bia') || queryLower.includes('business intelligence') || subjectId === 'bia';
  const isCN = queryLower.includes('network') || queryLower.includes('tcp') || queryLower.includes('ip') || subjectId === 'cn';
  const isDBMS = queryLower.includes('database') || queryLower.includes('sql') || queryLower.includes('dbms') || subjectId === 'dbms';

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
  const docName = fileMatch ? fileMatch[1] : 'Requested Study Notes';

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
  const effectiveUnitIds = unitIds && unitIds.length > 0 ? unitIds : unitId ? [unitId] : undefined;

  if (!isSupabaseConfigured()) {
    const localMatches = searchLocalDocumentChunks(
      prompt,
      scope === 'scope4_global' ? undefined : subjectId,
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
    } else if (scope === 'scope4_global' || prompt.match(/([a-zA-Z0-9_\-]+\.(pdf|pptx|ppt|docx|doc|txt))/i)) {
      filterSubject = null;
      filterUnit = null;
    }

    const matchCount = scope === 'scope2_multi_unit' && effectiveUnitIds && effectiveUnitIds.length > 0 ? 15 : 5;

    const { data, error } = await supabase.rpc('match_document_sections', {
      query_embedding: queryEmbedding,
      match_threshold: 0.15,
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

      return rows.slice(0, 5).map((d) => ({
        id: d.id,
        documentId: d.document_id,
        content: d.content,
        similarity: d.similarity,
        unitId: d.unit_id ?? null,
      }));
    }

    // Fallback to searching local uploaded documents' extracted text before generic mock context
    const localMatches = searchLocalDocumentChunks(
      prompt,
      scope === 'scope4_global' ? undefined : subjectId,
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
  let scopeDescription = '';
  switch (scope) {
    case 'scope1_unit':
      scopeDescription = `SCOPE: UNIT-LEVEL TUTOR (${unitName || 'Current Unit'}). Focus with high precision on specific lecture concepts, formulas, and definitions.`;
      break;
    case 'scope2_multi_unit':
      scopeDescription = `SCOPE: MULTI-UNIT IN-SEM EXAM TUTOR. Synthesize concepts across connected units, highlighting comparative distinctions and combined problem solutions.`;
      break;
    case 'scope3_subject':
      scopeDescription = `SCOPE: FULL SUBJECT FINAL EXAM TUTOR (${subjectName || 'Current Course'}). Cover broad syllabus blueprints, high-yield repeated questions, and university exam weightages.`;
      break;
    case 'scope4_global':
      scopeDescription = `SCOPE: GLOBAL ACADEMIC STRATEGIST. Provide cross-course planning, daily schedules, and prioritized study recommendations.`;
      break;
  }

  let depthInstructions = '';
  switch (explanationLevel) {
    case 'simple':
      depthInstructions = `EXPLANATION DEPTH: SIMPLE (BEGINNER). Use clear analogies, eliminate unnecessary jargon, and explain concepts step-by-step as if teaching a first-year student.`;
      break;
    case 'medium':
      depthInstructions = `EXPLANATION DEPTH: MEDIUM (CONCEPTUAL). Balance theory and real-world implementation, provide standard architectural flowcharts, and explain algorithmic logic.`;
      break;
    case 'exam':
      depthInstructions = `EXPLANATION DEPTH: EXAM-LEVEL (ACADEMIC / FORMULAIC). Structure responses following the university 5/10-mark pattern:
- Formal Technical Definition & Purpose
- Architecture Diagram / Text-based Block Diagram
- Step-by-Step Mathematical Derivation or Algorithm
- Key Trade-offs, Pros & Cons, and University Exam Tips.`;
      break;
  }

  const contextText = retrievedMatches
    .map((m, idx) => `[Context Chunk ${idx + 1} (Relevance: ${(m.similarity * 100).toFixed(0)}%)]:\n${m.content}`)
    .join('\n\n');

  return `You are Exam-Buddy, an expert AI Academic Tutor and Exam Preparation Mentor.
${scopeDescription}
${depthInstructions}

VERIFIED SYLLABUS & DOCUMENT CONTEXT:
${contextText}

INSTRUCTIONS:
1. Ground your answers strictly on the provided syllabus and document context.
2. If mathematical formulas or derivations are involved, format them using standard LaTeX ($...$ or $$...$$).
3. If structural architectures or workflows are requested, provide clean Mermaid.js flowcharts (\`\`\`mermaid).
4. Never hallucinate unsupported university topics. Keep formatting modern, clean, and highly readable.`;
}
