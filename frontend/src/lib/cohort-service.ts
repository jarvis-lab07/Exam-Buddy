import { createClient } from '@/lib/supabase/client';
import { buildCohortKey, upsertDocumentToCloud } from '@/lib/db-service';
import { readScopedJson, writeScopedJson } from '@/lib/user-storage';
import { DocumentUploadItem } from '@/types';

export interface RegisteredStudentProfile {
  id: string;
  handle: string;
  name: string;
  avatarUrl?: string;
  college: string;
  branch: string;
  division: string;
  year: string;
  semester: string;
  prnNumber?: string;
  dailyGoal?: number;
  cohortKey: string;
  streakDays: number;
  quizAccuracy: number;
  totalStudyMinutes: number;
  isStudyingNow: boolean;
  currentStudySubject?: string;
  currentStudyStartedAt?: string;
  lastActiveAt?: string;
}

export interface CohortStudentLeaderboard {
  id: string;
  rank: number;
  handle: string;
  name: string;
  avatarUrl?: string;
  college: string;
  branch: string;
  division: string;
  year: string;
  streakDays: number;
  quizAccuracy: number;
  weeklyFocusMinutes: number;
  isStudyingNow: boolean;
  currentStudySubject?: string;
  isCurrentUser?: boolean;
  isFriend?: boolean;
}

export interface FriendConnectionItem {
  connectionId: string;
  status: 'pending' | 'accepted' | 'declined';
  direction: 'incoming' | 'outgoing';
  student: RegisteredStudentProfile;
  createdAt: string;
}

export interface SharedCohortResource {
  id: string;
  userId: string;
  title: string;
  uploadedBy: string;
  uploadedByHandle: string;
  collegeName: string;
  branch: string;
  division: string;
  year: string;
  subjectName: string;
  subjectCode: string;
  fileType: 'pdf' | 'ppt' | 'doc' | 'notes';
  fileSize: string;
  category: string;
  fileUrl?: string;
  driveWebLink?: string;
  summary?: string;
  rawText?: string;
  downloadCount: number;
  vectorCount: number;
  uploadTime: string;
  sourceRelation: 'classmate' | 'friend' | 'self';
}

export interface ClassroomExamDbItem {
  id: string;
  title: string;
  subjectCode: string;
  subjectName: string;
  examDate: string;
  room?: string;
  cohort?: string;
  unitsCovered?: string;
  addedBy?: string;
  syncedCount?: number;
  totalMarks?: number;
  examType?: string;
}

export const isSupabaseConfigured = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  return Boolean(url && !url.includes('placeholder'));
};

function mapProfileRow(row: any): RegisteredStudentProfile {
  const college = row.college_name || '';
  const branch = row.branch || row.department || '';
  const division = row.division || '';
  const year = row.year_or_semester || '';
  const cohortKey = row.cohort_key || buildCohortKey(college, branch, division, year);

  // Consider live studying valid only if updated within last 3 hours
  let isLive = Boolean(row.is_studying_now);
  if (isLive && row.last_active_at) {
    const ageMs = Date.now() - new Date(row.last_active_at).getTime();
    if (ageMs > 3 * 60 * 60 * 1000) {
      isLive = false;
    }
  }

  return {
    id: row.id,
    handle: row.handle || `@student_${String(row.id).slice(0, 6)}`,
    name: row.full_name || 'Registered Student',
    avatarUrl: row.avatar_url || undefined,
    college,
    branch,
    division,
    year,
    semester: row.semester ? String(row.semester) : '',
    prnNumber: row.prn_number || undefined,
    dailyGoal: row.daily_goal_minutes ? Number(row.daily_goal_minutes) : undefined,
    cohortKey,
    streakDays: Number(row.study_streak || 0),
    quizAccuracy: Number(row.quiz_accuracy || 0),
    totalStudyMinutes: Number(row.total_study_minutes || 0),
    isStudyingNow: isLive,
    currentStudySubject: row.current_study_subject || undefined,
    currentStudyStartedAt: row.current_study_started_at || undefined,
    lastActiveAt: row.last_active_at || undefined,
  };
}

async function getAuthenticatedUserId(): Promise<string | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = createClient();
    const { data } = await supabase.auth.getUser();
    return data.user?.id || null;
  } catch {
    return null;
  }
}

/**
 * Loads the current real registered student's profile from Supabase public.profiles
 */
export async function fetchMyCohortProfile(): Promise<RegisteredStudentProfile | null> {
  const userId = await getAuthenticatedUserId();
  if (!userId) return null;

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (error || !data) return null;
    return mapProfileRow(data);
  } catch {
    return null;
  }
}

/**
 * Updates live "Who's Studying Right Now" status in Supabase public.profiles
 */
export async function setLiveStudyStatus(
  isStudying: boolean,
  subjectName?: string
): Promise<boolean> {
  const userId = await getAuthenticatedUserId();
  if (!userId) return false;

  try {
    const supabase = createClient();
    const { error } = await supabase
      .from('profiles')
      .update({
        is_studying_now: isStudying,
        current_study_subject: isStudying ? subjectName || 'Focused Study Session' : '',
        current_study_started_at: isStudying ? new Date().toISOString() : null,
        last_active_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);

    return !error;
  } catch {
    return false;
  }
}

/**
 * Fetches real registered classmates matching exact College + Branch + Div + Year (cohort_key)
 * or fallback to College + Branch when cohortKey is omitted.
 */
export async function fetchDepartmentLeaderboard(
  college: string = '',
  branch: string = '',
  division: string = '',
  year: string = '',
  friendIds: string[] = []
): Promise<CohortStudentLeaderboard[]> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) return [];

  try {
    const supabase = createClient();
    const cohortKey = buildCohortKey(college, branch, division, year);

    let query = supabase
      .from('profiles')
      .select('*')
      .order('total_study_minutes', { ascending: false })
      .order('study_streak', { ascending: false })
      .limit(50);

    if (cohortKey) {
      query = query.eq('cohort_key', cohortKey);
    } else if (college && branch) {
      query = query.ilike('college_name', college.trim()).ilike('branch', branch.trim());
    } else if (college) {
      query = query.ilike('college_name', college.trim());
    } else {
      return [];
    }

    const { data, error } = await query;
    if (error || !data || data.length === 0) return [];

    const friendSet = new Set(friendIds);

    return data.map((row: any, idx: number) => {
      const p = mapProfileRow(row);
      return {
        id: p.id,
        rank: idx + 1,
        handle: p.handle,
        name: p.name,
        avatarUrl: p.avatarUrl,
        college: p.college,
        branch: p.branch,
        division: p.division,
        year: p.year,
        streakDays: p.streakDays,
        quizAccuracy: p.quizAccuracy,
        weeklyFocusMinutes: p.totalStudyMinutes,
        isStudyingNow: p.isStudyingNow,
        currentStudySubject: p.currentStudySubject,
        isCurrentUser: p.id === currentUserId,
        isFriend: friendSet.has(p.id),
      };
    });
  } catch (err) {
    console.error('[Cohort Service] Leaderboard error:', err);
    return [];
  }
}

/**
 * Fetches all Friend connections (accepted + incoming/outgoing pending requests)
 * for the currently authenticated registered student.
 */
export async function fetchFriendConnections(): Promise<{
  friends: FriendConnectionItem[];
  incomingRequests: FriendConnectionItem[];
  outgoingRequests: FriendConnectionItem[];
}> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) {
    return { friends: [], incomingRequests: [], outgoingRequests: [] };
  }

  try {
    const supabase = createClient();
    const { data: rows, error } = await supabase
      .from('friend_connections')
      .select('*')
      .or(`requester_id.eq.${currentUserId},addressee_id.eq.${currentUserId}`)
      .neq('status', 'declined')
      .order('updated_at', { ascending: false });

    if (error || !rows || rows.length === 0) {
      return { friends: [], incomingRequests: [], outgoingRequests: [] };
    }

    const otherIds = Array.from(
      new Set(
        rows.map((r: any) => (r.requester_id === currentUserId ? r.addressee_id : r.requester_id))
      )
    );

    const { data: profilesData } = await supabase
      .from('profiles')
      .select('*')
      .in('id', otherIds);

    const profileMap = new Map<string, RegisteredStudentProfile>();
    (profilesData || []).forEach((p: any) => {
      profileMap.set(p.id, mapProfileRow(p));
    });

    const friends: FriendConnectionItem[] = [];
    const incomingRequests: FriendConnectionItem[] = [];
    const outgoingRequests: FriendConnectionItem[] = [];

    for (const row of rows) {
      const isOutgoing = row.requester_id === currentUserId;
      const otherId = isOutgoing ? row.addressee_id : row.requester_id;
      const student = profileMap.get(otherId);
      if (!student) continue;

      const item: FriendConnectionItem = {
        connectionId: row.id,
        status: row.status,
        direction: isOutgoing ? 'outgoing' : 'incoming',
        student,
        createdAt: row.created_at,
      };

      if (row.status === 'accepted') {
        friends.push(item);
      } else if (row.status === 'pending') {
        if (isOutgoing) outgoingRequests.push(item);
        else incomingRequests.push(item);
      }
    }

    return { friends, incomingRequests, outgoingRequests };
  } catch (err) {
    console.warn('[Cohort Service] fetchFriendConnections error:', err);
    return { friends: [], incomingRequests: [], outgoingRequests: [] };
  }
}

/**
 * Builds the Friends Leaderboard (yourself + all accepted friends sorted by focus minutes & streak)
 */
export async function fetchFriendsLeaderboard(): Promise<CohortStudentLeaderboard[]> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) return [];

  try {
    const [myProfile, { friends }] = await Promise.all([
      fetchMyCohortProfile(),
      fetchFriendConnections(),
    ]);

    const participants: RegisteredStudentProfile[] = [];
    if (myProfile) participants.push(myProfile);
    friends.forEach((f) => participants.push(f.student));

    participants.sort((a, b) => {
      if (b.totalStudyMinutes !== a.totalStudyMinutes) {
        return b.totalStudyMinutes - a.totalStudyMinutes;
      }
      return b.streakDays - a.streakDays;
    });

    return participants.map((p, idx) => ({
      id: p.id,
      rank: idx + 1,
      handle: p.handle,
      name: p.name,
      avatarUrl: p.avatarUrl,
      college: p.college,
      branch: p.branch,
      division: p.division,
      year: p.year,
      streakDays: p.streakDays,
      quizAccuracy: p.quizAccuracy,
      weeklyFocusMinutes: p.totalStudyMinutes,
      isStudyingNow: p.isStudyingNow,
      currentStudySubject: p.currentStudySubject,
      isCurrentUser: p.id === currentUserId,
      isFriend: p.id !== currentUserId,
    }));
  } catch {
    return [];
  }
}

/**
 * Searches real registered students in Supabase public.profiles
 */
export async function searchRegisteredStudents(
  queryText: string,
  preferredCohortKey?: string
): Promise<RegisteredStudentProfile[]> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) return [];

  try {
    const supabase = createClient();
    const q = queryText.trim();

    let dbQuery = supabase
      .from('profiles')
      .select('*')
      .neq('id', currentUserId)
      .limit(25);

    if (q) {
      const safe = q.replace(/[%_,]/g, '');
      dbQuery = dbQuery.or(
        `full_name.ilike.%${safe}%,handle.ilike.%${safe}%,college_name.ilike.%${safe}%,branch.ilike.%${safe}%,division.ilike.%${safe}%`
      );
    } else if (preferredCohortKey) {
      dbQuery = dbQuery.eq('cohort_key', preferredCohortKey);
    }

    const { data, error } = await dbQuery;
    if (error || !data) return [];

    return data.map(mapProfileRow);
  } catch {
    return [];
  }
}

export async function sendFriendRequest(targetUserId: string): Promise<{ success: boolean; error?: string }> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) return { success: false, error: 'Please sign in with a registered account first.' };
  if (currentUserId === targetUserId) return { success: false, error: 'Cannot add yourself.' };

  try {
    const supabase = createClient();
    // Check if an inverse request already exists
    const { data: existing } = await supabase
      .from('friend_connections')
      .select('*')
      .or(
        `and(requester_id.eq.${currentUserId},addressee_id.eq.${targetUserId}),and(requester_id.eq.${targetUserId},addressee_id.eq.${currentUserId})`
      )
      .maybeSingle();

    if (existing) {
      if (existing.status === 'accepted') {
        return { success: true };
      }
      if (existing.requester_id === targetUserId && existing.status === 'pending') {
        // Mutual request: auto-accept!
        await supabase
          .from('friend_connections')
          .update({ status: 'accepted', updated_at: new Date().toISOString() })
          .eq('id', existing.id);
        return { success: true };
      }
      if (existing.status === 'declined') {
        await supabase
          .from('friend_connections')
          .update({
            requester_id: currentUserId,
            addressee_id: targetUserId,
            status: 'pending',
            updated_at: new Date().toISOString(),
          })
          .eq('id', existing.id);
        return { success: true };
      }
      return { success: true };
    }

    const { error } = await supabase.from('friend_connections').insert({
      requester_id: currentUserId,
      addressee_id: targetUserId,
      status: 'pending',
    });

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to send friend request' };
  }
}

export async function respondFriendRequest(
  connectionId: string,
  action: 'accepted' | 'declined'
): Promise<boolean> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) return false;

  try {
    const supabase = createClient();
    const { error } = await supabase
      .from('friend_connections')
      .update({ status: action, updated_at: new Date().toISOString() })
      .eq('id', connectionId);
    return !error;
  } catch {
    return false;
  }
}

export async function removeFriendConnection(connectionId: string): Promise<boolean> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) return false;

  try {
    const supabase = createClient();
    const { error } = await supabase
      .from('friend_connections')
      .delete()
      .eq('id', connectionId);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Fetches live "Who's Studying Right Now" students from your Class Cohort + Connected Friends
 */
export async function fetchLiveStudyingStudents(
  cohortKey?: string,
  friendIds: string[] = []
): Promise<RegisteredStudentProfile[]> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) return [];

  try {
    const supabase = createClient();
    const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();

    const queries: Promise<any>[] = [];

    if (cohortKey) {
      queries.push(
        Promise.resolve(
          supabase
            .from('profiles')
            .select('*')
            .eq('cohort_key', cohortKey)
            .eq('is_studying_now', true)
            .gte('last_active_at', threeHoursAgo)
        )
      );
    }

    if (friendIds.length > 0) {
      queries.push(
        Promise.resolve(
          supabase
            .from('profiles')
            .select('*')
            .in('id', friendIds)
            .eq('is_studying_now', true)
            .gte('last_active_at', threeHoursAgo)
        )
      );
    }

    if (queries.length === 0) return [];

    const results = await Promise.all(queries);
    const byId = new Map<string, RegisteredStudentProfile>();
    for (const res of results) {
      (res?.data || []).forEach((row: any) => {
        const mapped = mapProfileRow(row);
        if (mapped.isStudyingNow) {
          byId.set(mapped.id, mapped);
        }
      });
    }

    return Array.from(byId.values());
  } catch {
    return [];
  }
}

/**
 * Publishes or unpublishes a note/document with the student's Class Cohort & Friends
 */
export async function shareDocumentWithCohort(
  doc: DocumentUploadItem,
  share: boolean,
  profileMeta?: {
    name?: string;
    handle?: string;
    college?: string;
    branch?: string;
    division?: string;
    year?: string;
  }
): Promise<{ success: boolean; error?: string }> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) {
    return { success: false, error: 'Sign in with a registered student account to share notes.' };
  }

  try {
    const supabase = createClient();
    const myProf = await fetchMyCohortProfile();

    const college = profileMeta?.college || myProf?.college || '';
    const branch = profileMeta?.branch || myProf?.branch || '';
    const division = profileMeta?.division || myProf?.division || '';
    const year = profileMeta?.year || myProf?.year || '';
    const cohortKey = myProf?.cohortKey || buildCohortKey(college, branch, division, year);

    if (share && !cohortKey) {
      return {
        success: false,
        error: 'Please complete your College, Branch, Division, and Year in Student Profile before sharing to your cohort.',
      };
    }

    const { error } = await supabase.from('documents').upsert({
      id: doc.id,
      user_id: currentUserId,
      subject_id: doc.subjectId || null,
      unit_id: doc.subjectName || null,
      file_name: doc.title,
      file_url: doc.fileUrl || doc.driveWebLink || null,
      drive_web_link: doc.driveWebLink || null,
      file_size: doc.fileSize,
      file_type: doc.fileType,
      category: doc.category,
      chunk_count: doc.vectorCount || 0,
      is_shared: share,
      cohort_key: cohortKey,
      college_name: college,
      branch,
      division,
      year_or_semester: year,
      shared_by_name: profileMeta?.name || myProf?.name || 'Classmate',
      shared_by_handle: profileMeta?.handle || myProf?.handle || '@student',
      subject_name: doc.subjectName || 'General Notes',
      subject_code: doc.subjectCode || 'DOC',
      summary: doc.summary || '',
      raw_text: doc.rawText ? doc.rawText.slice(0, 50000) : null,
      shared_at: share ? new Date().toISOString() : null,
    });

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to share document' };
  }
}

/**
 * Fetches real shared notes pool from classmates in the same College+Branch+Div+Year AND accepted friends
 */
export async function fetchCohortKnowledgePool(
  cohortKey?: string,
  friendIds: string[] = []
): Promise<SharedCohortResource[]> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) return [];

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('documents')
      .select('*')
      .eq('is_shared', true)
      .order('shared_at', { ascending: false })
      .order('uploaded_at', { ascending: false })
      .limit(60);

    if (error || !data) return [];

    const friendSet = new Set(friendIds);

    return data
      .filter((d: any) => {
        if (d.user_id === currentUserId) return true;
        if (cohortKey && d.cohort_key === cohortKey) return true;
        if (friendSet.has(d.user_id)) return true;
        return false;
      })
      .map((d: any) => {
        const ts = d.shared_at || d.uploaded_at;
        const rel: SharedCohortResource['sourceRelation'] =
          d.user_id === currentUserId
            ? 'self'
            : friendSet.has(d.user_id)
            ? 'friend'
            : 'classmate';

        return {
          id: d.id,
          userId: d.user_id,
          title: d.file_name || 'Shared Study Note',
          uploadedBy: d.shared_by_name || 'Classmate',
          uploadedByHandle: d.shared_by_handle || '@student',
          collegeName: d.college_name || '',
          branch: d.branch || '',
          division: d.division || '',
          year: d.year_or_semester || '',
          subjectName: d.subject_name || d.unit_id || 'General',
          subjectCode: d.subject_code || 'NOTES',
          fileType: (d.file_type as SharedCohortResource['fileType']) || 'pdf',
          fileSize: d.file_size || '1.0 MB',
          category: d.category || 'Lecture Notes',
          fileUrl: d.file_url || d.drive_web_link || undefined,
          driveWebLink: d.drive_web_link || undefined,
          summary: d.summary || 'Shared by a classmate in your cohort.',
          rawText: d.raw_text || undefined,
          downloadCount: Number(d.download_count || 0),
          vectorCount: Number(d.chunk_count || 0),
          uploadTime: ts ? new Date(ts).toLocaleDateString() : 'Recently',
          sourceRelation: rel,
        };
      });
  } catch (err) {
    console.warn('[Cohort Service] fetchCohortKnowledgePool error:', err);
    return [];
  }
}

/**
 * Imports a classmate/friend's shared note into the current user's library & indexes it for AI Tutor
 */
export async function syncSharedNoteToMyLibrary(
  sharedDoc: SharedCohortResource
): Promise<{ success: boolean; error?: string }> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) {
    return { success: false, error: 'Please sign in to import shared notes.' };
  }

  try {
    const supabase = createClient();
    const newDocId = `shared-${sharedDoc.id}-${currentUserId.slice(0, 6)}`;
    const textToIndex =
      sharedDoc.rawText ||
      `${sharedDoc.title}\nSubject: ${sharedDoc.subjectName} (${sharedDoc.subjectCode})\nShared by: ${sharedDoc.uploadedBy} (${sharedDoc.division})\n${sharedDoc.summary || ''}`;

    let totalChunks = sharedDoc.vectorCount || 12;
    try {
      const ingestRes = await fetch('/api/ingest-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: newDocId,
          subjectId: sharedDoc.subjectCode || 'cohort',
          title: sharedDoc.title,
          rawText: textToIndex,
        }),
      });
      if (ingestRes.ok) {
        const ingestJson = await ingestRes.json();
        if (ingestJson?.totalChunks) {
          totalChunks = ingestJson.totalChunks * 8;
        }
      }
    } catch {}

    const importedItem: DocumentUploadItem = {
      id: newDocId,
      title: `${sharedDoc.title} (from ${sharedDoc.uploadedBy})`,
      subjectId: sharedDoc.subjectCode || 'cohort',
      subjectName: sharedDoc.subjectName,
      subjectCode: sharedDoc.subjectCode,
      subjectColor: '#10B981',
      fileType: sharedDoc.fileType,
      fileSize: sharedDoc.fileSize,
      category: (sharedDoc.category as DocumentUploadItem['category']) || 'Lecture Notes',
      status: 'ready',
      uploadDate: 'Synced just now',
      pages: 1,
      vectorCount: totalChunks,
      summary: `Shared by ${sharedDoc.uploadedBy} (${sharedDoc.uploadedByHandle}) · ${sharedDoc.division || sharedDoc.branch}. ${sharedDoc.summary || ''}`,
      keyTopics: [sharedDoc.subjectName, 'Cohort Shared', sharedDoc.division || sharedDoc.branch].filter(Boolean),
      fileUrl: sharedDoc.fileUrl,
      driveWebLink: sharedDoc.driveWebLink,
      rawText: sharedDoc.rawText,
    };

    const existingLocal = readScopedJson<DocumentUploadItem[]>('exam_buddy_documents', []);
    const deduped = [importedItem, ...existingLocal.filter((d) => d.id !== newDocId)];
    writeScopedJson('exam_buddy_documents', deduped);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('exam_buddy_documents_updated'));
    }

    await upsertDocumentToCloud(importedItem);

    try {
      await supabase.rpc('increment_shared_doc_download', { doc_id: sharedDoc.id });
    } catch {}

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to sync note' };
  }
}

/**
 * Fetches cohort classroom exam timetable from Supabase cloud
 */
export async function fetchClassroomExamsFromDb(): Promise<ClassroomExamDbItem[] | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('classroom_exams')
      .select('*')
      .order('exam_date', { ascending: true });

    if (error || !data || data.length === 0) return null;

    return data.map((d: any) => ({
      id: d.id,
      title: d.title,
      subjectCode: d.subject_code,
      subjectName: d.subject_name,
      examDate: d.exam_date,
      room: d.room || 'Main Exam Hall',
      cohort: d.cohort || 'Computer Engineering (B.Tech - Sem 5)',
      unitsCovered: d.units_covered || 'Units 1 to 5',
      addedBy: d.added_by || 'Batch Student',
      syncedCount: d.synced_count || 1,
      totalMarks: d.total_marks || 50,
      examType: d.exam_type || 'Theory',
    }));
  } catch (e) {
    console.warn('[Cohort Service] fetchClassroomExamsFromDb error:', e);
    return null;
  }
}

/**
 * Persists created or updated classroom exam to Supabase cloud
 */
export async function saveClassroomExamToDb(exam: ClassroomExamDbItem): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  try {
    const supabase = createClient();
    const { error } = await supabase.from('classroom_exams').upsert({
      id: exam.id,
      title: exam.title,
      subject_code: exam.subjectCode,
      subject_name: exam.subjectName,
      exam_date: exam.examDate,
      room: exam.room || 'Main Exam Hall',
      cohort: exam.cohort || 'Computer Engineering (B.Tech - Sem 5)',
      units_covered: exam.unitsCovered || 'Units 1 to 5',
      added_by: exam.addedBy || 'Batch Student',
      synced_count: exam.syncedCount ?? 1,
      total_marks: exam.totalMarks ?? 50,
      exam_type: exam.examType || 'Theory',
    });
    return !error;
  } catch (e) {
    console.warn('[Cohort Service] saveClassroomExamToDb error:', e);
    return false;
  }
}

export interface FriendChatMessage {
  id: string;
  connectionId: string;
  senderId: string;
  receiverId: string;
  message: string;
  messageType: 'text' | 'note_share' | 'study_invite';
  sharedDocId?: string;
  isRead: boolean;
  createdAt: string;
}

function mapFriendMessageRow(row: any): FriendChatMessage {
  return {
    id: row.id,
    connectionId: row.connection_id,
    senderId: row.sender_id,
    receiverId: row.receiver_id,
    message: row.message,
    messageType: row.message_type || 'text',
    sharedDocId: row.shared_doc_id || undefined,
    isRead: Boolean(row.is_read),
    createdAt: row.created_at,
  };
}

/**
 * Fetches 1-on-1 chat history for an accepted friend connection
 */
export async function fetchFriendMessages(connectionId: string): Promise<FriendChatMessage[]> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId || !connectionId) return [];

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('friend_messages')
      .select('*')
      .eq('connection_id', connectionId)
      .order('created_at', { ascending: true })
      .limit(150);

    if (error || !data) return [];
    return data.map(mapFriendMessageRow);
  } catch {
    return [];
  }
}

/**
 * Sends a 1-on-1 message (or note share / live study invite) to an accepted friend
 */
export async function sendFriendMessage(
  connectionId: string,
  receiverId: string,
  message: string,
  messageType: FriendChatMessage['messageType'] = 'text',
  sharedDocId?: string
): Promise<{ success: boolean; data?: FriendChatMessage; error?: string }> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) return { success: false, error: 'Please sign in first.' };

  const clean = message.trim();
  if (!clean) return { success: false, error: 'Message cannot be empty.' };

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('friend_messages')
      .insert({
        connection_id: connectionId,
        sender_id: currentUserId,
        receiver_id: receiverId,
        message: clean,
        message_type: messageType,
        shared_doc_id: sharedDocId || null,
      })
      .select()
      .single();

    if (error || !data) {
      return { success: false, error: error?.message || 'Failed to send message' };
    }
    return { success: true, data: mapFriendMessageRow(data) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to send message' };
  }
}

/**
 * Marks all incoming unread messages in a friend thread as read
 */
export async function markFriendMessagesRead(connectionId: string): Promise<void> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId || !connectionId) return;

  try {
    const supabase = createClient();
    await supabase
      .from('friend_messages')
      .update({ is_read: true })
      .eq('connection_id', connectionId)
      .eq('receiver_id', currentUserId)
      .eq('is_read', false);
  } catch {}
}

/**
 * Fetches unread incoming message counts grouped by connection_id
 */
export async function fetchUnreadMessageCounts(): Promise<Record<string, number>> {
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) return {};

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('friend_messages')
      .select('connection_id')
      .eq('receiver_id', currentUserId)
      .eq('is_read', false);

    if (error || !data) return {};
    const counts: Record<string, number> = {};
    for (const row of data) {
      counts[row.connection_id] = (counts[row.connection_id] || 0) + 1;
    }
    return counts;
  } catch {
    return {};
  }
}

export interface CohortDirectoryItem {
  prnNumber?: string;
  dailyGoal?: number;
  cohortKey: string;
  college: string;
  branch: string;
  division: string;
  year: string;
  semester?: string;
  studentCount: number;
  sampleStudents: string[];
}

/**
 * Fetches distinct existing classes (College + Branch + Division + Year) registered in public.profiles
 * so students can 1-click join their exact class cohort without spelling mismatches.
 */
export async function fetchExistingCohortDirectory(): Promise<{
  cohorts: CohortDirectoryItem[];
  colleges: string[];
  departments: string[];
}> {
  if (!isSupabaseConfigured()) return { cohorts: [], colleges: [], departments: [] };

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('profiles')
      .select('full_name, college_name, branch, department, division, year_or_semester, semester, cohort_key')
      .limit(200);

    if (error || !data) return { cohorts: [], colleges: [], departments: [] };

    const cohortMap = new Map<string, CohortDirectoryItem>();
    const collegeSet = new Set<string>();
    const deptSet = new Set<string>();

    for (const row of data) {
      const college = (row.college_name || '').trim();
      const branch = (row.branch || row.department || '').trim();
      const division = (row.division || '').trim();
      const year = (row.year_or_semester || '').trim();
      const semester = row.semester ? String(row.semester) : '';

      if (college) collegeSet.add(college);
      if (branch) deptSet.add(branch);

      const key = row.cohort_key || buildCohortKey(college, branch, division, year);
      if (!key || !college || !branch || !division || !year) continue;

      const existing = cohortMap.get(key);
      if (existing) {
        existing.studentCount += 1;
        if (row.full_name && existing.sampleStudents.length < 3) {
          existing.sampleStudents.push(row.full_name);
        }
      } else {
        cohortMap.set(key, {
          cohortKey: key,
          college,
          branch,
          division,
          year,
          semester: semester || undefined,
          studentCount: 1,
          sampleStudents: row.full_name ? [row.full_name] : [],
        });
      }
    }

    const cohorts = Array.from(cohortMap.values()).sort((a, b) => b.studentCount - a.studentCount);
    return {
      cohorts,
      colleges: Array.from(collegeSet).sort(),
      departments: Array.from(deptSet).sort(),
    };
  } catch {
    return { cohorts: [], colleges: [], departments: [] };
  }
}

/**
 * Previews registered classmates matching a given cohortKey (excluding current user).
 */
export async function fetchClassmatesByCohortKey(
  cohortKey: string
): Promise<RegisteredStudentProfile[]> {
  if (!cohortKey || !isSupabaseConfigured()) return [];
  const currentUserId = await getAuthenticatedUserId();
  if (!currentUserId) return [];

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('cohort_key', cohortKey)
      .neq('id', currentUserId)
      .limit(30);

    if (error || !data) return [];
    return data.map(mapProfileRow);
  } catch {
    return [];
  }
}

/**
 * Automatically connects the current student with classmates sharing the exact same cohort_key.
 * Uses server RPC if available for instant accepted connections, with client friend-request fallback.
 */
export async function autoConnectSameClassmates(cohortKey: string): Promise<{
  connectedCount: number;
  pendingCount: number;
  classmates: RegisteredStudentProfile[];
}> {
  if (!cohortKey || !isSupabaseConfigured()) {
    return { connectedCount: 0, pendingCount: 0, classmates: [] };
  }

  const classmates = await fetchClassmatesByCohortKey(cohortKey);
  if (classmates.length === 0) {
    return { connectedCount: 0, pendingCount: 0, classmates: [] };
  }

  // Try optional RPC first (instant accepted friend connection for verified same-cohort classmates)
  try {
    const supabase = createClient();
    const { data: rpcCount, error: rpcErr } = await supabase.rpc('connect_same_class_friends');
    if (!rpcErr && typeof rpcCount === 'number') {
      return {
        connectedCount: rpcCount,
        pendingCount: 0,
        classmates,
      };
    }
  } catch {}

  // Fallback: send/auto-accept friend requests directly using existing RLS-safe helper
  let sentOrAccepted = 0;
  for (const mate of classmates) {
    const res = await sendFriendRequest(mate.id);
    if (res.success) sentOrAccepted += 1;
  }

  const { friends } = await fetchFriendConnections();
  const acceptedIds = new Set(friends.map((f) => f.student.id));
  const connectedCount = classmates.filter((m) => acceptedIds.has(m.id)).length;
  const pendingCount = Math.max(0, sentOrAccepted - connectedCount);

  return { connectedCount, pendingCount, classmates };
}
