import { Subject } from "@/types";
import { getScopedKey } from "@/lib/user-storage";
import {
  fetchSubjectsFromCloud,
  upsertSubjectToCloud,
  deleteSubjectFromCloud,
} from "@/lib/db-service";

const BASE_STORAGE_KEY = "exam_buddy_user_subjects";
const CUSTOM_ONLY_KEY = "exam_buddy_custom_syllabus_only";

export const DEFAULT_VIVA_COLORS = [
  "#6366F1", // Indigo
  "#06B6D4", // Cyan
  "#8B5CF6", // Violet
  "#10B981", // Emerald
  "#F59E0B", // Amber
  "#F43F5E", // Rose
  "#3B82F6", // Blue
  "#14B8A6", // Teal
];

export function isCustomSyllabusOnly(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const val = localStorage.getItem(getScopedKey(CUSTOM_ONLY_KEY));
    return val === null ? true : val === "true";
  } catch {
    return true;
  }
}

export function setCustomSyllabusOnly(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(getScopedKey(CUSTOM_ONLY_KEY), enabled ? "true" : "false");
    window.dispatchEvent(new Event("exam_buddy_subjects_updated"));
  } catch (e) {
    console.error("Failed to set custom syllabus mode:", e);
  }
}

/**
 * Gets all user-created subjects for the active user scope (fresh [] by default).
 */
export function getUserSubjects(): Subject[] {
  if (typeof window === "undefined") return [];

  try {
    const stored = localStorage.getItem(getScopedKey(BASE_STORAGE_KEY));
    if (!stored) return [];
    const parsed: Subject[] = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error("Error loading user subjects:", e);
    return [];
  }
}

/**
 * Saves subjects to user-scoped localStorage and notifies subscribers.
 */
export function saveUserSubjects(subjects: Subject[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(getScopedKey(BASE_STORAGE_KEY), JSON.stringify(subjects));
    window.dispatchEvent(new Event("exam_buddy_subjects_updated"));
  } catch (e) {
    console.error("Failed to save subjects:", e);
  }
}

/**
 * Pulls the signed-in user's subjects from Supabase and updates the local scoped cache.
 */
export async function syncSubjectsWithCloud(): Promise<Subject[]> {
  const cloud = await fetchSubjectsFromCloud();
  if (cloud !== null) {
    saveUserSubjects(cloud);
    return cloud;
  }
  return getUserSubjects();
}

/**
 * Creates a subject locally and persists it to Supabase if signed in.
 */
export async function createUserSubjectWithSync(newSubject: Subject): Promise<Subject> {
  const current = getUserSubjects();
  saveUserSubjects([newSubject, ...current]);

  const cloudSaved = await upsertSubjectToCloud(newSubject);
  if (cloudSaved && cloudSaved.id !== newSubject.id) {
    const latest = getUserSubjects().map((s) =>
      s.id === newSubject.id ? cloudSaved : s
    );
    saveUserSubjects(latest);
    return cloudSaved;
  }
  return newSubject;
}

/**
 * Updates an existing subject locally and in Supabase if signed in.
 */
export async function updateUserSubjectWithSync(updatedSubject: Subject): Promise<void> {
  const current = getUserSubjects();
  const next = current.map((s) => (s.id === updatedSubject.id ? updatedSubject : s));
  saveUserSubjects(next);
  await upsertSubjectToCloud(updatedSubject);
}

/**
 * Deletes a subject locally and from Supabase if signed in.
 */
export async function deleteUserSubjectWithSync(subjectId: string): Promise<Subject[]> {
  const current = getUserSubjects();
  const updated = current.filter((s) => s.id !== subjectId);
  saveUserSubjects(updated);
  await deleteSubjectFromCloud(subjectId);
  return updated;
}

/**
 * Adds a new custom subject by basic fields.
 */
export function addUserSubject(newSubjectData: {
  name: string;
  code?: string;
  color?: string;
  degree?: Subject["degree"];
  semesterOrYear?: string;
}): Subject {
  const current = getUserSubjects();
  const color = newSubjectData.color || DEFAULT_VIVA_COLORS[current.length % DEFAULT_VIVA_COLORS.length];
  const code = newSubjectData.code?.trim() || newSubjectData.name.slice(0, 4).toUpperCase() + (100 + current.length);
  const id = `subj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const newSubject: Subject = {
    id,
    name: newSubjectData.name.trim(),
    title: newSubjectData.name.trim(),
    code,
    degree: newSubjectData.degree || "Engineering",
    semesterOrYear: newSubjectData.semesterOrYear || "Current Semester",
    color,
    accentColor: color,
    examDate: "TBD",
    units: [
      {
        id: `${id}-u1`,
        unitNumber: 1,
        title: "Unit 1: Core Concepts",
        topics: ["Key Topics"],
        status: "not_started",
        progressPercentage: 0,
        notesCount: 0,
        flashcardsCount: 0,
      },
    ],
  };

  void createUserSubjectWithSync(newSubject);
  return newSubject;
}

export function deleteUserSubject(subjectId: string): Subject[] {
  const current = getUserSubjects();
  const updated = current.filter((s) => s.id !== subjectId);
  saveUserSubjects(updated);
  void deleteSubjectFromCloud(subjectId);
  return updated;
}

/**
 * Configures up to 5 subjects at once and syncs them to Supabase if signed in.
 */
export function configureMy5Subjects(subjectNames: string[]): Subject[] {
  const newSubjects: Subject[] = subjectNames
    .filter((n) => n.trim().length > 0)
    .map((name, idx) => {
      const color = DEFAULT_VIVA_COLORS[idx % DEFAULT_VIVA_COLORS.length];
      const code = name.replace(/[^A-Za-z]/g, "").slice(0, 4).toUpperCase() || `SUB${idx + 1}`;
      const id = `subj-${idx + 1}-${Date.now()}`;

      return {
        id,
        name: name.trim(),
        title: name.trim(),
        code,
        degree: "Engineering",
        semesterOrYear: "Current Semester",
        color,
        accentColor: color,
        examDate: "TBD",
        totalUnits: 1,
        completedUnits: 0,
        totalTopics: 1,
        masteredTopics: 0,
        units: [
          {
            id: `${id}-u1`,
            unitNumber: 1,
            title: "Unit 1: Key Topics & Shortlist",
            topics: ["Core Exam Topics"],
            status: "not_started",
            progressPercentage: 0,
            notesCount: 0,
            flashcardsCount: 0,
          },
        ],
      };
    });

  saveUserSubjects(newSubjects);
  newSubjects.forEach((subj) => {
    void upsertSubjectToCloud(subj).then((cloudSaved) => {
      if (cloudSaved && cloudSaved.id !== subj.id) {
        const latest = getUserSubjects().map((s) =>
          s.id === subj.id ? cloudSaved : s
        );
        saveUserSubjects(latest);
      }
    });
  });
  return newSubjects;
}
