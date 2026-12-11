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

interface FallbackEntry extends Omit<QuizQuestion, 'id'> {
  tags: string[];
}

const FALLBACK_BANK: FallbackEntry[] = [
  {
    question: 'In an AVL Tree, what is the maximum allowed absolute balance factor difference between left and right subtrees?',
    options: ['0', '1', '2', 'Log(N)'],
    correctIndex: 1,
    explanation: 'An AVL tree requires |height(left) - height(right)| <= 1 at every node.',
    topicTag: 'AVL Trees',
    tags: ['dsa', 'data structures', 'algorithms', 'trees', 'computer science'],
  },
  {
    question: 'Which shortest-path algorithm handles negative edge weights and detects negative weight cycles?',
    options: ['Dijkstra Algorithm', 'Bellman-Ford Algorithm', 'Prim Algorithm', 'Kruskal Algorithm'],
    correctIndex: 1,
    explanation: 'Bellman-Ford relaxes all edges V-1 times and detects negative cycles in O(V·E).',
    topicTag: 'Graph Algorithms',
    tags: ['dsa', 'algorithms', 'graphs', 'computer science'],
  },
  {
    question: 'What is the worst-case time complexity of QuickSort when the pivot is always the smallest element?',
    options: ['O(N log N)', 'O(N)', 'O(N²)', 'O(2^N)'],
    correctIndex: 2,
    explanation: 'Unbalanced 0 and N-1 partitions degrade QuickSort to O(N²).',
    topicTag: 'Sorting Algorithms',
    tags: ['dsa', 'algorithms', 'sorting', 'computer science'],
  },
  {
    question: 'Which data structure gives O(1) average time for insertion, deletion, and lookup?',
    options: ['Binary Search Tree', 'Hash Table', 'Linked List', 'Min Heap'],
    correctIndex: 1,
    explanation: 'A well-sized Hash Table with a uniform hash function achieves O(1) expected operations.',
    topicTag: 'Hashing',
    tags: ['dsa', 'data structures', 'hashing', 'computer science'],
  },
  {
    question: 'Which traversal of a Binary Search Tree visits nodes in non-decreasing sorted order?',
    options: ['Pre-order', 'In-order', 'Post-order', 'Level-order'],
    correctIndex: 1,
    explanation: 'In-order traversal (Left → Root → Right) visits BST keys in ascending sorted order.',
    topicTag: 'Binary Search Trees',
    tags: ['dsa', 'trees', 'data structures', 'computer science'],
  },
  {
    question: 'Which of the following is NOT one of the 4 Coffman conditions required for Deadlock?',
    options: ['Mutual Exclusion', 'Hold and Wait', 'Preemption Allowed', 'Circular Wait'],
    correctIndex: 2,
    explanation: 'Deadlock requires No Preemption; allowing preemption prevents deadlock.',
    topicTag: 'Operating Systems',
    tags: ['os', 'operating systems', 'deadlock', 'concurrency', 'computer science'],
  },
  {
    question: 'What is Belady’s Anomaly in virtual memory page replacement?',
    options: [
      'Page faults increase when more physical frames are allocated',
      'CPU utilization drops to zero during thrashing',
      'TLB misses bypass the page table',
      'Internal fragmentation doubles in segmentation',
    ],
    correctIndex: 0,
    explanation: 'FIFO page replacement can suffer more page faults when given more frames (Belady’s Anomaly).',
    topicTag: 'Virtual Memory',
    tags: ['os', 'operating systems', 'memory', 'paging', 'computer science'],
  },
  {
    question: 'Which CPU scheduling algorithm minimizes average waiting time for a known batch of burst times?',
    options: ['First-Come First-Served', 'Shortest Job First (SJF)', 'Round Robin', 'Priority Aging'],
    correctIndex: 1,
    explanation: 'Shortest Job First is provably optimal for minimizing average waiting time.',
    topicTag: 'CPU Scheduling',
    tags: ['os', 'operating systems', 'scheduling', 'computer science'],
  },
  {
    question: 'Which normal form eliminates transitive functional dependencies between non-key attributes?',
    options: ['1NF', '2NF', '3NF', '4NF'],
    correctIndex: 2,
    explanation: 'Third Normal Form (3NF) removes transitive dependencies X -> Y -> Z.',
    topicTag: 'DBMS Normalization',
    tags: ['dbms', 'database', 'sql', 'normalization', 'computer science'],
  },
  {
    question: 'Which ACID property ensures concurrent transactions execute as if run sequentially?',
    options: ['Atomicity', 'Consistency', 'Isolation', 'Durability'],
    correctIndex: 2,
    explanation: 'Isolation prevents dirty reads, non-repeatable reads, and phantom anomalies.',
    topicTag: 'Transactions',
    tags: ['dbms', 'database', 'transactions', 'acid', 'computer science'],
  },
  {
    question: 'What is the time complexity of searching for a key in a B-Tree of order m and height h?',
    options: ['O(h · log₂ m)', 'O(m² · h)', 'O(h²)', 'O(m · N)'],
    correctIndex: 0,
    explanation: 'Binary search inside each node takes O(log m) across h levels.',
    topicTag: 'Indexing & B-Trees',
    tags: ['dbms', 'database', 'indexing', 'dsa', 'trees'],
  },
  {
    question: 'In SQL, which isolation level completely prevents phantom reads?',
    options: ['Read Uncommitted', 'Read Committed', 'Repeatable Read', 'Serializable'],
    correctIndex: 3,
    explanation: 'Serializable is the strictest ANSI SQL isolation level, preventing dirty, non-repeatable, and phantom reads.',
    topicTag: 'Concurrency Control',
    tags: ['dbms', 'database', 'sql', 'transactions'],
  },
  {
    question: 'Which property of SHA-256 ensures a 1-bit input change flips roughly half the output bits?',
    options: ['Avalanche Effect', 'Pigeonhole Principle', 'Linearity', 'Reversibility'],
    correctIndex: 0,
    explanation: 'The Avalanche Effect prevents input prediction from cryptographic hash digests.',
    topicTag: 'Cryptography',
    tags: ['security', 'cyber', 'ics', 'cryptography', 'hashing'],
  },
  {
    question: 'In Diffie-Hellman key exchange, what hard mathematical problem protects the shared secret?',
    options: ['Integer Factorization', 'Discrete Logarithm Problem', 'Halting Problem', 'Subset Sum'],
    correctIndex: 1,
    explanation: 'Diffie-Hellman security relies on the computational difficulty of the Discrete Logarithm Problem.',
    topicTag: 'Asymmetric Cryptography',
    tags: ['security', 'cyber', 'ics', 'cryptography'],
  },
  {
    question: 'Which security property guarantees that a sender cannot deny having sent a digitally signed message?',
    options: ['Confidentiality', 'Availability', 'Non-repudiation', 'Steganography'],
    correctIndex: 2,
    explanation: 'Digital signatures bind the signer’s private key to the message, providing non-repudiation.',
    topicTag: 'Information Security',
    tags: ['security', 'cyber', 'ics', 'cia'],
  },
  {
    question: 'Which TCP mechanism prevents a fast sender from overwhelming a slow receiver buffer?',
    options: ['ARP Resolution', 'Sliding Window Flow Control', 'DNS Caching', 'ICMP Echo'],
    correctIndex: 1,
    explanation: 'TCP uses the receiver advertised window (rwnd) in sliding window flow control.',
    topicTag: 'Transport Layer',
    tags: ['cn', 'network', 'networking', 'tcp', 'computer science'],
  },
  {
    question: 'At which OSI layer do routers forward packets using logical IP addresses?',
    options: ['Data Link Layer (Layer 2)', 'Network Layer (Layer 3)', 'Transport Layer (Layer 4)', 'Session Layer (Layer 5)'],
    correctIndex: 1,
    explanation: 'Routers operate at OSI Layer 3 (Network Layer) using IP headers and routing tables.',
    topicTag: 'OSI Model & Routing',
    tags: ['cn', 'network', 'networking', 'ip', 'osi'],
  },
  {
    question: 'Which protocol translates an IPv4 address into a local MAC hardware address?',
    options: ['DNS', 'ARP', 'DHCP', 'ICMP'],
    correctIndex: 1,
    explanation: 'Address Resolution Protocol (ARP) maps IPv4 addresses to Ethernet MAC addresses on a LAN.',
    topicTag: 'Link & Network Protocols',
    tags: ['cn', 'network', 'networking', 'arp'],
  },
  {
    question: 'Which OLAP operation reduces dimensionality by fixing one dimension to a single value?',
    options: ['Roll-up', 'Slice', 'Drill-down', 'Pivot'],
    correctIndex: 1,
    explanation: 'Slice selects a rectangular subset of a data cube by fixing one dimension.',
    topicTag: 'OLAP Operations',
    tags: ['bia', 'analytics', 'bi', 'data warehouse', 'olap'],
  },
  {
    question: 'In supervised machine learning, what does high variance combined with low bias typically indicate?',
    options: ['Underfitting', 'Overfitting', 'Label leakage', 'Class balance'],
    correctIndex: 1,
    explanation: 'High variance means the model fits training noise too closely and generalizes poorly (overfitting).',
    topicTag: 'Bias-Variance Tradeoff',
    tags: ['ml', 'machine learning', 'ai', 'bia', 'analytics', 'statistics'],
  },
  {
    question: 'Which activation function helps mitigate the vanishing gradient problem in deep neural networks compared to sigmoid?',
    options: ['Step Function', 'ReLU', 'Identity Linear', 'Hard Tanh'],
    correctIndex: 1,
    explanation: 'ReLU (max(0, x)) maintains a constant gradient of 1 for positive activations, reducing vanishing gradients.',
    topicTag: 'Neural Networks',
    tags: ['ml', 'machine learning', 'deep learning', 'ai'],
  },
  {
    question: 'In deterministic finite automata (DFA), how many transitions exist from each state per input symbol?',
    options: ['At most one', 'Zero or more', 'Exactly one', 'Equal to number of final states'],
    correctIndex: 2,
    explanation: 'A DFA has a total transition function: δ(q, a) produces exactly one next state for every symbol.',
    topicTag: 'Automata Theory',
    tags: ['toc', 'automata', 'compiler', 'theory'],
  },
  {
    question: 'Which theorem gives a tight lower bound on the probability of deviation from the mean using only variance?',
    options: ['Bayes Theorem', 'Chebyshev Inequality', 'Pigeonhole Principle', 'Fermat Little Theorem'],
    correctIndex: 1,
    explanation: 'Chebyshev’s inequality bounds P(|X - μ| >= kσ) <= 1/k² for any distribution with finite variance.',
    topicTag: 'Probability & Statistics',
    tags: ['math', 'maths', 'statistics', 'probability', 'discrete'],
  },
  {
    question: 'What is the determinant of a 2×2 matrix [[a, b], [c, d]]?',
    options: ['ac - bd', 'ad - bc', 'ab - cd', 'ad + bc'],
    correctIndex: 1,
    explanation: 'The determinant of [[a, b], [c, d]] is ad - bc.',
    topicTag: 'Linear Algebra',
    tags: ['math', 'maths', 'linear algebra', 'engineering mathematics'],
  },
];

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildFallbackQuestions(
  subjectName: string,
  topic: string,
  count: number,
  excludeQuestions: string[] = []
): QuizQuestion[] {
  const safeCount = Math.min(20, Math.max(1, count));
  const excludeSet = new Set(excludeQuestions.map((q) => q.trim().toLowerCase()));
  const contextTokens = `${subjectName} ${topic}`
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const scored = FALLBACK_BANK.map((entry) => {
    const haystack = `${entry.question} ${entry.topicTag} ${entry.tags.join(' ')}`.toLowerCase();
    let score = 0;
    for (const tok of contextTokens) {
      if (haystack.includes(tok)) score += 1;
    }
    const isExcluded = excludeSet.has(entry.question.trim().toLowerCase());
    return { entry, score, isExcluded };
  });

  const nonExcluded = scored.filter((item) => !item.isExcluded);
  const pool = nonExcluded.length >= safeCount ? nonExcluded : scored;

  const matching = shuffleArray(pool.filter((item) => item.score > 0));
  const remaining = shuffleArray(pool.filter((item) => item.score === 0));
  const ordered = [...matching, ...remaining];

  const result: QuizQuestion[] = [];
  for (let i = 0; i < safeCount; i++) {
    const chosen = ordered[i % ordered.length].entry;
    result.push({
      id: `q-fb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${i + 1}`,
      question: chosen.question,
      options: chosen.options,
      correctIndex: chosen.correctIndex,
      explanation: chosen.explanation,
      topicTag: topic && topic !== 'General' ? `${topic} · ${chosen.topicTag}` : chosen.topicTag,
    });
  }
  return result;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const subjectName: string = body.subjectName || 'Computer Science';
    const topic: string = body.topic || 'Core Syllabus Concepts';
    const difficulty: string = body.difficulty || 'medium';
    const count: number = Math.min(20, Math.max(1, Number(body.count) || 5));
    const seed: string = body.seed ? String(body.seed) : `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const excludeQuestions: string[] = Array.isArray(body.excludeQuestions)
      ? body.excludeQuestions.map(String).slice(0, 20)
      : [];

    const provider: ServerAIProvider | undefined = body.provider;
    const apiKeys: string[] | undefined = Array.isArray(body.apiKeys) ? body.apiKeys : undefined;
    const model: string | undefined = body.model;
    const ragContext: string | undefined = body.ragContext;
    const ollamaEndpoint: string | undefined = body.ollamaEndpoint;
    const ollamaModel: string | undefined = body.ollamaModel;

    const difficultyGuide =
      difficulty === 'easy'
        ? 'Focus on foundational definitions, direct formulas, and core concepts.'
        : difficulty === 'hard'
        ? 'Focus on tricky edge cases, multi-step reasoning, numerical/analytical traps, and exam-level application.'
        : difficulty === 'mixed'
        ? 'Mix easy foundational questions, medium application questions, and hard conceptual traps.'
        : 'Focus on university exam-level conceptual and applied understanding.';

    const excludeBlock =
      excludeQuestions.length > 0
        ? `\n\nDo NOT repeat or paraphrase any of these previously asked questions:\n- ${excludeQuestions.join('\n- ')}`
        : '';

    const systemPrompt =
      'You are a university exam question generator. Return ONLY a valid JSON array of multiple-choice questions with no extra prose or markdown. Schema: [{"question":"string","options":["A","B","C","D"],"correctIndex":0,"explanation":"string","topicTag":"string"}]. Ensure 4 distinct options, accurate correctIndex between 0 and 3, and diverse fresh questions every round.';

    const userPrompt = `Generate ${count} fresh, non-repetitive MCQ questions for Subject: "${subjectName}" specifically on Topic: "${topic}".
Difficulty: ${difficulty.toUpperCase()} (${difficultyGuide})
Variety Seed: ${seed}${
      ragContext ? `\n\nGround questions in this study material:\n${ragContext.slice(0, 4500)}` : ''
    }${excludeBlock}`;

    const aiResult = await completeWithServerAI({
      provider,
      apiKeys,
      model,
      ollamaEndpoint,
      ollamaModel,
      systemPrompt,
      userPrompt,
      temperature: 0.75,
      maxTokens: 3500,
    });

    if (aiResult?.text) {
      const parsed = extractJsonFromAiText<Array<Partial<QuizQuestion>>>(aiResult.text);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const validQuestions: QuizQuestion[] = parsed
          .filter(
            (q) =>
              typeof q?.question === 'string' &&
              q.question.trim().length > 8 &&
              Array.isArray(q?.options) &&
              q.options.length >= 2 &&
              typeof q?.correctIndex === 'number'
          )
          .slice(0, count)
          .map((q, idx) => ({
            id: `q-ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${idx + 1}`,
            question: String(q.question).trim(),
            options: (q.options as string[]).slice(0, 4).map((o) => String(o).trim()),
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
            difficulty,
            totalQuestions: validQuestions.length,
            questions: validQuestions,
          });
        }
      }
    }

    const fallbackQuestions = buildFallbackQuestions(subjectName, topic, count, excludeQuestions);
    return NextResponse.json({
      success: true,
      generatedBy: 'fallback',
      warning: 'AI provider unavailable or unconfigured — using shuffled offline bank.',
      subjectName,
      topic,
      difficulty,
      totalQuestions: fallbackQuestions.length,
      questions: fallbackQuestions,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to generate practice quiz';
    console.error('[Generate Quiz API] Error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
