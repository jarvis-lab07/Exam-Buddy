/**
 * University 5/10-Mark Answer Structurer & Printable Formula Sheet Engine
 */

export interface StructuredAnswer {
  title: string;
  marks: 5 | 10;
  definition: string;
  architectureDiagramSvg?: string;
  coreConcepts: { title: string; detail: string }[];
  workingMechanism: string[];
  advantages: string[];
  disadvantages: string[];
  formulaSummary?: string;
  examTip: string;
}

export interface UnitFormulaSheet {
  subjectName: string;
  unitTitle: string;
  unitNumber: number;
  keyDefinitions: { term: string; definition: string }[];
  coreFormulas: { name: string; formula: string; variables: string }[];
  keyTheorems: { name: string; statement: string; condition: string }[];
}

function extractContextSnippets(ragContext?: string, maxLines: number = 6): string[] {
  if (!ragContext) return [];
  return ragContext
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s•\-\*\d.)\]]+/, '').trim())
    .filter((l) => l.length >= 18 && l.length <= 180 && !l.startsWith('[From') && !l.startsWith('[Doc'))
    .slice(0, maxLines);
}

/**
 * Formats academic topics into 5/10-Mark University Exam Answers
 * grounded in the current subject, unit, and retrieved RAG context.
 */
export function generateStructuredAnswer(
  topic: string,
  marks: 5 | 10 = 10,
  options?: {
    subjectTitle?: string;
    unitTitle?: string;
    ragContext?: string;
  }
): StructuredAnswer {
  const is5Mark = marks === 5;
  const subjectLabel = options?.subjectTitle || 'the course';
  const unitLabel = options?.unitTitle || 'the syllabus unit';
  const snippets = extractContextSnippets(options?.ragContext, 4);

  const definition =
    snippets[0]
      ? `${topic} (in ${subjectLabel}): ${snippets[0]}`
      : `${topic} is a core concept in ${subjectLabel} (${unitLabel}) essential for understanding system behavior, theoretical foundations, and practical exam problem-solving.`;

  const coreConcepts =
    snippets.length > 1
      ? snippets.slice(0, 3).map((s, idx) => ({
          title: `${idx + 1}. Key Syllabus Principle`,
          detail: s,
        }))
      : [
          {
            title: '1. Core Definition & Scope',
            detail: `Defines the foundational rules, components, and operational boundaries of ${topic} within ${unitLabel}.`,
          },
          {
            title: '2. Architecture & Execution Flow',
            detail: `Explains how inputs, states, or protocols interact step-by-step in ${topic} (${is5Mark ? 'concise 5-mark overview' : 'detailed 10-mark breakdown'}).`,
          },
          {
            title: '3. Practical Application & Exam Context',
            detail: `Connects ${topic} to real-world ${subjectLabel} scenarios and university examination questions.`,
          },
        ];

  return {
    title: topic,
    marks,
    definition,
    coreConcepts,
    workingMechanism: [
      `Step 1: Identify the primary components and prerequisites of ${topic} in ${subjectLabel}.`,
      `Step 2: Apply the core rules, protocol, or analytical procedure step-by-step.`,
      `Step 3: Verify boundary conditions, trade-offs, and expected output behavior.`,
      `Step 4: Conclude with a real-world ${subjectLabel} example or block diagram.`,
    ],
    advantages: [
      `Provides a structured, reliable framework for addressing ${topic} problems in ${subjectLabel}.`,
      `Improves clarity and systematic analysis in university theory and case-study questions.`,
    ],
    disadvantages: [
      `May introduce implementation or operational overhead when applied without tuning constraints.`,
      `Requires careful handling of edge cases and assumptions under practical workloads.`,
    ],
    formulaSummary: `Key Summary (${topic}): Definition -> Core Mechanism -> Trade-offs -> ${subjectLabel} Application`,
    examTip: is5Mark
      ? `For 5-mark answers on ${topic}, keep your definition crisp (2-3 lines), draw a quick block diagram, and list 3 bulleted points.`
      : `For 10-mark answers on ${topic}, start with a formal definition, include an architecture/flow diagram, walk through step-by-step mechanics, and close with pros/cons!`,
  };
}

/**
 * Generates 1-Page Printable Formula & Theorem Sheets for any Unit
 * grounded in the unit's subject and retrieved RAG context.
 */
export function generateUnitFormulaSheet(
  subjectName: string,
  unitTitle: string,
  unitNumber: number,
  ragContext?: string
): UnitFormulaSheet {
  const snippets = extractContextSnippets(ragContext, 6);

  const keyDefinitions =
    snippets.length > 0
      ? snippets.slice(0, 3).map((s, idx) => {
          const parts = s.split(/[:\-–]/);
          if (parts.length >= 2 && parts[0].trim().length >= 3 && parts[0].trim().length <= 45) {
            return {
              term: parts[0].trim(),
              definition: parts.slice(1).join(':').trim(),
            };
          }
          return {
            term: `${unitTitle} Concept ${idx + 1}`,
            definition: s,
          };
        })
      : [
          {
            term: unitTitle,
            definition: `Core definitions, mechanisms, and exam principles for ${subjectName} — ${unitTitle}.`,
          },
          {
            term: 'Primary Syllabus Objective',
            definition: `Configure an AI key in AI Manager or upload unit notes to auto-populate exact equations and definitions for ${unitTitle}.`,
          },
        ];

  return {
    subjectName,
    unitTitle,
    unitNumber,
    keyDefinitions,
    coreFormulas: [
      {
        name: `${subjectName} — ${unitTitle} Reference`,
        formula: snippets[0] ? snippets[0].slice(0, 80) : `${unitTitle} Key Relationship`,
        variables: `Grounded in ${subjectName} (${unitTitle}) study context`,
      },
    ],
    keyTheorems: [
      {
        name: `${unitTitle} Core Principle`,
        statement:
          snippets[1] ||
          `Review the foundational rules, models, and theorems covered in ${unitTitle} of ${subjectName}.`,
        condition: `Connect your AI provider in AI Manager for AI-extracted formulas and proofs from your uploaded ${subjectName} notes.`,
      },
    ],
  };
}
