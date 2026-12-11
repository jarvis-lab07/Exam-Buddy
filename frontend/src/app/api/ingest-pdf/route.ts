import { NextRequest, NextResponse } from 'next/server';
import { createClient as createServerSupabase } from '@/lib/supabase/server';
import { chunkText, generateEmbedding } from '@/lib/rag-embeddings';

export const runtime = 'edge';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { documentId, subjectId, unitId, title, rawText, apiKey } = body;

    if (!rawText || typeof rawText !== 'string' || rawText.trim().length === 0) {
      return NextResponse.json(
        { error: 'Text content is empty' },
        { status: 400 }
      );
    }

    // 1. Chunk document text
    const chunks = chunkText(rawText);
    const effectiveDocId = documentId || `doc-${Date.now()}`;

    // 2. Generate vector embeddings for each chunk (cap batch at 40 chunks on Edge)
    const maxChunks = documentId === 'query' ? 1 : Math.min(chunks.length, 40);
    const sections = [];
    for (let i = 0; i < maxChunks; i++) {
      const chunk = chunks[i];
      const embedding = await generateEmbedding(chunk, apiKey);

      sections.push({
        document_id: effectiveDocId,
        subject_id: subjectId ? String(subjectId) : null,
        unit_id: unitId ? String(unitId) : null,
        content: chunk,
        embedding,
        section_index: i,
        token_count: Math.ceil(chunk.length / 4),
      });
    }

    // 3. Persist document & chunks to Supabase when configured and not a query vector call
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (supabaseUrl && !supabaseUrl.includes('placeholder') && effectiveDocId !== 'query') {
      try {
        const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
        let supabase;
        let userId: string | null = null;

        if (serviceRoleKey) {
          const { createClient } = await import('@supabase/supabase-js');
          supabase = createClient(supabaseUrl, serviceRoleKey);
        } else {
          supabase = await createServerSupabase();
          const { data: authData } = await supabase.auth.getUser();
          userId = authData.user?.id ?? null;
        }

        if (userId || serviceRoleKey) {
          const docPayload: Record<string, unknown> = {
            id: effectiveDocId,
            subject_id: subjectId ? String(subjectId) : null,
            unit_id: unitId ? String(unitId) : null,
            file_name: title || 'Uploaded Document',
            chunk_count: sections.length,
            file_type: 'pdf',
            raw_text: rawText.slice(0, 50000),
          };
          if (userId) docPayload.user_id = userId;

          await supabase.from('documents').upsert(docPayload);

          // Replace existing chunks for this document to prevent duplicates
          await supabase.from('document_chunks').delete().eq('document_id', effectiveDocId);

          const chunksToInsert = sections.map((s) => ({
            document_id: s.document_id,
            subject_id: s.subject_id,
            unit_id: s.unit_id,
            chunk_index: s.section_index,
            content: s.content,
            token_count: s.token_count,
            embedding: s.embedding,
          }));

          await supabase.from('document_chunks').insert(chunksToInsert);
        }
      } catch (dbErr) {
        console.warn('[Ingest API] Supabase persistence error:', dbErr);
      }
    }

    return NextResponse.json({
      success: true,
      documentId: effectiveDocId,
      title,
      totalChunks: sections.length,
      sampleEmbeddingLength: sections[0]?.embedding?.length || 1536,
      sections: sections.map((s) => ({
        index: s.section_index,
        contentSnippet: s.content.slice(0, 100) + '...',
        tokens: s.token_count,
        embedding: s.embedding,
      })),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to ingest document';
    console.error('[Ingest API] Ingestion error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
