import { NextRequest, NextResponse } from 'next/server';
import {
  completeWithServerAI,
  extractJsonFromAiText,
  type ServerAIProvider,
} from '@/lib/server-ai-helper';

export const runtime = 'edge';

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  topicTag: string;
}

const FALLBACK_BANK: Omit<QuizQuestion, 'id'>[] = [
  {
    question: 'In an AVL Tree, what is the maximum allowed absolute balance factor difference between left and right subtrees?',
    options: ['0', '1', '2', 'Log(N)'],
    correctIndex: 1,
    explanation: 'An AVL tree requires |height(left) - height(right)| <= 1 at every node.',
    topicTag: 'AVL Trees',
  },
  {
    question: 'Which shortest-path algorithm handles negative edge weights and detects negative weight cycles?',
    options: ['Dijkstra Algorithm', 'Bellman-Ford Algorithm', 'Prim Algorithm', 'Kruskal Algorithm'],
    correctIndex: 1,
    explanation: 'Bellman-Ford relaxes all edges V-1 times and detects negative cycles in O(V·E).',
    topicTag: 'Graph Algorithms',
  },
  {
    question: 'What is the worst-case time complexity of QuickSort when the pivot is always the smallest element?',
    options: ['O(N log N)', 'O(N)', 'O(N²)', 'O(2^N)'],
    correctIndex: 2,
    explanation: 'Unbalanced 0 and N-1 partitions degrade QuickSort to O(N²).',
    topicTag: 'Sorting Algorithms',
  },
  {
    question: 'Which of the following is NOT one of the 4 Coffman conditions required for Deadlock?',
    options: ['Mutual Exclusion', 'Hold and Wait', 'Preemption Allowed', 'Circular Wait'],
    correctIndex: 2,
    explanation: 'Deadlock requires No Preemption; allowing preemption prevents deadlock.',
    topicTag: 'Operating Systems',
  },
  {
    question: 'Which normal form eliminates transitive functional dependencies between non-key attributes?',
    options: ['1NF', '2NF', '3NF', '4NF'],
    correctIndex: 2,
    explanation: 'Third Normal Form (3NF) removes transitive dependencies X -> Y -> Z.',
    topicTag: 'DBMS Normalization',
  },
  {
    question: 'Which property of SHA-256 ensures a 1-bit input change flips roughly half the output bits?',
    options: ['Avalanche Effect', 'Pigeonhole Principle', 'Linearity', 'Reversibility'],
    correctIndex: 0,
    explanation: 'The Avalanche Effect prevents input prediction from cryptographic hash digests.',
    topicTag: 'Cyber Security',
  },
  {
    question: 'What is the time complexity of searching for a key in a B-Tree of order m and height h?',
    options: ['O(h · log₂ m)', 'O(m² · h)', 'O(h²)', 'O(m · N)'],
    correctIndex: 0,
    explanation: 'Binary search inside each node takes O(log m) across h levels.',
    topicTag: 'Balanced Trees',
  },
  {
    question: 'Which TCP mechanism prevents a fast sender from overwhelming a slow receiver buffer?',
    options: ['ARP Resolution', 'Sliding Window Flow Control', 'DNS Caching', 'ICMP Echo'],
    correctIndex: 1,
    explanation: 'TCP uses the receiver advertised window (rwnd) in sliding window flow control.',
    topicTag: 'Computer Networks',
  },
  {
    question: 'Which OLAP operation reduces dimensionality by fixing one dimension to a single value?',
    options: ['Roll-up', 'Slice', 'Drill-down', 'Pivot'],
    correctIndex: 1,
    explanation: 'Slice selects a rectangular subset of a data cube by fixing one dimension.',
    topicTag: 'Business Intelligence',
  },
  {
    question: 'Which ACID property ensures concurrent transactions execute as if run sequentially?',
    options: ['Atomicity', 'Consistency', 'Isolation', 'Durability'],
    correctIndex: 2,
    explanation: 'Isolation prevents dirty reads, non-repeatable reads, and phantom anomalies.',
    topicTag: 'Transactions',
  },
];

function buildFallbackQuestions(subjectName: string, topic: string, count: number): QuizQuestion[] {
  const safeCount = Math.min(20, Math.max(1, count));
  const result: QuizQuestion[] = [];
  for (let i = 0; i < safeCount; i++) {
    const base = FALLBACK_BANK[i % FALLBACK_BANK.length];
    result.push({
      id: `q-${Date.now()}-${i + 1}`,
      question: i >= FALLBACK_BANK.length ? `[${subjectName}] ${base.question}` : base.question,
      options: base.options,
      correctIndex: base.correctIndex,
      explanation: base.explanation,
      topicTag: topic && topic !== 'General' ? `${topic} · ${base.topicTag}` : base.topicTag,
    });
  }
  return result;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const subjectName: string = body.subjectName || 'Computer Science';
    const topic: string = body.topic || 'Core Syllabus Concepts';
    const count: number = Math.min(20, Math.max(1, Number(body.count) || 5));
    const provider: ServerAIProvider | undefined = body.provider;
    const apiKeys: string[] | undefined = Array.isArray(body.apiKeys) ? body.apiKeys : undefined;
    const model: string | undefined = body.model;
    const ragContext: string | undefined = body.ragContext;
    const ollamaEndpoint: string | undefined = body.ollamaEndpoint;
    const ollamaModel: string | undefined = body.ollamaModel;

    const systemPrompt =
      'You are a university exam question generator. Return ONLY a valid JSON array of multiple-choice questions with no extra prose. Schema: [{"question":"string","options":["A","B","C","D"],"correctIndex":0,"explanation":"string","topicTag":"string"}]. Ensure 4 distinct options and correctIndex between 0 and 3.';

    const userPrompt = `Generate ${count} university-level MCQ questions for Subject: "${subjectName}" on Topic: "${topic}".${
      ragContext ? `\n\nGround questions in this study material:\n${ragContext.slice(0, 4000)}` : ''
    }`;

    const aiResult = await completeWithServerAI({
      provider,
      apiKeys,
      model,
      ollamaEndpoint,
      ollamaModel,
      systemPrompt,
      userPrompt,
      temperature: 0.4,
      maxTokens: 3000,
    });

    if (aiResult?.text) {
      const parsed = extractJsonFromAiText<Array<Partial<QuizQuestion>>>(aiResult.text);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const validQuestions: QuizQuestion[] = parsed
          .filter(
            (q) =>
              typeof q?.question === 'string' &&
              Array.isArray(q?.options) &&
              q.options.length >= 2 &&
              typeof q?.correctIndex === 'number'
          )
          .slice(0, count)
          .map((q, idx) => ({
            id: `q-ai-${Date.now()}-${idx + 1}`,
            question: String(q.question),
            options: (q.options as string[]).slice(0, 4).map(String),
            correctIndex: Math.min(
              Math.max(0, Number(q.correctIndex)),
              Math.min(3, (q.options as string[]).length - 1)
            ),
            explanation: String(q.explanation || 'Review core syllabus definitions for this topic.'),
            topicTag: String(q.topicTag || topic || subjectName),
          }));

        if (validQuestions.length > 0) {
          return NextResponse.json({
            success: true,
            generatedBy: 'ai',
            provider: aiResult.provider,
            model: aiResult.model,
            subjectName,
            topic,
            totalQuestions: validQuestions.length,
            questions: validQuestions,
          });
        }
      }
    }

    const fallbackQuestions = buildFallbackQuestions(subjectName, topic, count);
    return NextResponse.json({
      success: true,
      generatedBy: 'fallback',
      subjectName,
      topic,
      totalQuestions: fallbackQuestions.length,
      questions: fallbackQuestions,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to generate practice quiz';
    console.error('[Generate Quiz API] Error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
