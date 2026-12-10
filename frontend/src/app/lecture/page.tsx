"use client";

import React, { useState, useEffect } from "react";
import {
  Video,
  Play,
  Bookmark,
  FileText,
  HelpCircle,
  Layers,
  Sparkles,
  Link as LinkIcon,
  Search,
  BookOpen,
  Plus,
  Clock,
  ExternalLink,
  ChevronRight,
} from "lucide-react";
import { YouTubePlayer } from "@/components/lecture/YouTubePlayer";
import { BookmarkManager } from "@/components/lecture/BookmarkManager";
import { LectureAiTutor } from "@/components/lecture/LectureAiTutor";
import { LectureNotesPanel } from "@/components/lecture/LectureNotesPanel";
import { LectureQuizPanel } from "@/components/lecture/LectureQuizPanel";
import { LectureFlashcardsPanel } from "@/components/lecture/LectureFlashcardsPanel";
import {
  extractYouTubeVideoId,
  formatTimestamp,
  getStoredWorkspaces,
  getWorkspaceByVideoId,
  saveWorkspace,
  syncLectureWorkspacesWithCloud,
  LectureWorkspaceData,
  TimestampBookmark,
  LectureNote,
} from "@/lib/youtube-service";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";

export default function YouTubeStudyWorkspacePage() {
  const { user } = useAuth();
  const [workspace, setWorkspace] = useState<LectureWorkspaceData | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [currentTimestampSec, setCurrentTimestampSec] = useState(0);
  const [seekToTimeSec, setSeekToTimeSec] = useState<number | null>(null);
  const [activeBottomTab, setActiveBottomTab] = useState<"notes" | "bookmarks" | "quiz" | "flashcards" | "resources">("notes");
  const [isUrlModalOpen, setIsUrlModalOpen] = useState(false);

  // Load user's stored workspace on mount or auth change (starts fresh if none saved)
  useEffect(() => {
    try {
      const list = getStoredWorkspaces();
      if (list.length > 0) {
        setWorkspace(list[0]);
        setCurrentTimestampSec(list[0].lastWatchedTimestampSec || 0);
      } else {
        setWorkspace(null);
        setCurrentTimestampSec(0);
      }
    } catch (e) {
      console.error(e);
      setWorkspace(null);
    }

    void syncLectureWorkspacesWithCloud().then((cloudList) => {
      if (cloudList.length > 0) {
        setWorkspace((prev) => prev || cloudList[0]);
      }
    });
  }, [user]);

  const handleOpenYouTubeUrl = async (urlToParse?: string) => {
    const targetUrl = urlToParse || urlInput;
    const extractedId = extractYouTubeVideoId(targetUrl);
    if (!extractedId) {
      alert("Please enter a valid YouTube URL (e.g., https://www.youtube.com/watch?v=... or https://www.youtube.com/live/...)");
      return;
    }

    const existing = getWorkspaceByVideoId(extractedId);
    if (existing) {
      setWorkspace(existing);
      setCurrentTimestampSec(existing.lastWatchedTimestampSec);
      setUrlInput("");
      setIsUrlModalOpen(false);
      return;
    }

    // Attempt oEmbed Title Fetching
    let fetchedTitle = "";
    try {
      const oembedRes = await fetch(`https://noembed.com/embed?url=https://www.youtube.com/watch?v=${extractedId}`);
      if (oembedRes.ok) {
        const oembedData = await oembedRes.json();
        if (oembedData.title) {
          fetchedTitle = oembedData.title;
        }
      }
    } catch (e) {
      console.warn("oEmbed fetch warning:", e);
    }

    const computedTitle = fetchedTitle || `YouTube Lecture (${extractedId})`;

    const newWorkspace: LectureWorkspaceData = {
      id: `lec-${extractedId}`,
      youtubeUrl: targetUrl,
      videoId: extractedId,
      title: computedTitle,
      thumbnailUrl: `https://img.youtube.com/vi/${extractedId}/hqdefault.jpg`,
      durationSec: 3600,
      lastWatchedTimestampSec: 0,
      completionPercent: 0,
      subjectName: "YouTube AI Study",
      topicTitle: "Lecture Video Workspace",
      unitTitle: "Video Notes & Bookmarks",
      bookmarks: [],
      notes: [],
      chatHistory: [
        {
          role: "assistant",
          content: `Hello! I am your AI Lecture Tutor for "${computedTitle}". Ask me any doubt about the lecture, request summaries, or generate practice questions!`,
        },
      ],
      updatedAt: new Date().toISOString(),
    };

    setWorkspace(newWorkspace);
    saveWorkspace(newWorkspace);
    setCurrentTimestampSec(0);
    setUrlInput("");
    setIsUrlModalOpen(false);
  };

  const handleSelectBookmark = (timestampSec: number) => {
    setSeekToTimeSec(timestampSec);
    setTimeout(() => setSeekToTimeSec(null), 300);
  };

  const handleAddBookmark = (newBm: TimestampBookmark) => {
    if (!workspace) return;
    const updatedBms = [newBm, ...workspace.bookmarks];
    const updatedWorkspace = { ...workspace, bookmarks: updatedBms };
    setWorkspace(updatedWorkspace);
    saveWorkspace(updatedWorkspace);
  };

  const handleDeleteBookmark = (id: string) => {
    if (!workspace) return;
    const updatedBms = workspace.bookmarks.filter((b) => b.id !== id);
    const updatedWorkspace = { ...workspace, bookmarks: updatedBms };
    setWorkspace(updatedWorkspace);
    saveWorkspace(updatedWorkspace);
  };

  const handleAddNote = (newNote: LectureNote) => {
    if (!workspace) return;
    const updatedNotes = [newNote, ...workspace.notes];
    const updatedWorkspace = { ...workspace, notes: updatedNotes };
    setWorkspace(updatedWorkspace);
    saveWorkspace(updatedWorkspace);
  };

  const handleDeleteNote = (id: string) => {
    if (!workspace) return;
    const updatedNotes = workspace.notes.filter((n) => n.id !== id);
    const updatedWorkspace = { ...workspace, notes: updatedNotes };
    setWorkspace(updatedWorkspace);
    saveWorkspace(updatedWorkspace);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* Top Header & URL Switcher */}
      <div className="glass-card p-5 rounded-2xl border border-[var(--border-card)] border-t-2 border-red-500/50 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-3 rounded-2xl bg-red-500/15 text-red-400 border border-red-500/30 shrink-0">
            <Video className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-red-600 dark:text-red-400">
                YouTube AI Study Workspace
              </span>
              {workspace?.subjectName && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-violet-500/20 text-violet-700 dark:text-violet-400 border border-violet-500/30">
                  {workspace.subjectName}
                </span>
              )}
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] truncate mt-0.5" title={workspace?.title || "Load a YouTube Lecture"}>
              {workspace ? workspace.title : "Paste any YouTube Lecture URL to start"}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIsUrlModalOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold flex items-center gap-2 transition-all shadow-md"
          >
            <Plus className="w-4 h-4" />
            <span>Load YouTube URL</span>
          </button>
        </div>
      </div>

      {!workspace ? (
        <div className="glass-card p-10 rounded-2xl border border-[var(--border-card)] text-center space-y-5 max-w-2xl mx-auto">
          <div className="w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400 mx-auto">
            <Play className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-bold text-[var(--text-primary)]">No lecture loaded yet</h2>
            <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
              Paste any YouTube lecture URL below to open the video player, timestamp bookmarks, smart notes, and AI lecture tutor.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 max-w-lg mx-auto">
            <input
              type="text"
              placeholder="https://www.youtube.com/watch?v=..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleOpenYouTubeUrl();
                }
              }}
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)] text-xs focus:outline-none focus:border-red-500"
            />
            <button
              type="button"
              onClick={() => void handleOpenYouTubeUrl()}
              className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold shadow-md shrink-0"
            >
              Open Video
            </button>
          </div>
        </div>
      ) : (
        <>

      {/* Main Dual-Pane Section: Left (Video) | Right (AI Tutor Chat) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: YouTube Player (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          <YouTubePlayer
            videoId={workspace.videoId}
            initialTimestampSec={workspace.lastWatchedTimestampSec}
            onTimeUpdate={(t) => setCurrentTimestampSec(t)}
            onQuickBookmark={(t) => {
              const quickBm: TimestampBookmark = {
                id: `bm-${Date.now()}`,
                timestampSec: t,
                timestampFormatted: formatTimestamp(t),
                title: `Bookmark at ${formatTimestamp(t)}`,
                type: "Important",
                createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
              };
              handleAddBookmark(quickBm);
            }}
            seekToTimeSec={seekToTimeSec}
          />

          {/* Quick Stats Bar */}
          <div className="glass-card p-4 rounded-xl border border-[var(--border-card)] bg-[var(--bg-card)] flex items-center justify-between text-xs text-[var(--text-muted)] flex-wrap gap-2 shadow-xs">
            <span className="flex items-center gap-1.5 font-mono text-[var(--text-primary)]">
              <Clock className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
              Current Position: <span className="text-amber-500 dark:text-amber-300 font-bold">{formatTimestamp(currentTimestampSec)}</span>
            </span>
            <span>{workspace.bookmarks.length} Bookmarks</span>
            <span>{workspace.notes.length} AI Notes</span>
          </div>
        </div>

        {/* RIGHT COLUMN: AI Tutor Chat (5 cols) */}
        <div className="lg:col-span-5">
          <LectureAiTutor
            workspace={workspace}
            currentTimestampSec={currentTimestampSec}
            onSaveAsNote={(content, title) => {
              const note: LectureNote = {
                id: `note-${Date.now()}`,
                timestampSec: currentTimestampSec,
                title: title || `AI Note [${formatTimestamp(currentTimestampSec)}]`,
                content,
                type: "custom",
                createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
              };
              handleAddNote(note);
              setActiveBottomTab("notes");
            }}
            onAddBookmark={handleAddBookmark}
            onTriggerQuiz={() => setActiveBottomTab("quiz")}
            onTriggerFlashcards={() => setActiveBottomTab("flashcards")}
          />
        </div>
      </div>

      {/* BOTTOM PANEL: Resizable Tabbed Workspace */}
      <div className="glass-card rounded-2xl border border-[var(--border-card)] p-5 space-y-4 bg-[var(--bg-card)] shadow-xl">
        {/* Bottom Tab Navigation */}
        <div className="flex items-center gap-2 border-b border-[var(--border-card)] pb-2 overflow-x-auto no-scrollbar">
          {[
            { id: "notes", label: `Smart Notes (${workspace.notes.length})`, icon: FileText },
            { id: "bookmarks", label: `Timestamp Bookmarks (${workspace.bookmarks.length})`, icon: Bookmark },
            { id: "quiz", label: "AI Practice Quiz", icon: HelpCircle },
            { id: "flashcards", label: "3D Flashcards Deck", icon: Layers },
            { id: "resources", label: "Lecture Resources & RAG", icon: BookOpen },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeBottomTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveBottomTab(tab.id as any)}
                className={cn(
                  "px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all shrink-0",
                  isActive
                    ? "bg-violet-600/15 text-violet-600 dark:text-violet-200 border border-violet-500/40 shadow-sm"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                )}
              >
                <Icon className="w-3.5 h-3.5 text-violet-400" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Tab Content Rendering */}
        <div className="pt-2">
          {activeBottomTab === "notes" && (
            <LectureNotesPanel
              notes={workspace.notes}
              currentTimestampSec={currentTimestampSec}
              lectureTitle={workspace.title}
              onAddNote={handleAddNote}
              onDeleteNote={handleDeleteNote}
            />
          )}

          {activeBottomTab === "bookmarks" && (
            <BookmarkManager
              bookmarks={workspace.bookmarks}
              currentTimestampSec={currentTimestampSec}
              onSelectBookmark={handleSelectBookmark}
              onAddBookmark={handleAddBookmark}
              onDeleteBookmark={handleDeleteBookmark}
            />
          )}

          {activeBottomTab === "quiz" && (
            <LectureQuizPanel lectureTitle={workspace.title} />
          )}

          {activeBottomTab === "flashcards" && (
            <LectureFlashcardsPanel lectureTitle={workspace.title} />
          )}

          {activeBottomTab === "resources" && (
            <div className="space-y-4 text-xs text-[var(--text-secondary)]">
              <div className="glass-card p-4 rounded-xl border border-[var(--border-card)] space-y-2">
                <h4 className="font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-cyan-400" />
                  Syllabus Vector Indexing & Reference Materials
                </h4>
                <p className="text-[11px] text-[var(--text-muted)]">
                  This YouTube lecture is indexed in Exam Buddy&apos;s RAG knowledge base. AI Tutor uses both the video context and your uploaded course docs.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
        </>
      )}

      {/* Load YouTube URL Modal */}
      {isUrlModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="glass-card max-w-lg w-full p-6 rounded-2xl border border-[var(--border-card)] space-y-4 bg-[var(--bg-surface)] shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Video className="w-5 h-5 text-red-500" />
                Open YouTube AI Lecture Workspace
              </h3>
              <button
                type="button"
                onClick={() => setIsUrlModalOpen(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                âœ•
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1.5">
                Paste YouTube Lecture Link or Video ID:
              </label>
              <input
                type="text"
                placeholder="https://www.youtube.com/watch?v=..."
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)] text-xs focus:outline-none focus:border-red-500"
                autoFocus
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsUrlModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleOpenYouTubeUrl()}
                className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold shadow-md"
              >
                Open Workspace
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
