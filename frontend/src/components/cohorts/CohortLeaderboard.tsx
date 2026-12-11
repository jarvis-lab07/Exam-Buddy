'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  Trophy,
  Flame,
  Target,
  Users,
  Sparkles,
  BookOpen,
  Download,
  Radio,
  ArrowUpRight,
  Check,
  Swords,
} from 'lucide-react';
import {
  fetchBattleLeaderboard,
  BattleChampionEntry,
} from '@/lib/battle-service';
import {
  fetchMyCohortProfile,
  fetchDepartmentLeaderboard,
  fetchFriendsLeaderboard,
  fetchFriendConnections,
  fetchLiveStudyingStudents,
  fetchCohortKnowledgePool,
  syncSharedNoteToMyLibrary,
  isSupabaseConfigured,
  CohortStudentLeaderboard,
  SharedCohortResource,
  RegisteredStudentProfile,
} from '@/lib/cohort-service';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';

export function CohortLeaderboard() {
  const { user } = useAuth();
  const [boardTab, setBoardTab] = useState<'class' | 'friends' | 'battles'>('class');
  const [myProfile, setMyProfile] = useState<RegisteredStudentProfile | null>(null);
  const [classBoard, setClassBoard] = useState<CohortStudentLeaderboard[]>([]);
  const [friendsBoard, setFriendsBoard] = useState<CohortStudentLeaderboard[]>([]);
  const [battleBoard, setBattleBoard] = useState<BattleChampionEntry[]>([]);
  const [liveStudiers, setLiveStudiers] = useState<RegisteredStudentProfile[]>([]);
  const [resources, setResources] = useState<SharedCohortResource[]>([]);
  const [syncedIds, setSyncedIds] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const isRealUser = Boolean(
    isSupabaseConfigured() &&
      user &&
      user.id !== 'demo-user-id' &&
      user.app_metadata?.provider !== 'demo'
  );

  const loadCohortData = useCallback(async () => {
    if (!isRealUser) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [profile, connData] = await Promise.all([
        fetchMyCohortProfile(),
        fetchFriendConnections(),
      ]);
      setMyProfile(profile);
      const friendIds = connData.friends.map((f) => f.student.id);

      const [lbData, fData, liveData, poolData, battlesData] = await Promise.all([
        profile?.cohortKey
          ? fetchDepartmentLeaderboard(
              profile.college,
              profile.branch,
              profile.division,
              profile.year,
              friendIds
            )
          : profile?.college
          ? fetchDepartmentLeaderboard(profile.college, profile.branch, '', '', friendIds)
          : Promise.resolve([]),
        fetchFriendsLeaderboard(),
        fetchLiveStudyingStudents(profile?.cohortKey, friendIds),
        fetchCohortKnowledgePool(profile?.cohortKey, friendIds),
        fetchBattleLeaderboard(),
      ]);

      setClassBoard(lbData);
      setFriendsBoard(fData);
      setLiveStudiers(liveData);
      setResources(poolData);
      setBattleBoard(battlesData);
    } finally {
      setLoading(false);
    }
  }, [isRealUser]);

  useEffect(() => {
    void loadCohortData();
    const onRefresh = () => void loadCohortData();
    window.addEventListener('exambuddy-profile-updated', onRefresh);
    window.addEventListener('exam_buddy_documents_updated', onRefresh);
    window.addEventListener('exambuddy-battle-stats-updated', onRefresh);
    return () => {
      window.removeEventListener('exambuddy-profile-updated', onRefresh);
      window.removeEventListener('exam_buddy_documents_updated', onRefresh);
      window.removeEventListener('exambuddy-battle-stats-updated', onRefresh);
    };
  }, [loadCohortData]);

  if (!isRealUser || loading) {
    return null;
  }

  const activeList = boardTab === 'class' ? classBoard : friendsBoard;
  const cohortLabel =
    [myProfile?.college, myProfile?.branch, myProfile?.division, myProfile?.year]
      .filter(Boolean)
      .join(' · ') || 'Registered Student Cohort';

  const handleSync = async (res: SharedCohortResource) => {
    setBusyId(res.id);
    const out = await syncSharedNoteToMyLibrary(res);
    if (out.success) {
      setSyncedIds((prev) => new Set(prev).add(res.id));
    }
    setBusyId(null);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="card p-6 border-t-2 border-emerald-500/40">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold">
                <Users className="w-3.5 h-3.5" />
                <span>{cohortLabel}</span>
              </span>
              {liveStudiers.length > 0 && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
                  <Radio className="w-3.5 h-3.5 animate-pulse" />
                  {liveStudiers.length} Studying Live Now
                </span>
              )}
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-theme-primary">
              Class Cohort, Friends & Shared Notes Pool
            </h2>
            <p className="text-theme-secondary text-sm">
              Real registered students in your College, Branch & Division — live study presence, leaderboards & shared notes.
            </p>
          </div>

          <Link
            href="/cohort"
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 self-start sm:self-auto"
          >
            <span>Open Cohort & Friends Hub</span>
            <ArrowUpRight className="w-4 h-4" />
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Leaderboard Column */}
        <div className="lg:col-span-2 card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-card)]">
            <h3 className="text-base font-bold text-theme-primary flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-400" />
              Live Study Leaderboard
            </h3>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-theme-input border border-[var(--border-card)]">
              <button
                type="button"
                onClick={() => setBoardTab('class')}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-xs font-bold',
                  boardTab === 'class' ? 'bg-emerald-600 text-white' : 'text-theme-muted'
                )}
              >
                My Class ({classBoard.length})
              </button>
              <button
                type="button"
                onClick={() => setBoardTab('friends')}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-xs font-bold',
                  boardTab === 'friends' ? 'bg-violet-600 text-white' : 'text-theme-muted'
                )}
              >
                Friends ({friendsBoard.length})
              </button>
              <button
                type="button"
                onClick={() => setBoardTab('battles')}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1',
                  boardTab === 'battles' ? 'bg-rose-600 text-white' : 'text-theme-muted'
                )}
              >
                <Swords className="w-3 h-3" />
                Battles ({battleBoard.length})
              </button>
            </div>
          </div>

          {boardTab === 'battles' ? (
            battleBoard.length === 0 ? (
              <div className="py-8 text-center text-xs text-theme-muted space-y-2">
                <p>No live 1v1 Peer Quiz Battles completed yet.</p>
                <Link href="/flashcards" className="text-rose-400 font-bold hover:underline inline-block">
                  Launch a Peer Quiz Battle →
                </Link>
              </div>
            ) : (
              <div className="space-y-2.5">
                {battleBoard.slice(0, 6).map((champ) => (
                  <div
                    key={champ.id}
                    className={cn(
                      'flex items-center justify-between p-3.5 rounded-xl border transition-all',
                      champ.isCurrentUser
                        ? 'bg-violet-500/10 border-violet-500/35'
                        : champ.rank === 1
                        ? 'bg-amber-500/10 border-amber-500/30'
                        : 'bg-theme-input/50 border-[var(--border-card)]'
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={cn(
                          'w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0',
                          champ.rank === 1
                            ? 'bg-amber-500 text-black'
                            : champ.rank === 2
                            ? 'bg-slate-300 text-black'
                            : champ.rank === 3
                            ? 'bg-amber-700 text-white'
                            : 'bg-theme-input text-theme-secondary'
                        )}
                      >
                        {champ.rank}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-theme-primary truncate">{champ.name}</span>
                          <span className="text-xs text-theme-muted font-mono">{champ.handle}</span>
                          {champ.winStreak >= 2 && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 font-bold flex items-center gap-1">
                              <Flame className="w-3 h-3" />
                              {champ.winStreak}W streak
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-theme-secondary mt-0.5">
                          {champ.wins}W · {champ.losses}L · {champ.ties}T
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-sm font-bold text-amber-400 font-mono">{champ.points} pts</span>
                      <p className="text-[10px] text-theme-muted">battle score</p>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : activeList.length === 0 ? (
            <div className="py-8 text-center text-xs text-theme-muted space-y-2">
              <p>
                {boardTab === 'friends'
                  ? 'No friends connected yet.'
                  : 'Complete your College, Branch, Division & Year in your Profile to match with classmates.'}
              </p>
              <Link href="/cohort" className="text-emerald-400 font-bold hover:underline inline-block">
                Find Classmates & Friends →
              </Link>
            </div>
          ) : (
            <div className="space-y-2.5">
              {activeList.slice(0, 6).map((student) => {
                const isTop1 = student.rank === 1;
                const isTop2 = student.rank === 2;
                const isTop3 = student.rank === 3;

                return (
                  <div
                    key={student.id}
                    className={`flex items-center justify-between p-3.5 rounded-xl border transition-all ${
                      student.isCurrentUser
                        ? 'bg-violet-500/10 border-violet-500/35'
                        : isTop1
                        ? 'bg-amber-500/10 border-amber-500/30'
                        : isTop2
                        ? 'bg-slate-400/10 border-slate-400/20'
                        : isTop3
                        ? 'bg-amber-700/10 border-amber-700/20'
                        : 'bg-theme-input/50 border-[var(--border-card)]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                          isTop1
                            ? 'bg-amber-500 text-black'
                            : isTop2
                            ? 'bg-slate-300 text-black'
                            : isTop3
                            ? 'bg-amber-700 text-white'
                            : 'bg-theme-input text-theme-secondary'
                        }`}
                      >
                        {student.rank}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-theme-primary truncate">
                            {student.name}
                          </span>
                          <span className="text-xs text-theme-muted font-mono">{student.handle}</span>
                          {student.isStudyingNow && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold">
                              LIVE
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-theme-secondary mt-0.5">
                          <span className="flex items-center gap-1">
                            <Flame className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                            {student.streakDays}d streak
                          </span>
                          <span className="flex items-center gap-1">
                            <Target className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                            {student.quizAccuracy}% accuracy
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-sm font-bold text-theme-primary">
                        {student.weeklyFocusMinutes} mins
                      </span>
                      <p className="text-[10px] text-theme-muted">focus</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Shared Notes Pool Column */}
        <div className="card p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
            <h3 className="text-base font-bold text-theme-primary flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-emerald-400" />
              Shared Notes Pool
            </h3>
            <span className="text-xs text-emerald-400 font-medium">{resources.length} shared</span>
          </div>

          {resources.length === 0 ? (
            <div className="py-8 text-center text-xs text-theme-muted space-y-2">
              <p>No shared notes in your class cohort yet.</p>
              <Link href="/upload" className="text-emerald-400 font-bold hover:underline inline-block">
                Upload & Share Notes →
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {resources.slice(0, 4).map((res) => {
                const isSynced = syncedIds.has(res.id);
                return (
                  <div
                    key={res.id}
                    className="p-3.5 rounded-xl border border-[var(--border-card)] bg-theme-input/40 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-xs font-semibold text-theme-primary line-clamp-2">
                        {res.title}
                      </h4>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-emerald-500/10 text-emerald-400 shrink-0">
                        {res.subjectCode}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-theme-muted">
                      <span>by {res.uploadedBy}</span>
                      <span className="flex items-center gap-1">
                        <Download className="w-3 h-3 text-theme-secondary" />
                        {res.downloadCount}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={busyId === res.id || isSynced}
                      onClick={() => void handleSync(res)}
                      className={cn(
                        'w-full py-1.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1',
                        isSynced
                          ? 'bg-emerald-500/20 text-emerald-400'
                          : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                      )}
                    >
                      {isSynced ? <Check className="w-3 h-3" /> : <Sparkles className="w-3 h-3" />}
                      {busyId === res.id ? 'Syncing...' : isSynced ? 'Synced to AI' : 'Sync to AI'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
