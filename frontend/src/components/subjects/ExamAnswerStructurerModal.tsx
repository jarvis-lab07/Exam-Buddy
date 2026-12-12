'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { X, Award, FileText, Printer, CheckCircle, Sparkles, BookOpen, Layers, Loader2 } from 'lucide-react';
import {
  generateStructuredAnswer,
  generateUnitFormulaSheet,
  type StructuredAnswer,
  type UnitFormulaSheet,
} from '@/lib/exam-structurer';
import {
  getActiveProvider,
  getStoredApiKeys,
  getSelectedModel,
  getOllamaEndpoint,
  getOllamaModel,
  hydrateEncryptedApiKeys,
} from '@/lib/ai-service';
import { logAIResponse } from '@/lib/ai-gateway/logger';
import { retrieveRagContext } from '@/lib/rag-service';
import { readScopedJson } from '@/lib/user-storage';
import { doesDocumentMatchSubject, fetchSubjectChunksFromCloud } from '@/lib/subject-unit-sync';
import type { DocumentUploadItem } from '@/types';

interface ExamAnswerStructurerModalProps {
  isOpen: boolean;
  onClose: () => void;
  topicTitle: string;
  subjectId?: string;
  subjectTitle: string;
  unitTitle: string;
}

export function ExamAnswerStructurerModal({
  isOpen,
  onClose,
  topicTitle,
  subjectId,
  subjectTitle,
  unitTitle,
}: ExamAnswerStructurerModalProps) {
  const [activeTab, setActiveTab] = useState<'answer' | 'formula'>('answer');
  const [marks, setMarks] = useState<5 | 10>(10);
  const [customTopic, setCustomTopic] = useState(topicTitle || 'Core Syllabus Topic');
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<StructuredAnswer>(() =>
    generateStructuredAnswer(topicTitle || 'Core Syllabus Topic', 10, { subjectTitle, unitTitle })
  );
  const [formulaSheet, setFormulaSheet] = useState<UnitFormulaSheet>(() =>
    generateUnitFormulaSheet(subjectTitle || 'Course', unitTitle || 'Unit 1', 1)
  );

  useEffect(() => {
    if (isOpen) {
      setCustomTopic(topicTitle || unitTitle || subjectTitle || 'Core Syllabus Topic');
    }
  }, [isOpen, topicTitle, unitTitle, subjectTitle]);

  const generateContent = useCallback(
    async (tab: 'answer' | 'formula', targetTopic: string, targetMarks: 5 | 10) => {
      setLoading(true);
      let ragContext = '';
      try {
        await hydrateEncryptedApiKeys();
        const provider = getActiveProvider();
        const selectedModel = getSelectedModel(provider);
        const providerKeys = {
          gemini: getStoredApiKeys('gemini'),
          groq: getStoredApiKeys('groq'),
          openai: getStoredApiKeys('openai'),
          anthropic: getStoredApiKeys('anthropic'),
        };
        const startedAt = Date.now();

        const docs = readScopedJson<DocumentUploadItem[]>('exam_buddy_documents', []);
        const matchedDocs = docs.filter((d) =>
          doesDocumentMatchSubject(d, {
            id: subjectId || '',
            code: '',
            name: subjectTitle,
            title: subjectTitle,
          })
        );
        const localDocText = matchedDocs
          .filter((d) => d.rawText && d.rawText.trim().length > 15)
          .map((d) => `[${d.title}]:\n${d.rawText!.slice(0, 2000)}`)
          .join('\n\n')
          .slice(0, 6000);

        const ragMatches = await retrieveRagContext(
          `${subjectTitle} ${unitTitle} ${targetTopic}`,
          'scope3_subject',
          subjectId
        );
        const realRagText = ragMatches
          .filter((m) => !m.id.startsWith('mock-section-'))
          .map((m) => m.content)
          .join('\n\n');

        ragContext = realRagText || localDocText;
        if (!ragContext && matchedDocs.length > 0) {
          ragContext = await fetchSubjectChunksFromCloud(
            subjectId,
            matchedDocs.map((d) => d.id)
          );
        }

        const res = await fetch('/api/exam-tools', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: tab === 'answer' ? 'structured_answer' : 'formula_sheet',
            subjectTitle,
            unitTitle,
            topicTitle: targetTopic,
            marks: targetMarks,
            ragContext,
            provider,
            apiKeys: getStoredApiKeys(provider),
            providerKeys,
            model: selectedModel,
            ollamaEndpoint: getOllamaEndpoint(),
            ollamaModel: getOllamaModel(),
          }),
        });
        const data = await res.json();
        logAIResponse(
          {
            requestId: `structurer-${Date.now()}`,
            provider: (provider === 'anthropic' ? 'gemini' : provider) as 'gemini' | 'groq' | 'openai' | 'ollama',
            model: selectedModel,
            text: JSON.stringify(data.answer || data.formulaSheet || {}),
            status: res.ok ? 'success' : 'error',
            latencyMs: Date.now() - startedAt,
            retryCount: 0,
            fallbackUsed: data.generatedBy === 'fallback',
            timestamp: new Date().toISOString(),
          },
          'notes'
        );
        if (tab === 'answer' && data.answer) {
          setAnswer(data.answer);
        } else if (tab === 'formula' && data.formulaSheet) {
          setFormulaSheet(data.formulaSheet);
        }
      } catch {
        if (tab === 'answer') {
          setAnswer(generateStructuredAnswer(targetTopic, targetMarks, { subjectTitle, unitTitle, ragContext }));
        } else {
          setFormulaSheet(generateUnitFormulaSheet(subjectTitle, unitTitle, 1, ragContext));
        }
      } finally {
        setLoading(false);
      }
    },
    [subjectId, subjectTitle, unitTitle]
  );

  useEffect(() => {
    if (isOpen) {
      void generateContent(activeTab, customTopic, marks);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, activeTab, marks]);

  if (!isOpen) return null;

  const handlePrint = () => {
    if (typeof window !== 'undefined') {
      window.print();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="card w-full max-w-4xl max-h-[90vh] flex flex-col border border-[var(--border-card)] shadow-2xl overflow-hidden rounded-2xl">
        <div className="p-5 border-b border-[var(--border-card)] flex items-center justify-between bg-theme-surface">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-indigo-500/15 text-indigo-400 rounded-xl border border-indigo-500/25">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-theme-primary flex items-center gap-2">
                University Exam Answer Structurer &amp; Formula Sheet
              </h3>
              <p className="text-xs text-theme-muted">
                {subjectTitle} · {unitTitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="px-3 py-1.5 rounded-lg bg-theme-input hover:bg-theme-elevated text-theme-primary border border-[var(--border-card)] text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print PDF</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-theme-muted hover:text-theme-primary hover:bg-theme-input transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="px-5 py-3 border-b border-[var(--border-card)] bg-theme-base/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveTab('answer')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'answer'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'bg-theme-input text-theme-secondary hover:text-theme-primary'
              }`}
            >
              <FileText className="w-3.5 h-3.5 inline mr-1.5" />
              5/10-Mark Answer Structurer
            </button>
            <button
              onClick={() => setActiveTab('formula')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'formula'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'bg-theme-input text-theme-secondary hover:text-theme-primary'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 inline mr-1.5" />
              1-Page Unit Formula Sheet
            </button>
          </div>

          {activeTab === 'answer' && (
            <div className="flex items-center gap-1 bg-theme-input p-1 rounded-xl border border-[var(--border-card)]">
              <button
                onClick={() => setMarks(5)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                  marks === 5 ? 'bg-indigo-500/20 text-indigo-300 font-bold' : 'text-theme-muted'
                }`}
              >
                5-Mark Answer
              </button>
              <button
                onClick={() => setMarks(10)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                  marks === 10 ? 'bg-indigo-500/20 text-indigo-300 font-bold' : 'text-theme-muted'
                }`}
              >
                10-Mark Full Answer
              </button>
            </div>
          )}
        </div>

        {activeTab === 'answer' && (
          <div className="px-6 pt-4 flex items-center gap-2">
            <input
              type="text"
              value={customTopic}
              onChange={(e) => setCustomTopic(e.target.value)}
              placeholder="Enter exam question or topic..."
              className="flex-1 h-9 px-3 rounded-xl bg-theme-input border border-[var(--border-card)] text-xs text-theme-primary focus:outline-none focus:border-indigo-500"
            />
            <button
              onClick={() => void generateContent('answer', customTopic, marks)}
              disabled={loading || !customTopic.trim()}
              className="h-9 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Structure Answer</span>
            </button>
          </div>
        )}

        <div className="p-6 overflow-y-auto space-y-6 text-sm">
          {loading ? (
            <div className="py-12 text-center space-y-2 text-xs text-theme-muted">
              <Loader2 className="w-6 h-6 animate-spin text-indigo-400 mx-auto" />
              <p>Formatting {activeTab === 'answer' ? `${marks}-mark answer` : '1-page formula sheet'}...</p>
            </div>
          ) : activeTab === 'answer' ? (
            <div className="space-y-6 print:text-black">
              <div className="p-4 rounded-xl bg-theme-input/50 border border-[var(--border-card)] space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-base text-theme-primary">
                    Q: Explain {answer.title} in detail.
                  </h4>
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                    [{answer.marks} MARKS]
                  </span>
                </div>
                <p className="text-xs text-theme-muted italic">Format: Definition ➔ Core Architecture ➔ Step-by-Step ➔ Pros/Cons</p>
              </div>

              <div className="space-y-1.5">
                <h5 className="font-bold text-xs uppercase tracking-wider text-indigo-400 flex items-center gap-1.5">
                  <CheckCircle className="w-3.5 h-3.5" /> 1. Standard Definition
                </h5>
                <p className="p-3.5 rounded-xl bg-theme-card border border-[var(--border-card)] text-theme-primary leading-relaxed">
                  {answer.definition}
                </p>
              </div>

              <div className="space-y-2">
                <h5 className="font-bold text-xs uppercase tracking-wider text-indigo-400 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" /> 2. Key Structural Principles
                </h5>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {answer.coreConcepts.map((concept, idx) => (
                    <div key={idx} className="p-3 rounded-xl bg-theme-input/40 border border-[var(--border-card)] space-y-1">
                      <h6 className="font-semibold text-xs text-theme-primary">{concept.title}</h6>
                      <p className="text-xs text-theme-secondary leading-relaxed">{concept.detail}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <h5 className="font-bold text-xs uppercase tracking-wider text-indigo-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" /> 3. Step-by-Step Execution Sequence
                </h5>
                <div className="space-y-1.5">
                  {answer.workingMechanism.map((step, idx) => (
                    <div key={idx} className="p-2.5 rounded-lg bg-theme-card border border-[var(--border-card)] text-xs text-theme-secondary font-mono">
                      {step}
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs flex items-center gap-2">
                <Award className="w-4 h-4 shrink-0 text-emerald-400" />
                <span><strong>Academic Evaluator Tip:</strong> {answer.examTip}</span>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="text-center pb-4 border-b border-[var(--border-card)] space-y-1">
                <h4 className="text-xl font-extrabold text-theme-primary">{formulaSheet.subjectName}</h4>
                <p className="text-xs text-theme-muted">{formulaSheet.unitTitle} — Quick Revision Formula &amp; Theorem Sheet</p>
              </div>

              <div className="space-y-2">
                <h5 className="font-bold text-xs uppercase tracking-wider text-indigo-400">Key Terms &amp; Definitions</h5>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {formulaSheet.keyDefinitions.map((def, idx) => (
                    <div key={idx} className="p-3 rounded-xl bg-theme-input/40 border border-[var(--border-card)] space-y-1">
                      <span className="font-bold text-xs text-theme-primary">{def.term}</span>
                      <p className="text-xs text-theme-secondary">{def.definition}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <h5 className="font-bold text-xs uppercase tracking-wider text-amber-400">Core Mathematical Formulas</h5>
                <div className="space-y-2">
                  {formulaSheet.coreFormulas.map((form, idx) => (
                    <div key={idx} className="p-3.5 rounded-xl bg-theme-card border border-[var(--border-card)] flex flex-col md:flex-row md:items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-xs text-theme-primary">{form.name}</span>
                        <p className="text-[11px] text-theme-muted">{form.variables}</p>
                      </div>
                      <code className="px-3 py-1.5 rounded-lg bg-black/40 text-amber-300 font-mono text-xs border border-amber-500/20">
                        {form.formula}
                      </code>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
