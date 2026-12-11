"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  Trophy,
  Zap,
  Clock,
  Target,
  AlertTriangle,
  Play,
  BookOpen,
  CheckCircle2,
  AlertCircle,
  TrendingUp,
} from "lucide-react";
import {
  CompetitiveExamSimulatorModal,
  type StoredExamHistoryEntry,
} from "@/components/exam/CompetitiveExamSimulatorModal";
import { getUserSubjects } from "@/lib/subject-service";
import { readScopedJson } from "@/lib/user-storage";
import { fetchQuizzesFromCloud, fetchMistakesFromCloud, type MistakeLogRecord } from "@/lib/db-service";
import { useAuth } from "@/contexts/AuthContext";
import type { Subject } from "@/types";
import { cn } from "@/lib/utils";

interface ExamPreset {
  id: string;
  title: string;
  subtitle: string;
  durationMinutes: number;
  questionCount: number;
  positiveMarks: number;
  negativePenalty: number;
  markingRule: string;
  badge: string;
  accentColor: string;
}

const EXAM_PRESETS: ExamPreset[] = [
  {
    id: "gate-demo",
    title: "GATE CS / Competitive Simulation",
    subtitle: "Fast-paced competitive test with +4 / -1 negative marking and per-question speed tracking.",
    durationMinutes: 5,
    questionCount: 5,
    positiveMarks: 4,
    negativePenalty: 1,
    markingRule: "+4 for Correct · -1 Negative Marking",
    badge: "Competitive",
    accentColor: "#EF4444",
  },
  {
    id: "sem-final",
    title: "University Semester Comprehensive Mock",
    subtitle: "Rigorous full-syllabus exam simulation across core concepts, derivations, and applications.",
    durationMinutes: 45,
    questionCount: 20,
    positiveMarks: 2,
    negativePenalty: 0,
    markingRule: "+2 for Correct · No Negative Marking",
    badge: "Comprehensive",
    accentColor: "#8B5CF6",
  },
  {
    id: "speed-blitz",
    title: "High-Yield Speed Recall Blitz",
    subtitle: "Rapid-fire 10-question blitz designed to challenge answer recall speed and expose conceptual traps.",
    durationMinutes: 10,
    questionCount: 10,
    positiveMarks: 1,
    negativePenalty: 0.25,
    markingRule: "+1 for Correct · -0.25 Penalty",
    badge: "Speed Challenge",
    accentColor: "#F59E0B",
  },
];

export default function ExamSimulatorPage() {
  const { user } = useAuth();
  const [selectedPreset, setSelectedPreset] = useState<ExamPreset>(EXAM_PRESETS[0]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [selectedSubjectName, setSelectedSubjectName] = useState<string>("All Subjects");
  const [isSimulatorOpen, setIsSimulatorOpen] = useState(false);

  const [testsCompleted, setTestsCompleted] = useState(0);
  const [overallAccuracy, setOverallAccuracy] = useState(0);
  const [avgSpeedSec, setAvgSpeedSec] = useState(0);
  const [speedRating, setSpeedRating] = useState("Not Tested");
  const [recentMistakes, setRecentMistakes] = useState<MistakeLogRecord[]>([]);

  const loadAnalytics = useCallback(async () => {
    setSubjects(getUserSubjects());

    const localHistory = readScopedJson<StoredExamHistoryEntry[]>("exam_buddy_exam_history", []);
    const cloudQuizzes = await fetchQuizzesFromCloud();

    if (localHistory.length > 0) {
      const totalPct = localHistory.reduce((acc, h) => acc + h.percentage, 0);
      const totalSpeed = localHistory.reduce((acc, h) => acc + h.avgSecondsPerQuestion, 0);
      setTestsCompleted(Math.max(localHistory.length, cloudQuizzes?.length || 0));
      setOverallAccuracy(Math.round(totalPct / localHistory.length));
      setAvgSpeedSec(Math.round(totalSpeed / localHistory.length));
      setSpeedRating(localHistory[0].speedRating || "Steady Pace");
    } else if (cloudQuizzes && cloudQuizzes.length > 0) {
      const totalScore = cloudQuizzes.reduce((acc, q) => acc + q.score, 0);
      const totalMax = cloudQuizzes.reduce((acc, q) => acc + Math.max(1, q.totalQuestions), 0);
      setTestsCompleted(cloudQuizzes.length);
      setOverallAccuracy(totalMax > 0 ? Math.round((totalScore / totalMax) * 100) : 0);
      setAvgSpeedSec(0);
      setSpeedRating("Synced");
    } else {
      setTestsCompleted(0);
      setOverallAccuracy(0);
      setAvgSpeedSec(0);
      setSpeedRating("Ready");
    }

    const localMistakes = readScopedJson<MistakeLogRecord[]>("exam_buddy_mistakes_log", []);
    const cloudMistakes = await fetchMistakesFromCloud();
    const mergedMistakes = cloudMistakes && cloudMistakes.length > 0 ? cloudMistakes : localMistakes;
    setRecentMistakes(Array.isArray(mergedMistakes) ? mergedMistakes.slice(0, 3) : []);
  }, []);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, user]);

  return (
    <div className="space-y-8 max-w-6xl mx-auto pb-16">
      {/* 1. Hero Header Banner */}
      <section className="relative overflow-hidden rounded-2xl card p-6 sm:p-8 border-t-2 border-rose-500/50">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold">
              <Zap className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              <span>Negative Marking Engine &amp; Speed Tracker</span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text-primary)] tracking-tight">
              Competitive Exam Simulator &amp; Practice Arena
            </h1>

            <p className="text-[var(--text-secondary)] text-sm sm:text-base leading-relaxed font-medium">
              Train under realistic exam pressure with AI-generated subject questions, real-time countdown clocks, per-question speed metrics, negative marking, and Mistake Notebook cloud sync.
            </p>

            <div className="pt-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--text-muted)]">
              <span className="flex items-center gap-1.5">
                <Target className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                Active Rule: <strong className="text-rose-700 dark:text-rose-300">{selectedPreset.markingRule}</strong>
              </span>
              <span className="flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                Target: <strong className="text-emerald-700 dark:text-emerald-400">{selectedPreset.questionCount} Qs · {selectedPreset.durationMinutes} mins</strong>
              </span>
            </div>
          </div>

          <div className="shrink-0 flex flex-col gap-3">
            {subjects.length > 0 && (
              <select
                value={selectedSubjectName}
                onChange={(e) => setSelectedSubjectName(e.target.value)}
                className="h-10 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)] text-xs font-semibold text-[var(--text-primary)] focus:outline-none"
              >
                <option value="All Subjects">All Subjects (Mixed)</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.name || s.title}>
                    {s.code}: {s.name || s.title}
                  </option>
                ))}
              </select>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <button
                type="button"
                onClick={() => setIsSimulatorOpen(true)}
                className="px-6 py-3.5 rounded-2xl bg-gradient-to-r from-rose-600 via-rose-500 to-amber-500 hover:from-rose-500 hover:to-amber-400 text-white font-bold text-sm flex items-center justify-center gap-2.5 shadow-lg shadow-rose-600/30 transition-all hover:scale-[1.02] active:scale-[0.98]"
              >
                <Play className="w-4 h-4 fill-white" />
                <span>Launch Live Exam Simulator</span>
              </button>

              <Link
                href="/flashcards?filterDeck=deck-mistakes"
                className="px-4 py-3.5 rounded-2xl bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-bold text-sm flex items-center justify-center gap-2 transition-all"
              >
                <BookOpen className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                <span>Mistake Notebook</span>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Exam Mode Presets */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400" />
            Select Examination Preset
          </h2>
          <span className="text-xs text-[var(--text-muted)]">Click preset to select active mode</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {EXAM_PRESETS.map((preset) => {
            const isSelected = selectedPreset.id === preset.id;
            return (
              <div
                key={preset.id}
                onClick={() => setSelectedPreset(preset)}
                className={cn(
                  "card p-5 rounded-2xl border transition-all cursor-pointer relative overflow-hidden group space-y-3",
                  isSelected
                    ? "border-rose-500/60 shadow-xl shadow-rose-500/10 bg-[var(--bg-elevated)]"
                    : "border-[var(--border-card)] hover:border-[var(--border-hover)]"
                )}
              >
                <div className="flex items-center justify-between">
                  <span
                    className="text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider"
                    style={{
                      backgroundColor: `${preset.accentColor}20`,
                      color: preset.accentColor,
                      border: `1px solid ${preset.accentColor}40`,
                    }}
                  >
                    {preset.badge}
                  </span>
                  {isSelected && (
                    <span className="flex items-center gap-1 text-[11px] font-bold text-rose-400">
                      <CheckCircle2 className="w-3.5 h-3.5 text-rose-400" />
                      Active Preset
                    </span>
                  )}
                </div>

                <div>
                  <h3 className="text-base font-bold text-[var(--text-primary)] group-hover:text-rose-300 transition-colors">
                    {preset.title}
                  </h3>
                  <p className="text-xs text-[var(--text-muted)] mt-1 line-clamp-2 leading-relaxed">
                    {preset.subtitle}
                  </p>
                </div>

                <div className="pt-2 border-t border-[var(--border-card)] flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs text-[var(--text-secondary)] font-mono">
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    {preset.durationMinutes} mins
                  </span>
                  <span>{preset.questionCount} Questions</span>
                </div>

                <div className="text-[11px] text-rose-700 dark:text-rose-400 font-semibold bg-rose-500/10 p-2 rounded-xl border border-rose-500/20 text-center">
                  {preset.markingRule}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Competitive Readiness & Mistake Notebook Insights */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 card p-6 rounded-2xl border-[var(--border-card)] space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
            <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              Exam Performance &amp; Speed Analytics
            </h3>
            <span className="text-xs text-emerald-400 font-semibold bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/25">
              {testsCompleted > 0 ? "Your Live Stats" : "No Tests Yet"}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="p-3.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)]">
              <span className="text-2xl font-black text-rose-400 font-mono">{testsCompleted}</span>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Tests Completed</p>
            </div>
            <div className="p-3.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)]">
              <span className="text-2xl font-black text-emerald-400 font-mono">{overallAccuracy}%</span>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Overall Accuracy</p>
            </div>
            <div className="p-3.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)]">
              <span className="text-2xl font-black text-indigo-400 font-mono">{avgSpeedSec}s</span>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Avg Speed / Q</p>
            </div>
            <div className="p-3.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)]">
              <span className="text-lg font-black text-amber-400 font-mono">{speedRating}</span>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Speed Rating</p>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-3 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-amber-300">Evaluator Exam Tip:</span> In competitive multiple choice exams, guessing randomly incurs a negative marking penalty per error. Skipping unknown questions preserves raw points and maintains your overall percentile!
            </div>
          </div>
        </div>

        <div className="card p-6 rounded-2xl border-[var(--border-card)] space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
            <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400" />
              The Mistake Notebook
            </h3>
            <span className="text-[10px] font-bold text-rose-300 bg-rose-500/15 px-2 py-0.5 rounded-full border border-rose-500/30">
              {recentMistakes.length} Logged
            </span>
          </div>

          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Incorrect responses from quizzes and simulated exams are automatically logged here and converted into spaced repetition flashcards.
          </p>

          <div className="space-y-2 text-xs">
            {recentMistakes.length === 0 ? (
              <div className="p-3 rounded-xl bg-white/[0.02] border border-[var(--border-card)] text-[var(--text-muted)] text-center">
                No mistakes logged yet. Complete a simulation to track weak spots.
              </div>
            ) : (
              recentMistakes.map((m) => (
                <div
                  key={m.id}
                  className="p-2.5 rounded-xl bg-white/[0.02] border border-[var(--border-card)] flex items-center justify-between gap-2"
                >
                  <span className="text-[var(--text-secondary)] truncate">{m.topicName || m.question}</span>
                  <span className="font-bold text-rose-400 font-mono shrink-0">{m.subjectCode}</span>
                </div>
              ))
            )}
          </div>

          <Link
            href="/flashcards?filterDeck=deck-mistakes"
            className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center justify-center gap-2 transition-colors shadow-sm"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Open Mistake Notebook Deck</span>
          </Link>
        </div>
      </section>

      {/* 4. Active Competitive Exam Modal */}
      <CompetitiveExamSimulatorModal
        isOpen={isSimulatorOpen}
        onClose={() => setIsSimulatorOpen(false)}
        preset={{
          id: selectedPreset.id,
          title: selectedPreset.title,
          durationMinutes: selectedPreset.durationMinutes,
          questionCount: selectedPreset.questionCount,
          positiveMarks: selectedPreset.positiveMarks,
          negativePenalty: selectedPreset.negativePenalty,
          subjectName: selectedSubjectName === "All Subjects" ? selectedPreset.title : selectedSubjectName,
        }}
        onExamCompleted={() => void loadAnalytics()}
      />
    </div>
  );
}
