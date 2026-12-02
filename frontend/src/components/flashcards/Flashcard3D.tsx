"use client";

import React, { useState } from "react";
import {
  RotateCw,
  Sparkles,
  HelpCircle,
  Lightbulb,
  CheckCircle2,
  Clock,
  Zap,
  Code,
  AlertTriangle,
} from "lucide-react";
import { Flashcard } from "@/types";
import { calculateSM2 } from "@/lib/sm2-algorithm";
import { updateFlashcardReview } from "@/lib/db-service";
import { AnswerRenderer } from "./AnswerRenderer";

interface Flashcard3DProps {
  card: Flashcard;
  onRate: (rating: "again" | "hard" | "good" | "easy") => void;
}

export function Flashcard3D({ card, onRate }: Flashcard3DProps) {
  const [isFlipped, setIsFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);

  // Reset flip and hint when card changes
  React.useEffect(() => {
    setIsFlipped(false);
    setShowHint(false);
  }, [card.id]);

  const handleRate = async (e: React.MouseEvent, rating: "again" | "hard" | "good" | "easy") => {
    e.stopPropagation();

    // Grade map: 0: again, 1: hard, 2: good, 3: easy
    const gradeMap = { again: 0, hard: 1, good: 2, easy: 3 };
    const grade = gradeMap[rating];

    const sm2Result = calculateSM2(grade, {
      repetition: card.reviewIntervalDays ? Math.max(1, Math.floor(card.reviewIntervalDays / 2)) : 0,
      interval: card.reviewIntervalDays || 1,
      easeFactor: card.easeFactor || 2.5,
    });


    // Persist to Supabase if configured
    await updateFlashcardReview(card.id, sm2Result);

    onRate(rating);
  };


  const getDifficultyBadge = (diff: Flashcard["difficulty"]) => {
    switch (diff) {
      case "easy":
        return <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">Easy</span>;
      case "medium":
        return <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-400 border border-amber-500/25">Medium</span>;
      case "hard":
        return <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-400 border border-rose-500/25">Hard</span>;
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto perspective-1000 min-h-[380px] sm:min-h-[420px] select-none">
      <div
        onClick={() => setIsFlipped(!isFlipped)}
        className={`relative w-full h-full min-h-[380px] sm:min-h-[420px] transition-transform duration-500 transform-style-3d cursor-pointer ${
          isFlipped ? "rotate-y-180" : ""
        }`}
      >
        {/* ================= FRONT SIDE ================= */}
        <div className="absolute inset-0 w-full h-full backface-hidden p-6 sm:p-8 rounded-3xl border border-[var(--border-card)] bg-[var(--bg-card)] dark:bg-gradient-to-b dark:from-[#151627] dark:to-[#0E0F1A] text-[var(--text-primary)] shadow-2xl flex flex-col justify-between space-y-4">
          {/* Front Header */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="px-2.5 py-1 rounded-lg text-xs font-bold"
                style={{
                  backgroundColor: `${card.subjectColor}20`,
                  color: card.subjectColor,
                }}
              >
                {card.subjectCode}
              </span>
              {card.companyTag && (
                <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1 shadow-sm">
                  🏢 {card.companyTag}
                </span>
              )}
              {card.unitTitle && (
                <span className="text-xs text-[var(--text-muted)] font-medium hidden sm:inline-block">
                  {card.unitTitle}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {getDifficultyBadge(card.difficulty)}
              <span className="text-[11px] text-[var(--text-muted)] font-mono">
                {card.deckType === "mistake-notebook" ? "🔥 Weak Spot" : "High-Yield"}
              </span>
            </div>
          </div>

          {/* Front Body: Question */}
          <div className="flex-1 flex flex-col justify-center my-auto py-4 space-y-3">
            <span className="text-[11px] font-mono uppercase tracking-wider text-violet-600 dark:text-violet-400 font-semibold flex items-center gap-1.5">
              <HelpCircle className="w-3.5 h-3.5" />
              Exam Recall Question
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] leading-relaxed">
              {card.question}
            </h2>

            {/* Hint Box (if available) */}
            {card.hint && (
              <div
                onClick={(e) => {
                  e.stopPropagation();
                  setShowHint(!showHint);
                }}
                className="pt-2"
              >
                {showHint ? (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                    <Lightbulb className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <span>{card.hint}</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="text-xs text-amber-700 dark:text-amber-400/90 hover:text-amber-600 dark:hover:text-amber-300 flex items-center gap-1.5 transition-colors"
                  >
                    <Lightbulb className="w-3.5 h-3.5" />
                    <span>Need a hint? Click to reveal</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Front Footer */}
          <div className="pt-3 border-t border-[var(--border-card)] flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="flex items-center gap-1.5">
              <RotateCw className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              Click card to reveal answer
            </span>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">Spacebar ␣</span>
          </div>
        </div>

        {/* ================= BACK SIDE ================= */}
        <div className="absolute inset-0 w-full h-full backface-hidden rotate-y-180 p-6 sm:p-8 rounded-3xl border border-violet-500/30 bg-[var(--bg-card)] dark:bg-gradient-to-b dark:from-[#181932] dark:to-[#101121] text-[var(--text-primary)] shadow-2xl flex flex-col justify-between space-y-4 overflow-y-auto">
          {/* Back Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-card)] pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="px-2.5 py-1 rounded-lg text-xs font-bold"
                style={{
                  backgroundColor: `${card.subjectColor}20`,
                  color: card.subjectColor,
                }}
              >
                {card.subjectCode}
              </span>
              {card.companyTag && (
                <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1">
                  🏢 {card.companyTag}
                </span>
              )}
              <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Answer &amp; Model Proof
              </span>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsFlipped(false);
              }}
              className="p-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--border-card)] text-[var(--text-secondary)] text-xs flex items-center gap-1 transition-colors"
            >
              <RotateCw className="w-3 h-3" /> Flip back
            </button>
          </div>

          {/* Back Body: Answer, Formula, Code, Exam Tip */}
          <div className="flex-1 space-y-3 py-1">
            <AnswerRenderer answer={card.answer} />

            {/* Formula Block */}
            {card.formula && (
              <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-cyan-500/30 text-xs font-mono text-cyan-700 dark:text-cyan-300">
                <span className="text-[10px] text-cyan-700 dark:text-cyan-400 font-bold block mb-0.5">Key Formula:</span>
                {card.formula}
              </div>
            )}

            {/* Code Snippet */}
            {card.codeSnippet && (
              <pre className="always-dark p-3 rounded-xl bg-[#090A14] border border-white/[0.08] text-xs font-mono text-violet-300 overflow-x-auto">
                {card.codeSnippet}
              </pre>
            )}

            {/* Exam Tip */}
            {card.examTip && (
              <div className="p-3 rounded-xl bg-violet-600/10 border border-violet-500/20 text-xs text-violet-900 dark:text-violet-200 flex items-start gap-2">
                <Zap className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-violet-700 dark:text-violet-300">Exam Marking Tip: </span>
                  {card.examTip}
                </div>
              </div>
            )}
          </div>

          {/* Back Footer: SM-2 Spaced Repetition Rating Buttons */}
          <div className="pt-3 border-t border-[var(--border-card)] space-y-2">
            <p className="text-[11px] text-center text-[var(--text-muted)] font-medium">
              How well did you know this concept? (SM-2 Spaced Repetition)
            </p>

            <div className="grid grid-cols-4 gap-2">
              <button
                type="button"
                onClick={(e) => handleRate(e, "again")}
                className="py-2 px-1 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold text-center transition-colors"
              >
                <span className="block text-[10px] text-rose-600 dark:text-rose-400/90">&lt; 10 min</span>
                <span>Again</span>
              </button>

              <button
                type="button"
                onClick={(e) => handleRate(e, "hard")}
                className="py-2 px-1 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-semibold text-center transition-colors"
              >
                <span className="block text-[10px] text-amber-700 dark:text-amber-400/90">1 Day</span>
                <span>Hard</span>
              </button>

              <button
                type="button"
                onClick={(e) => handleRate(e, "good")}
                className="py-2 px-1 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-700 dark:text-indigo-300 text-xs font-semibold text-center transition-colors"
              >
                <span className="block text-[10px] text-indigo-600 dark:text-indigo-400/90">3 Days</span>
                <span>Good</span>
              </button>

              <button
                type="button"
                onClick={(e) => handleRate(e, "easy")}
                className="py-2 px-1 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold text-center transition-colors"
              >
                <span className="block text-[10px] text-emerald-700 dark:text-emerald-400/90">7 Days</span>
                <span>Easy</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
