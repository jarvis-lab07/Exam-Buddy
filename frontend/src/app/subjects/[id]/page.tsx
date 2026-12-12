"use client";

export const runtime = 'edge';

import React, { use, useState, useMemo, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Sparkles,
  Calendar,
  Layers,
  FileText,
  TrendingUp,
  Trash2,
  Copy,
  Award,
  MoreHorizontal,
  Eye,
  UploadCloud,
  Bot,
  RefreshCw,
  Plus,
} from "lucide-react";
import {
  getUserSubjects,
  syncSubjectsWithCloud,
  createUserSubjectWithSync,
  updateUserSubjectWithSync,
  deleteUserSubjectWithSync,
} from "@/lib/subject-service";
import { useAuth } from "@/contexts/AuthContext";
import { UnitListItem } from "@/components/subjects/UnitListItem";
import { PyqFrequencyModal } from "@/components/subjects/PyqFrequencyModal";
import { ExamAnswerStructurerModal } from "@/components/subjects/ExamAnswerStructurerModal";
import { DocumentUploadItem, Flashcard, Subject, Unit } from "@/types";
import { readScopedJson, writeScopedJson } from "@/lib/user-storage";
import { fetchDocumentsFromCloud } from "@/lib/db-service";
import {
  doesDocumentMatchSubject,
  fetchSubjectChunksFromCloud,
  isPlaceholderUnitTitle,
  syncSubjectWithDocuments,
  type ParsedSyllabusUnit,
} from "@/lib/subject-unit-sync";
import {
  getActiveProvider,
  getStoredApiKeys,
  getSelectedModel,
  getOllamaEndpoint,
  getOllamaModel,
  hydrateEncryptedApiKeys,
} from "@/lib/ai-service";

export default function SubjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const router = useRouter();
  const resolvedParams = use(params);
  const { user } = useAuth();
  const [subjectsState, setSubjectsState] = useState<Subject[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isPyqOpen, setIsPyqOpen] = useState(false);
  const [isStructurerOpen, setIsStructurerOpen] = useState(false);
  const [syncingUnits, setSyncingUnits] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const aiSyncedRef = useRef(false);

  const reconcileSubjectUnits = useCallback(
    async (targetList: Subject[], useAI: boolean = false) => {
      const target = targetList.find((s) => s.id === resolvedParams.id);
      if (!target) return;

      let docs = readScopedJson<DocumentUploadItem[]>("exam_buddy_documents", []);
      const cloudDocs = await fetchDocumentsFromCloud();
      if (cloudDocs !== null) {
        const localMap = new Map((Array.isArray(docs) ? docs : []).map((d) => [d.id, d]));
        docs = cloudDocs.map((cd) => {
          const ld = localMap.get(cd.id);
          return ld
            ? {
                ...cd,
                rawText: cd.rawText || ld.rawText,
                keyTopics: cd.keyTopics?.length ? cd.keyTopics : ld.keyTopics,
                unitTitle: cd.unitTitle || ld.unitTitle,
                pages: ld.pages || cd.pages,
              }
            : cd;
        });
        writeScopedJson("exam_buddy_documents", docs);
      } else if (!Array.isArray(docs)) {
        docs = [];
      }

      const cards = readScopedJson<Flashcard[]>("exam_buddy_flashcards", []);
      const matchingDocs = docs.filter((d) => doesDocumentMatchSubject(d, target));

      // Hydrate missing rawText from Supabase document_chunks when needed
      let enrichedDocs = docs;
      const missingTextDocs = matchingDocs.filter((d) => !d.rawText || d.rawText.trim().length < 20);
      if (matchingDocs.length > 0 && missingTextDocs.length === matchingDocs.length) {
        const cloudChunkText = await fetchSubjectChunksFromCloud(
          target.id,
          matchingDocs.map((d) => d.id)
        );
        if (cloudChunkText) {
          enrichedDocs = docs.map((d) =>
            doesDocumentMatchSubject(d, target) && !d.rawText
              ? { ...d, rawText: cloudChunkText }
              : d
          );
        }
      }

      let aiExtractedUnits: ParsedSyllabusUnit[] | undefined;
      const hasPlaceholderOrEmpty = (target.units || []).some(
        (u) => isPlaceholderUnitTitle(u.title) || u.topics.length === 0
      );
      const shouldTryAI = useAI || (hasPlaceholderOrEmpty && !aiSyncedRef.current);
      if (shouldTryAI && matchingDocs.length > 0) {
        aiSyncedRef.current = true;
        await hydrateEncryptedApiKeys();
        const provider = getActiveProvider();
        const providerKeys = {
          gemini: getStoredApiKeys("gemini"),
          groq: getStoredApiKeys("groq"),
          openai: getStoredApiKeys("openai"),
          anthropic: getStoredApiKeys("anthropic"),
        };
        const context = matchingDocs
          .map((d) => {
            const enriched = enrichedDocs.find((ed) => ed.id === d.id) || d;
            return `[File: ${enriched.title} | Unit Hint: ${enriched.unitTitle || "Auto"}]\n${(
              enriched.rawText ||
              enriched.summary ||
              ""
            ).slice(0, 2500)}`;
          })
          .join("\n\n")
          .slice(0, 12000);

        if (context.trim().length > 20) {
          try {
            const res = await fetch("/api/exam-tools", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                mode: "extract_units",
                subjectCode: target.code,
                subjectTitle: target.title || target.name,
                units: target.units,
                ragContext: context,
                provider,
                apiKeys: getStoredApiKeys(provider),
                providerKeys,
                model: getSelectedModel(provider),
                ollamaEndpoint: getOllamaEndpoint(),
                ollamaModel: getOllamaModel(),
              }),
            });
            const data = await res.json();
            if (Array.isArray(data?.units) && data.units.length > 0) {
              aiExtractedUnits = data.units as ParsedSyllabusUnit[];
            }
          } catch {
            // Fall back to deterministic extraction
          }
        }
      }

      const { updatedSubject, changed } = syncSubjectWithDocuments(
        target,
        enrichedDocs,
        cards,
        { aiExtractedUnits }
      );

      if (changed) {
        setSubjectsState((prev) =>
          prev.map((s) => (s.id === updatedSubject.id ? updatedSubject : s))
        );
        await updateUserSubjectWithSync(updatedSubject);
      }

      return { matchedCount: matchingDocs.length, changed, unitCount: updatedSubject.units.length };
    },
    [resolvedParams.id]
  );

  useEffect(() => {
    const loadOnly = () => {
      setSubjectsState(getUserSubjects());
    };
    const loadAndReconcile = () => {
      const local = getUserSubjects();
      setSubjectsState(local);
      void reconcileSubjectUnits(local, false);
    };
    loadAndReconcile();
    void syncSubjectsWithCloud().then((synced) => {
      setSubjectsState(synced);
      void reconcileSubjectUnits(synced, false);
    });
    window.addEventListener("exam_buddy_subjects_updated", loadOnly);
    window.addEventListener("exam_buddy_documents_updated", loadAndReconcile);
    return () => {
      window.removeEventListener("exam_buddy_subjects_updated", loadOnly);
      window.removeEventListener("exam_buddy_documents_updated", loadAndReconcile);
    };
  }, [user, reconcileSubjectUnits]);

  const subject = useMemo(
    () => subjectsState.find((s) => s.id === resolvedParams.id),
    [subjectsState, resolvedParams.id]
  );

  if (!subject) {
    return (
      <div className="space-y-6 pb-16 max-w-2xl mx-auto pt-8">
        <Link
          href="/subjects"
          className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to All Subjects
        </Link>
        <div className="glass-card p-10 rounded-2xl border border-[var(--border-card)] text-center space-y-3">
          <BookOpen className="w-8 h-8 text-violet-400 mx-auto" />
          <h2 className="text-lg font-bold text-[var(--text-primary)]">Subject not found</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Create or select one of your subjects from the Subjects explorer.
          </p>
          <Link
            href="/subjects"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors"
          >
            Go to Subjects
          </Link>
        </div>
      </div>
    );
  }

  const units = subject.units || [];
  const subjectColor = subject.color || subject.accentColor || "#6366F1";

  const totalUnits = units.length || subject.totalUnits || 0;
  const totalNotes = units.reduce((acc, u) => acc + (u.notesCount || 0), 0);
  const totalFlashcards = units.reduce((acc, u) => acc + (u.flashcardsCount || 0), 0);

  const totalProgress = units.length > 0
    ? Math.round(units.reduce((acc, u) => acc + u.progressPercentage, 0) / units.length)
    : 0;

  const handleRemoveUnit = (subjectId: string, unitId: string) => {
    setSubjectsState((prev) =>
      prev.map((s) => {
        if (s.id !== subjectId) return s;
        const nextUnits = (s.units || []).filter((u) => u.id !== unitId);
        const updated = {
          ...s,
          units: nextUnits,
          totalUnits: nextUnits.length,
          totalTopics: nextUnits.reduce((acc, u) => acc + (u.topics?.length || 0), 0),
        };
        void updateUserSubjectWithSync(updated);
        return updated;
      })
    );
  };

  const handleUpdateUnit = (subjectId: string, updatedUnit: Unit) => {
    setSubjectsState((prev) =>
      prev.map((s) => {
        if (s.id !== subjectId) return s;
        const nextUnits = (s.units || []).map((u) =>
          u.id === updatedUnit.id ? updatedUnit : u
        );
        const updated = {
          ...s,
          units: nextUnits,
          totalUnits: nextUnits.length,
          totalTopics: nextUnits.reduce((acc, u) => acc + (u.topics?.length || 0), 0),
        };
        void updateUserSubjectWithSync(updated);
        return updated;
      })
    );
  };

  const handleAddUnit = () => {
    const nextNum =
      units.reduce((max, u) => Math.max(max, u.unitNumber || 0), 0) + 1;
    const newUnit: Unit = {
      id: `${subject.code.toLowerCase().replace(/\s+/g, "-")}-u${nextNum}-${Date.now()}`,
      subjectId: subject.id,
      unitNumber: nextNum,
      title: `Unit ${nextNum}: Syllabus Pending Upload`,
      topics: [],
      status: "not_started",
      progressPercentage: 0,
      notesCount: 0,
      flashcardsCount: 0,
    };
    const nextUnits = [...units, newUnit];
    const updated: Subject = {
      ...subject,
      units: nextUnits,
      totalUnits: nextUnits.length,
      totalTopics: nextUnits.reduce((acc, u) => acc + (u.topics?.length || 0), 0),
    };
    setSubjectsState((prev) => prev.map((s) => (s.id === subject.id ? updated : s)));
    void updateUserSubjectWithSync(updated);
  };

  const handleManualSyncUnits = async () => {
    setSyncingUnits(true);
    setSyncNotice(null);
    try {
      const res = await reconcileSubjectUnits(subjectsState, true);
      if (res && res.matchedCount > 0) {
        setSyncNotice(`Synced ${res.unitCount} unit(s) from ${res.matchedCount} uploaded file(s).`);
      } else {
        setSyncNotice("No uploaded documents found for this subject yet.");
      }
      setTimeout(() => setSyncNotice(null), 4000);
    } finally {
      setSyncingUnits(false);
    }
  };

  const handleToggleUnitStatus = (subjectId: string, unitId: string) => {
    setSubjectsState((prev) =>
      prev.map((s) => {
        if (s.id !== subjectId) return s;
        const updated = {
          ...s,
          units: (s.units || []).map((u) => {
            if (u.id !== unitId) return u;
            if (u.status === "mastered") {
              return { ...u, status: "not_started" as const, progressPercentage: 0 };
            }
            return { ...u, status: "mastered" as const, progressPercentage: 100 };
          }),
        };
        void updateUserSubjectWithSync(updated);
        return updated;
      })
    );
  };

  const handleDuplicate = () => {
    const timestamp = Date.now();
    const copy: Subject = {
      ...subject,
      id: `sub-${timestamp}`,
      name: `${subject.name || subject.title || "Subject"} (Copy)`,
      title: `${subject.title || subject.name || "Subject"} (Copy)`,
      code: `${subject.code}-COPY`,
      lastAccessed: "Just now",
      units: units.map((u, i) => ({
        ...u,
        id: `copy-${timestamp}-u${i + 1}`,
        status: "not_started" as const,
        progressPercentage: 0,
      })),
    };
    setSubjectsState((prev) => [copy, ...prev]);
    void createUserSubjectWithSync(copy);
    router.push(`/subjects/${copy.id}`);
  };

  const handleMarkExamDone = () => {
    setSubjectsState((prev) =>
      prev.map((s) => {
        if (s.id !== subject.id) return s;
        const updated = {
          ...s,
          completedUnits: s.units?.length || s.totalUnits || 0,
          masteredTopics: s.totalTopics || 0,
          units: (s.units || []).map((u) => ({
            ...u,
            status: "mastered" as const,
            progressPercentage: 100,
          })),
          category: `${s.category || ""}`.trim() || "Completed Course",
        };
        void updateUserSubjectWithSync(updated);
        return updated;
      })
    );
    setMenuOpen(false);
  };

  const handleDeleteSubject = () => {
    setSubjectsState((prev) => prev.filter((s) => s.id !== subject.id));
    void deleteUserSubjectWithSync(subject.id);
    router.push("/subjects");
  };

  return (
    <div className="space-y-6 pb-16">
      <Link
        href="/subjects"
        className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to All Subjects
      </Link>

      {/* Header Card */}
      <div className="glass-card p-6 sm:p-8 rounded-2xl border border-[var(--border-card)] border-t-2 border-indigo-500/40 space-y-4 relative overflow-hidden">
        <div
          className="absolute top-0 left-0 right-0 h-1.5"
          style={{ backgroundColor: subjectColor }}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="px-2.5 py-0.5 rounded-lg text-xs font-mono font-bold"
              style={{
                backgroundColor: `${subjectColor}20`,
                color: subjectColor,
                border: `1px solid ${subjectColor}40`,
              }}
            >
              {subject.code}
            </span>
            {subject.courseCode && (
              <span className="px-2 py-0.5 rounded-lg text-[11px] font-mono font-semibold bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-card)]">
                {subject.courseCode}
              </span>
            )}
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--input-bg)] text-[var(--text-secondary)] border border-[var(--border-card)]">
              {subject.degree}
            </span>
            <span className="text-xs text-[var(--text-muted)] font-medium">
              {subject.semesterOrYear}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-xs font-medium text-indigo-700 dark:text-indigo-300">
              <Calendar className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>Target Exam: {subject.examDate || subject.nextExamDate}</span>
            </div>

            {/* More Actions */}
            <div className="relative">
              <button
                type="button"
                onClick={() => { setMenuOpen((v) => !v); setConfirmDelete(false); }}
                className="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border border-transparent hover:border-[var(--border-card)] transition-all"
                title="Subject actions"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {menuOpen && (
                <div className="absolute right-0 top-full mt-1.5 z-30 w-56 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-elevated)] backdrop-blur-xl shadow-2xl p-1.5 space-y-0.5 animate-[fadeIn_0.12s_ease-out]">
                  <Link
                    href={`/chat?subject=${subject.id}`}
                    onClick={() => setMenuOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-colors"
                  >
                    <Bot className="w-3.5 h-3.5 text-indigo-400" />
                    Launch AI Tutor
                  </Link>
                  <Link
                    href={`/upload?subject=${subject.id}`}
                    onClick={() => setMenuOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-colors"
                  >
                    <UploadCloud className="w-3.5 h-3.5 text-cyan-400" />
                    Upload Materials
                  </Link>
                  <Link
                    href={`/flashcards?subject=${subject.id}`}
                    onClick={() => setMenuOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5 text-purple-400" />
                    Flashcard Drill
                  </Link>

                  <button
                    type="button"
                    onClick={handleDuplicate}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    Duplicate Subject
                  </button>

                  <button
                    type="button"
                    onClick={handleMarkExamDone}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 transition-colors"
                  >
                    <Award className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    Mark Exam Completed
                  </button>

                  <div className="h-px my-1 bg-[var(--border-card)]" />

                  {confirmDelete ? (
                    <div className="p-2.5 space-y-2">
                      <div className="text-[11px] text-rose-700 dark:text-rose-300 font-semibold leading-snug">
                        Delete &ldquo;{subject.title || subject.name}&rdquo;? All {totalUnits} units, {totalNotes} notes &amp; {totalFlashcards} cards will be removed.
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--input-bg)] hover:bg-[var(--bg-card)] border border-[var(--border-card)] text-[11px] font-semibold text-[var(--text-secondary)] transition-colors"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleDeleteSubject}
                          className="flex-1 px-3 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-[11px] font-bold text-white transition-colors"
                        >
                          Confirm Delete
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-rose-300 hover:bg-rose-500/10 hover:text-rose-200 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                      Remove Subject
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text-primary)]">
            {subject.title || subject.name}
          </h1>
          {subject.category && (
            <p className="text-sm text-[var(--text-muted)] mt-1">{subject.category}</p>
          )}
        </div>

        {/* Progress Bar & CTA */}
        <div className="p-4 rounded-2xl bg-[var(--input-bg)]/50 border border-[var(--border-card)] space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[var(--text-secondary)] font-semibold flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              Syllabus Readiness: {totalProgress}%
            </span>
            <span className="text-[var(--text-muted)] font-mono">
              {units.length} Curriculum Units
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-[var(--input-bg)] overflow-hidden border border-[var(--border-subtle)]">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${totalProgress}%`,
                backgroundColor: subjectColor,
              }}
            />
          </div>
        </div>

        <div className="pt-2 flex flex-wrap gap-3">
          <Link
            href={`/chat?subject=${subject.id}`}
            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-2 transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            Launch AI Study Assistant
          </Link>

          {/* PYQ Frequency Radar Button */}
          <button
            type="button"
            onClick={() => setIsPyqOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-xs font-semibold flex items-center gap-2 transition-all shadow-xs"
            title="5-Year PYQ Frequency Radar & Mistake Notebook"
          >
            <TrendingUp className="w-4 h-4 text-amber-400" />
            <span>PYQ Frequency Radar</span>
          </button>

          {/* 5/10-Mark Answer Structurer Button */}
          <button
            type="button"
            onClick={() => setIsStructurerOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-semibold flex items-center gap-2 transition-all shadow-xs"
            title="University 5/10-Mark Answer Structurer & Formula Sheet"
          >
            <Award className="w-4 h-4 text-emerald-400" />
            <span>5/10M Answer Structurer</span>
          </button>

          <Link
            href={`/upload?subject=${subject.id}`}
            className="px-4 py-2.5 rounded-xl bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium border border-[var(--border-card)] flex items-center gap-2 transition-all"
          >
            <FileText className="w-4 h-4 text-cyan-400" />
            Upload Course Materials
          </Link>
        </div>
      </div>

      {/* Unit Syllabus Tree */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-indigo-400" />
            Units &amp; Topic Modules ({units.length})
          </h2>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleManualSyncUnits()}
              disabled={syncingUnits}
              className="px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 text-xs font-semibold flex items-center gap-1.5 transition-all disabled:opacity-60"
              title="Extract real unit names, topics, and counts from uploaded notes and syllabus"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingUnits ? "animate-spin" : ""}`} />
              <span>{syncingUnits ? "Syncing..." : "Sync Units from Notes"}</span>
            </button>

            <button
              type="button"
              onClick={handleAddUnit}
              className="px-3 py-1.5 rounded-xl bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-card)] text-xs font-semibold flex items-center gap-1 transition-all"
            >
              <Plus className="w-3.5 h-3.5 text-indigo-400" />
              <span>Add Unit</span>
            </button>
          </div>
        </div>

        {syncNotice && (
          <div className="px-3.5 py-2 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-xs text-cyan-700 dark:text-cyan-300 font-medium">
            {syncNotice}
          </div>
        )}

        <div className="space-y-3">
          {units.map((unit) => (
            <UnitListItem
              key={unit.id}
              unit={unit}
              subjectId={subject.id}
              subjectTitle={subject.title || subject.name}
              subjectColor={subjectColor}
              onRemove={handleRemoveUnit}
              onToggleStatus={handleToggleUnitStatus}
              onUpdateUnit={handleUpdateUnit}
            />
          ))}
        </div>
      </div>

      {/* 5-Year PYQ Radar Modal */}
      <PyqFrequencyModal
        isOpen={isPyqOpen}
        onClose={() => setIsPyqOpen(false)}
        subjectId={subject.id}
        subjectCode={subject.code}
        subjectTitle={subject.title || subject.name}
        subjectUnits={units}
      />

      {/* 5/10-Mark Answer Structurer & Formula Sheet Modal */}
      <ExamAnswerStructurerModal
        isOpen={isStructurerOpen}
        onClose={() => setIsStructurerOpen(false)}
        subjectId={subject.id}
        subjectTitle={subject.title || subject.name}
        unitTitle={units[0]?.title || "Unit 1: Core Fundamentals"}
        topicTitle={units[0]?.topics?.[0] || `${subject.title || subject.name} Key Concept`}
      />
    </div>
  );
}
