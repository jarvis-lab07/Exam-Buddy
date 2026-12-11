import { NextRequest, NextResponse } from 'next/server';
import {
  completeWithServerAI,
  extractJsonFromAiText,
  type ServerAIProvider,
} from '@/lib/server-ai-helper';
import { analyzePyqContentDeterministically, type PyqTopicAnalysis } from '@/lib/pyq-analyzer';
import {
  generateStructuredAnswer,
  generateUnitFormulaSheet,
  type StructuredAnswer,
  type UnitFormulaSheet,
} from '@/lib/exam-structurer';
import {
  parseSyllabusUnitsFromText,
  type ParsedSyllabusUnit,
} from '@/lib/subject-unit-sync';
import type { Unit } from '@/types';

export const runtime = 'edge';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const mode: 'pyq' | 'structured_answer' | 'formula_sheet' | 'extract_units' = body.mode;
    const subjectTitle: string = body.subjectTitle || 'University Course';
    const subjectCode: string = body.subjectCode || 'SUBJ';
    const unitTitle: string = body.unitTitle || 'Unit 1';
    const topicTitle: string = body.topicTitle || unitTitle;
    const marks: 5 | 10 = body.marks === 5 ? 5 : 10;
    const ragContext: string = body.ragContext || '';
    const units: Unit[] = Array.isArray(body.units) ? body.units : [];
    const provider: ServerAIProvider | undefined = body.provider;
    const apiKeys: string[] | undefined = Array.isArray(body.apiKeys) ? body.apiKeys : undefined;
    const providerKeys: Partial<Record<ServerAIProvider, string[]>> | undefined =
      body.providerKeys && typeof body.providerKeys === 'object' ? body.providerKeys : undefined;
    const model: string | undefined = body.model;
    const ollamaEndpoint: string | undefined = body.ollamaEndpoint;
    const ollamaModel: string | undefined = body.ollamaModel;

    if (mode === 'pyq') {
      const unitHint =
        units.length > 0
          ? `\n\nSubject Units:\n${units
              .map((u) => `- Unit ${u.unitNumber}: ${u.title}${u.topics?.length ? ` (${u.topics.join(', ')})` : ''}`)
              .join('\n')}`
          : '';

      const systemPrompt =
        `You are a university PYQ (Previous Year Question) syllabus analyst strictly analyzing the subject "${subjectCode}: ${subjectTitle}". ` +
        `ONLY extract topics and questions from the provided uploaded PYQ/Notes content or this subject's actual syllabus. NEVER invent unrelated topics from other courses (such as AVL Trees or B-Trees unless the subject itself is Algorithms/Data Structures). ` +
        `Output ONLY a valid JSON array of 3-6 high-yield topics for "${subjectTitle}". Schema: [{"topicId":"string","topicName":"string","subjectCode":"${subjectCode}","yearFrequencies":[{"year":2024,"appearances":1,"markValue":10}],"totalAppearances":3,"probabilityRating":"High Probability (90%+)"|"Medium Frequency (60%)"|"Occasional (30%)","recommendedPreparation":"string"}].`;

      const userPrompt = `Analyze exam topic frequency strictly for "${subjectCode}: ${subjectTitle}".${
        ragContext
          ? `\n\nUploaded PYQ & Course Notes Content:\n${ragContext.slice(0, 12000)}`
          : '\n\nNo PYQ text was provided.'
      }${unitHint}`;

      const aiRes = await completeWithServerAI({
        provider,
        apiKeys,
        providerKeys,
        model,
        ollamaEndpoint,
        ollamaModel,
        systemPrompt,
        userPrompt,
        temperature: 0.25,
      });

      if (aiRes?.text) {
        const parsed = extractJsonFromAiText<PyqTopicAnalysis[]>(aiRes.text);
        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?.topicName) {
          const normalized = parsed.map((item, idx) => ({
            ...item,
            topicId: item.topicId || `pyq-ai-${idx + 1}`,
            subjectCode,
          }));
          return NextResponse.json({ success: true, generatedBy: 'ai', topics: normalized });
        }
      }

      return NextResponse.json({
        success: true,
        generatedBy: 'fallback',
        topics: analyzePyqContentDeterministically({
          subjectCode,
          subjectTitle,
          ragContext,
          units,
        }),
      });
    }

    if (mode === 'extract_units') {
      const targetUnitCount = units.length > 0 ? units.length : 6;
      const systemPrompt =
        `You are a university syllabus & lecture-note organizer for "${subjectCode}: ${subjectTitle}". ` +
        `This course has ${targetUnitCount} units. From the provided filenames, notes, and question papers, organize and extract the real Unit / Module titles and 3-5 concise exam topics for each unit (Unit 1 through Unit ${targetUnitCount}). ` +
        `Output ONLY a valid JSON array matching: [{"unitNumber":1,"title":"Unit 1: <Descriptive Title>","topics":["Topic 1","Topic 2","Topic 3"]}].`;
      const userPrompt = `Extract all ${targetUnitCount} units and key topics for "${subjectCode}: ${subjectTitle}" from these uploaded materials:\n\n${ragContext.slice(0, 12000)}`;

      const aiRes = await completeWithServerAI({
        provider,
        apiKeys,
        providerKeys,
        model,
        ollamaEndpoint,
        ollamaModel,
        systemPrompt,
        userPrompt,
        temperature: 0.2,
      });

      if (aiRes?.text) {
        const parsed = extractJsonFromAiText<ParsedSyllabusUnit[]>(aiRes.text);
        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?.unitNumber) {
          return NextResponse.json({ success: true, generatedBy: 'ai', units: parsed });
        }
      }

      return NextResponse.json({
        success: true,
        generatedBy: 'fallback',
        units: parseSyllabusUnitsFromText(ragContext),
      });
    }

    if (mode === 'structured_answer') {
      const systemPrompt =
        `You are an academic university exam evaluator for "${subjectTitle}". Output ONLY a valid JSON object matching: {"title":"string","marks":10,"definition":"string","coreConcepts":[{"title":"string","detail":"string"}],"workingMechanism":["Step 1: ..."],"advantages":["string"],"disadvantages":["string"],"formulaSummary":"string","examTip":"string"}.`;
      const userPrompt = `Create a ${marks}-mark university exam model answer for Subject "${subjectTitle}", Unit "${unitTitle}", Topic "${topicTitle}".${
        ragContext ? `\n\nSyllabus context:\n${ragContext.slice(0, 6000)}` : ''
      }`;

      const aiRes = await completeWithServerAI({
        provider,
        apiKeys,
        providerKeys,
        model,
        ollamaEndpoint,
        ollamaModel,
        systemPrompt,
        userPrompt,
        temperature: 0.3,
      });

      if (aiRes?.text) {
        const parsed = extractJsonFromAiText<StructuredAnswer>(aiRes.text);
        if (parsed?.definition && Array.isArray(parsed.coreConcepts)) {
          return NextResponse.json({
            success: true,
            generatedBy: 'ai',
            answer: { ...parsed, title: parsed.title || topicTitle, marks },
          });
        }
      }

      return NextResponse.json({
        success: true,
        generatedBy: 'fallback',
        answer: generateStructuredAnswer(topicTitle, marks, {
          subjectTitle,
          unitTitle,
          ragContext,
        }),
      });
    }

    if (mode === 'formula_sheet') {
      const systemPrompt =
        `You are a university revision sheet creator for "${subjectTitle}". Output ONLY a valid JSON object matching: {"subjectName":"string","unitTitle":"string","unitNumber":1,"keyDefinitions":[{"term":"string","definition":"string"}],"coreFormulas":[{"name":"string","formula":"string","variables":"string"}],"keyTheorems":[{"name":"string","statement":"string","condition":"string"}]}.`;
      const userPrompt = `Generate a 1-page printable formula, theorem, and definition revision sheet for Subject "${subjectTitle}", Unit "${unitTitle}".${
        ragContext ? `\n\nSyllabus context:\n${ragContext.slice(0, 6000)}` : ''
      }`;

      const aiRes = await completeWithServerAI({
        provider,
        apiKeys,
        providerKeys,
        model,
        ollamaEndpoint,
        ollamaModel,
        systemPrompt,
        userPrompt,
        temperature: 0.3,
      });

      if (aiRes?.text) {
        const parsed = extractJsonFromAiText<UnitFormulaSheet>(aiRes.text);
        if (parsed?.keyDefinitions && Array.isArray(parsed.coreFormulas)) {
          return NextResponse.json({
            success: true,
            generatedBy: 'ai',
            formulaSheet: {
              ...parsed,
              subjectName: parsed.subjectName || subjectTitle,
              unitTitle: parsed.unitTitle || unitTitle,
            },
          });
        }
      }

      return NextResponse.json({
        success: true,
        generatedBy: 'fallback',
        formulaSheet: generateUnitFormulaSheet(subjectTitle, unitTitle, 1, ragContext),
      });
    }

    return NextResponse.json({ error: 'Invalid mode' }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Exam tools API error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
