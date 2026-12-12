"use client";

import React, { Suspense, useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  CheckCircle2,
  Cloud,
} from "lucide-react";
import { FileDropzone } from "@/components/upload/FileDropzone";
import { DocumentLibrary } from "@/components/upload/DocumentLibrary";
import { GoogleDrivePickerModal } from "@/components/upload/GoogleDrivePickerModal";
import { DocumentUploadItem, Flashcard } from "@/types";
import { isDriveConnectedInStorage, getDriveStorageQuota } from "@/lib/google-drive-service";
import { useAuth } from "@/contexts/AuthContext";
import { readScopedJson, writeScopedJson } from "@/lib/user-storage";
import {
  fetchDocumentsFromCloud,
  upsertDocumentToCloud,
  deleteDocumentFromCloud,
} from "@/lib/db-service";
import { deleteCardsForSubject } from "@/lib/mock-interview-service";
import { getUserSubjects, updateUserSubjectWithSync } from "@/lib/subject-service";
import {
  doesDocumentMatchSubject,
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

function UploadPageContent() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const initialSubjectId = searchParams.get("subject") || undefined;
  const rawUnitParam = searchParams.get("unit");
  const initialUnitNumber = rawUnitParam ? parseInt(rawUnitParam, 10) || undefined : undefined;

  const [documents, setDocuments] = useState<DocumentUploadItem[]>([]);
  const [isDriveModalOpen, setIsDriveModalOpen] = useState(false);

  // Load user-scoped documents and sync from Supabase when logged in
  useEffect(() => {
    const loadDocs = () => {
      const local = readScopedJson<DocumentUploadItem[]>("exam_buddy_documents", []);
      setDocuments(Array.isArray(local) ? local : []);
    };
    loadDocs();

    void fetchDocumentsFromCloud().then((cloud) => {
      if (cloud !== null) {
        setDocuments(cloud);
        writeScopedJson("exam_buddy_documents", cloud);
        window.dispatchEvent(new Event("exam_buddy_documents_updated"));
      }
    });

    window.addEventListener("exam_buddy_documents_updated", loadDocs);
    return () => window.removeEventListener("exam_buddy_documents_updated", loadDocs);
  }, [user]);

  const syncSubjectUnitsAfterDocChange = async (
    targetSubjectId: string | undefined,
    updatedDocs: DocumentUploadItem[],
    uploadedDoc?: DocumentUploadItem
  ) => {
    const subjects = getUserSubjects();
    const flashcards = readScopedJson<Flashcard[]>("exam_buddy_flashcards", []);
    const targetSubject = subjects.find(
      (s) =>
        (targetSubjectId && s.id === targetSubjectId) ||
        (uploadedDoc && doesDocumentMatchSubject(uploadedDoc, s))
    );
    if (!targetSubject) return;

    const { updatedSubject, changed } = syncSubjectWithDocuments(
      targetSubject,
      updatedDocs,
      flashcards
    );
    if (changed) {
      await updateUserSubjectWithSync(updatedSubject);
    }

    // If uploaded doc has text and units still have placeholder names or empty topics, try AI enrichment
    const hasUnresolvedUnits = updatedSubject.units.some(
      (u) => isPlaceholderUnitTitle(u.title) || u.topics.length === 0
    );
    if (uploadedDoc?.rawText && uploadedDoc.rawText.trim().length > 80 && hasUnresolvedUnits) {
      try {
        await hydrateEncryptedApiKeys();
        const provider = getActiveProvider();
        const providerKeys = {
          gemini: getStoredApiKeys("gemini"),
          groq: getStoredApiKeys("groq"),
          openai: getStoredApiKeys("openai"),
          anthropic: getStoredApiKeys("anthropic"),
        };
        const hasAnyKey =
          Object.values(providerKeys).some((arr) => arr.length > 0) ||
          provider === "ollama";
        if (!hasAnyKey) return;

        const matchingDocs = updatedDocs.filter((d) =>
          doesDocumentMatchSubject(d, updatedSubject)
        );
        const context = matchingDocs
          .map(
            (d) =>
              `[File: ${d.title} | Unit Hint: ${d.unitTitle || "Auto"}]\n${(d.rawText || d.summary || "").slice(0, 2500)}`
          )
          .join("\n\n")
          .slice(0, 12000);

        const res = await fetch("/api/exam-tools", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "extract_units",
            subjectCode: updatedSubject.code,
            subjectTitle: updatedSubject.title || updatedSubject.name,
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
        if (data?.generatedBy === "ai" && Array.isArray(data.units) && data.units.length > 0) {
          const latestSubject =
            getUserSubjects().find((s) => s.id === updatedSubject.id) || updatedSubject;
          const aiSync = syncSubjectWithDocuments(latestSubject, updatedDocs, flashcards, {
            aiExtractedUnits: data.units as ParsedSyllabusUnit[],
          });
          if (aiSync.changed) {
            await updateUserSubjectWithSync(aiSync.updatedSubject);
          }
        }
      } catch {
        // Deterministic sync already succeeded above
      }
    }
  };

  const handleFileUploaded = (item: any) => {
    const userSubjects = getUserSubjects();
    const fallbackSubj =
      (initialSubjectId && userSubjects.find((s) => s.id === initialSubjectId)) ||
      userSubjects[0];
    const resolvedSubjectId = item.subjectId || fallbackSubj?.id || "";
    const resolvedSubjectName =
      (item.subjectName && item.subjectName !== "Study Subject" ? item.subjectName : "") ||
      item.subject ||
      fallbackSubj?.name ||
      "General Notes";
    const resolvedSubjectCode =
      (item.subjectCode && item.subjectCode !== "DOC" ? item.subjectCode : "") ||
      fallbackSubj?.code ||
      "DOC";

    const sanitizedItem: DocumentUploadItem = {
      id: item.id || `doc-${Date.now()}`,
      title: item.title || item.name || "Imported Document",
      subjectId: resolvedSubjectId,
      subjectName: resolvedSubjectName,
      subjectCode: resolvedSubjectCode,
      subjectColor: item.subjectColor || fallbackSubj?.color || "#3B82F6",
      unitTitle: item.unitTitle || undefined,
      fileType: item.fileType || (item.name?.endsWith(".docx") ? "doc" : "pdf"),
      fileSize: item.fileSize || item.size || "3.2 MB",
      category: item.category || "Lecture Notes",
      status: item.status === "completed" ? "ready" : (item.status || "ready"),
      uploadDate: item.uploadDate || item.uploadedAt || "Just now",
      pages: item.pages || 1,
      vectorCount: item.vectorCount || 210,
      summary: item.summary || "Imported from personal Google Drive storage.",
      keyTopics: Array.isArray(item.keyTopics) ? item.keyTopics : ["Google Drive Sync", "Cloud Notes", "pgvector RAG"],
      extractedQuestions: Array.isArray(item.extractedQuestions) ? item.extractedQuestions : [],
      fileUrl: item.fileUrl || item.driveUrl || undefined,
      driveWebLink: item.driveWebLink || item.driveUrl || undefined,
      rawText: item.rawText || undefined,
      isShared: Boolean(item.isShared),
    };

    const updated = [sanitizedItem, ...documents];
    setDocuments(updated);
    writeScopedJson("exam_buddy_documents", updated);
    window.dispatchEvent(new Event("exam_buddy_documents_updated"));
    void upsertDocumentToCloud(sanitizedItem);
    void syncSubjectUnitsAfterDocChange(sanitizedItem.subjectId, updated, sanitizedItem);
  };

  const handleDeleteDocument = (id: string) => {
    const deletedDoc = documents.find((d) => d.id === id);
    const updated = documents.filter((d) => d.id !== id);
    setDocuments(updated);
    writeScopedJson("exam_buddy_documents", updated);
    window.dispatchEvent(new Event("exam_buddy_documents_updated"));

    if (deletedDoc && deletedDoc.category === "Mock Interview / Shortlist") {
      const hasRemainingMockForSubject = updated.some(
        (d) =>
          d.subjectId === deletedDoc.subjectId &&
          d.category === "Mock Interview / Shortlist"
      );
      if (!hasRemainingMockForSubject) {
        deleteCardsForSubject(deletedDoc.subjectId, true);
      }
    }
    if (deletedDoc) {
      void syncSubjectUnitsAfterDocChange(deletedDoc.subjectId, updated);
    }
    void deleteDocumentFromCloud(id);
  };

  // Google Drive BYOS Connection & Quota State
  const [isDriveConnected, setIsDriveConnected] = useState(false);
  const [driveQuota, setDriveQuota] = useState<{ usageGB: number; limitGB: number; email?: string } | null>(null);

  useEffect(() => {
    const checkDrive = async () => {
      const connected = isDriveConnectedInStorage();
      setIsDriveConnected(connected);
      if (connected) {
        const quota = await getDriveStorageQuota();
        if (quota) setDriveQuota(quota);
      }
    };
    checkDrive();
  }, [isDriveModalOpen]);

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Top Banner & Google Drive BYOS Storage Hub */}
      <div className="glass-card p-6 sm:p-7 rounded-2xl border border-[var(--border-card)] border-t-2 border-blue-500/40 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="flex items-start gap-4">
          <div className="p-3 rounded-2xl bg-blue-500/10 text-blue-400 border border-blue-500/25 shrink-0">
            <Cloud className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-2xl font-bold text-[var(--text-primary)]">
                Upload & Google Drive BYOS Hub
              </h1>
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/25 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                Student-Owned Drive (BYOS)
              </span>
            </div>
            <p className="text-sm text-[var(--text-muted)] max-w-xl">
              Exam-Buddy uses your own personal Google Drive for 100% free, private storage. Upload notes, sync study materials, and share Drive links with peers—without consuming server storage.
            </p>
          </div>
        </div>

        {/* Live Personal Google Drive BYOS Gauge */}
        <div className="glass-card p-4 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-elevated)] min-w-[280px] space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[var(--text-muted)] flex items-center gap-1.5 font-medium">
              <Cloud className="w-3.5 h-3.5 text-blue-400" />
              Personal Google Drive
            </span>
            <span className="text-[var(--text-primary)] font-bold">
              {driveQuota ? `${driveQuota.usageGB} / ${driveQuota.limitGB} GB` : "15 GB Free Tier"}
            </span>
          </div>

          {/* Storage bar */}
          <div className="w-full h-2 rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-blue-500 to-indigo-500 rounded-full"
              style={{
                width: `${driveQuota ? Math.min(100, (driveQuota.usageGB / driveQuota.limitGB) * 100) : 0}%`,
              }}
            />
          </div>

          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-card)]">
            <span className="flex items-center gap-1 text-emerald-400 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              0 MB Server Cost
            </span>
            <button
              type="button"
              onClick={() => setIsDriveModalOpen(true)}
              className="text-blue-400 hover:text-blue-300 font-semibold transition-colors flex items-center gap-1"
            >
              <span>{isDriveConnected ? "Open Drive" : "Connect Drive"}</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Dropzone for Ingestion */}
      <FileDropzone
        onFileUploaded={handleFileUploaded}
        initialSubjectId={initialSubjectId}
        initialUnitNumber={initialUnitNumber}
      />

      {/* Vectorized Document Library */}
      <DocumentLibrary
        documents={documents}
        onDeleteDocument={handleDeleteDocument}
      />

      {/* Google Drive BYOS Picker Modal */}
      <GoogleDrivePickerModal
        isOpen={isDriveModalOpen}
        onClose={() => setIsDriveModalOpen(false)}
        onFileUploaded={handleFileUploaded}
      />
    </div>
  );
}

export default function UploadPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-[var(--text-muted)]">Loading upload hub...</div>}>
      <UploadPageContent />
    </Suspense>
  );
}
