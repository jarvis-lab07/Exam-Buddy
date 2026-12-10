'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  X,
  Clock,
  CheckCircle,
  Trophy,
  Zap,
  ArrowRight,
  RefreshCw,
  AlertCircle,
  BookOpen,
  Loader2,
} from 'lucide-react';
import { calculateExamScore, ExamSimulationSettings, ExamResultSummary } from '@/lib/exam-simulator';
import { getActiveProvider, getStoredApiKeys, getSelectedModel, getOllamaEndpoint, getOllamaModel } from '@/lib/ai-service';
import { logAIResponse } from '@/lib/ai-gateway/logger';
import { readScopedJson, writeScopedJson } from '@/lib/user-storage';
import { recordQuizResultToCloud, upsertMistakesToCloud, upsertFlashcardsToCloud } from '@/lib/db-service';
import type { Flashcard } from '@/types';

export interface ExamSimulatorPresetConfig {
  id: string;
  title: string;
  durationMinutes: number;
  questionCount: number;
  positiveMarks: number;
  negativePenalty: number;
  subjectName?: string;
}

interface ExamQuestionItem {
  question: string;
  options: string[];
  correctOption: number;
  explanation: string;
  topicTag?: string;
}

export interface StoredExamHistoryEntry {
  id: string;
  title: string;
  finalScore: number;
  maxScore: number;
  percentage: number;
  avgSecondsPerQuestion: number;
  speedRating: string;
  completedAt: string;
}

interface CompetitiveExamSimulatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  examTitle?: string;
  preset?: ExamSimulatorPresetConfig;
  onExamCompleted?: () => void;
}

export function CompetitiveExamSimulatorModal({
  isOpen,
  onClose,
  examTitle = 'GATE / University Computer Science Mock Exam',
  preset,
  onExamCompleted,
}: CompetitiveExamSimulatorModalProps) {
  const effectiveTitle = preset?.title || examTitle;
  const effectiveDurationMins = preset?.durationMinutes ?? 3;
  const effectiveQuestionCount = preset?.questionCount ?? 5;
  const positiveMarks = preset?.positiveMarks ?? 4;
  const negativePenalty = preset?.negativePenalty ?? 1;
  const subjectLabel = preset?.subjectName || effectiveTitle;

  const [questions, setQuestions] = useState<ExamQuestionItem[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [currentQuestion, setCurrentQuestion] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<number[]>([]);
  const [secondsSpentPerQuestion, setSecondsSpentPerQuestion] = useState<number[]>([]);
  const [timeRemaining, setTimeRemaining] = useState(effectiveDurationMins * 60);
  const [isFinished, setIsFinished] = useState(false);
  const [result, setResult] = useState<ExamResultSummary | null>(null);
  const finishedRef = useRef(false);

  const loadQuestions = useCallback(async () => {
    setLoadingQuestions(true);
    setIsFinished(false);
    finishedRef.current = false;
    setResult(null);
    setCurrentQuestion(0);
    setTimeRemaining(effectiveDurationMins * 60);

    const startedAt = Date.now();
    try {
      const provider = getActiveProvider();
      const apiKeys = getStoredApiKeys(provider);
      const selectedModel = getSelectedModel(provider);
      const res = await fetch('/api/generate-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectName: subjectLabel,
          topic: effectiveTitle,
          count: effectiveQuestionCount,
          provider,
          apiKeys,
          model: selectedModel,
          ollamaEndpoint: getOllamaEndpoint(),
          ollamaModel: getOllamaModel(),
        }),
      });
      const data = await res.json();
      logAIResponse(
        {
          requestId: `exam-${Date.now()}`,
          provider: (data.provider || (provider === 'anthropic' ? 'gemini' : provider)) as 'gemini' | 'groq' | 'openai' | 'ollama',
          model: data.model || selectedModel,
          text: JSON.stringify(data.questions || []),
          status: res.ok ? 'success' : 'error',
          latencyMs: Date.now() - startedAt,
          retryCount: 0,
          fallbackUsed: data.generatedBy === 'fallback',
          timestamp: new Date().toISOString(),
        },
        'quiz'
      );
      const rawQs: Array<{
        question: string;
        options: string[];
        correctIndex: number;
        explanation: string;
        topicTag?: string;
      }> = Array.isArray(data.questions) ? data.questions : [];

      const mapped: ExamQuestionItem[] = rawQs.map((q) => ({
        question: q.question,
        options: q.options,
        correctOption: q.correctIndex,
        explanation: q.explanation,
        topicTag: q.topicTag,
      }));

      setQuestions(mapped);
      setSelectedAnswers(new Array(mapped.length).fill(-1));
      setSecondsSpentPerQuestion(new Array(mapped.length).fill(0));
    } catch (err) {
      console.error('[ExamSimulator] Failed to fetch questions:', err);
      setQuestions([]);
    } finally {
      setLoadingQuestions(false);
    }
  }, [effectiveDurationMins, effectiveQuestionCount, effectiveTitle, subjectLabel]);

  useEffect(() => {
    if (isOpen) {
      void loadQuestions();
    }
  }, [isOpen, loadQuestions]);

  const handleFinishExam = useCallback(() => {
    if (finishedRef.current || questions.length === 0) return;
    finishedRef.current = true;

    const settings: ExamSimulationSettings = {
      totalQuestions: questions.length,
      durationMinutes: effectiveDurationMins,
      positiveMarksPerQuestion: positiveMarks,
      negativeMarkingPenalty: negativePenalty,
      allowReviewLater: true,
    };

    const answerData = questions.map((q, idx) => ({
      selectedOption: selectedAnswers[idx] ?? -1,
      correctOption: q.correctOption,
      secondsSpent: secondsSpentPerQuestion[idx] || 1,
    }));

    const examScore = calculateExamScore(answerData, settings);
    setResult(examScore);
    setIsFinished(true);

    // Save exam history locally and in Supabase
    const historyEntry: StoredExamHistoryEntry = {
      id: `exam-${Date.now()}`,
      title: effectiveTitle,
      finalScore: examScore.finalScore,
      maxScore: examScore.maxScore,
      percentage: examScore.percentage,
      avgSecondsPerQuestion: examScore.avgSecondsPerQuestion,
      speedRating: examScore.speedRating,
      completedAt: new Date().toISOString(),
    };
    const prevHistory = readScopedJson<StoredExamHistoryEntry[]>('exam_buddy_exam_history', []);
    writeScopedJson('exam_buddy_exam_history', [historyEntry, ...prevHistory].slice(0, 50));

    void recordQuizResultToCloud({
      title: effectiveTitle,
      score: examScore.correctCount,
      totalQuestions: questions.length,
    });

    // Auto-save incorrect answers to Mistake Notebook (localStorage + Supabase)
    try {
      const mistakesToAdd: Flashcard[] = [];
      const rawMistakesLog: Array<{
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

      selectedAnswers.forEach((ans, idx) => {
        const q = questions[idx];
        if (ans !== -1 && ans !== q.correctOption) {
          mistakesToAdd.push({
            id: `mistake-${Date.now()}-${idx}`,
            subjectId: 'all-viva',
            subjectName: subjectLabel,
            subjectCode: 'EXAM-MISTAKE',
            subjectColor: '#EF4444',
            unitTitle: q.topicTag || 'Exam Simulation',
            question: `[Exam Error] ${q.question}`,
            answer: `**Your Answer:** ${q.options[ans]} (Incorrect)\n\n**Correct Answer:** ${q.options[q.correctOption]}\n\n**Trap Explanation:** ${q.explanation}`,
            deckType: 'mistake-notebook',
            difficulty: 'medium',
            masteryStatus: 'learning',
            reviewIntervalDays: 1,
          });

          rawMistakesLog.push({
            id: `mistake-log-${Date.now()}-${idx}`,
            subjectCode: subjectLabel.slice(0, 12).toUpperCase(),
            topicName: q.topicTag || 'Simulation Review',
            question: q.question,
            userWrongAnswer: q.options[ans],
            correctAnswer: q.options[q.correctOption],
            explanation: q.explanation,
            loggedAt: 'Just now',
            reviewed: false,
          });
        }
      });

      if (mistakesToAdd.length > 0) {
        const existingFlashcards = readScopedJson<Flashcard[]>('exam_buddy_flashcards', []);
        writeScopedJson('exam_buddy_flashcards', [...mistakesToAdd, ...existingFlashcards]);
        window.dispatchEvent(new Event('exam_buddy_flashcards_updated'));
        void upsertFlashcardsToCloud(mistakesToAdd);

        const existingLogs = readScopedJson<typeof rawMistakesLog>('exam_buddy_mistakes_log', []);
        writeScopedJson('exam_buddy_mistakes_log', [...rawMistakesLog, ...existingLogs]);
        void upsertMistakesToCloud(rawMistakesLog);
      }
    } catch (e) {
      console.error('Error auto-saving mistakes:', e);
    }

    onExamCompleted?.();
  }, [
    questions,
    effectiveDurationMins,
    positiveMarks,
    negativePenalty,
    selectedAnswers,
    secondsSpentPerQuestion,
    effectiveTitle,
    subjectLabel,
    onExamCompleted,
  ]);

  useEffect(() => {
    if (!isOpen || isFinished || loadingQuestions || questions.length === 0) return;
    const interval = setInterval(() => {
      setTimeRemaining((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          handleFinishExam();
          return 0;
        }
        return prev - 1;
      });

      setSecondsSpentPerQuestion((prev) => {
        const next = [...prev];
        next[currentQuestion] = (next[currentQuestion] || 0) + 1;
        return next;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [isOpen, isFinished, loadingQuestions, questions.length, currentQuestion, handleFinishExam]);

  if (!isOpen) return null;

  const handleOptionSelect = (optionIdx: number) => {
    const next = [...selectedAnswers];
    next[currentQuestion] = optionIdx;
    setSelectedAnswers(next);
  };

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const activeQ = questions[currentQuestion];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 overflow-y-auto">
      <div className="card w-full max-w-3xl border border-[var(--border-card)] shadow-2xl overflow-hidden rounded-2xl">
        {/* Header */}
        <div className="p-5 border-b border-[var(--border-card)] flex items-center justify-between bg-theme-surface">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-rose-500/15 text-rose-400 rounded-xl border border-rose-500/25">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-theme-primary flex items-center gap-2 flex-wrap">
                Competitive Exam Simulation Mode
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-700 dark:text-rose-300 font-semibold border border-rose-500/30">
                  +{positiveMarks} / {negativePenalty > 0 ? `-${negativePenalty} Penalty` : 'No Negative Marking'}
                </span>
              </h3>
              <p className="text-xs text-theme-muted">{effectiveTitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {!isFinished && !loadingQuestions && (
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-theme-input border border-[var(--border-card)] font-mono text-sm font-bold text-amber-400">
                <Clock className="w-4 h-4 text-amber-400" />
                <span>{formatTimer(timeRemaining)}</span>
              </div>
            )}
            <button onClick={onClose} className="p-1.5 rounded-lg text-theme-muted hover:text-theme-primary">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        {loadingQuestions ? (
          <div className="p-12 text-center space-y-3">
            <Loader2 className="w-8 h-8 animate-spin text-rose-400 mx-auto" />
            <p className="text-sm font-semibold text-theme-primary">
              Generating {effectiveQuestionCount} exam questions for {subjectLabel}...
            </p>
            <p className="text-xs text-theme-muted">Calibrating timer ({effectiveDurationMins} mins) and marking engine</p>
          </div>
        ) : !isFinished && activeQ ? (
          <div className="p-6 space-y-6">
            <div className="flex items-center justify-between text-xs text-theme-secondary">
              <span className="font-semibold text-theme-primary">
                Question {currentQuestion + 1} of {questions.length}
              </span>
              <span className="font-mono text-theme-muted">
                Time spent on Q{currentQuestion + 1}: {secondsSpentPerQuestion[currentQuestion] || 0}s
              </span>
            </div>

            <div className="p-4 rounded-xl bg-theme-input/40 border border-[var(--border-card)] space-y-3">
              <h4 className="text-sm font-bold text-theme-primary leading-relaxed">{activeQ.question}</h4>

              <div className="space-y-2 pt-2">
                {activeQ.options.map((opt, idx) => {
                  const isSelected = selectedAnswers[currentQuestion] === idx;
                  return (
                    <button
                      key={idx}
                      onClick={() => handleOptionSelect(idx)}
                      className={`w-full p-3.5 rounded-xl text-left text-xs font-medium border transition-all flex items-center justify-between ${
                        isSelected
                          ? 'bg-indigo-600/20 border-indigo-500 text-indigo-800 dark:text-indigo-200'
                          : 'bg-theme-card border-[var(--border-card)] text-theme-secondary hover:text-theme-primary hover:border-theme-hover'
                      }`}
                    >
                      <span>{opt}</span>
                      {isSelected && <CheckCircle className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                disabled={currentQuestion === 0}
                onClick={() => setCurrentQuestion((prev) => prev - 1)}
                className="px-4 py-2 rounded-xl bg-theme-input disabled:opacity-40 text-xs font-semibold text-theme-secondary"
              >
                Previous
              </button>

              {currentQuestion < questions.length - 1 ? (
                <button
                  onClick={() => setCurrentQuestion((prev) => prev + 1)}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  Next Question <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  onClick={handleFinishExam}
                  className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 shadow"
                >
                  Submit & Score Exam
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="p-6 space-y-6">
            <div className="text-center p-6 rounded-2xl bg-theme-input/40 border border-[var(--border-card)] space-y-2">
              <Trophy className="w-10 h-10 text-amber-400 mx-auto mb-2" />
              <h4 className="text-2xl font-extrabold text-theme-primary">
                Final Score: {result?.finalScore ?? 0} / {result?.maxScore ?? 0}
              </h4>
              <p className="text-xs text-theme-secondary">
                Accuracy Score: <strong className="text-emerald-600 dark:text-emerald-400">{result?.percentage ?? 0}%</strong> · Speed Rating: <strong className="text-indigo-600 dark:text-indigo-400">{result?.speedRating ?? 'Steady Pace'}</strong>
              </p>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                <span className="text-lg font-bold text-emerald-600 dark:text-emerald-400">{result?.correctCount ?? 0}</span>
                <p className="text-[11px] text-theme-muted">Correct (+{positiveMarks} each)</p>
              </div>
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20">
                <span className="text-lg font-bold text-rose-600 dark:text-rose-400">{result?.incorrectCount ?? 0}</span>
                <p className="text-[11px] text-theme-muted">Incorrect (-{negativePenalty} penalty)</p>
              </div>
              <div className="p-3 rounded-xl bg-theme-input border border-[var(--border-card)]">
                <span className="text-lg font-bold text-theme-secondary">{result?.unattemptedCount ?? 0}</span>
                <p className="text-[11px] text-theme-muted">Unattempted</p>
              </div>
              <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/20">
                <span className="text-lg font-bold text-indigo-700 dark:text-indigo-300">{result?.avgSecondsPerQuestion ?? 0}s</span>
                <p className="text-[11px] text-theme-muted">Avg time/question</p>
              </div>
            </div>

            {(result?.incorrectCount || 0) > 0 && (
              <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="p-2 rounded-lg bg-rose-500/20 text-rose-600 dark:text-rose-300 shrink-0">
                    <AlertCircle className="w-4 h-4 text-rose-500 dark:text-rose-400" />
                  </div>
                  <div>
                    <h5 className="font-bold text-rose-700 dark:text-rose-300">
                      {result?.incorrectCount} Question{result?.incorrectCount === 1 ? '' : 's'} Auto-Saved to Mistake Notebook
                    </h5>
                    <p className="text-[11px] text-theme-muted mt-0.5">
                      We auto-generated active recall flashcards with trap explanations for all missed questions.
                    </p>
                  </div>
                </div>
                <Link
                  href="/flashcards?filterDeck=deck-mistakes"
                  onClick={onClose}
                  className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shrink-0 flex items-center gap-1.5 transition-colors shadow-sm"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Review Deck</span>
                </Link>
              </div>
            )}

            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                onClick={() => void loadQuestions()}
                className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-2 shadow transition-all"
              >
                <RefreshCw className="w-4 h-4" /> Try Simulation Again
              </button>
              <button
                onClick={onClose}
                className="px-5 py-2.5 rounded-xl bg-theme-input hover:bg-theme-elevated text-theme-secondary text-xs font-semibold border border-[var(--border-card)] transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
