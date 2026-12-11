"use client";

import React, { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Subject } from "@/types";
import { UnitListItem } from "./UnitListItem";
import { cn } from "@/lib/utils";
import {
  Calendar,
  BookOpen,
  FileText,
  Layers,
  ChevronDown,
  Sparkles,
  ArrowRight,
  TrendingUp,
  CheckCircle2,
  MoreHorizontal,
  Trash2,
  UploadCloud,
  Eye,
  Copy,
  Award,
  Bot,
} from "lucide-react";
import { PyqFrequencyModal } from "./PyqFrequencyModal";
import { ExamAnswerStructurerModal } from "./ExamAnswerStructurerModal";

interface SubjectCardProps {
  subject: Subject;
  defaultExpanded?: boolean;
  onDeleteSubject?: (id: string) => void;
  onDuplicateSubject?: (subject: Subject) => void;
  onMarkExamDone?: (id: string) => void;
  onRemoveUnit?: (subjectId: string, unitId: string) => void;
  onToggleUnitStatus?: (subjectId: string, unitId: string) => void;
}

export function SubjectCard({
  subject,
  defaultExpanded = false,
  onDeleteSubject,
  onDuplicateSubject,
  onMarkExamDone,
  onRemoveUnit,
  onToggleUnitStatus,
}: SubjectCardProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isPyqOpen, setIsPyqOpen] = useState(false);
  const [isStructurerOpen, setIsStructurerOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const router = useRouter();

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    if (menuOpen) window.addEventListener("mousedown", onClick);
    return () => window.removeEventListener("mousedown", onClick);
  }, [menuOpen]);

  // Calculate stats dynamically from units if present
  const units = subject.units || [];
  const totalUnits = units.length || subject.totalUnits || 0;
  const masteredUnits = units.filter((u) => u.status === "mastered").length;
  const inProgressUnits = units.filter((u) => u.status === "in_progress").length;
  
  const totalNotes = units.reduce((acc, u) => acc + (u.notesCount || 0), 0);
  const totalFlashcards = units.reduce((acc, u) => acc + (u.flashcardsCount || 0), 0);

  // Calculate overall mastery percentage
  const totalProgress = units.length > 0
    ? Math.round(units.reduce((acc, u) => acc + u.progressPercentage, 0) / units.length)
    : Math.round(((subject.masteredTopics || 0) / (subject.totalTopics || 1)) * 100);

  const subjectColor = subject.color || subject.accentColor || "#6366F1";

  const handleDelete = () => {
    if (!onDeleteSubject) return;
    onDeleteSubject(subject.id);
    setConfirmDelete(false);
    setMenuOpen(false);
  };

  const handleDuplicate = () => {
    if (!onDuplicateSubject) return;
    onDuplicateSubject(subject);
    setMenuOpen(false);
  };

  const handleMarkDone = () => {
    if (!onMarkExamDone) return;
    onMarkExamDone(subject.id);
    setMenuOpen(false);
  };

  return (
    <div className="glass-card rounded-2xl border border-white/[0.08] overflow-hidden transition-all duration-300 hover:border-white/[0.15]">
      {/* Top Accent Stripe */}
      <div
        className="h-1.5 w-full transition-all"
        style={{ backgroundColor: subjectColor }}
      />

      {/* Card Header Content */}
      <div className="p-6 space-y-4">
        {/* Row 1: Code, Degree, Term & Exam Countdown + Actions Menu */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="px-2.5 py-0.5 rounded-lg text-xs font-mono font-bold"
              style={{
                backgroundColor: `${subjectColor}12`,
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

            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--input-bg)] text-[var(--text-secondary)] border border-[var(--border-card)]">
              {subject.degree}
            </span>

            <span className="text-xs text-[var(--text-muted)] font-medium">
              {subject.semesterOrYear}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {/* Exam Countdown Pill */}
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-xs font-semibold text-indigo-700 dark:text-indigo-400">
              <Calendar className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>Exam: {subject.examDate || subject.nextExamDate}</span>
            </div>

            {/* More Actions Dropdown */}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => { setMenuOpen((v) => !v); setConfirmDelete(false); }}
                className="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--input-bg)] border border-transparent hover:border-[var(--border-card)] transition-all"
                title="Subject actions"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {menuOpen && (
                <div className="absolute right-0 top-full mt-1.5 z-30 w-56 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-elevated)] backdrop-blur-xl shadow-2xl p-1.5 space-y-0.5 animate-[fadeIn_0.12s_ease-out]">
                  <Link
                    href={`/subjects/${subject.id}`}
                    onClick={() => setMenuOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--input-bg)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5 text-cyan-400" />
                    View Full Details
                  </Link>
                  <Link
                    href={`/chat?subject=${subject.id}`}
                    onClick={() => setMenuOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--input-bg)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    <Bot className="w-3.5 h-3.5 text-indigo-400" />
                    Ask AI Tutor
                  </Link>
                  <Link
                    href={`/upload?subject=${subject.id}`}
                    onClick={() => setMenuOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--input-bg)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    <UploadCloud className="w-3.5 h-3.5 text-cyan-400" />
                    Upload Materials
                  </Link>
                  <Link
                    href={`/flashcards?subject=${subject.id}`}
                    onClick={() => setMenuOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--input-bg)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5 text-purple-400" />
                    Open Flashcards
                  </Link>

                  {onDuplicateSubject && (
                    <button
                      type="button"
                      onClick={handleDuplicate}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--input-bg)] hover:text-[var(--text-primary)] transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5 text-amber-400" />
                      Duplicate Subject
                    </button>
                  )}

                  {onMarkExamDone && (
                    <button
                      type="button"
                      onClick={handleMarkDone}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-emerald-400 hover:bg-emerald-500/10 hover:text-emerald-300 transition-colors"
                    >
                      <Award className="w-3.5 h-3.5 text-emerald-400" />
                      Mark Exam Completed
                    </button>
                  )}

                  <div className="h-px my-1 bg-[var(--border-card)]" />

                  {onDeleteSubject && (
                    confirmDelete ? (
                      <div className="p-2.5 space-y-2">
                        <div className="text-[11px] text-rose-400 font-semibold leading-snug">
                          Delete &ldquo;{subject.title || subject.name}&rdquo;? All {totalUnits} units, {totalNotes} notes &amp; {totalFlashcards} cards will be removed.
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--text-secondary)] transition-colors"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={handleDelete}
                            className="flex-1 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-[11px] font-bold text-white transition-colors"
                          >
                            Confirm Delete
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-rose-400 hover:bg-rose-500/10 hover:text-rose-300 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                        Remove Subject
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Row 2: Title & Category */}
        <div>
          <h3 className="text-xl font-extrabold text-[var(--text-primary)] tracking-tight group-hover:text-indigo-400 transition-colors">
            {subject.title || subject.name}
          </h3>
          {subject.category && (
            <p className="text-xs text-[var(--text-secondary)] mt-0.5 font-medium">{subject.category}</p>
          )}
        </div>

        {/* Row 3: Mastery Progress & Resource Counts */}
        <div className="p-4 rounded-2xl bg-[var(--input-bg)]/50 border border-[var(--border-card)] space-y-3">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-1.5 text-[var(--text-secondary)] font-semibold">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              <span>Syllabus Exam Readiness</span>
            </div>
            <span
              className="font-mono font-bold text-sm"
              style={{ color: subjectColor }}
            >
              {totalProgress}%
            </span>
          </div>

          {/* Progress Bar */}
          <div className="w-full h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-700 ease-out"
              style={{
                width: `${totalProgress}%`,
                backgroundColor: subjectColor,
              }}
            />
          </div>

          {/* Resource Stat Pills */}
          <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <div className="flex items-center gap-4">
              <span className="flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <strong className="text-[var(--text-primary)] font-bold">{masteredUnits}/{totalUnits}</strong> Units Mastered
              </span>
              <span className="flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-indigo-400" />
                <strong className="text-[var(--text-primary)] font-bold">{totalNotes}</strong> Notes
              </span>
              <span className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-purple-400" />
                <strong className="text-[var(--text-primary)] font-bold">{totalFlashcards}</strong> Cards
              </span>
            </div>

            {inProgressUnits > 0 && (
              <span className="text-[11px] text-amber-400 font-semibold bg-amber-500/10 px-2.5 py-0.5 rounded-full border border-amber-500/25">
                {inProgressUnits} unit in revision
              </span>
            )}
          </div>
        </div>

        {/* Card Footer Actions */}
        <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
          {/* PYQ Frequency Radar Button */}
          <button
            type="button"
            onClick={() => setIsPyqOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 hover:text-amber-200 border border-amber-500/30 text-xs font-semibold flex items-center gap-1.5 transition-all shadow-xs"
            title="5-Year PYQ Frequency Radar & Recurrence Breakdown"
          >
            <TrendingUp className="w-3.5 h-3.5 text-amber-400" />
            <span>PYQ Radar</span>
          </button>

          {/* 5/10-Mark Answer Structurer & Formula Sheet Button */}
          <button
            type="button"
            onClick={() => setIsStructurerOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 hover:text-emerald-200 border border-emerald-500/30 text-xs font-semibold flex items-center gap-1.5 transition-all shadow-xs"
            title="University 5/10-Mark Structured Answers & Unit Formula Sheet"
          >
            <Award className="w-3.5 h-3.5 text-emerald-400" />
            <span>Answer Structurer</span>
          </button>

          {/* Toggle Syllabus Units Accordion */}
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="px-3.5 py-2 rounded-xl bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] text-xs font-semibold text-[var(--text-primary)] border border-[var(--border-card)] flex items-center gap-2 transition-all"
          >
            <span>{isExpanded ? "Hide Syllabus Tree" : `Explore Syllabus (${totalUnits} Units)`}</span>
            <ChevronDown
              className={cn(
                "w-4 h-4 transition-transform duration-300 text-[var(--text-muted)]",
                isExpanded && "rotate-180 text-indigo-400"
              )}
            />
          </button>

          <Link
            href={`/subjects/${subject.id}`}
            className="px-3.5 py-2 rounded-xl bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] text-xs font-semibold text-cyan-400 hover:text-cyan-300 border border-cyan-500/30 flex items-center gap-1.5 transition-all"
          >
            <Eye className="w-3.5 h-3.5 text-cyan-400" />
            <span>Open Details</span>
          </Link>

          {/* AI Tutor Chat Launch */}
          <Link
            href={`/chat?subject=${subject.id}`}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-xs flex items-center gap-1.5 transition-all"
          >
            <Sparkles className="w-3.5 h-3.5 text-white" />
            <span>Ask AI Tutor</span>
          </Link>
        </div>
      </div>

      {/* Expandable Syllabus Units Tree */}
      {isExpanded && (
        <div className="px-6 pb-6 pt-2 border-t border-[var(--border-card)] bg-[var(--bg-subtle)] space-y-3 animate-in fade-in slide-in-from-top-2 duration-300">
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 pb-1">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Unit Syllabus &amp; Topic Checklist
            </h4>
            <span className="text-[11px] text-[var(--text-muted)]">
              Click unit buttons to study with AI
            </span>
          </div>

          <div className="space-y-2.5">
            {units.map((unit) => (
              <UnitListItem
                key={unit.id}
                unit={unit}
                subjectId={subject.id}
                subjectTitle={subject.title || subject.name}
                subjectColor={subjectColor}
                onRemove={onRemoveUnit}
                onToggleStatus={onToggleUnitStatus}
              />
            ))}
          </div>
        </div>
      )}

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
