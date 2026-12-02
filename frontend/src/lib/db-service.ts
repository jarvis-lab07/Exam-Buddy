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
      subjectName: d.unit_id || 'General Notes',
      subjectCode: d.subject_id || 'DOC',
      subjectColor: '#3B82F6',
      fileType: (d.file_type as DocumentUploadItem['fileType']) || 'pdf',
      fileSize: d.file_size || '0 MB',
      category: (d.category as DocumentUploadItem['category']) || 'Lecture Notes',
      status: 'ready',
      uploadDate: d.uploaded_at ? new Date(d.uploaded_at).toLocaleDateString() : 'Recently',
      pages: 1,
      vectorCount: d.chunk_count || 0,
      summary: d.file_url ? `Linked file: ${d.file_url}` : 'Uploaded study material.',
      keyTopics: [],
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
      unit_id: doc.subjectName || null,
      file_name: doc.title,
      file_size: doc.fileSize,
      file_type: doc.fileType,
      category: doc.category,
      chunk_count: doc.vectorCount || 0,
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

export async function fetchFlashcardsFromCloud(): Promise<Flashcard[] | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return null;

    const { data: decks, error } = await supabase
      .from('flashcard_decks')
      .select('*, flashcards(*)')
      .eq('user_id', userData.user.id);

    if (error) return null;

    const cards: Flashcard[] = [];
    for (const deck of decks || []) {
      const deckCards: any[] = Array.isArray(deck.flashcards) ? deck.flashcards : [];
      for (const fc of deckCards) {
        cards.push({
          id: fc.id,
          subjectId: deck.subject_id || '',
          subjectName: deck.title || 'General',
          subjectCode: deck.tag || 'CARD',
          subjectColor: '#8B5CF6',
          unitTitle: deck.unit_id || undefined,
          question: fc.front,
          answer: fc.back,
          examTip: fc.explanation || undefined,
          difficulty: 'medium',
          deckType: 'high-yield',
          masteryStatus: (fc.repetition_level ?? 0) > 0 ? 'mastered' : 'new',
          reviewIntervalDays: fc.interval_days ?? 1,
        });
      }
    }
    return cards;
  } catch {
    return null;
  }
}

export async function upsertFlashcardsToCloud(cards: Flashcard[]): Promise<boolean> {
  if (!isSupabaseConfigured() || cards.length === 0) return false;

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return false;

    // Group by subjectId/subjectName to ensure a deck exists
    const bySubject = new Map<string, Flashcard[]>();
    for (const c of cards) {
      const key = c.subjectId || c.subjectName || 'general';
      const arr = bySubject.get(key) || [];
      arr.push(c);
      bySubject.set(key, arr);
    }

    for (const [subjKey, group] of bySubject.entries()) {
      const sample = group[0];
      const { data: existingDeck } = await supabase
        .from('flashcard_decks')
        .select('id')
        .eq('user_id', userData.user.id)
        .eq('subject_id', subjKey)
        .maybeSingle();

      let deckId = existingDeck?.id;
      if (!deckId) {
        const { data: newDeck } = await supabase
          .from('flashcard_decks')
          .insert({
            user_id: userData.user.id,
            subject_id: subjKey,
            unit_id: sample.unitTitle || null,
            title: sample.subjectName || 'Study Deck',
            card_count: group.length,
            tag: sample.subjectCode || 'STUDY',
          })
          .select('id')
          .single();
        deckId = newDeck?.id;
      }

      if (!deckId) continue;

      for (const c of group) {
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
        } else {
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
    localStorage.setItem(
      'exambuddy_cohort_user',
      JSON.stringify({
        ...prev,
        email,
        name: fullName,
        full_name: fullName,
        avatar: avatarUrl,
        provider,
        lastLoginAt: new Date().toISOString(),
      })
    );
  }

  if (!isSupabaseConfigured()) return;

  try {
    const supabase = createClient();

    await supabase.from('profiles').upsert(
      {
        id: user.id,
        full_name: fullName,
        avatar_url: avatarUrl,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );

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
