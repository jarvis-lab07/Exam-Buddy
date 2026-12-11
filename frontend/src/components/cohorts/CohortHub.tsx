'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Users,
  Trophy,
  Flame,
  Target,
  Radio,
  UserPlus,
  UserCheck,
  Clock,
  Search,
  Check,
  X,
  Share2,
  BookOpen,
  Download,
  Sparkles,
  ExternalLink,
  ShieldCheck,
  GraduationCap,
  Play,
  Square,
  RefreshCw,
  FileText,
  CheckCircle2,
  LogIn,
  MessageCircle,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { createClient } from '@/lib/supabase/client';
import {
  fetchMyCohortProfile,
  fetchDepartmentLeaderboard,
  fetchFriendsLeaderboard,
  fetchFriendConnections,
  fetchLiveStudyingStudents,
  fetchCohortKnowledgePool,
  searchRegisteredStudents,
  sendFriendRequest,
  respondFriendRequest,
  removeFriendConnection,
  setLiveStudyStatus,
  shareDocumentWithCohort,
  syncSharedNoteToMyLibrary,
  fetchUnreadMessageCounts,
  isSupabaseConfigured,
  RegisteredStudentProfile,
  CohortStudentLeaderboard,
  FriendConnectionItem,
  SharedCohortResource,
} from '@/lib/cohort-service';
import { FriendChatPanel } from '@/components/cohorts/FriendChatPanel';
import { readScopedJson, writeScopedJson } from '@/lib/user-storage';
import { getUserSubjects } from '@/lib/subject-service';
import { AuthModal } from '@/components/auth/AuthModal';
import { ProfileEditModal } from '@/components/profile/ProfileEditModal';
import { DocumentUploadItem, UserProfile } from '@/types';
import { GUEST_USER } from '@/lib/mock-data';
import { cn } from '@/lib/utils';

type LeaderboardTab = 'class' | 'friends' | 'college';
type MainSectionTab = 'leaderboard' | 'friends' | 'chat' | 'notes';

function formatElapsedSince(iso?: string): string {
  if (!iso) return 'Just started';
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'Just started';
  if (mins < 60) return `${mins}m live`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m live`;
}

export function CohortHub() {
  const { user } = useAuth();
  const supabaseReady = isSupabaseConfigured();
  const isRealUser = Boolean(
    supabaseReady &&
      user &&
      user.id !== 'demo-user-id' &&
      user.app_metadata?.provider !== 'demo'
  );

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [myProfile, setMyProfile] = useState<RegisteredStudentProfile | null>(null);

  const [activeSection, setActiveSection] = useState<MainSectionTab>('leaderboard');
  const [leaderboardTab, setLeaderboardTab] = useState<LeaderboardTab>('class');

  const [classBoard, setClassBoard] = useState<CohortStudentLeaderboard[]>([]);
  const [friendsBoard, setFriendsBoard] = useState<CohortStudentLeaderboard[]>([]);
  const [collegeBoard, setCollegeBoard] = useState<CohortStudentLeaderboard[]>([]);
  const [liveStudiers, setLiveStudiers] = useState<RegisteredStudentProfile[]>([]);

  const [friends, setFriends] = useState<FriendConnectionItem[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<FriendConnectionItem[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<FriendConnectionItem[]>([]);
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [selectedChatConnectionId, setSelectedChatConnectionId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<RegisteredStudentProfile[]>([]);
  const [searchingStudents, setSearchingStudents] = useState(false);

  const [sharedNotes, setSharedNotes] = useState<SharedCohortResource[]>([]);
  const [notesFilter, setNotesFilter] = useState<'all' | 'classmate' | 'friend'>('all');
  const [notesSearch, setNotesSearch] = useState('');
  const [myDocs, setMyDocs] = useState<DocumentUploadItem[]>([]);
  const [syncedDocIds, setSyncedDocIds] = useState<Set<string>>(new Set());
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [liveSubjectInput, setLiveSubjectInput] = useState('');
  const [userSubjects, setUserSubjects] = useState<string[]>([]);

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3800);
  };

  const loadAllCohortData = useCallback(async (silent = false) => {
    if (!isRealUser) {
      setLoading(false);
      return;
    }

    if (!silent) setLoading(true);
    else setRefreshing(true);

    try {
      const [profile, connData] = await Promise.all([
        fetchMyCohortProfile(),
        fetchFriendConnections(),
      ]);

      setMyProfile(profile);
      setFriends(connData.friends);
      setIncomingRequests(connData.incomingRequests);
      setOutgoingRequests(connData.outgoingRequests);

      const friendIds = connData.friends.map((f) => f.student.id);

      const [cBoard, colBoard, fBoard, liveList, notesPool, unreadMap] = await Promise.all([
        profile?.cohortKey
          ? fetchDepartmentLeaderboard(
              profile.college,
              profile.branch,
              profile.division,
              profile.year,
              friendIds
            )
          : Promise.resolve([]),
        profile?.college
          ? fetchDepartmentLeaderboard(profile.college, profile.branch, '', '', friendIds)
          : Promise.resolve([]),
        fetchFriendsLeaderboard(),
        fetchLiveStudyingStudents(profile?.cohortKey, friendIds),
        fetchCohortKnowledgePool(profile?.cohortKey, friendIds),
        fetchUnreadMessageCounts(),
      ]);

      setClassBoard(cBoard);
      setCollegeBoard(colBoard);
      setFriendsBoard(fBoard);
      setLiveStudiers(liveList);
      setSharedNotes(notesPool);
      setUnreadCounts(unreadMap);

      const localDocs = readScopedJson<DocumentUploadItem[]>('exam_buddy_documents', []);
      setMyDocs(Array.isArray(localDocs) ? localDocs : []);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isRealUser]);

  useEffect(() => {
    void loadAllCohortData();
    const subs = getUserSubjects().map((s) => s.name || s.title || '').filter(Boolean);
    setUserSubjects(subs);
    if (subs.length > 0 && !liveSubjectInput) {
      setLiveSubjectInput(subs[0]);
    }
  }, [loadAllCohortData]);

  useEffect(() => {
    const onUpdate = () => void loadAllCohortData(true);
    window.addEventListener('exambuddy-profile-updated', onUpdate);
    window.addEventListener('exam_buddy_documents_updated', onUpdate);
    return () => {
      window.removeEventListener('exambuddy-profile-updated', onUpdate);
      window.removeEventListener('exam_buddy_documents_updated', onUpdate);
    };
  }, [loadAllCohortData]);

  // Realtime presence + live refresh every 25s
  useEffect(() => {
    if (!isRealUser || !myProfile?.id) return;

    const supabase = createClient();
    const channelName = myProfile.cohortKey
      ? `cohort-live-${myProfile.cohortKey}`
      : `cohort-live-global`;

    const channel = supabase.channel(channelName, {
      config: { presence: { key: myProfile.id } },
    });

    channel
      .on('presence', { event: 'sync' }, () => {
        void loadAllCohortData(true);
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED' && myProfile.isStudyingNow) {
          await channel.track({
            user_id: myProfile.id,
            name: myProfile.name,
            subject: myProfile.currentStudySubject || 'Focused Study',
            started_at: myProfile.currentStudyStartedAt || new Date().toISOString(),
          });
        }
      });

    const interval = setInterval(() => {
      void loadAllCohortData(true);
    }, 25000);

    return () => {
      clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [isRealUser, myProfile?.id, myProfile?.cohortKey, myProfile?.isStudyingNow]);

  // Search registered students
  useEffect(() => {
    if (!isRealUser) return;
    let active = true;
    const timer = setTimeout(async () => {
      setSearchingStudents(true);
      const results = await searchRegisteredStudents(searchQuery, myProfile?.cohortKey);
      if (active) {
        setSearchResults(results);
        setSearchingStudents(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchQuery, isRealUser, myProfile?.cohortKey]);

  const totalUnreadMessages = useMemo(
    () => Object.values(unreadCounts).reduce((acc, v) => acc + v, 0),
    [unreadCounts]
  );

  const openChatWithStudentId = (studentId: string) => {
    const conn = friends.find((f) => f.student.id === studentId);
    if (conn) {
      setSelectedChatConnectionId(conn.connectionId);
      setActiveSection('chat');
    }
  };

  const friendIdSet = useMemo(() => new Set(friends.map((f) => f.student.id)), [friends]);
  const pendingOutgoingSet = useMemo(
    () => new Set(outgoingRequests.map((r) => r.student.id)),
    [outgoingRequests]
  );
  const incomingByStudentId = useMemo(() => {
    const m = new Map<string, FriendConnectionItem>();
    incomingRequests.forEach((r) => m.set(r.student.id, r));
    return m;
  }, [incomingRequests]);

  const handleToggleLiveStudy = async () => {
    if (!myProfile) return;
    const nextState = !myProfile.isStudyingNow;
    const subject = liveSubjectInput.trim() || userSubjects[0] || 'Exam Prep';
    const ok = await setLiveStudyStatus(nextState, subject);
    if (ok) {
      showToast(
        nextState
          ? `You are now LIVE studying "${subject}" for your class & friends!`
          : 'Live study status paused.'
      );
      await loadAllCohortData(true);
    }
  };

  const handleSendFriendRequest = async (studentId: string, studentName: string) => {
    const res = await sendFriendRequest(studentId);
    if (res.success) {
      showToast(`Friend request sent to ${studentName}!`);
      await loadAllCohortData(true);
    } else if (res.error) {
      showToast(res.error);
    }
  };

  const handleRespondRequest = async (connectionId: string, action: 'accepted' | 'declined') => {
    const ok = await respondFriendRequest(connectionId, action);
    if (ok) {
      showToast(action === 'accepted' ? 'Friend connected! Added to Friends Leaderboard.' : 'Request declined.');
      await loadAllCohortData(true);
    }
  };

  const handleRemoveFriend = async (connectionId: string, name: string) => {
    const ok = await removeFriendConnection(connectionId);
    if (ok) {
      showToast(`Removed ${name} from friends.`);
      await loadAllCohortData(true);
    }
  };

  const handleToggleShareMyDoc = async (doc: DocumentUploadItem) => {
    setBusyDocId(doc.id);
    const nextShare = !doc.isShared;
    const res = await shareDocumentWithCohort(doc, nextShare, {
      name: myProfile?.name,
      handle: myProfile?.handle,
      college: myProfile?.college,
      branch: myProfile?.branch,
      division: myProfile?.division,
      year: myProfile?.year,
    });

    if (res.success) {
      const updatedDocs = myDocs.map((d) =>
        d.id === doc.id ? { ...d, isShared: nextShare } : d
      );
      setMyDocs(updatedDocs);
      writeScopedJson('exam_buddy_documents', updatedDocs);
      window.dispatchEvent(new Event('exam_buddy_documents_updated'));
      showToast(
        nextShare
          ? `Shared "${doc.title}" with your Class Cohort & Friends!`
          : `Unshared "${doc.title}" from cohort pool.`
      );
      await loadAllCohortData(true);
    } else {
      showToast(res.error || 'Could not update share status.');
    }
    setBusyDocId(null);
  };

  const handleSyncSharedNote = async (note: SharedCohortResource) => {
    setBusyDocId(note.id);
    const res = await syncSharedNoteToMyLibrary(note);
    if (res.success) {
      setSyncedDocIds((prev) => new Set(prev).add(note.id));
      showToast(`Synced "${note.title}" into your Library & AI Tutor!`);
      await loadAllCohortData(true);
    } else {
      showToast(res.error || 'Failed to sync note.');
    }
    setBusyDocId(null);
  };

  const activeLeaderboardRows =
    leaderboardTab === 'class'
      ? classBoard
      : leaderboardTab === 'friends'
      ? friendsBoard
      : collegeBoard;

  const filteredNotes = useMemo(() => {
    return sharedNotes.filter((n) => {
      if (notesFilter === 'classmate' && n.sourceRelation !== 'classmate' && n.sourceRelation !== 'self') {
        return false;
      }
      if (notesFilter === 'friend' && n.sourceRelation !== 'friend') {
        return false;
      }
      if (notesSearch.trim()) {
        const q = notesSearch.toLowerCase();
        return (
          n.title.toLowerCase().includes(q) ||
          n.subjectName.toLowerCase().includes(q) ||
          n.subjectCode.toLowerCase().includes(q) ||
          n.uploadedBy.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [sharedNotes, notesFilter, notesSearch]);

  const currentUserProfileForModal: UserProfile = useMemo(() => {
    return {
      ...GUEST_USER,
      id: myProfile?.id || user?.id,
      name: myProfile?.name || user?.user_metadata?.full_name || '',
      email: user?.email || '',
      username: myProfile?.handle || `@${user?.email?.split('@')[0] || 'student'}`,
      avatarUrl: myProfile?.avatarUrl || user?.user_metadata?.avatar_url,
      college: myProfile?.college || '',
      branch: myProfile?.branch || '',
      department: myProfile?.branch || '',
      division: myProfile?.division || '',
      year: myProfile?.year || '',
      semester: myProfile?.semester || '',
      prnNumber: myProfile?.prnNumber || '',
      dailyGoal: myProfile?.dailyGoal || 60,
      activeCohort: [myProfile?.college, myProfile?.branch, myProfile?.division].filter(Boolean).join(' · '),
    };
  }, [myProfile, user]);

  // Gate: Only Real Registered Students
  if (!isRealUser) {
    return (
      <div className="max-w-4xl mx-auto py-8 space-y-6">
        <div className="glass-card p-8 rounded-3xl border border-violet-500/30 text-center space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-violet-600 to-emerald-500 flex items-center justify-center text-white mx-auto shadow-xl shadow-violet-500/20">
            <Users className="w-8 h-8" />
          </div>
          <div className="space-y-2 max-w-xl mx-auto">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              Verified Registered Students Only
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text-primary)]">
              Campus Cohort, Live Study & Friends Hub
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Connect only with real registered classmates from your exact{' '}
              <strong>College, Branch, Division (Div), and Year</strong>. Share notes, see who is studying live right now, and compete on Class & Friends leaderboards.
            </p>
          </div>
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setIsAuthModalOpen(true)}
              className="px-6 py-3 rounded-2xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-bold text-sm flex items-center gap-2 shadow-lg shadow-violet-600/25"
            >
              <LogIn className="w-4 h-4" />
              Sign In with Registered Account
            </button>
          </div>
        </div>
        <AuthModal isOpen={isAuthModalOpen} onClose={() => setIsAuthModalOpen(false)} />
      </div>
    );
  }

  const cohortIncomplete = !myProfile?.cohortKey;

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-16">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-2xl bg-emerald-600 text-white text-xs font-bold shadow-2xl flex items-center gap-2 animate-in slide-in-from-bottom-4">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Top Hero Header */}
      <section className="glass-card p-6 rounded-2xl border border-[var(--border-card)] border-t-2 border-emerald-500/50 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 dark:text-emerald-300 text-xs font-bold">
                <ShieldCheck className="w-3.5 h-3.5" />
                Real Registered Students Only
              </span>
              {myProfile?.cohortKey && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-violet-500/15 border border-violet-500/30 text-violet-600 dark:text-violet-300 text-xs font-bold">
                  <GraduationCap className="w-3.5 h-3.5" />
                  {myProfile.college} · {myProfile.branch} · {myProfile.division} · {myProfile.year}
                </span>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text-primary)] tracking-tight">
              Class Cohort, Live Study & Friends Hub
            </h1>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-2xl">
              Automatically matched with registered students in your exact College, Branch, Division, and Year. Track who is studying live, compete on Class & Friends leaderboards, and share verified notes.
            </p>
          </div>

          {/* Live Study Status Switch + Refresh */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="flex items-center gap-2 p-1.5 rounded-2xl bg-[var(--input-bg)] border border-[var(--border-card)]">
              <input
                type="text"
                value={liveSubjectInput}
                onChange={(e) => setLiveSubjectInput(e.target.value)}
                placeholder="Studying subject..."
                className="w-36 sm:w-44 h-8 px-2.5 rounded-xl bg-transparent text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleToggleLiveStudy}
                className={cn(
                  'h-8 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all',
                  myProfile?.isStudyingNow
                    ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-md shadow-rose-600/25'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-600/25'
                )}
              >
                {myProfile?.isStudyingNow ? (
                  <>
                    <Square className="w-3 h-3 fill-white" />
                    <span>Stop Live</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3 h-3 fill-white" />
                    <span>Go Live Studying</span>
                  </>
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={() => void loadAllCohortData(true)}
              disabled={refreshing}
              className="h-10 px-3 rounded-xl bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] border border-[var(--border-card)] text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', refreshing && 'animate-spin')} />
              <span>Sync</span>
            </button>
          </div>
        </div>

        {/* Missing Academic Details Banner */}
        {cohortIncomplete && (
          <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-amber-700 dark:text-amber-200">
              <strong className="block text-sm text-amber-600 dark:text-amber-300">
                Complete Your College, Branch, Division & Year to Unlock Your Class Cohort!
              </strong>
              Students are connected automatically only when College, Branch, Division (Div), and Year match.
            </div>
            <button
              type="button"
              onClick={() => setIsProfileModalOpen(true)}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shrink-0"
            >
              Set College & Division
            </button>
          </div>
        )}

        {/* LIVE NOW: Who's Studying Right Now Strip */}
        <div className="pt-3 border-t border-[var(--border-card)] space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-500 dark:text-emerald-400 flex items-center gap-2">
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
              </span>
              Live Studying Right Now ({liveStudiers.length})
            </h2>
            <span className="text-[11px] text-[var(--text-muted)]">
              Classmates & Friends actively in a study session
            </span>
          </div>

          {liveStudiers.length === 0 ? (
            <div className="p-4 rounded-xl bg-[var(--input-bg)]/60 border border-[var(--border-card)] text-xs text-[var(--text-muted)] flex items-center justify-between gap-3">
              <span className="flex items-center gap-2">
                <Radio className="w-4 h-4 text-emerald-500" />
                No classmates or friends are live at this moment. Click <strong>Go Live Studying</strong> or start your Pomodoro timer to appear live!
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {liveStudiers.map((s) => (
                <div
                  key={s.id}
                  className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="relative w-9 h-9 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-white text-xs font-bold shrink-0 overflow-hidden">
                      {s.avatarUrl ? (
                        <img src={s.avatarUrl} alt={s.name} className="w-full h-full object-cover" />
                      ) : (
                        s.name.charAt(0).toUpperCase()
                      )}
                      <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[var(--bg-surface)]" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[var(--text-primary)] truncate flex items-center gap-1.5">
                        <span>{s.name}</span>
                        {s.id === myProfile?.id && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400">
                            YOU
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-emerald-600 dark:text-emerald-300 font-medium truncate">
                        📖 {s.currentStudySubject || 'Studying'}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)] truncate">
                        {[s.division, s.branch].filter(Boolean).join(' · ') || s.handle}
                      </div>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono font-bold px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-500 dark:text-emerald-300 shrink-0">
                    {formatElapsedSince(s.currentStudyStartedAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Main Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)]">
          <button
            type="button"
            onClick={() => setActiveSection('leaderboard')}
            className={cn(
              'px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all',
              activeSection === 'leaderboard'
                ? 'bg-violet-600 text-white shadow'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            <Trophy className="w-4 h-4" />
            <span>Unified Leaderboards</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('friends')}
            className={cn(
              'px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all',
              activeSection === 'friends'
                ? 'bg-violet-600 text-white shadow'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            <Users className="w-4 h-4" />
            <span>Friends & Classmates</span>
            {incomingRequests.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px]">
                {incomingRequests.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('chat')}
            className={cn(
              'px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all',
              activeSection === 'chat'
                ? 'bg-violet-600 text-white shadow'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            <MessageCircle className="w-4 h-4" />
            <span>Friend Chat</span>
            {totalUnreadMessages > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px]">
                {totalUnreadMessages}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('notes')}
            className={cn(
              'px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all',
              activeSection === 'notes'
                ? 'bg-violet-600 text-white shadow'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            <Share2 className="w-4 h-4" />
            <span>Multi-Student Shared Notes ({sharedNotes.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setIsProfileModalOpen(true)}
          className="px-3.5 py-2 rounded-xl bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] border border-[var(--border-card)] text-xs font-semibold text-[var(--text-secondary)]"
        >
          Edit College / Div / Branch
        </button>
      </div>

      {/* SECTION A: UNIFIED LEADERBOARDS */}
      {activeSection === 'leaderboard' && (
        <div className="glass-card p-6 rounded-2xl border border-[var(--border-card)] space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-card)]">
            <div>
              <h2 className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Trophy className="w-5 h-5 text-amber-400" />
                Live Study Leaderboard
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Switch between your exact Class/Div, Connected Friends, and College Branch rankings.
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)]">
              <button
                type="button"
                onClick={() => setLeaderboardTab('class')}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-bold transition-all',
                  leaderboardTab === 'class'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                )}
              >
                My Class ({classBoard.length})
              </button>
              <button
                type="button"
                onClick={() => setLeaderboardTab('friends')}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-bold transition-all',
                  leaderboardTab === 'friends'
                    ? 'bg-violet-600 text-white shadow'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                )}
              >
                Friends ({friendsBoard.length})
              </button>
              <button
                type="button"
                onClick={() => setLeaderboardTab('college')}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-bold transition-all',
                  leaderboardTab === 'college'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                )}
              >
                College & Branch ({collegeBoard.length})
              </button>
            </div>
          </div>

          {loading ? (
            <div className="py-12 text-center text-sm text-[var(--text-muted)]">
              Loading registered students...
            </div>
          ) : activeLeaderboardRows.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {leaderboardTab === 'friends'
                  ? 'No friends connected yet.'
                  : 'No other registered students found in this cohort yet.'}
              </p>
              <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
                {leaderboardTab === 'friends'
                  ? 'Go to "Friends & Classmates" to add registered students from your class or college.'
                  : 'Ask your classmates to sign in and set the exact same College, Branch, Division, and Year in Student Profile!'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {activeLeaderboardRows.map((student) => {
                const isAlreadyFriend = friendIdSet.has(student.id);
                const isPendingOut = pendingOutgoingSet.has(student.id);
                return (
                  <div
                    key={student.id}
                    className={cn(
                      'flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border transition-all',
                      student.isCurrentUser
                        ? 'bg-violet-500/10 border-violet-500/40'
                        : student.rank === 1
                        ? 'bg-amber-500/10 border-amber-500/30'
                        : 'bg-[var(--input-bg)]/50 border-[var(--border-card)]'
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={cn(
                          'w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold shrink-0',
                          student.rank === 1
                            ? 'bg-amber-500 text-black'
                            : student.rank === 2
                            ? 'bg-slate-300 text-black'
                            : student.rank === 3
                            ? 'bg-amber-700 text-white'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                        )}
                      >
                        #{student.rank}
                      </span>

                      <div className="relative w-9 h-9 rounded-full bg-indigo-600/30 flex items-center justify-center text-xs font-bold text-white shrink-0 overflow-hidden">
                        {student.avatarUrl ? (
                          <img src={student.avatarUrl} alt={student.name} className="w-full h-full object-cover" />
                        ) : (
                          student.name.charAt(0).toUpperCase()
                        )}
                        {student.isStudyingNow && (
                          <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[var(--bg-surface)]" />
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-[var(--text-primary)] truncate">
                            {student.name}
                          </span>
                          <span className="text-xs text-[var(--text-muted)] font-mono">
                            {student.handle}
                          </span>
                          {student.isCurrentUser && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-500/20 text-violet-400 font-bold">
                              You
                            </span>
                          )}
                          {student.isStudyingNow && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold">
                              LIVE: {student.currentStudySubject || 'Studying'}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)] mt-1">
                          <span className="flex items-center gap-1">
                            <Flame className="w-3.5 h-3.5 text-amber-500" />
                            {student.streakDays}d streak
                          </span>
                          <span className="flex items-center gap-1">
                            <Target className="w-3.5 h-3.5 text-emerald-500" />
                            {student.quizAccuracy}% accuracy
                          </span>
                          {student.division && (
                            <span className="text-[11px] text-[var(--text-muted)]">
                              {[student.division, student.branch, student.year].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      {!student.isCurrentUser && !isAlreadyFriend && !isPendingOut && (
                        <button
                          type="button"
                          onClick={() => void handleSendFriendRequest(student.id, student.name)}
                          className="px-3 py-1.5 rounded-xl bg-violet-600/20 hover:bg-violet-600 text-violet-400 hover:text-white border border-violet-500/30 text-xs font-bold flex items-center gap-1.5 transition-all"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Add Friend
                        </button>
                      )}
                      {isAlreadyFriend && (
                        <button
                          type="button"
                          onClick={() => openChatWithStudentId(student.id)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 text-[11px] font-bold flex items-center gap-1 transition-colors"
                          title="Message Friend"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          Chat
                        </button>
                      )}
                      {isPendingOut && (
                        <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-400 text-[11px] font-bold">
                          Requested
                        </span>
                      )}

                      <div className="text-right">
                        <span className="text-sm font-extrabold font-mono text-[var(--text-primary)]">
                          {student.weeklyFocusMinutes} mins
                        </span>
                        <p className="text-[10px] text-[var(--text-muted)]">total focus</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION B: FRIENDS & CLASSMATES CONNECTION */}
      {activeSection === 'friends' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left: Incoming Requests + My Friends */}
          <div className="space-y-6">
            {incomingRequests.length > 0 && (
              <div className="glass-card p-5 rounded-2xl border border-rose-500/30 space-y-3">
                <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-rose-400" />
                  Incoming Friend Requests ({incomingRequests.length})
                </h3>
                <div className="space-y-2.5">
                  {incomingRequests.map((req) => (
                    <div
                      key={req.connectionId}
                      className="p-3 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                          {req.student.name}{' '}
                          <span className="text-[var(--text-muted)] font-mono">{req.student.handle}</span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {[req.student.college, req.student.branch, req.student.division]
                            .filter(Boolean)
                            .join(' · ') || 'Registered Student'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleRespondRequest(req.connectionId, 'accepted')}
                          className="p-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                          title="Accept"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRespondRequest(req.connectionId, 'declined')}
                          className="p-2 rounded-lg bg-rose-600/20 hover:bg-rose-600 text-rose-400 hover:text-white"
                          title="Decline"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="glass-card p-5 rounded-2xl border border-[var(--border-card)] space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
                <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-emerald-400" />
                  Connected Friends ({friends.length})
                </h3>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Share notes & compete live
                </span>
              </div>

              {friends.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-6 text-center">
                  No friends added yet. Search classmates or registered students on the right to connect!
                </p>
              ) : (
                <div className="space-y-2.5">
                  {friends.map((f) => (
                    <div
                      key={f.connectionId}
                      className="p-3.5 rounded-xl bg-[var(--input-bg)]/60 border border-[var(--border-card)] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                            {f.student.name}
                          </span>
                          {f.student.isStudyingNow && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400">
                              LIVE
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {f.student.handle} ·{' '}
                          {[f.student.college, f.student.branch, f.student.division]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedChatConnectionId(f.connectionId);
                            setActiveSection('chat');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-violet-600/20 hover:bg-violet-600 text-violet-400 hover:text-white text-[11px] font-bold flex items-center gap-1 transition-colors"
                        >
                          <MessageCircle className="w-3 h-3" />
                          Chat
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveFriend(f.connectionId, f.student.name)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Find Real Registered Students */}
          <div className="glass-card p-5 rounded-2xl border border-[var(--border-card)] space-y-4">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Search className="w-4 h-4 text-violet-400" />
                Find Registered Students & Classmates
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                Search by name, @handle, college, branch, or division (Div).
              </p>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search @handle, name, Div A, RCPIT..."
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
              />
            </div>

            <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
              {searchingStudents ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  Searching registered accounts...
                </div>
              ) : searchResults.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  No matching registered students found.
                </div>
              ) : (
                searchResults.map((st) => {
                  const isFriend = friendIdSet.has(st.id);
                  const isPending = pendingOutgoingSet.has(st.id);
                  const incoming = incomingByStudentId.get(st.id);
                  const sameCohort = Boolean(myProfile?.cohortKey && st.cohortKey === myProfile.cohortKey);

                  return (
                    <div
                      key={st.id}
                      className="p-3.5 rounded-xl bg-[var(--input-bg)]/50 border border-[var(--border-card)] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                            {st.name}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)] font-mono">
                            {st.handle}
                          </span>
                          {sameCohort && (
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
                              Same Class
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                          {[st.college, st.branch, st.division, st.year].filter(Boolean).join(' · ') ||
                            'Profile incomplete'}
                        </div>
                      </div>

                      <div className="shrink-0">
                        {isFriend ? (
                          <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-400 text-[11px] font-bold">
                            Connected
                          </span>
                        ) : incoming ? (
                          <button
                            type="button"
                            onClick={() => void handleRespondRequest(incoming.connectionId, 'accepted')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                          >
                            Accept
                          </button>
                        ) : isPending ? (
                          <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-400 text-[11px] font-bold">
                            Pending
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleSendFriendRequest(st.id, st.name)}
                            className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-1"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            Add
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* SECTION B2: REAL-TIME FRIEND CHAT */}
      {activeSection === 'chat' && (
        <FriendChatPanel
          myProfile={myProfile}
          friends={friends}
          myDocs={myDocs}
          unreadCounts={unreadCounts}
          selectedConnectionId={selectedChatConnectionId}
          onSelectConnection={(connId) => setSelectedChatConnectionId(connId)}
          onMessagesRead={() => {
            void fetchUnreadMessageCounts().then(setUnreadCounts);
          }}
          onGoToFindFriends={() => setActiveSection('friends')}
          onGoToSharedNotes={() => setActiveSection('notes')}
        />
      )}

      {/* SECTION C: MULTI-STUDENT SHARED NOTES POOL */}
      {activeSection === 'notes' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Shared Pool from Classmates & Friends (2 cols) */}
          <div className="lg:col-span-2 glass-card p-6 rounded-2xl border border-[var(--border-card)] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border-card)]">
              <div>
                <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-emerald-400" />
                  Class & Friends Shared Notes Pool
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Verified notes uploaded by real classmates in your Division & connected Friends.
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)]">
                {(['all', 'classmate', 'friend'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setNotesFilter(tab)}
                    className={cn(
                      'px-2.5 py-1 rounded-lg text-[11px] font-bold capitalize',
                      notesFilter === tab
                        ? 'bg-emerald-600 text-white'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    )}
                  >
                    {tab === 'all' ? 'All' : tab === 'classmate' ? 'My Class' : 'Friends'}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={notesSearch}
                onChange={(e) => setNotesSearch(e.target.value)}
                placeholder="Filter shared notes by title, subject, or classmate name..."
                className="w-full h-9 pl-9 pr-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-emerald-500"
              />
            </div>

            {filteredNotes.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <FileText className="w-8 h-8 text-[var(--text-muted)] mx-auto opacity-60" />
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  No shared notes in your cohort pool yet
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  Share one of your own notes from the panel on the right or from Upload Center!
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredNotes.map((note) => {
                  const isSynced = syncedDocIds.has(note.id);
                  const isBusy = busyDocId === note.id;
                  return (
                    <div
                      key={note.id}
                      className="p-4 rounded-xl bg-[var(--input-bg)]/50 border border-[var(--border-card)] hover:border-emerald-500/35 transition-all space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-indigo-500/15 text-indigo-400 border border-indigo-500/25">
                              {note.subjectCode}
                            </span>
                            <span
                              className={cn(
                                'px-2 py-0.5 rounded text-[10px] font-bold',
                                note.sourceRelation === 'friend'
                                  ? 'bg-violet-500/15 text-violet-400'
                                  : note.sourceRelation === 'self'
                                  ? 'bg-amber-500/15 text-amber-400'
                                  : 'bg-emerald-500/15 text-emerald-400'
                              )}
                            >
                              {note.sourceRelation === 'friend'
                                ? 'Friend'
                                : note.sourceRelation === 'self'
                                ? 'Shared by You'
                                : `Classmate${note.division ? ` · ${note.division}` : ''}`}
                            </span>
                            <h4 className="text-sm font-bold text-[var(--text-primary)] truncate">
                              {note.title}
                            </h4>
                          </div>
                          <p className="text-xs text-[var(--text-muted)]">
                            Shared by <strong className="text-[var(--text-secondary)]">{note.uploadedBy}</strong> ({note.uploadedByHandle}) · {note.subjectName} · {note.fileSize} · {note.uploadTime}
                          </p>
                        </div>

                        <span className="text-[11px] font-mono text-[var(--text-muted)] flex items-center gap-1 shrink-0">
                          <Download className="w-3.5 h-3.5" />
                          {note.downloadCount}
                        </span>
                      </div>

                      {note.summary && (
                        <p className="text-xs text-[var(--text-secondary)] line-clamp-2">
                          {note.summary}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {(note.fileUrl || note.driveWebLink) && (
                          <a
                            href={note.fileUrl || note.driveWebLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--border-card)] text-[var(--text-primary)] text-xs font-semibold flex items-center gap-1.5 border border-[var(--border-card)]"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Open File
                          </a>
                        )}

                        <button
                          type="button"
                          disabled={isBusy || isSynced}
                          onClick={() => void handleSyncSharedNote(note)}
                          className={cn(
                            'px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all',
                            isSynced
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                              : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm'
                          )}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {isBusy ? 'Syncing...' : isSynced ? 'Synced to My AI Tutor' : 'Sync to My AI Tutor'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Share My Uploaded Notes */}
          <div className="glass-card p-5 rounded-2xl border border-[var(--border-card)] space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Share2 className="w-4 h-4 text-violet-400" />
                Share My Notes ({myDocs.length})
              </h3>
              <Link
                href="/upload"
                className="text-xs font-bold text-violet-400 hover:text-violet-300"
              >
                + Upload New
              </Link>
            </div>

            {myDocs.length === 0 ? (
              <div className="py-8 text-center space-y-2 text-xs text-[var(--text-muted)]">
                <p>You haven&apos;t uploaded any notes yet.</p>
                <Link
                  href="/upload"
                  className="inline-block px-3.5 py-2 rounded-xl bg-violet-600 text-white font-bold"
                >
                  Go to Upload Center
                </Link>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[480px] overflow-y-auto pr-1">
                {myDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="p-3 rounded-xl bg-[var(--input-bg)]/50 border border-[var(--border-card)] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                          {doc.title}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {doc.subjectName} · {doc.fileSize}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyDocId === doc.id}
                      onClick={() => void handleToggleShareMyDoc(doc)}
                      className={cn(
                        'w-full py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all',
                        doc.isShared
                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 hover:bg-rose-500/15 hover:text-rose-400'
                          : 'bg-violet-600 hover:bg-violet-500 text-white'
                      )}
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      {busyDocId === doc.id
                        ? 'Updating...'
                        : doc.isShared
                        ? 'Shared with Class (Click to Unshare)'
                        : 'Share with Class & Friends'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <ProfileEditModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        user={currentUserProfileForModal}
        onSave={() => void loadAllCohortData(true)}
      />
    </div>
  );
}
