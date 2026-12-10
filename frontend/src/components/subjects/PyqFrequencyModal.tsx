'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { X, Flame, AlertCircle, TrendingUp, CheckCircle, Loader2, RefreshCw } from 'lucide-react';
import { getPyqAnalysisForSubject, type PyqTopicAnalysis, type MistakeLogEntry } from '@/lib/pyq-analyzer';
import { readScopedJson, writeScopedJson } from '@/lib/user-storage';
import { fetchMistakesFromCloud, toggleMistakeReviewedInCloud } from '@/lib/db-service';
import { getActiveProvider, getStoredApiKeys, getSelectedModel, getOllamaEndpoint, getOllamaModel } from '@/lib/ai-service';
import { logAIResponse } from '@/lib/ai-gateway/logger';
import { retrieveRagContext } from '@/lib/rag-service';
import type { DocumentUploadItem } from '@/types';

interface PyqFrequencyModalProps {
  isOpen: boolean;
  onClose: () => void;
  subjectCode?: string;
  subjectTitle?: string;
}

export function PyqFrequencyModal({
  isOpen,
  onClose,
  subjectCode = 'CS301',
  subjectTitle = 'Advanced Algorithms',
}: PyqFrequencyModalProps) {
  const [activeTab, setActiveTab] = useState<'pyq' | 'mistakes'>('pyq');
  const [mistakes, setMistakes] = useState<MistakeLogEntry[]>([]);
  const [pyqTopics, setPyqTopics] = useState<PyqTopicAnalysis[]>([]);
  const [loadingPyq, setLoadingPyq] = useState(false);

  const loadMistakes = useCallback(async () => {
    const local = readScopedJson<MistakeLogEntry[]>('exam_buddy_mistakes_log', []);
    setMistakes(Array.isArray(local) ? local : []);

    const cloud = await fetchMistakesFromCloud();
    if (cloud && cloud.length > 0) {
      setMistakes(cloud);
      writeScopedJson('exam_buddy_mistakes_log', cloud);
    }
  }, []);

  const analyzePyq = useCallback(async () => {
    setLoadingPyq(true);
    try {
      const docs = readScopedJson<DocumentUploadItem[]>('exam_buddy_documents', []);
      const pyqText = docs
        .filter(
          (d) =>
            d.rawText &&
            (d.subjectCode?.toLowerCase() === subjectCode.toLowerCase() ||
              d.subjectName?.toLowerCase() === subjectTitle.toLowerCase() ||
              d.category === 'Question Bank / PYQ')
        )
        .map((d) => `[${d.title}]:\n${d.rawText?.slice(0, 1500)}`)
        .join('\n\n');

      const ragMatches = await retrieveRagContext(`${subjectCode} ${subjectTitle} PYQ`, 'scope3_subject');
      const ragContext = pyqText || ragMatches.map((m) => m.content).join('\n\n');

      const provider = getActiveProvider();
      const selectedModel = getSelectedModel(provider);
      const startedAt = Date.now();
      const res = await fetch('/api/exam-tools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'pyq',
          subjectCode,
          subjectTitle,
          ragContext,
          provider,
          apiKeys: getStoredApiKeys(provider),
          model: selectedModel,
          ollamaEndpoint: getOllamaEndpoint(),
          ollamaModel: getOllamaModel(),
        }),
      });
      const data = await res.json();
      logAIResponse(
        {
          requestId: `pyq-${Date.now()}`,
          provider: (provider === 'anthropic' ? 'gemini' : provider) as 'gemini' | 'groq' | 'openai' | 'ollama',
          model: selectedModel,
          text: JSON.stringify(data.topics || []),
          status: res.ok ? 'success' : 'error',
          latencyMs: Date.now() - startedAt,
          retryCount: 0,
          fallbackUsed: data.generatedBy === 'fallback',
          timestamp: new Date().toISOString(),
        },
        'notes'
      );
      if (Array.isArray(data.topics)) {
        setPyqTopics(data.topics);
      } else {
        setPyqTopics(getPyqAnalysisForSubject(subjectCode));
      }
    } catch {
      setPyqTopics(getPyqAnalysisForSubject(subjectCode));
    } finally {
      setLoadingPyq(false);
    }
  }, [subjectCode, subjectTitle]);

  useEffect(() => {
    if (isOpen) {
      void loadMistakes();
      void analyzePyq();
    }
  }, [isOpen, loadMistakes, analyzePyq]);

  if (!isOpen) return null;

  const toggleReviewed = (id: string) => {
    setMistakes((prev) => {
      const target = prev.find((m) => m.id === id);
      const nextReviewed = target ? !target.reviewed : true;
      const updated = prev.map((m) => (m.id === id ? { ...m, reviewed: nextReviewed } : m));
      writeScopedJson('exam_buddy_mistakes_log', updated);
      void toggleMistakeReviewedInCloud(id, nextReviewed);
      return updated;
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="card w-full max-w-4xl max-h-[90vh] flex flex-col border border-[var(--border-card)] shadow-2xl overflow-hidden rounded-2xl">
        <div className="p-5 border-b border-[var(--border-card)] flex items-center justify-between bg-theme-surface">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-500/15 text-amber-400 rounded-xl border border-amber-500/25">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-theme-primary flex items-center gap-2">
                PYQ Frequency Analyzer &amp; Mistake Notebook
              </h3>
              <p className="text-xs text-theme-muted">
                {subjectCode} · {subjectTitle}
              </p>
            </div>
          </div>

          <button onClick={onClose} className="p-1.5 rounded-lg text-theme-muted hover:text-theme-primary">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-[var(--border-card)] bg-theme-base/50 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveTab('pyq')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'pyq'
                  ? 'bg-amber-500 text-black shadow'
                  : 'bg-theme-input text-theme-secondary hover:text-theme-primary'
              }`}
            >
              <Flame className="w-3.5 h-3.5 inline mr-1.5 fill-amber-400" />
              5-Year PYQ Frequency Analyzer
            </button>
            <button
              onClick={() => setActiveTab('mistakes')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'mistakes'
                  ? 'bg-rose-600 text-white shadow'
                  : 'bg-theme-input text-theme-secondary hover:text-theme-primary'
              }`}
            >
              <AlertCircle className="w-3.5 h-3.5 inline mr-1.5" />
              Mistake Notebook ({mistakes.filter((m) => !m.reviewed).length} Unreviewed)
            </button>
          </div>

          {activeTab === 'pyq' && (
            <button
              onClick={() => void analyzePyq()}
              disabled={loadingPyq}
              className="px-3 py-1.5 rounded-lg bg-theme-input hover:bg-theme-elevated text-xs font-semibold text-theme-secondary flex items-center gap-1.5 border border-[var(--border-card)]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingPyq ? 'animate-spin' : ''}`} />
              <span>Re-analyze PYQs</span>
            </button>
          )}
        </div>

        <div className="p-6 overflow-y-auto space-y-4">
          {activeTab === 'pyq' ? (
            loadingPyq ? (
              <div className="py-12 text-center space-y-2 text-xs text-theme-muted">
                <Loader2 className="w-6 h-6 animate-spin text-amber-400 mx-auto" />
                <p>Analyzing uploaded PYQs &amp; syllabus trends for {subjectTitle}...</p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300 flex items-center gap-2">
                  <Flame className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    <strong>High-Probability Topic Radar:</strong> Exam-yield topics ranked for {subjectTitle}.
                  </span>
                </div>

                <div className="space-y-3">
                  {pyqTopics.map((topic) => (
                    <div key={topic.topicId} className="p-4 rounded-xl bg-theme-input/40 border border-[var(--border-card)] space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                            {topic.probabilityRating}
                          </span>
                          <h4 className="text-sm font-bold text-theme-primary mt-1.5">{topic.topicName}</h4>
                        </div>
                        <span className="text-xs font-mono font-bold text-theme-secondary shrink-0">
                          {topic.totalAppearances} Total Appearances
                        </span>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        {(topic.yearFrequencies || []).map((freq, idx) => (
                          <div key={idx} className="flex-1 p-2 rounded-lg bg-theme-card border border-[var(--border-card)] text-center text-xs">
                            <span className="text-theme-muted text-[10px] block">{freq.year}</span>
                            <span className="font-bold text-theme-primary">{freq.appearances} Qs</span>
                            <span className="text-[10px] text-indigo-400 block font-mono">[{freq.markValue}M]</span>
                          </div>
                        ))}
                      </div>

                      <p className="text-xs text-theme-secondary italic bg-theme-card p-2.5 rounded-lg border border-[var(--border-card)]">
                        <strong>Prep Strategy:</strong> {topic.recommendedPreparation}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )
          ) : (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>
                  <strong>Mistake Notebook:</strong> Incorrect quiz &amp; exam answers synced across your account.
                </span>
              </div>

              {mistakes.length === 0 ? (
                <div className="p-8 text-center rounded-xl bg-theme-input/30 border border-[var(--border-card)] text-xs text-theme-muted">
                  No mistakes recorded yet. Complete a quiz or simulated exam and any missed questions will appear here automatically.
                </div>
              ) : (
                <div className="space-y-3">
                  {mistakes.map((entry) => (
                    <div
                      key={entry.id}
                      className={`p-4 rounded-xl border transition-all ${
                        entry.reviewed
                          ? 'bg-theme-input/20 border-[var(--border-card)] opacity-60'
                          : 'bg-theme-card border-rose-500/30'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                            <span className="font-bold text-indigo-700 dark:text-indigo-400">{entry.subjectCode}</span>
                            <span className="text-theme-secondary">{entry.topicName}</span>
                            <span className="text-theme-muted">{entry.loggedAt}</span>
                          </div>
                          <h4 className="text-sm font-bold text-theme-primary mt-1">{entry.question}</h4>
                        </div>

                        <button
                          onClick={() => toggleReviewed(entry.id)}
                          className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 shrink-0 ${
                            entry.reviewed
                              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                              : 'bg-theme-input text-theme-secondary hover:text-theme-primary'
                          }`}
                        >
                          <CheckCircle className="w-3.5 h-3.5" />
                          {entry.reviewed ? 'Reviewed' : 'Mark Reviewed'}
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3 pt-3 border-t border-[var(--border-card)] text-xs">
                        <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300">
                          <span className="font-bold block text-[10px] text-rose-400 uppercase">Your Wrong Choice:</span>
                          {entry.userWrongAnswer}
                        </div>
                        <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-300">
                          <span className="font-bold block text-[10px] text-emerald-400 uppercase">Correct Answer:</span>
                          {entry.correctAnswer}
                        </div>
                      </div>

                      <p className="text-xs text-theme-secondary mt-2.5 bg-theme-input/50 p-2.5 rounded-lg border border-[var(--border-card)]">
                        <strong>Trap Explanation:</strong> {entry.explanation}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
