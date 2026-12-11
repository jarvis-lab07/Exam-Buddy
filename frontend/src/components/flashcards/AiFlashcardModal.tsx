"use client";

import React, { useEffect, useState } from "react";
import {
  Sparkles,
  Bot,
  Layers,
  X,
  Loader2,
  BookOpen,
  Zap,
} from "lucide-react";
import { getUserSubjects } from "@/lib/subject-service";
import { Flashcard, Subject } from "@/types";
import { aiGateway } from "@/lib/ai-gateway";
import { retrieveRagContext } from "@/lib/rag-service";
import { extractJsonFromAiText } from "@/lib/server-ai-helper";

interface AiFlashcardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCardsGenerated: (cards: Flashcard[]) => void;
}

export function AiFlashcardModal({ isOpen, onClose, onCardsGenerated }: AiFlashcardModalProps) {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [subjectId, setSubjectId] = useState<string>("general");
  const [topic, setTopic] = useState("");
  const [cardCount, setCardCount] = useState<number>(3);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const list = getUserSubjects();
      setSubjects(list);
      setSubjectId(list.length > 0 ? list[0].id : "general");
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const selectedSubject = subjects.find((s) => s.id === subjectId) || {
    id: "general",
    name: "General Study",
    code: "STUDY",
    color: "#8B5CF6",
  };

  const handleGenerate = async () => {
    if (!topic.trim() || isLoading) return;

    setIsLoading(true);

    try {
      const ragMatches = await retrieveRagContext(topic, "scope3_subject", selectedSubject.id);
      const ragContext = ragMatches.map((m) => m.content).join("\n\n");

      const aiRes = await aiGateway.execute({
        feature: "flashcards",
        messages: [
          {
            role: "system",
            content:
              'You are an academic flashcard generator. Output ONLY a valid JSON array of flashcards with no markdown wrapper. Schema: [{"question":"...","answer":"...","formula":"optional formula","examTip":"optional tip","difficulty":"easy|medium|hard"}]',
          },
          {
            role: "user",
            content: `Generate exactly ${cardCount} high-yield exam flashcards for "${selectedSubject.name}" on the topic "${topic}".\n\nStudy Context:\n${ragContext.slice(0, 3000)}`,
          },
        ],
      });

      const parsed = aiRes.text
        ? extractJsonFromAiText<
            Array<{
              question?: string;
              answer?: string;
              formula?: string;
              examTip?: string;
              difficulty?: "easy" | "medium" | "hard";
            }>
          >(aiRes.text)
        : null;

      let newCards: Flashcard[] = [];

      if (Array.isArray(parsed) && parsed.length > 0) {
        newCards = parsed
          .filter((item) => item?.question && item?.answer)
          .slice(0, cardCount)
          .map((item, idx) => ({
            id: `ai-card-${Date.now()}-${idx + 1}`,
            subjectId: selectedSubject.id,
            subjectName: selectedSubject.name,
            subjectCode: selectedSubject.code,
            subjectColor: selectedSubject.color,
            unitTitle: topic,
            question: String(item.question),
            answer: String(item.answer),
            formula: item.formula ? String(item.formula) : undefined,
            examTip: item.examTip ? String(item.examTip) : undefined,
            difficulty:
              item.difficulty === "easy" || item.difficulty === "hard" ? item.difficulty : "medium",
            deckType: "high-yield",
            masteryStatus: "new",
            reviewIntervalDays: 1,
          }));
      }

      // Dynamic count-accurate fallback if AI output was unavailable or unparseable
      if (newCards.length === 0) {
        const templates = [
          {
            q: `Define ${topic} and state its primary purpose in ${selectedSubject.name}.`,
            a: `${topic} provides a formal framework in ${selectedSubject.name} for solving core structural and analytical problems with predictable complexity bounds.`,
            difficulty: "easy" as const,
          },
          {
            q: `What are the core steps or invariant properties of ${topic}?`,
            a: `Key workflow: (1) Identify input constraints, (2) Apply core ${topic} rules/equations, (3) Verify boundary and termination invariants.`,
            difficulty: "medium" as const,
          },
          {
            q: `What is a common worst-case edge condition or pitfall in ${topic}?`,
            a: `Degenerate or boundary inputs can degrade performance or violate assumptions unless preconditions are explicitly checked.`,
            difficulty: "hard" as const,
          },
          {
            q: `How does ${topic} compare against alternative approaches in ${selectedSubject.name}?`,
            a: `${topic} trades off implementation complexity or memory overhead for tighter correctness and performance guarantees.`,
            difficulty: "medium" as const,
          },
          {
            q: `Write a 5-mark exam outline for explaining ${topic}.`,
            a: `1. Formal Definition -> 2. Architecture / Diagram -> 3. Step-by-Step Mechanism -> 4. Complexity / Formula -> 5. Real-world Applications.`,
            difficulty: "medium" as const,
          },
        ];

        for (let i = 0; i < cardCount; i++) {
          const tpl = templates[i % templates.length];
          newCards.push({
            id: `ai-card-${Date.now()}-${i + 1}`,
            subjectId: selectedSubject.id,
            subjectName: selectedSubject.name,
            subjectCode: selectedSubject.code,
            subjectColor: selectedSubject.color,
            unitTitle: topic,
            question: i >= templates.length ? `[Part ${i + 1}] ${tpl.q}` : tpl.q,
            answer: tpl.a,
            difficulty: tpl.difficulty,
            deckType: "high-yield",
            masteryStatus: "new",
            reviewIntervalDays: 1,
          });
        }
      }

      onCardsGenerated(newCards);
      onClose();
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in">
      <div className="glass-card w-full max-w-lg p-6 rounded-2xl border border-white/[0.1] bg-[#121320] shadow-2xl space-y-5 border-t-2 border-violet-500/40">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-violet-600/20 text-violet-400 border border-violet-500/30">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Generate Flashcards with AI</h3>
              <p className="text-xs text-slate-400">
                Create exam recall cards from topics, slides, or syllabus modules.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Inputs */}
        <div className="space-y-4 text-xs">
          {/* Subject Picker */}
          <div className="space-y-1.5">
            <label className="font-semibold text-slate-300 flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-violet-400" />
              Course / Subject
            </label>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-[#141624] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-violet-500/50"
            >
              {subjects.length === 0 ? (
                <option value="general">General Study</option>
              ) : (
                subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code}: {s.name || s.title}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Topic Input */}
          <div className="space-y-1.5">
            <label className="font-semibold text-slate-300 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-amber-400" />
              Target Topic or Concept
            </label>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Red-Black Tree Rotations, TCP Flow Control, Deadlock Conditions..."
              className="w-full h-10 px-3 rounded-xl bg-[#141624] border border-white/[0.08] text-xs text-white placeholder-slate-400 focus:outline-none focus:border-violet-500/50"
            />
          </div>

          {/* Card Count */}
          <div className="space-y-1.5">
            <label className="font-semibold text-slate-300">Number of Flashcards</label>
            <div className="flex gap-2">
              {[3, 5, 8].map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => setCardCount(count)}
                  className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-all ${
                    cardCount === count
                      ? "bg-violet-600 border-violet-500/40 text-white border"
                      : "bg-white/[0.03] border-white/[0.06] text-slate-400 hover:text-white border"
                  }`}
                >
                  {count} Cards
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-slate-300"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleGenerate}
            disabled={!topic.trim() || isLoading}
            className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white flex items-center gap-1.5 disabled:opacity-40"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Generating Cards...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>Generate Cards</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
