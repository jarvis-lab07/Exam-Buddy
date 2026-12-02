"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  FileText,
  Search,
  Bot,
  Eye,
  Trash2,
  CheckCircle2,
  Sparkles,
  Layers,
  Tag,
  Calendar,
  X,
  BookOpen,
  Cloud,
  Share2,
  ExternalLink,
  Copy,
  Check,
  Users,
} from "lucide-react";
import { DocumentUploadItem, DocumentCategory } from "@/types";
import { shareGoogleDriveFile } from "@/lib/google-drive-service";
import { shareDocumentWithCohort } from "@/lib/cohort-service";
import { readScopedJson, writeScopedJson } from "@/lib/user-storage";

interface DocumentLibraryProps {
  documents: DocumentUploadItem[];
  onDeleteDocument: (id: string) => void;
}

export function DocumentLibrary({ documents, onDeleteDocument }: DocumentLibraryProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [activePreviewDoc, setActivePreviewDoc] = useState<DocumentUploadItem | null>(null);
  const [copiedDocId, setCopiedDocId] = useState<string | null>(null);
  const [sharingDocId, setSharingDocId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const handleToggleClassShare = async (doc: DocumentUploadItem) => {
    setSharingDocId(doc.id);
    const nextShare = !doc.isShared;
    const res = await shareDocumentWithCohort(doc, nextShare);
    if (res.success) {
      const stored = readScopedJson<DocumentUploadItem[]>("exam_buddy_documents", []);
      const updated = stored.map((d) => (d.id === doc.id ? { ...d, isShared: nextShare } : d));
      writeScopedJson("exam_buddy_documents", updated);
      window.dispatchEvent(new Event("exam_buddy_documents_updated"));
      setToastMessage(
        nextShare
          ? `Shared "${doc.title}" with your Class Cohort & Friends!`
          : `Removed "${doc.title}" from Class Cohort pool.`
      );
    } else {
      setToastMessage(res.error || "Please sign in and complete your College/Branch/Div profile to share.");
    }
    setSharingDocId(null);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const handleShareDocument = async (doc: DocumentUploadItem) => {
    const driveUrl = (doc as any).driveUrl || (doc as any).driveWebLink;
    let linkToShare = driveUrl;

    if (!linkToShare) {
      linkToShare = `${window.location.origin}/upload?doc=${doc.id}`;
    }

    try {
      await navigator.clipboard.writeText(linkToShare);
      setCopiedDocId(doc.id);
      setToastMessage(`Google Drive share link copied! Anyone with link can view.`);
      setTimeout(() => {
        setCopiedDocId(null);
        setToastMessage(null);
      }, 3500);
    } catch (e) {
      prompt("Copy share link:", linkToShare);
    }
  };

  const categories = [
    "All",
    "Mock Interview / Shortlist",
    "Lecture Notes",
    "Syllabus / PPT",
    "Question Bank / PYQ",
    "Cheat Sheet",
  ];

  const filteredDocs = documents.filter((doc) => {
    const title = (doc.title || (doc as any).name || "").toLowerCase();
    const subjectName = (doc.subjectName || (doc as any).subject || "").toLowerCase();
    const subjectCode = (doc.subjectCode || "").toLowerCase();
    const topics = Array.isArray(doc.keyTopics) ? doc.keyTopics : [];

    const matchesSearch =
      title.includes(searchQuery.toLowerCase()) ||
      subjectName.includes(searchQuery.toLowerCase()) ||
      subjectCode.includes(searchQuery.toLowerCase()) ||
      topics.some((t) => t.toLowerCase().includes(searchQuery.toLowerCase()));

    const matchesCategory = selectedCategory === "All" || doc.category === selectedCategory;

    return matchesSearch && matchesCategory;
  });

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Layers className="w-5 h-5 text-indigo-400" />
            Vectorized Document Library
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/25">
              {documents.length} Files
            </span>
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Ingested notes indexed in pgvector and ready for retrieval in the AI Tutor.
          </p>
        </div>

        {/* Search Bar */}
        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search documents or topics..."
            className="w-full h-9 pl-9 pr-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-violet-500/50"
          />
        </div>
      </div>

      {/* Share Toast Banner */}
      {toastMessage && (
        <div className="p-3 bg-blue-500/15 border border-blue-500/30 rounded-2xl text-blue-300 text-xs font-semibold flex items-center justify-between animate-in slide-in-from-top-2 duration-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toastMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Category Filter Chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setSelectedCategory(cat)}
            className={`px-3 py-1 rounded-xl text-xs font-medium shrink-0 transition-all ${
              selectedCategory === cat
                ? "bg-indigo-600 text-white border border-indigo-500/40"
                : "bg-[var(--input-bg)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border-card)]"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Documents Grid / List */}
      {filteredDocs.length === 0 ? (
        <div className="glass-card p-10 rounded-2xl border border-[var(--border-card)] text-center space-y-3">
          <div className="p-3 rounded-2xl bg-[var(--input-bg)] text-[var(--text-muted)] w-fit mx-auto border border-[var(--border-card)]">
            <FileText className="w-6 h-6" />
          </div>
          <p className="text-sm font-semibold text-[var(--text-primary)]">No documents found</p>
          <p className="text-xs text-[var(--text-muted)]">
            Try adjusting your search query or upload a new file above.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredDocs.map((doc) => (
            <div
              key={doc.id}
              className="glass-card p-4 sm:p-5 rounded-2xl border border-[var(--border-card)] hover:border-violet-500/30 transition-all flex flex-col justify-between space-y-3.5 group"
            >
              {/* Top Row: File icon, Title, Badges */}
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-xl bg-violet-600/15 text-violet-400 border border-violet-500/20 shrink-0">
                  <FileText className="w-5 h-5" />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className="px-2 py-0.5 rounded-md text-[10px] font-bold"
                      style={{
                        backgroundColor: `${doc.subjectColor}20`,
                        color: doc.subjectColor,
                      }}
                    >
                      {doc.subjectCode}
                    </span>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-[var(--input-bg)] text-[var(--text-secondary)] border border-[var(--border-card)]">
                      {doc.category}
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />
                      {doc.vectorCount} Vectors
                    </span>
                    {Boolean((doc as any).driveUrl || (doc as any).sourceType === 'google_drive') && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-400 border border-blue-500/25 flex items-center gap-1">
                        <Cloud className="w-3 h-3 text-blue-400" />
                        Google Drive BYOS
                      </span>
                    )}
                  </div>

                  <h3 className="text-sm font-bold text-[var(--text-primary)] truncate mt-1.5 group-hover:text-violet-400 transition-colors">
                    {doc.title}
                  </h3>

                  {doc.unitTitle && (
                    <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">
                      {doc.unitTitle}
                    </p>
                  )}
                </div>
              </div>

              {/* Meta details & Tags */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-card)]">
                <span>{doc.fileSize}</span>
                <span>{doc.pages} pages</span>
                <span>{doc.uploadDate}</span>
                {Boolean((doc as any).driveUrl) && (
                  <span className="text-blue-700 dark:text-blue-400 font-medium">Personal Cloud (0 MB Server)</span>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Link
                    href={`/chat?subject=${doc.subjectId}&q=Explain key concepts from ${encodeURIComponent(doc.title)}`}
                    className="h-7 px-2.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/30 text-violet-700 dark:text-violet-300 border border-violet-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <Bot className="w-3.5 h-3.5" />
                    <span>Ask AI</span>
                  </Link>

                  <Link
                    href={`/flashcards?filterSubject=${doc.subjectId}`}
                    className="h-7 px-2.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Viva Cards</span>
                  </Link>

                  <button
                    type="button"
                    onClick={() => setActivePreviewDoc(doc)}
                    className="h-7 px-2.5 rounded-lg bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-card)] text-xs font-medium flex items-center gap-1.5 transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Summary</span>
                  </button>

                  {Boolean((doc as any).driveUrl || (doc as any).driveWebLink) && (
                    <a
                      href={(doc as any).driveUrl || (doc as any).driveWebLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-7 px-2 rounded-lg bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 border border-blue-500/30 text-xs font-semibold flex items-center gap-1 transition-colors"
                      title="Open file in Google Drive"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Drive</span>
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleToggleClassShare(doc)}
                    disabled={sharingDocId === doc.id}
                    className={`h-7 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1 transition-colors ${
                      doc.isShared
                        ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/35"
                        : "bg-violet-600/15 hover:bg-violet-600/25 text-violet-400 border-violet-500/30"
                    }`}
                    title="Share or unshare this note with classmates in your College, Branch & Division"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>
                      {sharingDocId === doc.id
                        ? "Saving..."
                        : doc.isShared
                        ? "Shared in Class"
                        : "Share to Class"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleShareDocument(doc)}
                    className="h-7 px-2 rounded-lg bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-card)] text-xs font-medium flex items-center gap-1 transition-colors"
                    title="Copy shareable Google Drive link"
                  >
                    {copiedDocId === doc.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-400 font-semibold">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Share2 className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Share</span>
                      </>
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onDeleteDocument(doc.id)}
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                  title="Delete Document"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Document Summary Modal */}
      {activePreviewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in">
          <div className="glass-card w-full max-w-xl p-6 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-card)] shadow-2xl space-y-5 border-t-2 border-violet-500/40">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-violet-600/20 text-violet-400 border border-violet-500/30">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[var(--text-primary)]">{activePreviewDoc.title}</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    {activePreviewDoc.subjectCode}: {activePreviewDoc.subjectName} • {activePreviewDoc.category}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActivePreviewDoc(null)}
                className="p-1.5 rounded-xl bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors border border-[var(--border-card)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* AI Summary Card */}
            <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-2">
              <h4 className="text-xs font-bold text-violet-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-violet-400" />
                AI Syllabus Summary
              </h4>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {activePreviewDoc.summary}
              </p>
            </div>

            {/* Key Topics Chunks */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-cyan-400" />
                Indexed Concept Vectors
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {activePreviewDoc.keyTopics.map((topic, i) => (
                  <span
                    key={i}
                    className="px-2.5 py-1 rounded-lg bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 text-xs font-medium"
                  >
                    {topic}
                  </span>
                ))}
              </div>
            </div>

            {/* Vector Stats */}
            <div className="grid grid-cols-3 gap-2 pt-2 text-center text-xs">
              <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)]">
                <p className="text-[10px] text-[var(--text-muted)]">Total Pages</p>
                <p className="font-bold text-[var(--text-primary)] mt-0.5">{activePreviewDoc.pages}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)]">
                <p className="text-[10px] text-[var(--text-muted)]">Embeddings</p>
                <p className="font-bold text-cyan-400 mt-0.5">{activePreviewDoc.vectorCount} chunks</p>
              </div>
              <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)]">
                <p className="text-[10px] text-[var(--text-muted)]">Status</p>
                <p className="font-bold text-emerald-400 mt-0.5">Vectorized ⚡</p>
              </div>
            </div>

            {/* Footer Buttons */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-card)]">
              <button
                type="button"
                onClick={() => setActivePreviewDoc(null)}
                className="px-4 py-2 rounded-xl bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-secondary)] border border-[var(--border-card)] transition-colors"
              >
                Close
              </button>
              <Link
                href={`/chat?subject=${activePreviewDoc.subjectId}&q=Explain key concepts from ${encodeURIComponent(activePreviewDoc.title)}`}
                className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white flex items-center gap-1.5 shadow-md shadow-violet-600/20 transition-all"
              >
                <Bot className="w-3.5 h-3.5" />
                <span>Launch in AI Tutor</span>
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
