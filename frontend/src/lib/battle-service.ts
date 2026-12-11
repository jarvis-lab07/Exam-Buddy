import { createClient } from '@/lib/supabase/client';
import { sendFriendMessage } from '@/lib/cohort-service';
import { upsertFlashcardsToCloud } from '@/lib/db-service';
import { readScopedJson, writeScopedJson } from '@/lib/user-storage';
import type { Flashcard } from '@/types';
import type { User } from '@supabase/supabase-js';

export type BattleMode = 'classic' | 'blitz' | 'sudden_death';
export type BattleDifficulty = 'easy' | 'medium' | 'hard' | 'mixed';

export interface BattleQuestion {
  id: number;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  topicTag?: string;
}

export interface BattleConfig {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  topic: string;
  difficulty: BattleDifficulty;
  battleMode: BattleMode;
  questionCount: number;
  timePerQuestion: number;
  useRagNotes: boolean;
}

export interface BattleAnswerRecord {
  questionIndex: number;
  selectedIndex: number;
  isCorrect: boolean;
  pointsEarned: number;
  timeUsed: number;
}

export interface PeerBattleRow {
  room_code: string;
  host_id: string;
  host_name: string;
  guest_id: string | null;
  guest_name: string | null;
  subject_name: string;
  topic_name?: string | null;
  difficulty?: string | null;
  battle_mode?: string | null;
  question_count?: number | null;
  time_per_question?: number | null;
  questions: BattleQuestion[];
  host_score: number;
  guest_score: number;
  host_progress: number;
  guest_progress: number;
  host_streak?: number | null;
  guest_streak?: number | null;
  host_ready?: boolean | null;
  guest_ready?: boolean | null;
  host_answers?: BattleAnswerRecord[] | null;
  guest_answers?: BattleAnswerRecord[] | null;
  round_number?: number | null;
  started_at?: string | null;
  status: 'waiting' | 'active' | 'finished';
  created_at?: string;
  updated_at?: string;
}

export interface BattleChampionEntry {
  id: string;
  rank: number;
  name: string;
  handle: string;
  avatarUrl?: string;
  wins: number;
  losses: number;
  ties: number;
  points: number;
  winStreak: number;
  isCurrentUser: boolean;
}

export const isBattleSupabaseConfigured = (): boolean => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  return Boolean(url && !url.includes('placeholder'));
};

export const isRealAuthenticatedUser = (user: User | null): boolean => {
  if (!user) return false;
  if (user.id === 'demo-user-id') return false;
  if (user.app_metadata?.provider === 'demo') return false;
  return true;
};

export function getDisplayName(user: User | null, fallback = 'Student'): string {
  if (!user) return fallback;
  return (
    (user.user_metadata?.full_name as string | undefined) ||
    (user.user_metadata?.name as string | undefined) ||
    user.email?.split('@')[0] ||
    fallback
  );
}

/**
 * Ensures the signed-in user has a row in public.profiles so foreign keys on peer_battles never fail silently.
 */
export async function ensureBattleProfileExists(user: User): Promise<void> {
  if (!isBattleSupabaseConfigured() || !isRealAuthenticatedUser(user)) return;
  try {
    const supabase = createClient();
    const { data: existing } = await supabase
      .from('profiles')
      .select('id')
      .eq('id', user.id)
      .maybeSingle();

    if (!existing) {
      const name = getDisplayName(user, 'Student');
      const baseHandle = (user.email?.split('@')[0] || 'student').replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
      await supabase.from('profiles').upsert(
        {
          id: user.id,
          full_name: name,
          handle: `@${baseHandle}_${user.id.slice(0, 4)}`,
          avatar_url: (user.user_metadata?.avatar_url as string | undefined) || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
    }
  } catch (err) {
    console.warn('[Battle] ensureBattleProfileExists warning:', err);
  }
}

export async function createBattleRoomInDb(params: {
  roomCode: string;
  user: User;
  config: BattleConfig;
  questions: BattleQuestion[];
}): Promise<{ ok: boolean; error?: string }> {
  if (!isBattleSupabaseConfigured() || !isRealAuthenticatedUser(params.user)) {
    return { ok: false, error: 'Offline or demo session' };
  }

  const supabase = createClient();
  await ensureBattleProfileExists(params.user);
  const hostName = getDisplayName(params.user, 'Host Student');

  const extendedPayload = {
    room_code: params.roomCode,
    host_id: params.user.id,
    host_name: hostName,
    subject_name: params.config.subjectName,
    topic_name: params.config.topic,
    difficulty: params.config.difficulty,
    battle_mode: params.config.battleMode,
    question_count: params.questions.length,
    time_per_question: params.config.timePerQuestion,
    questions: params.questions,
    host_score: 0,
    guest_score: 0,
    host_progress: 0,
    guest_progress: 0,
    host_streak: 0,
    guest_streak: 0,
    host_ready: true,
    guest_ready: false,
    round_number: 1,
    status: 'waiting' as const,
  };

  const { error } = await supabase.from('peer_battles').insert(extendedPayload);
  if (!error) return { ok: true };

  // Fallback for schemas that haven't applied the new migration columns yet
  if (error.message?.toLowerCase().includes('column') || error.code === 'PGRST204') {
    const corePayload = {
      room_code: params.roomCode,
      host_id: params.user.id,
      host_name: hostName,
      subject_name: `${params.config.subjectName} · ${params.config.topic}`,
      questions: params.questions,
      status: 'waiting' as const,
    };
    const retry = await supabase.from('peer_battles').insert(corePayload);
    if (!retry.error) return { ok: true };
    return { ok: false, error: retry.error.message };
  }

  return { ok: false, error: error.message };
}

export async function fetchBattleRoomFromDb(roomCode: string): Promise<PeerBattleRow | null> {
  if (!isBattleSupabaseConfigured() || !roomCode) return null;
  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('peer_battles')
      .select('*')
      .eq('room_code', roomCode)
      .maybeSingle();

    if (error || !data) return null;
    return data as PeerBattleRow;
  } catch {
    return null;
  }
}

export async function joinBattleRoomInDb(
  roomCode: string,
  user: User
): Promise<{ room: PeerBattleRow | null; role: 'host' | 'guest'; error?: string }> {
  if (!isBattleSupabaseConfigured() || !isRealAuthenticatedUser(user)) {
    return { room: null, role: 'guest', error: 'Sign in with a cloud account to join live rooms.' };
  }

  const supabase = createClient();
  await ensureBattleProfileExists(user);

  const existing = await fetchBattleRoomFromDb(roomCode);
  if (!existing) {
    return { room: null, role: 'guest', error: 'Battle room not found in cloud.' };
  }

  // If the user is already the host re-opening their own room
  if (existing.host_id === user.id) {
    return { room: existing, role: 'host' };
  }

  const guestName = getDisplayName(user, 'Classmate');
  const extendedUpdate: Record<string, unknown> = {
    guest_id: user.id,
    guest_name: guestName,
    guest_ready: true,
    updated_at: new Date().toISOString(),
  };

  const { data: updated, error } = await supabase
    .from('peer_battles')
    .update(extendedUpdate)
    .eq('room_code', roomCode)
    .select('*')
    .maybeSingle();

  if (!error && updated) {
    return { room: updated as PeerBattleRow, role: 'guest' };
  }

  // Fallback for pre-migration schema without guest_ready column
  if (error && (error.message?.toLowerCase().includes('column') || error.code === 'PGRST204')) {
    const { data: fallbackRow, error: fallbackErr } = await supabase
      .from('peer_battles')
      .update({
        guest_id: user.id,
        guest_name: guestName,
        updated_at: new Date().toISOString(),
      })
      .eq('room_code', roomCode)
      .select('*')
      .maybeSingle();

    if (!fallbackErr && fallbackRow) {
      return { room: fallbackRow as PeerBattleRow, role: 'guest' };
    }
    return { room: existing, role: 'guest', error: fallbackErr?.message };
  }

  return { room: existing, role: 'guest', error: error?.message };
}

export async function updateBattleProgressInDb(
  roomCode: string,
  role: 'host' | 'guest',
  payload: {
    score: number;
    progress: number;
    streak: number;
    answers: BattleAnswerRecord[];
    status?: 'waiting' | 'active' | 'finished';
  }
): Promise<{ ok: boolean; error?: string }> {
  if (!isBattleSupabaseConfigured() || !roomCode) return { ok: false };
  const supabase = createClient();

  const baseFields =
    role === 'host'
      ? { host_score: payload.score, host_progress: payload.progress }
      : { guest_score: payload.score, guest_progress: payload.progress };

  const extendedFields =
    role === 'host'
      ? { ...baseFields, host_streak: payload.streak, host_answers: payload.answers }
      : { ...baseFields, guest_streak: payload.streak, guest_answers: payload.answers };

  const fullPatch: Record<string, unknown> = {
    ...extendedFields,
    updated_at: new Date().toISOString(),
  };
  if (payload.status) fullPatch.status = payload.status;

  const { error } = await supabase
    .from('peer_battles')
    .update(fullPatch)
    .eq('room_code', roomCode);

  if (!error) return { ok: true };

  if (error.message?.toLowerCase().includes('column') || error.code === 'PGRST204') {
    const corePatch: Record<string, unknown> = {
      ...baseFields,
      updated_at: new Date().toISOString(),
    };
    if (payload.status) corePatch.status = payload.status;
    const retry = await supabase.from('peer_battles').update(corePatch).eq('room_code', roomCode);
    return { ok: !retry.error, error: retry.error?.message };
  }

  return { ok: false, error: error.message };
}

export async function updateBattleRoomStateInDb(
  roomCode: string,
  patch: Record<string, unknown>
): Promise<void> {
  if (!isBattleSupabaseConfigured() || !roomCode) return;
  try {
    const supabase = createClient();
    const { error } = await supabase
      .from('peer_battles')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('room_code', roomCode);

    if (error && (error.message?.toLowerCase().includes('column') || error.code === 'PGRST204')) {
      const safePatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if ('status' in patch) safePatch.status = patch.status;
      if ('questions' in patch) safePatch.questions = patch.questions;
      if ('host_score' in patch) safePatch.host_score = patch.host_score;
      if ('guest_score' in patch) safePatch.guest_score = patch.guest_score;
      if ('host_progress' in patch) safePatch.host_progress = patch.host_progress;
      if ('guest_progress' in patch) safePatch.guest_progress = patch.guest_progress;
      await supabase.from('peer_battles').update(safePatch).eq('room_code', roomCode);
    }
  } catch (err) {
    console.warn('[Battle] updateBattleRoomStateInDb error:', err);
  }
}

export async function recordBattleOutcomeToProfile(
  user: User | null,
  outcome: 'win' | 'loss' | 'tie',
  scoreEarned: number
): Promise<void> {
  if (!isBattleSupabaseConfigured() || !isRealAuthenticatedUser(user) || !user) return;
  try {
    const supabase = createClient();
    const { data: profile } = await supabase
      .from('profiles')
      .select('battle_wins, battle_losses, battle_ties, battle_points, battle_win_streak')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile) return;

    const wins = Number(profile.battle_wins || 0) + (outcome === 'win' ? 1 : 0);
    const losses = Number(profile.battle_losses || 0) + (outcome === 'loss' ? 1 : 0);
    const ties = Number(profile.battle_ties || 0) + (outcome === 'tie' ? 1 : 0);
    const points = Number(profile.battle_points || 0) + Math.max(0, scoreEarned);
    const winStreak =
      outcome === 'win'
        ? Number(profile.battle_win_streak || 0) + 1
        : outcome === 'loss'
        ? 0
        : Number(profile.battle_win_streak || 0);

    await supabase
      .from('profiles')
      .update({
        battle_wins: wins,
        battle_losses: losses,
        battle_ties: ties,
        battle_points: points,
        battle_win_streak: winStreak,
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('exambuddy-battle-stats-updated'));
    }
  } catch {
    // Gracefully ignore if migration columns are not applied yet
  }
}

export async function fetchBattleLeaderboard(): Promise<BattleChampionEntry[]> {
  if (!isBattleSupabaseConfigured()) return [];
  try {
    const supabase = createClient();
    const { data: authData } = await supabase.auth.getUser();
    const currentUserId = authData.user?.id;

    const { data, error } = await supabase
      .from('profiles')
      .select('id, handle, full_name, avatar_url, battle_wins, battle_losses, battle_ties, battle_points, battle_win_streak')
      .order('battle_points', { ascending: false })
      .order('battle_wins', { ascending: false })
      .limit(15);

    if (error || !data) return [];

    return data
      .filter((row: any) => Number(row.battle_points || 0) > 0 || Number(row.battle_wins || 0) > 0 || Number(row.battle_losses || 0) > 0)
      .map((row: any, idx: number) => ({
        id: row.id,
        rank: idx + 1,
        name: row.full_name || 'Student',
        handle: row.handle || `@student_${String(row.id).slice(0, 6)}`,
        avatarUrl: row.avatar_url || undefined,
        wins: Number(row.battle_wins || 0),
        losses: Number(row.battle_losses || 0),
        ties: Number(row.battle_ties || 0),
        points: Number(row.battle_points || 0),
        winStreak: Number(row.battle_win_streak || 0),
        isCurrentUser: row.id === currentUserId,
      }));
  } catch {
    return [];
  }
}

export function saveBattleMistakesToNotebook(params: {
  questions: BattleQuestion[];
  answers: BattleAnswerRecord[];
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  topicName: string;
}): number {
  const missedRecords = params.answers.filter((a) => !a.isCorrect);
  if (missedRecords.length === 0) return 0;

  const existingCards = readScopedJson<Flashcard[]>('exam_buddy_flashcards', []);
  const existingQuestions = new Set(existingCards.map((c) => c.question.trim().toLowerCase()));

  const newCards: Flashcard[] = [];
  const newLogs: Array<{
    id: string;
    subjectCode: string;
    topicName: string;
    question: string;
    userWrongAnswer: string;
    correctAnswer: string;
    explanation: string;
    loggedAt: string;
    reviewed: boolean;
  }> = [];

  for (const record of missedRecords) {
    const q = params.questions[record.questionIndex];
    if (!q) continue;
    const cardQuestion = `[Battle Mistake] ${q.question}`;
    if (existingQuestions.has(cardQuestion.trim().toLowerCase())) continue;

    const userPick =
      record.selectedIndex >= 0 && q.options[record.selectedIndex]
        ? q.options[record.selectedIndex]
        : 'Timed Out (No Answer)';
    const correctOption = q.options[q.correctIndex] || 'N/A';

    newCards.push({
      id: `battle-mistake-${Date.now()}-${record.questionIndex}-${Math.random().toString(36).slice(2, 6)}`,
      subjectId: params.subjectId || 'general',
      subjectName: params.subjectName || 'Battle Arena',
      subjectCode: params.subjectCode || 'BATTLE',
      subjectColor: '#F43F5E',
      unitTitle: q.topicTag || params.topicName || 'Peer Battle',
      question: cardQuestion,
      answer: `**Your Answer:** ${userPick}\n\n**Correct Answer:** ${correctOption}\n\n**Explanation:** ${q.explanation}`,
      deckType: 'mistake-notebook',
      difficulty: 'medium',
      masteryStatus: 'learning',
      reviewIntervalDays: 1,
    });

    newLogs.push({
      id: `battle-log-${Date.now()}-${record.questionIndex}`,
      subjectCode: (params.subjectCode || 'BATTLE').slice(0, 12).toUpperCase(),
      topicName: q.topicTag || params.topicName || 'Peer Battle',
      question: q.question,
      userWrongAnswer: userPick,
      correctAnswer: correctOption,
      explanation: q.explanation,
      loggedAt: 'Just now',
      reviewed: false,
    });
  }

  if (newCards.length > 0) {
    writeScopedJson('exam_buddy_flashcards', [...newCards, ...existingCards]);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('exam_buddy_flashcards_updated'));
    }
    void upsertFlashcardsToCloud(newCards);

    const existingLogs = readScopedJson<typeof newLogs>('exam_buddy_mistakes_log', []);
    writeScopedJson('exam_buddy_mistakes_log', [...newLogs, ...existingLogs].slice(0, 100));
  }

  return newCards.length;
}

export async function sendBattleInviteToFriend(params: {
  connectionId: string;
  friendId: string;
  battleCode: string;
  subjectName: string;
  topicName: string;
}): Promise<{ success: boolean; error?: string }> {
  const text = `⚔️ Peer Quiz Battle Challenge!\nSubject: ${params.subjectName}\nTopic: ${params.topicName}\nRoom Code: ${params.battleCode}\nJoin link: /flashcards?battle=${params.battleCode}`;
  return sendFriendMessage(
    params.connectionId,
    params.friendId,
    text,
    'study_invite',
    `battle:${params.battleCode}`
  );
}
