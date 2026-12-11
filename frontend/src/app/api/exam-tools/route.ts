import { NextRequest, NextResponse } from 'next/server';
import {
  completeWithServerAI,
  extractJsonFromAiText,
  type ServerAIProvider,
} from '@/lib/server-ai-helper';
import { getPyqAnalysisForSubject, type PyqTopicAnalysis } from '@/lib/pyq-analyzer';
import {
  generateStructuredAnswer,
  generateUnitFormulaSheet,
  type StructuredAnswer,
  type UnitFormulaSheet,
} from '@/lib/exam-structurer';

export const runtime = 'edge';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const mode: 'pyq' | 'structured_answer' | 'formula_sheet' = body.mode;
    const subjectTitle: string = body.subjectTitle || 'University Course';
    const subjectCode: string = body.subjectCode || 'SUBJ';
    const unitTitle: string = body.unitTitle || 'Unit 1';
    const topicTitle: string = body.topicTitle || unitTitle;
    const marks: 5 | 10 = body.marks === 5 ? 5 : 10;
    const ragContext: string = body.ragContext || '';
    const provider: ServerAIProvider | undefined = body.provider;
    const apiKeys: string[] | undefined = Array.isArray(body.apiKeys) ? body.apiKeys : undefined;
    const model: string | undefined = body.model;
    const ollamaEndpoint: string | undefined = body.ollamaEndpoint;
    const ollamaModel: string | undefined = body.ollamaModel;

    if (mode === 'pyq') {
      const systemPrompt =
        'You are a university PYQ (Previous Year Question) syllabus analyst. Output ONLY a valid JSON array of 3-5 high-yield topics. Schema: [{"topicId":"string","topicName":"string","subjectCode":"string","yearFrequencies":[{"year":2022,"appearances":1,"markValue":10}],"totalAppearances":3,"probabilityRating":"High Probability (90%+)"|"Medium Frequency (60%)"|"Occasional (30%)","recommendedPreparation":"string"}].';
      const userPrompt = `Analyze exam topic frequency for "${subjectCode}: ${subjectTitle}".${
        ragContext ? `\n\nUploaded PYQ/Notes content:\n${ragContext.slice(0, 4500)}` : ''
      }`;

      const aiRes = await completeWithServerAI({
        provider,
        apiKeys,
        model,
        ollamaEndpoint,
        ollamaModel,
        systemPrompt,
        userPrompt,
        temperature: 0.3,
      });

      if (aiRes?.text) {
        const parsed = extractJsonFromAiText<PyqTopicAnalysis[]>(aiRes.text);
        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?.topicName) {
          return NextResponse.json({ success: true, generatedBy: 'ai', topics: parsed });
        }
      }

      return NextResponse.json({
        success: true,
        generatedBy: 'fallback',
        topics: getPyqAnalysisForSubject(subjectCode),
      });
    }

    if (mode === 'structured_answer') {
      const systemPrompt =
        'You are an academic university exam evaluator. Output ONLY a valid JSON object matching: {"title":"string","marks":10,"definition":"string","coreConcepts":[{"title":"string","detail":"string"}],"workingMechanism":["Step 1: ..."],"advantages":["string"],"disadvantages":["string"],"formulaSummary":"string","examTip":"string"}.';
      const userPrompt = `Create a ${marks}-mark university exam model answer for Subject "${subjectTitle}", Unit "${unitTitle}", Topic "${topicTitle}".${
        ragContext ? `\n\nSyllabus context:\n${ragContext.slice(0, 4000)}` : ''
      }`;

      const aiRes = await completeWithServerAI({
        provider,
        apiKeys,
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
        answer: generateStructuredAnswer(topicTitle, marks),
      });
    }

    if (mode === 'formula_sheet') {
      const systemPrompt =
        'You are a university revision sheet creator. Output ONLY a valid JSON object matching: {"subjectName":"string","unitTitle":"string","unitNumber":1,"keyDefinitions":[{"term":"string","definition":"string"}],"coreFormulas":[{"name":"string","formula":"string","variables":"string"}],"keyTheorems":[{"name":"string","statement":"string","condition":"string"}]}.';
      const userPrompt = `Generate a 1-page printable formula, theorem, and definition revision sheet for Subject "${subjectTitle}", Unit "${unitTitle}".${
        ragContext ? `\n\nSyllabus context:\n${ragContext.slice(0, 4000)}` : ''
      }`;

      const aiRes = await completeWithServerAI({
        provider,
        apiKeys,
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
        formulaSheet: generateUnitFormulaSheet(subjectTitle, unitTitle, 1),
      });
    }

    return NextResponse.json({ error: 'Invalid mode' }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Exam tools API error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
