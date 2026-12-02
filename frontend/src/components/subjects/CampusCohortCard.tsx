'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { Users, Flame, Download, Sparkles, Trophy, Radio, ArrowUpRight, Check } from 'lucide-react';
import {
  fetchMyCohortProfile,
  fetchDepartmentLeaderboard,
  fetchFriendConnections,
  fetchCohortKnowledgePool,
  syncSharedNoteToMyLibrary,
  isSupabaseConfigured,
  CohortStudentLeaderboard,
  SharedCohortResource,
} from '@/lib/cohort-service';
import { useAuth } from '@/contexts/AuthContext';

export function CampusCohortCard() {
  const { user } = useAuth();
  const [leaderboard, setLeaderboard] = useState<CohortStudentLeaderboard[]>([]);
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

    try {
      const [profile, connData] = await Promise.all([
        fetchMyCohortProfile(),
        fetchFriendConnections(),
      ]);
      const friendIds = connData.friends.map((f) => f.student.id);

      const [boardData, poolData] = await Promise.all([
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
        fetchCohortKnowledgePool(profile?.cohortKey, friendIds),
      ]);

      setLeaderboard(boardData);
      setResources(poolData);
    } finally {
      setLoading(false);
    }
  }, [isRealUser]);

  useEffect(() => {
    void loadCohortData();
    const onRefresh = () => void loadCohortData();
    window.addEventListener('exambuddy-profile-updated', onRefresh);
    window.addEventListener('exam_buddy_documents_updated', onRefresh);
    return () => {
      window.removeEventListener('exambuddy-profile-updated', onRefresh);
      window.removeEventListener('exam_buddy_documents_updated', onRefresh);
    };
  }, [loadCohortData]);

  if (!isRealUser || loading || (leaderboard.length === 0 && resources.length === 0)) {
    return null;
  }

  const handleSyncToAi = async (res: SharedCohortResource) => {
    setBusyId(res.id);
    const out = await syncSharedNoteToMyLibrary(res);
    if (out.success) {
      setSyncedIds((prev) => new Set(prev).add(res.id));
    }
    setBusyId(null);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 my-6">
      {/* Campus Cohort Knowledge Pool (2 cols) */}
      <div className="lg:col-span-2 card p-6 rounded-2xl border-[var(--border-card)] space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-indigo-500/15 text-indigo-400 rounded-xl border border-indigo-500/25">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                Class Cohort Shared Notes Pool
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-semibold border border-emerald-500/30">
                  Registered Classmates
                </span>
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Shared lecture notes &amp; PYQs from your College, Branch &amp; Division
              </p>
            </div>
          </div>
          <Link
            href="/cohort"
            className="text-xs font-bold text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
          >
            <span>Hub</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* Shared Resource Cards */}
        <div className="space-y-2.5">
          {resources.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-4 text-center">
              No shared notes in your class cohort yet. Share notes from Upload Center!
            </p>
          ) : (
            resources.slice(0, 4).map((res) => {
              const isSynced = syncedIds.has(res.id);
              return (
                <div
                  key={res.id}
                  className="p-3.5 rounded-xl bg-[var(--input-bg)]/50 hover:bg-[var(--bg-elevated)] border border-[var(--border-card)] hover:border-indigo-500/30 flex items-center justify-between gap-3 transition-all"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-500/20 text-indigo-300 shrink-0">
                        {res.subjectCode}
                      </span>
                      <h4 className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {res.title}
                      </h4>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] truncate">
                      Shared by <span className="text-indigo-400 font-medium">{res.uploadedBy}</span> •{' '}
                      {res.uploadTime} • {res.vectorCount} chunks
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-[var(--text-muted)] flex items-center gap-1 font-mono">
                      <Download className="w-3 h-3 text-[var(--text-muted)]" /> {res.downloadCount}
                    </span>
                    <button
                      type="button"
                      disabled={busyId === res.id || isSynced}
                      onClick={() => void handleSyncToAi(res)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors shadow-sm ${
                        isSynced
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                          : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                      }`}
                    >
                      {isSynced ? (
                        <>
                          <Check className="w-3 h-3" /> Synced
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3 h-3 text-indigo-200" />{' '}
                          {busyId === res.id ? 'Syncing...' : 'Sync to AI'}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Class Study Leaderboard (1 col) */}
      <div className="card p-6 rounded-2xl border-[var(--border-card)] space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-bold text-[var(--text-primary)]">Class Leaderboard</h3>
          </div>
          <Link
            href="/cohort"
            className="text-[10px] text-emerald-400 font-medium bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20 flex items-center gap-1"
          >
            <Radio className="w-2.5 h-2.5 animate-pulse" />
            Live &amp; Friends
          </Link>
        </div>

        <div className="space-y-2">
          {leaderboard.slice(0, 5).map((student) => (
            <div
              key={student.id}
              className={`p-3 rounded-xl border flex items-center justify-between ${
                student.isCurrentUser
                  ? 'bg-violet-500/10 border-violet-500/30'
                  : 'bg-[var(--input-bg)]/40 border-[var(--border-card)]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-6 h-6 rounded-full bg-indigo-500/20 text-indigo-300 text-[11px] font-bold flex items-center justify-center shrink-0">
                  {student.rank}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--text-primary)] truncate flex items-center gap-1.5">
                    <span>{student.name}</span>
                    {student.isStudyingNow && (
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    )}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] font-mono truncate">
                    {student.handle}
                  </div>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-xs font-bold text-amber-400 flex items-center gap-1 justify-end">
                  <Flame className="w-3 h-3" />
                  {student.streakDays}d
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {student.weeklyFocusMinutes}m
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
