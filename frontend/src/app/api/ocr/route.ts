import { NextRequest, NextResponse } from 'next/server';
import { isUsableApiKey } from '@/lib/rag-embeddings';
import { GEMINI_FALLBACK_MODELS } from '@/lib/ai-model-fallbacks';

export const runtime = 'edge';

const OCR_PROMPT =
  'Transcribe all handwritten or printed study notes, headings, equations (in LaTeX $...$), and diagram labels from this image accurately into clean Markdown text. Return ONLY the transcribed text.';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const images: Array<{ base64: string; mimeType: string }> = Array.isArray(body.images)
      ? body.images
      : body.imageBase64
        ? [{ base64: body.imageBase64, mimeType: body.mimeType || 'image/jpeg' }]
        : [];

    if (images.length === 0) {
      return NextResponse.json({ error: 'No image data provided for OCR' }, { status: 400 });
    }

    const geminiKeys = [
      ...(Array.isArray(body.geminiKeys) ? body.geminiKeys : []),
      body.apiKey && String(body.apiKey).startsWith('AIza') ? String(body.apiKey) : undefined,
      process.env.GEMINI_API_KEY,
      process.env.NEXT_PUBLIC_GEMINI_API_KEY,
    ].filter((k): k is string => isUsableApiKey(k));

    const openAiKeys = [
      ...(Array.isArray(body.openAiKeys) ? body.openAiKeys : []),
      body.apiKey && String(body.apiKey).startsWith('sk-') ? String(body.apiKey) : undefined,
      process.env.OPENAI_API_KEY,
      process.env.NEXT_PUBLIC_OPENAI_API_KEY,
    ].filter((k): k is string => isUsableApiKey(k));

    // 1. Try Gemini Vision
    for (const model of GEMINI_FALLBACK_MODELS.slice(0, 3)) {
      for (const key of geminiKeys) {
        try {
          const parts = [
            { text: OCR_PROMPT },
            ...images.slice(0, 3).map((img) => ({
              inlineData: {
                mimeType: img.mimeType || 'image/jpeg',
                data: img.base64.replace(/^data:[^;]+;base64,/, ''),
              },
            })),
          ];

          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key.trim()}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: AbortSignal.timeout(20000),
              body: JSON.stringify({ contents: [{ role: 'user', parts }] }),
            }
          );

          if (!res.ok) continue;
          const json = await res.json();
          const text = (json?.candidates?.[0]?.content?.parts || [])
            .map((p: { text?: string }) => p?.text || '')
            .join('\n')
            .trim();
          if (text) {
            return NextResponse.json({ success: true, provider: 'gemini', model, text });
          }
        } catch {
          continue;
        }
      }
    }

    // 2. Try OpenAI Vision
    for (const key of openAiKeys) {
      try {
        const content = [
          { type: 'text', text: OCR_PROMPT },
          ...images.slice(0, 3).map((img) => ({
            type: 'image_url',
            image_url: {
              url: img.base64.startsWith('data:')
                ? img.base64
                : `data:${img.mimeType || 'image/jpeg'};base64,${img.base64}`,
            },
          })),
        ];

        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key.trim()}`,
          },
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            messages: [{ role: 'user', content }],
            max_tokens: 2048,
          }),
        });

        if (!res.ok) continue;
        const json = await res.json();
        const text = json?.choices?.[0]?.message?.content?.trim();
        if (text) {
          return NextResponse.json({ success: true, provider: 'openai', model: 'gpt-4o-mini', text });
        }
      } catch {
        continue;
      }
    }

    return NextResponse.json({
      success: false,
      text: '',
      message: 'No Vision AI API key (Gemini or OpenAI) configured for OCR.',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'OCR processing error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
