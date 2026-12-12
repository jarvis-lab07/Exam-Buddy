import { createClient } from '@/lib/supabase/client';
import { Subject, Unit, FlashcardDeck, Flashcard, DocumentUploadItem, StudyTask } from '@/types';

const isSupabaseConfigured = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  return Boolean(url && !url.includes('placeholder'));
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(val?: string): boolean {
  return Boolean(val && UUID_REGEX.test(val));
}

function toSqlDate(val?: string): string | null {
  if (!val) return null;
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().split('T')[0];
}

function encodeUnitDescription(u: Unit): string {
  return `__eb_meta__:${JSON.stringify({
    description: u.description || '',
    status: u.status || 'not_started',
    progressPercentage: u.progressPercentage ?? 0,
    notesCount: u.notesCount ?? 0,
    flashcardsCount: u.flashcardsCount ?? 0,
  })}`;
}

function decodeUnitDescription(raw?: string | null): {
  description?: string;
  status: Unit['status'];
  progressPercentage: number;
  notesCount: number;
  flashcardsCount: number;
} {
  if (raw && raw.startsWith('__eb_meta__:')) {
    try {
      const parsed = JSON.parse(raw.slice('__eb_meta__:'.length));
      return {
        description: parsed.description || undefined,
        status: parsed.status || 'not_started',
        progressPercentage: Number(parsed.progressPercentage ?? 0),
        notesCount: Number(parsed.notesCount ?? 0),
        flashcardsCount: Number(parsed.flashcardsCount ?? 0),
      };
    } catch {}
  }
  return {
    description: raw || undefined,
    status: 'not_started',
    progressPercentage: 0,
    notesCount: 0,
    flashcardsCount: 0,
  };
}

function mapDbSubjectToFrontend(row: any): Subject {
  const rawUnits: any[] = Array.isArray(row.units) ? row.units : [];
  const units: Unit[] = rawUnits
    .slice()
    .sort((a, b) => (a.unit_number ?? 0) - (b.unit_number ?? 0))
    .map((u, idx) => {
      const meta = decodeUnitDescription(u.description);
      return {
        id: u.id || `${row.id}-u${idx + 1}`,
        subjectId: row.id,
        unitNumber: u.unit_number ?? idx + 1,
        title: u.title || `Unit ${idx + 1}`,
        topics: Array.isArray(u.topics) ? u.topics : [],
        description: meta.description,
        status: meta.status,
        progressPercentage: meta.progressPercentage,
        notesCount: meta.notesCount,
        flashcardsCount: meta.flashcardsCount,
      };
    });

  const color = row.color || '#6366F1';
  const completedUnits = units.filter((u) => u.status === 'mastered').length;
  const totalTopics = units.reduce((acc, u) => acc + (u.topics?.length || 0), 0);

  return {
    id: row.id,
    name: row.title,
    title: row.title,
    code: row.code || 'SUBJ',
    degree: (row.degree as Subject['degree']) || 'Engineering',
    semesterOrYear: row.term || 'Current Semester',
    color,
    accentColor: color,
    examDate: row.exam_date || 'TBD',
    nextExamDate: row.exam_date || undefined,
    totalUnits: units.length,
    completedUnits,
    totalTopics,
    masteredTopics: 0,
    units,
    lastAccessed: row.created_at ? 'Synced' : undefined,
  };
}

/**
 * Fetches all subjects owned by the currently authenticated user from Supabase.
 * Returns null if offline/unauthenticated (so caller can keep local scoped cache).
 */
export async function fetchSubjectsFromCloud(): Promise<Subject[] | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return null;

    const { data, error } = await supabase
      .from('subjects')
      .select('*, units(*)')
      .eq('user_id', userData.user.id)
      .order('created_at', { ascending: false });

    if (error) {
      console.warn('[Exam-Buddy] fetchSubjectsFromCloud error:', error);
      return null;
    }

    return (data || []).map(mapDbSubjectToFrontend);
  } catch (err) {
    console.warn('[Exam-Buddy] fetchSubjectsFromCloud exception:', err);
    return null;
  }
}

export async function fetchSubjects(): Promise<Subject[]> {
  const cloud = await fetchSubjectsFromCloud();
  return cloud ?? [];
}

/**
 * Creates or updates a subject (and its units) in Supabase for the authenticated user.
 */
export async function upsertSubjectToCloud(subject: Subject): Promise<Subject | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return null;

    const payload = {
      user_id: userData.user.id,
      title: subject.title || subject.name,
      code: subject.code || 'SUBJ',
      degree: subject.degree || 'Engineering',
      term: subject.semesterOrYear || 'Current Semester',
      color: subject.color || subject.accentColor || '#6366F1',
      exam_date: toSqlDate(subject.examDate),
    };

    let savedRow: any = null;
    if (isUuid(subject.id)) {
      const { data, error } = await supabase
        .from('subjects')
        .update(payload)
        .eq('id', subject.id)
        .eq('user_id', userData.user.id)
        .select()
        .single();
      if (!error && data) savedRow = data;
    }

    if (!savedRow) {
      const { data, error } = await supabase
        .from('subjects')
        .insert(payload)
        .select()
        .single();
      if (error || !data) {
        console.warn('[Exam-Buddy] Error saving subject to Supabase:', error);
        return null;
      }
      savedRow = data;
    }

    const cloudSubjectId = savedRow.id as string;
    const units = subject.units || [];

    if (units.length > 0) {
      try {
        await supabase.from('units').delete().eq('subject_id', cloudSubjectId);
        const unitRows = units.map((u, idx) => ({
          subject_id: cloudSubjectId,
          unit_number: u.unitNumber ?? idx + 1,
          title: u.title,
          description: encodeUnitDescription(u),
          topics: u.topics || [],
        }));
        const { data: insertedUnits } = await supabase
          .from('units')
          .insert(unitRows)
          .select();
        return mapDbSubjectToFrontend({ ...savedRow, units: insertedUnits || unitRows });
      } catch (unitErr) {
        console.warn('[Exam-Buddy] Unit sync warning:', unitErr);
      }
    }

    return {
      ...subject,
      id: cloudSubjectId,
    };
  } catch (err) {
    console.warn('[Exam-Buddy] upsertSubjectToCloud exception:', err);
    return null;
  }
}

export async function createSubjectInDb(subject: Omit<Subject, 'id'>): Promise<Subject> {
  const newSubject: Subject = {
    ...subject,
    id: `subj-${Date.now()}`,
  };
  const synced = await upsertSubjectToCloud(newSubject);
  return synced || newSubject;
}

export async function deleteSubjectFromCloud(subjectId: string): Promise<boolean> {
  if (!isSupabaseConfigured() || !isUuid(subjectId)) return false;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const { error } = await supabase
      .from('subjects')
      .delete()
      .eq('id', subjectId)
      .eq('user_id', userData.user.id);

    return !error;
  } catch {
    return false;
  }
}

/**
 * Documents Cloud Persistence (per authenticated user)
 */
export async function fetchDocumentsFromCloud(): Promise<DocumentUploadItem[] | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return null;

    const { data, error } = await supabase
      .from('documents')
      .select('*')
      .eq('user_id', userData.user.id)
      .order('uploaded_at', { ascending: false });

    if (error) {
      console.warn('[Exam-Buddy] fetchDocumentsFromCloud error:', error);
      return null;
    }

    return (data || []).map((d: any) => ({
      id: d.id,
      title: d.file_name,
      subjectId: d.subject_id || '',
      subjectName: d.subject_name || 'General Notes',
      subjectCode: d.subject_code || d.subject_id || 'DOC',
      subjectColor: '#3B82F6',
      unitTitle: d.unit_id && d.unit_id !== d.subject_name ? d.unit_id : undefined,
      fileType: (d.file_type as DocumentUploadItem['fileType']) || 'pdf',
      fileSize: d.file_size || '0 MB',
      category: (d.category as DocumentUploadItem['category']) || 'Lecture Notes',
      status: 'ready',
      uploadDate: d.uploaded_at ? new Date(d.uploaded_at).toLocaleDateString() : 'Recently',
      pages: 1,
      vectorCount: d.chunk_count || 0,
      summary: d.summary || (d.file_url ? `Linked file: ${d.file_url}` : 'Uploaded study material.'),
      keyTopics: [],
      fileUrl: d.file_url || undefined,
      driveWebLink: d.drive_web_link || undefined,
      rawText: d.raw_text || undefined,
      isShared: Boolean(d.is_shared),
      sharedAt: d.shared_at || undefined,
      downloadCount: d.download_count || 0,
    }));
  } catch {
    return null;
  }
}

export async function upsertDocumentToCloud(doc: DocumentUploadItem): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const { error } = await supabase.from('documents').upsert({
      id: doc.id,
      user_id: userData.user.id,
      subject_id: doc.subjectId || null,
      unit_id: doc.unitTitle || null,
      file_name: doc.title,
      file_url: doc.fileUrl || doc.driveWebLink || null,
      drive_web_link: doc.driveWebLink || null,
      file_size: doc.fileSize,
      file_type: doc.fileType,
      category: doc.category,
      chunk_count: doc.vectorCount || 0,
      subject_name: doc.subjectName || 'General Notes',
      subject_code: doc.subjectCode || 'DOC',
      summary: doc.summary || '',
      raw_text: doc.rawText ? doc.rawText.slice(0, 50000) : null,
      is_shared: Boolean(doc.isShared),
    });
    return !error;
  } catch {
    return false;
  }
}

export async function deleteDocumentFromCloud(docId: string): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const { error } = await supabase
      .from('documents')
      .delete()
      .eq('id', docId)
      .eq('user_id', userData.user.id);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Study Tasks Cloud Persistence (per authenticated user)
 */
export async function fetchTasksFromCloud(): Promise<StudyTask[] | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return null;

    const { data, error } = await supabase
      .from('study_tasks')
      .select('*')
      .eq('user_id', userData.user.id)
      .order('created_at', { ascending: false });

    if (error) return null;

    return (data || []).map((t: any) => ({
      id: t.id,
      subjectId: t.subject_id || '',
      subjectName: t.subject_name || 'General',
      subjectColor: t.subject_color || '#6366F1',
      topicTitle: t.topic_title,
      type: t.task_type || 'revision',
      dueText: t.due_text || 'Today',
      isHighPriority: Boolean(t.is_high_priority),
      completed: Boolean(t.completed),
    }));
  } catch {
    return null;
  }
}

export async function upsertTaskToCloud(task: StudyTask): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const { error } = await supabase.from('study_tasks').upsert({
      id: task.id,
      user_id: userData.user.id,
      subject_id: task.subjectId || '',
      subject_name: task.subjectName || 'General',
      subject_color: task.subjectColor || '#6366F1',
      topic_title: task.topicTitle,
      task_type: task.type || 'revision',
      due_text: task.dueText || 'Today',
      is_high_priority: Boolean(task.isHighPriority),
      completed: Boolean(task.completed),
    });
    return !error;
  } catch {
    return false;
  }
}

export async function deleteTaskFromCloud(taskId: string): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const { error } = await supabase
      .from('study_tasks')
      .delete()
      .eq('id', taskId)
      .eq('user_id', userData.user.id);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Flashcard Decks & Review Persistence (per authenticated user)
 */
export async function fetchFlashcardDecks(): Promise<FlashcardDeck[]> {
  if (!isSupabaseConfigured()) return [];

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return [];

    const { data, error } = await supabase
      .from('flashcard_decks')
      .select('*, flashcards(*)')
      .eq('user_id', userData.user.id);

    if (error || !data) return [];
    return data as FlashcardDeck[];
  } catch {
    return [];
  }
}

function encodeFlashcardDeckUnitId(sample: Flashcard): string {
  const isMock = Boolean(sample.isMockInterview || sample.deckType === 'mock-interview');
  return `__eb_deck__:${JSON.stringify({
    unitTitle: sample.unitTitle || '',
    deckType: isMock ? 'mock-interview' : (sample.deckType || 'high-yield'),
    isMockInterview: isMock,
    subjectColor: sample.subjectColor || '#8B5CF6',
  })}`;
}

function decodeFlashcardDeckUnitId(
  raw?: string | null,
  sampleExplanation?: string | null
): {
  unitTitle?: string;
  deckType: Flashcard['deckType'];
  isMockInterview: boolean;
  subjectColor: string;
} {
  if (raw && raw.startsWith('__eb_deck__:')) {
    try {
      const parsed = JSON.parse(raw.slice('__eb_deck__:'.length));
      const isMock = Boolean(parsed.isMockInterview || parsed.deckType === 'mock-interview');
      return {
        unitTitle: parsed.unitTitle || undefined,
        deckType: isMock ? 'mock-interview' : (parsed.deckType || 'high-yield'),
        isMockInterview: isMock,
        subjectColor: parsed.subjectColor || '#8B5CF6',
      };
    } catch {}
  }

  const looksLikeMock =
    raw === 'Mock Interview Shortlist' ||
    Boolean(
      sampleExplanation &&
        (sampleExplanation.includes('Verified Faculty Answer') ||
          sampleExplanation.includes('Examiner Keywords:') ||
          sampleExplanation.includes('Follow-up trap:') ||
          sampleExplanation.includes('Placement Shortlist'))
    );

  return {
    unitTitle: raw || undefined,
    deckType: looksLikeMock ? 'mock-interview' : 'high-yield',
    isMockInterview: looksLikeMock,
    subjectColor: looksLikeMock ? '#06B6D4' : '#8B5CF6',
  };
}

const LEGACY_PRECODED_SUBJECT_IDS = new Set([
  'dsa',
  'cn',
  'dbms',
  'os',
  'math',
  'dm',
  'info-cyber',
  'busi-analytics',
  'machine-learning',
  'automata-compiler',
  'adv-algorithms',
  'subj-default',
]);

function isLegacyPrecodedCloudCard(subjectId: string, question?: string, explanation?: string | null): boolean {
  if (LEGACY_PRECODED_SUBJECT_IDS.has(subjectId)) return true;
  if (question && question.startsWith('[Exam Error]') && explanation?.includes('Common University Trap')) {
    return true;
  }
  return false;
}

export async function fetchFlashcardsFromCloud(): Promise<Flashcard[] | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return null;

    const [{ data: decks, error }, { data: userSubjectsData, error: subjErr }] = await Promise.all([
      supabase
        .from('flashcard_decks')
        .select('*, flashcards(*)')
        .eq('user_id', userData.user.id),
      supabase
        .from('subjects')
        .select('id')
        .eq('user_id', userData.user.id),
    ]);

    if (error) return null;

    const validUserSubjectIds = !subjErr && Array.isArray(userSubjectsData)
      ? new Set(userSubjectsData.map((s) => String(s.id)))
      : null;

    const cards: Flashcard[] = [];
    const decksToDelete: string[] = [];
    const duplicateCardIdsToDelete: string[] = [];

    for (const deck of decks || []) {
      const deckSubjectId = String(deck.subject_id || '');
      const deckCards: any[] = Array.isArray(deck.flashcards) ? deck.flashcards : [];
      const firstExplanation = deckCards[0]?.explanation || null;
      const deckMeta = decodeFlashcardDeckUnitId(deck.unit_id, firstExplanation);
      const isMockDeck =
        deckMeta.isMockInterview ||
        deckCards.some((fc) => decodeFlashcardDeckUnitId(deck.unit_id, fc.explanation).isMockInterview);

      // Remove legacy precoded demo decks and orphaned mock decks not tied to any user-created subject
      const isOrphanedMockDeck =
        isMockDeck &&
        validUserSubjectIds !== null &&
        !validUserSubjectIds.has(deckSubjectId);

      if (LEGACY_PRECODED_SUBJECT_IDS.has(deckSubjectId) || isOrphanedMockDeck) {
        decksToDelete.push(String(deck.id));
        continue;
      }

      const seenQuestionsInDeck = new Set<string>();
      const sortedDeckCards = deckCards
        .slice()
        .sort((a, b) => (b.repetition_level ?? 0) - (a.repetition_level ?? 0));

      for (const fc of sortedDeckCards) {
        const questionText = String(fc.front || '');
        if (isLegacyPrecodedCloudCard(deckSubjectId, questionText, fc.explanation)) {
          duplicateCardIdsToDelete.push(String(fc.id));
          continue;
        }

        const normQ = questionText.trim().toLowerCase();
        if (normQ && seenQuestionsInDeck.has(normQ)) {
          duplicateCardIdsToDelete.push(String(fc.id));
          continue;
        }
        if (normQ) seenQuestionsInDeck.add(normQ);

        const cardMeta = decodeFlashcardDeckUnitId(deck.unit_id, fc.explanation);
        const isMock = deckMeta.isMockInterview || cardMeta.isMockInterview;
        cards.push({
          id: fc.id,
          subjectId: deckSubjectId,
          subjectName: deck.title || 'General',
          subjectCode: deck.tag || 'CARD',
          subjectColor: deckMeta.subjectColor,
          unitTitle: deckMeta.unitTitle,
          question: questionText,
          answer: fc.back,
          examTip: fc.explanation || undefined,
          difficulty: 'medium',
          deckType: isMock ? 'mock-interview' : deckMeta.deckType,
          isMockInterview: isMock,
          masteryStatus: (fc.repetition_level ?? 0) > 0 ? 'mastered' : 'new',
          reviewIntervalDays: fc.interval_days ?? 1,
        });
      }
    }

    if (decksToDelete.length > 0) {
      void supabase.from('flashcard_decks').delete().in('id', decksToDelete);
    }
    if (duplicateCardIdsToDelete.length > 0) {
      void supabase.from('flashcards').delete().in('id', duplicateCardIdsToDelete);
    }

    return cards;
  } catch {
    return null;
  }
}

export async function upsertFlashcardsToCloud(
  cards: Flashcard[],
  options?: { replaceDeckCards?: boolean }
): Promise<boolean> {
  if (!isSupabaseConfigured() || cards.length === 0) return false;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const validCards = cards.filter(
      (c) =>
        !LEGACY_PRECODED_SUBJECT_IDS.has(c.subjectId) &&
        !c.id.startsWith('sample-mistake-')
    );
    if (validCards.length === 0) return false;

    // Group by (subjectId, deckKind) so Mock Interview and Standard decks stay distinct
    const byDeckGroup = new Map<string, Flashcard[]>();
    for (const c of validCards) {
      const subjKey = c.subjectId || c.subjectName || 'general';
      const isMock = Boolean(c.isMockInterview || c.deckType === 'mock-interview');
      const deckKind = isMock ? 'mock-interview' : (c.deckType || 'high-yield');
      const key = `${subjKey}::${deckKind}`;
      const arr = byDeckGroup.get(key) || [];
      arr.push(c);
      byDeckGroup.set(key, arr);
    }

    for (const [, group] of byDeckGroup.entries()) {
      const sample = group[0];
      const subjKey = sample.subjectId || sample.subjectName || 'general';
      const isMockGroup = Boolean(sample.isMockInterview || sample.deckType === 'mock-interview');
      const targetDeckType = isMockGroup ? 'mock-interview' : (sample.deckType || 'high-yield');

      const { data: existingDecks } = await supabase
        .from('flashcard_decks')
        .select('id, unit_id')
        .eq('user_id', userData.user.id)
        .eq('subject_id', subjKey);

      const matchedDeck = (existingDecks || []).find((d) => {
        const decoded = decodeFlashcardDeckUnitId(d.unit_id);
        return decoded.isMockInterview === isMockGroup && decoded.deckType === targetDeckType;
      });

      let deckId = matchedDeck?.id;
      const encodedUnitId = encodeFlashcardDeckUnitId(sample);

      if (!deckId) {
        const { data: newDeck, error: deckErr } = await supabase
          .from('flashcard_decks')
          .insert({
            user_id: userData.user.id,
            subject_id: subjKey,
            unit_id: encodedUnitId,
            title: sample.subjectName || 'Study Deck',
            card_count: group.length,
            tag: sample.subjectCode || 'STUDY',
          })
          .select('id')
          .single();
        if (deckErr) {
          console.warn('[Exam-Buddy] Failed to create flashcard deck in cloud:', deckErr);
        }
        deckId = newDeck?.id;
      } else {
        await supabase
          .from('flashcard_decks')
          .update({
            unit_id: encodedUnitId,
            title: sample.subjectName || 'Study Deck',
            tag: sample.subjectCode || 'STUDY',
            ...(options?.replaceDeckCards ? { card_count: group.length } : {}),
          })
          .eq('id', deckId);
      }

      if (!deckId) continue;

      const existingFronts = new Set<string>();
      if (options?.replaceDeckCards) {
        await supabase.from('flashcards').delete().eq('deck_id', deckId);
      } else {
        const { data: existingRows } = await supabase
          .from('flashcards')
          .select('front')
          .eq('deck_id', deckId);
        for (const r of existingRows || []) {
          if (r.front) existingFronts.add(String(r.front).trim().toLowerCase());
        }
      }

      for (const c of group) {
        const normQ = c.question.trim().toLowerCase();
        if (isUuid(c.id)) {
          await supabase.from('flashcards').upsert({
            id: c.id,
            deck_id: deckId,
            front: c.question,
            back: c.answer,
            explanation: c.examTip || null,
            repetition_level: c.masteryStatus === 'mastered' ? 1 : 0,
            interval_days: c.reviewIntervalDays ?? 1,
          });
          existingFronts.add(normQ);
        } else if (!existingFronts.has(normQ)) {
          existingFronts.add(normQ);
          await supabase.from('flashcards').insert({
            deck_id: deckId,
            front: c.question,
            back: c.answer,
            explanation: c.examTip || null,
            repetition_level: c.masteryStatus === 'mastered' ? 1 : 0,
            interval_days: c.reviewIntervalDays ?? 1,
          });
        }
      }
    }
    return true;
  } catch (err) {
    console.warn('[Exam-Buddy] upsertFlashcardsToCloud exception:', err);
    return false;
  }
}

export async function deleteFlashcardsForSubjectFromCloud(
  subjectId: string,
  mockOnly: boolean = false
): Promise<boolean> {
  if (!isSupabaseConfigured() || !subjectId) return false;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const { data: decks, error } = await supabase
      .from('flashcard_decks')
      .select('id, unit_id')
      .eq('user_id', userData.user.id)
      .eq('subject_id', subjectId);

    if (error || !decks) return false;

    const idsToDelete = decks
      .filter((d) => (!mockOnly ? true : decodeFlashcardDeckUnitId(d.unit_id).isMockInterview))
      .map((d) => d.id);

    if (idsToDelete.length === 0) return true;

    const { error: delErr } = await supabase
      .from('flashcard_decks')
      .delete()
      .in('id', idsToDelete);

    return !delErr;
  } catch {
    return false;
  }
}

export async function updateFlashcardReview(
  cardId: string,
  sm2State: { repetition: number; interval: number; easeFactor: number; nextReviewAt: string }
) {
  if (!isSupabaseConfigured() || !isUuid(cardId)) return;

  const supabase = createClient();
  await supabase.from('flashcards').update({
    repetition_level: sm2State.repetition,
    interval_days: sm2State.interval,
    ease_factor: sm2State.easeFactor,
    next_review_at: sm2State.nextReviewAt,
  }).eq('id', cardId);
}

export function buildCohortKey(
  college?: string,
  branch?: string,
  division?: string,
  year?: string
): string {
  const norm = (v?: string) =>
    (v || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .trim();

  const normalizeCollege = (v?: string) => norm(v);

  const normalizeBranch = (v?: string) => {
    const raw = norm(v);
    if (!raw) return '';
    if (raw === 'comp' || raw === 'compengg' || raw === 'computerengg') return 'computerengineering';
    if (raw === 'cse' || raw === 'cs') return 'computerscience';
    if (raw === 'it' || raw === 'infotech') return 'informationtechnology';
    if (raw === 'aids' || raw === 'aiandds') return 'artificialintelligencedatascience';
    if (raw === 'entc' || raw === 'extc' || raw === 'ece') return 'electronicsandtelecommunication';
    if (raw === 'mech' || raw === 'mechengg') return 'mechanicalengineering';
    return raw;
  };

  const normalizeDivision = (v?: string) =>
    norm((v || '').replace(/^\s*(?:div(?:ision)?|sec(?:tion)?|batch)\s*[-:]?\s*/i, ''));

  const normalizeYear = (v?: string) => {
    const raw = norm(v);
    if (!raw) return '';
    if (raw === 'fe' || raw === '1' || raw === 'year1' || raw === 'firstyear') return '1styear';
    if (raw === 'se' || raw === '2' || raw === 'year2' || raw === 'secondyear') return '2ndyear';
    if (raw === 'te' || raw === '3' || raw === 'year3' || raw === 'thirdyear') return '3rdyear';
    if (raw === 'be' || raw === '4' || raw === 'year4' || raw === 'fourthyear' || raw === 'finalyear') return '4thyear';
    return raw;
  };

  const c = normalizeCollege(college);
  const b = normalizeBranch(branch);
  const d = normalizeDivision(division);
  const y = normalizeYear(year);
  if (!c || !b || !d || !y) return '';
  return `${c}|${b}|${d}|${y}`;
}

function extractSemesterInt(val?: string | number | null): number {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 1 && val <= 12) {
    return Math.round(val);
  }
  const match = String(val || '').match(/\d+/);
  if (match) {
    const num = parseInt(match[0], 10);
    if (num >= 1 && num <= 12) return num;
  }
  return 1;
}

export interface UpsertProfileResult {
  ok: boolean;
  cohortKey: string;
  error?: string;
}

export async function upsertProfileToCloud(profile: {
  name?: string;
  email?: string;
  username?: string;
  avatarUrl?: string;
  avatar?: string;
  college?: string;
  branch?: string;
  department?: string;
  division?: string;
  year?: string;
  semester?: string;
  prnNumber?: string;
  dailyGoal?: number;
}): Promise<boolean> {
  const res = await upsertProfileToCloudDetailed(profile);
  return res.ok;
}

export async function upsertProfileToCloudDetailed(profile: {
  name?: string;
  email?: string;
  username?: string;
  avatarUrl?: string;
  avatar?: string;
  college?: string;
  branch?: string;
  department?: string;
  division?: string;
  year?: string;
  semester?: string;
  prnNumber?: string;
  dailyGoal?: number;
}): Promise<UpsertProfileResult> {
  const branchVal = (profile.branch || profile.department || '').trim();
  const collegeVal = (profile.college || '').trim();
  const divVal = (profile.division || '').trim();
  const yearVal = (profile.year || '').trim();
  const cohortKey = buildCohortKey(collegeVal, branchVal, divVal, yearVal);

  if (!isSupabaseConfigured()) {
    return { ok: false, cohortKey, error: 'Supabase is not configured.' };
  }

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    const user = userData.user;
    if (!user) {
      return { ok: false, cohortKey, error: 'Not signed in with a cloud account.' };
    }

    const handleVal =
      profile.username ||
      (user.email ? `@${user.email.split('@')[0]}` : `@student_${user.id.slice(0, 6)}`);

    const basePayload = {
      id: user.id,
      full_name: profile.name || user.user_metadata?.full_name || 'Student',
      handle: handleVal,
      avatar_url:
        profile.avatarUrl ||
        profile.avatar ||
        user.user_metadata?.avatar_url ||
        user.user_metadata?.picture ||
        null,
      college_name: collegeVal,
      department: branchVal,
      branch: branchVal,
      division: divVal,
      year_or_semester: yearVal,
      cohort_key: cohortKey,
      last_active_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    // Attempt full upsert first (supports text semester + daily_goal_minutes + prn_number)
    const fullPayload: Record<string, unknown> = {
      ...basePayload,
      semester: profile.semester || '',
      daily_goal_minutes: profile.dailyGoal || 60,
      prn_number: (profile.prnNumber || '').trim(),
    };

    let { error } = await supabase.from('profiles').upsert(fullPayload, { onConflict: 'id' });

    // Layered fallback for older live DB schemas (integer semester and/or missing optional columns)
    if (error) {
      let candidate: Record<string, unknown> = { ...fullPayload };
      const isIntError = (err: any) => {
        const m = (err?.message || '').toLowerCase();
        return m.includes('invalid input syntax for type integer') || err?.code === '22P02';
      };
      const isMissingColError = (err: any) => {
        const m = (err?.message || '').toLowerCase();
        return m.includes('column') || m.includes('schema cache') || err?.code === 'PGRST204';
      };

      if (isIntError(error)) {
        candidate = { ...candidate, semester: extractSemesterInt(profile.semester) };
        ({ error } = await supabase.from('profiles').upsert(candidate, { onConflict: 'id' }));
      }

      if (error && isMissingColError(error)) {
        const withoutOptional: Record<string, unknown> = {
          ...basePayload,
          semester: candidate.semester ?? (profile.semester || ''),
        };
        ({ error } = await supabase.from('profiles').upsert(withoutOptional, { onConflict: 'id' }));

        if (error && isIntError(error)) {
          ({ error } = await supabase
            .from('profiles')
            .upsert({ ...basePayload, semester: extractSemesterInt(profile.semester) }, { onConflict: 'id' }));
        }
        if (error && isMissingColError(error)) {
          ({ error } = await supabase.from('profiles').upsert(basePayload, { onConflict: 'id' }));
        }
      }
    }

    if (error) {
      console.warn('[Exam-Buddy] upsertProfileToCloud error:', error);
      return { ok: false, cohortKey, error: error.message };
    }

    // Ensure campus_cohorts entry exists for this class/div/branch/college
    if (cohortKey) {
      try {
        await supabase.from('campus_cohorts').upsert(
          {
            college_name: collegeVal,
            department: branchVal,
            degree: divVal,
            year_or_semester: yearVal,
          },
          { onConflict: 'college_name,department,degree,year_or_semester' }
        );
      } catch {}
    }

    return { ok: true, cohortKey };
  } catch (err: any) {
    console.warn('[Exam-Buddy] upsertProfileToCloud exception:', err);
    return { ok: false, cohortKey, error: err?.message || 'Failed to save profile' };
  }
}

/**
 * Study Focus Logger
 */
export async function recordStudyLog(durationMinutes: number, sessionType: string = 'pomodoro') {
  if (!isSupabaseConfigured()) return;

  const supabase = createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return;

  await supabase.from('study_logs').insert({
    user_id: userData.user.id,
    duration_minutes: durationMinutes,
    session_type: sessionType,
  });

  // Also increment total_study_minutes on profiles for live leaderboard sync
  try {
    const { data: prof } = await supabase
      .from('profiles')
      .select('total_study_minutes, study_streak')
      .eq('id', userData.user.id)
      .maybeSingle();

    const prevMins = Number(prof?.total_study_minutes || 0);
    const prevStreak = Number(prof?.study_streak || 0);
    await supabase
      .from('profiles')
      .update({
        total_study_minutes: prevMins + Math.max(1, Math.round(durationMinutes)),
        study_streak: Math.max(1, prevStreak),
        last_active_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', userData.user.id);
  } catch {}
}

/**
 * Saves authenticated Google/Gmail user metadata and login audit into app database tables
 */
export async function syncGoogleUserToDatabase(user: any) {
  if (!user) return;

  const email = user.email || '';
  const fullName =
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    email.split('@')[0] ||
    'Student';
  const avatarUrl =
    user.user_metadata?.avatar_url ||
    user.user_metadata?.picture ||
    null;
  const provider = user.app_metadata?.provider || 'google';
  const defaultHandle = email ? `@${email.split('@')[0]}` : `@student_${String(user.id).slice(0, 6)}`;

  let cloudProfile: any = null;
  if (isSupabaseConfigured()) {
    try {
      const supabase = createClient();
      const { data: existingProf } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();

      cloudProfile = existingProf;

      const col = existingProf?.college_name || user.user_metadata?.college || user.user_metadata?.college_name || '';
      const br = existingProf?.branch || existingProf?.department || user.user_metadata?.branch || user.user_metadata?.department || '';
      const div = existingProf?.division || user.user_metadata?.division || '';
      const yr = existingProf?.year_or_semester || user.user_metadata?.currentYear || user.user_metadata?.current_year || '';
      const cohortKey = buildCohortKey(col, br, div, yr);

      const { error: syncErr } = await supabase.from('profiles').upsert(
        {
          id: user.id,
          full_name: existingProf?.full_name || fullName,
          handle: existingProf?.handle || defaultHandle,
          avatar_url: avatarUrl || existingProf?.avatar_url || null,
          college_name: col,
          department: br,
          branch: br,
          division: div,
          year_or_semester: yr,
          cohort_key: cohortKey,
          last_active_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
      if (syncErr) {
        console.warn('[Exam-Buddy] Profile sync warning:', syncErr.message);
      }

      await supabase.from('user_logins').insert({
        user_id: user.id,
        email,
        provider,
        login_at: new Date().toISOString(),
      });
    } catch (err) {
      console.error('[Exam-Buddy] Failed to sync Google user to database:', err);
    }
  }

  if (typeof window !== 'undefined') {
    const existing = localStorage.getItem('exambuddy_cohort_user');
    let prev: any = {};
    if (existing) {
      try {
        const parsed = JSON.parse(existing);
        if (!parsed?.email || parsed.email === email) {
          prev = parsed;
        }
      } catch {}
    }

    const merged = {
      ...prev,
      id: user.id,
      email,
      name: cloudProfile?.full_name || prev.name || fullName,
      full_name: cloudProfile?.full_name || prev.full_name || fullName,
      username: cloudProfile?.handle || prev.username || defaultHandle,
      avatar: avatarUrl || cloudProfile?.avatar_url || prev.avatar,
      avatarUrl: avatarUrl || cloudProfile?.avatar_url || prev.avatarUrl,
      college: cloudProfile?.college_name || prev.college || user.user_metadata?.college || '',
      branch: cloudProfile?.branch || prev.branch || user.user_metadata?.branch || user.user_metadata?.department || '',
      department: cloudProfile?.department || cloudProfile?.branch || prev.department || user.user_metadata?.department || '',
      division: cloudProfile?.division || prev.division || user.user_metadata?.division || '',
      year: cloudProfile?.year_or_semester || prev.year || user.user_metadata?.currentYear || user.user_metadata?.current_year || '',
      semester: (cloudProfile?.semester ? String(cloudProfile.semester) : '') || prev.semester || user.user_metadata?.semester || '',
      prnNumber: cloudProfile?.prn_number || prev.prnNumber || user.user_metadata?.prnNumber || user.user_metadata?.prn_number || '',
      dailyGoal: cloudProfile?.daily_goal_minutes || prev.dailyGoal || 60,
      streakDays: cloudProfile?.study_streak ?? prev.streakDays ?? 0,
      provider,
      lastLoginAt: new Date().toISOString(),
    };

    localStorage.setItem('exambuddy_cohort_user', JSON.stringify(merged));
    localStorage.setItem('exam_buddy_user_profile', JSON.stringify(merged));
    window.dispatchEvent(new Event('exambuddy-profile-updated'));
  }
}

/**
 * Fetches recent login audit records for current user
 */
export async function fetchUserLoginHistory() {
  if (!isSupabaseConfigured()) return [];

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return [];

    const { data, error } = await supabase
      .from('user_logins')
      .select('*')
      .eq('user_id', userData.user.id)
      .order('login_at', { ascending: false })
      .limit(10);

    if (error) throw error;
    return data || [];
  } catch (err) {
    console.error('[Exam-Buddy] Error fetching user login history:', err);
    return [];
  }
}


// ====================================================================
// MISTAKE NOTEBOOK, QUIZZES, CHAT HISTORY & LECTURE WORKSPACE SYNC
// ====================================================================

export interface MistakeLogRecord {
  id: string;
  subjectCode: string;
  topicName: string;
  question: string;
  userWrongAnswer: string;
  correctAnswer: string;
  explanation: string;
  loggedAt: string;
  reviewed: boolean;
}

export interface QuizHistoryRecord {
  id: string;
  subjectId?: string;
  title: string;
  score: number;
  totalQuestions: number;
  completedAt: string;
}

export interface ChatMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  latencyMs?: number;
  ragSourcesCount?: number;
  subjectId?: string;
  scope?: string;
  timestamp: string;
}

export async function fetchMistakesFromCloud(): Promise<MistakeLogRecord[] | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return null;

    const { data, error } = await supabase
      .from('mistake_notebook')
      .select('*')
      .eq('user_id', userData.user.id)
      .order('created_at', { ascending: false });

    if (error) return null;

    return (data || []).map((row) => ({
      id: String(row.id),
      subjectCode: String(row.subject_code || row.subject_id || 'GEN'),
      topicName: String(row.topic_name || 'Exam Review'),
      question: String(row.question || ''),
      userWrongAnswer: String(row.user_wrong_answer || ''),
      correctAnswer: String(row.correct_answer || ''),
      explanation: String(row.explanation || ''),
      loggedAt: row.created_at ? new Date(row.created_at).toLocaleDateString() : 'Recently',
      reviewed: Boolean(row.reviewed),
    }));
  } catch {
    return null;
  }
}

export async function upsertMistakesToCloud(
  mistakes: Array<Omit<MistakeLogRecord, 'id' | 'loggedAt'> & { id?: string; subjectId?: string }>
): Promise<boolean> {
  if (!isSupabaseConfigured() || mistakes.length === 0) return false;
  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const rows = mistakes.map((m) => ({
      ...(m.id && isUuid(m.id) ? { id: m.id } : {}),
      user_id: userData.user!.id,
      subject_id: m.subjectId || m.subjectCode || null,
      subject_code: m.subjectCode || 'GEN',
      topic_name: m.topicName || 'Exam Review',
      question: m.question,
      user_wrong_answer: m.userWrongAnswer,
      correct_answer: m.correctAnswer,
      explanation: m.explanation || '',
      reviewed: Boolean(m.reviewed),
    }));

    const { error } = await supabase.from('mistake_notebook').insert(rows);
    return !error;
  } catch {
    return false;
  }
}

export async function toggleMistakeReviewedInCloud(id: string, reviewed: boolean): Promise<boolean> {
  if (!isSupabaseConfigured() || !isUuid(id)) return false;
  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const { error } = await supabase
      .from('mistake_notebook')
      .update({ reviewed })
      .eq('id', id)
      .eq('user_id', userData.user.id);
    return !error;
  } catch {
    return false;
  }
}

export async function fetchQuizzesFromCloud(): Promise<QuizHistoryRecord[] | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return null;

    const { data, error } = await supabase
      .from('quizzes')
      .select('*')
      .eq('user_id', userData.user.id)
      .order('completed_at', { ascending: false });

    if (error) return null;

    return (data || []).map((row) => ({
      id: String(row.id),
      subjectId: row.subject_id || undefined,
      title: String(row.title || 'Practice Quiz'),
      score: Number(row.score || 0),
      totalQuestions: Number(row.total_questions || 0),
      completedAt: row.completed_at || new Date().toISOString(),
    }));
  } catch {
    return null;
  }
}

export async function recordQuizResultToCloud(quiz: {
  subjectId?: string;
  title: string;
  score: number;
  totalQuestions: number;
}): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const { error } = await supabase.from('quizzes').insert({
      user_id: userData.user.id,
      subject_id: quiz.subjectId || null,
      title: quiz.title,
      score: Math.round(quiz.score),
      total_questions: Math.max(1, Math.round(quiz.totalQuestions)),
      completed_at: new Date().toISOString(),
    });

    if (error) return false;

    // Recompute user's overall quiz accuracy for leaderboard sync
    const { data: allQuizzes } = await supabase
      .from('quizzes')
      .select('score, total_questions')
      .eq('user_id', userData.user.id);

    if (Array.isArray(allQuizzes) && allQuizzes.length > 0) {
      let totalScore = 0;
      let totalMax = 0;
      for (const q of allQuizzes) {
        totalScore += Math.max(0, Number(q.score || 0));
        totalMax += Math.max(1, Number(q.total_questions || 1));
      }
      const accuracy = Math.min(100, Math.round((totalScore / totalMax) * 100));
      await supabase
        .from('profiles')
        .update({ quiz_accuracy: accuracy, updated_at: new Date().toISOString() })
        .eq('id', userData.user.id);
    }

    return true;
  } catch {
    return false;
  }
}

export async function fetchChatHistoryFromCloud(): Promise<ChatMessageRecord[] | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return null;

    const { data, error } = await supabase
      .from('chat_messages')
      .select('*')
      .eq('user_id', userData.user.id)
      .order('created_at', { ascending: true })
      .limit(100);

    if (error) return null;

    return (data || []).map((row) => ({
      id: String(row.id),
      role: row.role === 'assistant' ? 'assistant' : 'user',
      content: String(row.content || ''),
      model: row.model || undefined,
      latencyMs: typeof row.latency_ms === 'number' ? row.latency_ms : undefined,
      ragSourcesCount: typeof row.rag_sources_count === 'number' ? row.rag_sources_count : undefined,
      subjectId: row.subject_id || undefined,
      scope: row.scope || undefined,
      timestamp: row.created_at
        ? new Date(row.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : '',
    }));
  } catch {
    return null;
  }
}

export async function saveChatMessageToCloud(msg: ChatMessageRecord): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const { error } = await supabase.from('chat_messages').upsert({
      id: msg.id,
      user_id: userData.user.id,
      role: msg.role,
      content: msg.content,
      model: msg.model || null,
      latency_ms: msg.latencyMs ?? null,
      rag_sources_count: msg.ragSourcesCount ?? 0,
      subject_id: msg.subjectId || null,
      scope: msg.scope || 'scope1_unit',
    });
    return !error;
  } catch {
    return false;
  }
}

export async function clearChatHistoryInCloud(): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const { error } = await supabase
      .from('chat_messages')
      .delete()
      .eq('user_id', userData.user.id);
    return !error;
  } catch {
    return false;
  }
}

export interface LectureWorkspaceCloudPayload {
  id: string;
  youtubeUrl: string;
  videoId: string;
  title: string;
  thumbnailUrl: string;
  durationSec: number;
  lastWatchedTimestampSec: number;
  completionPercent: number;
  subjectName?: string;
  topicTitle?: string;
  unitTitle?: string;
  bookmarks: unknown[];
  notes: unknown[];
  chatHistory: unknown[];
  updatedAt: string;
}

export async function fetchLectureWorkspacesFromCloud(): Promise<LectureWorkspaceCloudPayload[] | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return null;

    const { data, error } = await supabase
      .from('lecture_workspaces')
      .select('*')
      .eq('user_id', userData.user.id)
      .order('updated_at', { ascending: false });

    if (error) return null;

    return (data || []).map((row) => ({
      id: String(row.id),
      youtubeUrl: String(row.youtube_url),
      videoId: String(row.video_id),
      title: String(row.title),
      thumbnailUrl: String(row.thumbnail_url || ''),
      durationSec: Number(row.duration_sec || 3600),
      lastWatchedTimestampSec: Number(row.last_watched_timestamp_sec || 0),
      completionPercent: Number(row.completion_percent || 0),
      subjectName: row.subject_name || undefined,
      topicTitle: row.topic_title || undefined,
      unitTitle: row.unit_title || undefined,
      bookmarks: Array.isArray(row.bookmarks) ? row.bookmarks : [],
      notes: Array.isArray(row.notes) ? row.notes : [],
      chatHistory: Array.isArray(row.chat_history) ? row.chat_history : [],
      updatedAt: row.updated_at || new Date().toISOString(),
    }));
  } catch {
    return null;
  }
}

export async function upsertLectureWorkspaceToCloud(ws: LectureWorkspaceCloudPayload): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    const { error } = await supabase.from('lecture_workspaces').upsert(
      {
        id: `${userData.user.id}_${ws.videoId}`,
        user_id: userData.user.id,
        video_id: ws.videoId,
        youtube_url: ws.youtubeUrl,
        title: ws.title,
        thumbnail_url: ws.thumbnailUrl,
        duration_sec: ws.durationSec,
        last_watched_timestamp_sec: ws.lastWatchedTimestampSec,
        completion_percent: ws.completionPercent,
        subject_name: ws.subjectName || null,
        topic_title: ws.topicTitle || null,
        unit_title: ws.unitTitle || null,
        bookmarks: ws.bookmarks,
        notes: ws.notes,
        chat_history: ws.chatHistory,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,video_id' }
    );
    return !error;
  } catch {
    return false;
  }
}
