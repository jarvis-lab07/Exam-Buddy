"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  User,
  GraduationCap,
  Building2,
  X,
  CheckCircle2,
  Sparkles,
  LogOut,
  Clock,
  Flame,
  Cloud,
  ExternalLink,
  Users,
  UserPlus,
  Loader2,
  AlertTriangle,
  Wand2,
} from "lucide-react";
import { UserProfile } from "@/types";
import { useAuth } from "@/contexts/AuthContext";
import { createClient } from "@/lib/supabase/client";
import { buildCohortKey, upsertProfileToCloudDetailed } from "@/lib/db-service";
import {
  autoConnectSameClassmates,
  CohortDirectoryItem,
  fetchClassmatesByCohortKey,
  fetchExistingCohortDirectory,
  RegisteredStudentProfile,
} from "@/lib/cohort-service";
import { isDriveConnectedInStorage } from "@/lib/google-drive-service";
import { ALL_REGIONAL_COLLEGES, COLLEGE_GROUPS } from "@/lib/college-directory";

interface ProfileEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserProfile;
  onSave: (updated: UserProfile) => void;
}

const SEMESTER_OPTIONS: Array<{ label: string; value: string; year: string; num: string }> = [
  { label: "Semester 1 (1st Year)", value: "Semester 1 (1st Year)", year: "1st Year", num: "1" },
  { label: "Semester 2 (1st Year)", value: "Semester 2 (1st Year)", year: "1st Year", num: "2" },
  { label: "Semester 3 (2nd Year)", value: "Semester 3 (2nd Year)", year: "2nd Year", num: "3" },
  { label: "Semester 4 (2nd Year)", value: "Semester 4 (2nd Year)", year: "2nd Year", num: "4" },
  { label: "Semester 5 (3rd Year)", value: "Semester 5 (3rd Year)", year: "3rd Year", num: "5" },
  { label: "Semester 6 (3rd Year)", value: "Semester 6 (3rd Year)", year: "3rd Year", num: "6" },
  { label: "Semester 7 (4th Year)", value: "Semester 7 (4th Year)", year: "4th Year", num: "7" },
  { label: "Semester 8 (4th Year)", value: "Semester 8 (4th Year)", year: "4th Year", num: "8" },
];

const STANDARD_DEPARTMENTS = [
  "Computer Engineering",
  "Computer Science & Engineering",
  "Information Technology",
  "Artificial Intelligence & Data Science",
  "Computer Science & Business Systems (CSBS)",
  "Electronics & Telecommunication (ENTC)",
  "Electronics & Telecommunication",
  "Mechanical Engineering",
  "Civil Engineering",
  "Electrical Engineering",
  "Pharmacy / B.Pharm",
];

const QUICK_DIVISIONS = ["Div A", "Div B", "Div C", "Div D"];

function normalizeSemesterAndYear(rawSemester?: string, rawYear?: string): { semester: string; year: string } {
  const semStr = String(rawSemester || "").trim();
  const numMatch = semStr.match(/\d+/);
  if (numMatch) {
    const matched = SEMESTER_OPTIONS.find((s) => s.num === numMatch[0]);
    if (matched) {
      return {
        semester: matched.value,
        year: rawYear?.trim() || matched.year,
      };
    }
  }
  const yrStr = String(rawYear || "").trim();
  if (!semStr && yrStr) {
    const firstForYear = SEMESTER_OPTIONS.find((s) => s.year === yrStr);
    if (firstForYear) return { semester: firstForYear.value, year: yrStr };
  }
  return { semester: semStr, year: yrStr };
}

export function ProfileEditModal({ isOpen, onClose, user, onSave }: ProfileEditModalProps) {
  const [formData, setFormData] = useState<UserProfile>(user);
  const { signOut, user: authUser, isConfigured } = useAuth();

  const [cohortDirectory, setCohortDirectory] = useState<CohortDirectoryItem[]>([]);
  const [knownColleges, setKnownColleges] = useState<string[]>(ALL_REGIONAL_COLLEGES);
  const [extraRegisteredColleges, setExtraRegisteredColleges] = useState<string[]>([]);
  const [useCustomCollege, setUseCustomCollege] = useState(false);
  const [knownDepartments, setKnownDepartments] = useState<string[]>(STANDARD_DEPARTMENTS);
  const [useCustomDept, setUseCustomDept] = useState(false);

  const [sameClassPreview, setSameClassPreview] = useState<RegisteredStudentProfile[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [autoConnectClassmates, setAutoConnectClassmates] = useState(true);

  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveStatusMsg, setSaveStatusMsg] = useState<string | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    // Only initialize form fields on closed -> open transition so parent re-renders
    // or background cohort refreshes never wipe in-progress user edits.
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const { semester, year } = normalizeSemesterAndYear(user.semester, user.year);
    const dept = user.branch || user.department || "";
    setFormData({
      ...user,
      branch: dept,
      department: dept,
      semester,
      year,
    });
    setSaveError(null);
    setSaveStatusMsg(null);

    void fetchExistingCohortDirectory().then(({ cohorts, colleges, departments }) => {
      setCohortDirectory(cohorts);
      const regionalLower = new Set(ALL_REGIONAL_COLLEGES.map((c) => c.toLowerCase()));
      const extraCols = colleges.filter((c) => c && !regionalLower.has(c.toLowerCase()));
      const mergedCols = Array.from(new Set([...ALL_REGIONAL_COLLEGES, ...extraCols]));
      setExtraRegisteredColleges(extraCols);
      setKnownColleges(mergedCols);

      const savedCol = (user.college || "").trim();
      if (savedCol && !mergedCols.some((c) => c.toLowerCase() === savedCol.toLowerCase())) {
        setUseCustomCollege(true);
      } else {
        setUseCustomCollege(false);
      }

      const mergedDepts = Array.from(new Set([...STANDARD_DEPARTMENTS, ...departments]));
      setKnownDepartments(mergedDepts);
      if (dept && !mergedDepts.some((d) => d.toLowerCase() === dept.toLowerCase())) {
        setUseCustomDept(true);
      } else {
        setUseCustomDept(false);
      }
    });
  }, [user, isOpen]);

  const liveCohortKey = useMemo(
    () =>
      buildCohortKey(
        formData.college,
        formData.branch || formData.department,
        formData.division,
        formData.year
      ),
    [formData.college, formData.branch, formData.department, formData.division, formData.year]
  );

  // Live preview of classmates in the same class
  useEffect(() => {
    if (!isOpen || !liveCohortKey) {
      setSameClassPreview([]);
      return;
    }

    const timer = setTimeout(() => {
      setLoadingPreview(true);
      void fetchClassmatesByCohortKey(liveCohortKey).then((mates) => {
        setSameClassPreview(mates);
        setLoadingPreview(false);
      });
    }, 300);

    return () => clearTimeout(timer);
  }, [isOpen, liveCohortKey]);

  if (!isOpen) return null;

  const applyCohortPreset = (item: CohortDirectoryItem) => {
    const normalized = normalizeSemesterAndYear(item.semester, item.year);
    setUseCustomCollege(
      !knownColleges.some((c) => c.toLowerCase() === item.college.toLowerCase())
    );
    setUseCustomDept(
      !knownDepartments.some((d) => d.toLowerCase() === item.branch.toLowerCase())
    );
    setFormData((prev) => ({
      ...prev,
      college: item.college,
      branch: item.branch,
      department: item.branch,
      division: item.division,
      year: normalized.year || item.year,
      semester: normalized.semester || prev.semester,
    }));
  };

  const handleYearChange = (nextYear: string) => {
    const matchingSem = SEMESTER_OPTIONS.find((s) => s.year === nextYear);
    const currentSemObj = SEMESTER_OPTIONS.find((s) => s.value === formData.semester);
    setFormData((prev) => ({
      ...prev,
      year: nextYear,
      semester:
        currentSemObj && currentSemObj.year === nextYear
          ? prev.semester
          : matchingSem?.value || prev.semester,
    }));
  };

  const handleSemesterChange = (nextSem: string) => {
    const matched = SEMESTER_OPTIONS.find((s) => s.value === nextSem);
    setFormData((prev) => ({
      ...prev,
      semester: nextSem,
      year: matched ? matched.year : prev.year,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaveStatusMsg(null);

    const trimmedCollege = (formData.college || "").trim();
    const trimmedBranch = (formData.branch || formData.department || "").trim();
    const trimmedDiv = (formData.division || "").trim();
    const trimmedYear = (formData.year || "").trim();
    const trimmedSem = (formData.semester || "").trim();

    if (!trimmedCollege || !trimmedBranch || !trimmedDiv || !trimmedYear) {
      setSaveError("Please fill College, Department, Division, and Current Year to match with your class.");
      return;
    }

    const cleanProfile: UserProfile = {
      ...formData,
      college: trimmedCollege,
      branch: trimmedBranch,
      department: trimmedBranch,
      division: trimmedDiv,
      year: trimmedYear,
      semester: trimmedSem,
      activeCohort: [trimmedCollege.split(" ")[0], trimmedBranch.split(" ")[0]]
        .filter(Boolean)
        .join(" • "),
    };

    setIsSaving(true);

    try {
      localStorage.setItem("exam_buddy_user_profile", JSON.stringify(cleanProfile));
      localStorage.setItem("exambuddy_cohort_user", JSON.stringify(cleanProfile));
    } catch (err) {
      console.error(err);
    }

    if (isConfigured && authUser && authUser.id !== "demo-user-id") {
      try {
        const cloudRes = await upsertProfileToCloudDetailed(cleanProfile);
        if (!cloudRes.ok) {
          setIsSaving(false);
          setSaveError(`Saved locally, but cloud sync failed: ${cloudRes.error || "Check Supabase schema/connection."}`);
          return;
        }

        const supabase = createClient();
        try {
          await supabase.auth.updateUser({
            data: {
              full_name: cleanProfile.name,
              name: cleanProfile.name,
              college: cleanProfile.college,
              department: cleanProfile.branch,
              branch: cleanProfile.branch,
              division: cleanProfile.division,
              currentYear: cleanProfile.year,
              semester: cleanProfile.semester,
              prnNumber: cleanProfile.prnNumber,
            },
          });
        } catch (authMetaErr) {
          console.warn("[Profile Auth Metadata Sync Notice]", authMetaErr);
        }

        if (autoConnectClassmates && cloudRes.cohortKey) {
          const connResult = await autoConnectSameClassmates(cloudRes.cohortKey);
          if (connResult.connectedCount > 0 || connResult.pendingCount > 0) {
            setSaveStatusMsg(
              `Profile saved! Connected with ${connResult.connectedCount} classmate(s)` +
                (connResult.pendingCount > 0 ? ` (${connResult.pendingCount} request(s) sent).` : ".")
            );
          } else {
            setSaveStatusMsg("Profile saved to your class cohort!");
          }
        } else {
          setSaveStatusMsg("Profile saved to cloud!");
        }
      } catch (err: any) {
        console.error("[Profile Supabase Sync Error]", err);
        setIsSaving(false);
        setSaveError(err?.message || "Failed to sync profile with Supabase.");
        return;
      }
    }

    onSave(cleanProfile);
    window.dispatchEvent(new Event("exambuddy-profile-updated"));
    window.dispatchEvent(new Event("exambuddy-cohort-updated"));

    setIsSaving(false);
    setTimeout(() => {
      onClose();
    }, 650);
  };

  const handleSignOut = async () => {
    onClose();
    await signOut();
  };

  const avatarSrc =
    formData.avatarUrl ||
    formData.avatar ||
    (authUser?.user_metadata?.avatar_url as string | undefined) ||
    (authUser?.user_metadata?.picture as string | undefined);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200">
      <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-surface)] shadow-2xl space-y-5 scrollbar-thin scrollbar-thumb-white/10 text-[var(--text-primary)]">
        {/* Header */}
        <div className="flex items-start justify-between pb-3 border-b border-[var(--border-card)]">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center text-white font-extrabold text-lg shadow-lg shadow-violet-500/25 ring-2 ring-violet-500/40 overflow-hidden">
              {avatarSrc ? (
                <img src={avatarSrc} alt={formData.name || "Student"} className="w-full h-full object-cover" />
              ) : (
                <span>{formData.name?.charAt(0).toUpperCase() || "S"}</span>
              )}
            </div>
            <div>
              <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                {formData.name || "Student Profile"}
                {authUser && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-500 dark:text-emerald-400 border border-emerald-500/30">
                    Signed In
                  </span>
                )}
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5 font-mono">
                {formData.email || "No email set"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--border-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick Stats Banner */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] text-xs">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-amber-500 dark:text-amber-400" />
            <div>
              <div className="text-[10px] text-[var(--text-muted)] uppercase font-semibold">Study Streak</div>
              <div className="font-bold text-amber-500 dark:text-amber-300">{formData.streakDays || 0} Days Active</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-violet-400" />
            <div>
              <div className="text-[10px] text-[var(--text-muted)] uppercase font-semibold">Daily Target</div>
              <div className="font-bold text-violet-500 dark:text-violet-300">{formData.dailyGoal || 60} Mins / Day</div>
            </div>
          </div>

          <div className="col-span-2 sm:col-span-1 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-400" />
            <div>
              <div className="text-[10px] text-[var(--text-muted)] uppercase font-semibold">Cohort Pool</div>
              <div className="font-bold text-cyan-500 dark:text-cyan-300 truncate max-w-[110px]">
                {[formData.division, formData.year].filter(Boolean).join(" • ") || "Not set"}
              </div>
            </div>
          </div>
        </div>

        {saveError && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{saveError}</span>
          </div>
        )}

        {saveStatusMsg && (
          <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{saveStatusMsg}</span>
          </div>
        )}

        {/* Editable Form */}
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* Identity Section */}
          <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-3">
            <div className="text-[11px] font-bold text-violet-400 uppercase tracking-wider flex items-center gap-1.5">
              <User className="w-3.5 h-3.5" />
              Personal & Student Identity
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Full Name *</label>
                <input
                  type="text"
                  required
                  value={formData.name || ""}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Email Address *</label>
                <input
                  type="email"
                  required
                  value={formData.email || ""}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
                />
              </div>
            </div>
          </div>

          {/* Academic Specifications */}
          <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold text-cyan-400 uppercase tracking-wider flex items-center gap-1.5">
                <GraduationCap className="w-3.5 h-3.5" />
                Academic Specification
              </div>
              {liveCohortKey && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-400 font-semibold border border-cyan-500/25">
                  Cohort Ready
                </span>
              )}
            </div>

            {/* 1-Click Join Existing Class Cohort Presets */}
            {cohortDirectory.length > 0 && (
              <div className="p-2.5 rounded-xl bg-cyan-500/5 border border-cyan-500/25 space-y-2">
                <div className="text-[11px] font-bold text-cyan-400 flex items-center gap-1.5">
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>1-Click Join Existing Class (Auto-fills exact College, Dept &amp; Div)</span>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {cohortDirectory.slice(0, 6).map((c) => {
                    const isSelected = c.cohortKey === liveCohortKey;
                    return (
                      <button
                        key={c.cohortKey}
                        type="button"
                        onClick={() => applyCohortPreset(c)}
                        className={`px-2.5 py-1.5 rounded-lg border text-left text-[11px] transition-all flex items-center gap-1.5 ${
                          isSelected
                            ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-bold"
                            : "bg-[var(--input-bg)] border-[var(--border-card)] hover:border-cyan-400/60 text-[var(--text-secondary)]"
                        }`}
                      >
                        <Users className="w-3 h-3 text-cyan-400 shrink-0" />
                        <span className="truncate max-w-[230px]">
                          {c.college} • {c.branch} • {c.division} • {c.year} ({c.studentCount})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* College / Institute with Regional Dropdown + Custom Toggle */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-cyan-400" />
                  College / Institute Name *
                </label>
                <button
                  type="button"
                  onClick={() => setUseCustomCollege((v) => !v)}
                  className="text-[10px] text-cyan-400 hover:underline font-semibold"
                >
                  {useCustomCollege ? "Pick from regional list" : "Custom"}
                </button>
              </div>

              {useCustomCollege ? (
                <>
                  <input
                    type="text"
                    required
                    list="exambuddy-college-suggestions"
                    placeholder="Type your college or institute name..."
                    value={formData.college || ""}
                    onChange={(e) => setFormData({ ...formData, college: e.target.value })}
                    className="w-full h-9 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
                  />
                  <datalist id="exambuddy-college-suggestions">
                    {knownColleges.map((col) => (
                      <option key={col} value={col} />
                    ))}
                  </datalist>
                </>
              ) : (
                <select
                  required
                  value={
                    knownColleges.find(
                      (c) => c.toLowerCase() === (formData.college || "").trim().toLowerCase()
                    ) || ""
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "__custom__") {
                      setUseCustomCollege(true);
                      return;
                    }
                    setFormData({ ...formData, college: val });
                  }}
                  className="w-full h-9 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
                >
                  <option value="" disabled>
                    Select your college / institute...
                  </option>
                  {extraRegisteredColleges.length > 0 && (
                    <optgroup label="Registered Class Colleges on Exam-Buddy">
                      {extraRegisteredColleges.map((col) => (
                        <option key={`reg-${col}`} value={col}>
                          {col}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {COLLEGE_GROUPS.map((group) => (
                    <optgroup key={group.region} label={group.region}>
                      {group.colleges.map((col) => (
                        <option key={col} value={col}>
                          {col}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  <option value="__custom__">+ Type custom college / university...</option>
                </select>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Smart Department Picker */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-[var(--text-secondary)]">Department / Major *</label>
                  <button
                    type="button"
                    onClick={() => setUseCustomDept((v) => !v)}
                    className="text-[10px] text-cyan-400 hover:underline font-semibold"
                  >
                    {useCustomDept ? "Pick from list" : "Custom"}
                  </button>
                </div>

                {useCustomDept ? (
                  <input
                    type="text"
                    required
                    placeholder="e.g. Computer Engineering"
                    value={formData.branch || formData.department || ""}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        branch: e.target.value,
                        department: e.target.value,
                      })
                    }
                    className="w-full h-9 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
                  />
                ) : (
                  <select
                    required
                    value={
                      knownDepartments.find(
                        (d) => d.toLowerCase() === (formData.branch || formData.department || "").toLowerCase()
                      ) || ""
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === "__custom__") {
                        setUseCustomDept(true);
                        return;
                      }
                      setFormData({ ...formData, branch: val, department: val });
                    }}
                    className="w-full h-9 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
                  >
                    <option value="" disabled>Select Department</option>
                    {knownDepartments.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                    <option value="__custom__">+ Type custom department...</option>
                  </select>
                )}
              </div>

              {/* Smart Division Picker + Quick Pills */}
              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Division (Div) *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Div A"
                  value={formData.division || ""}
                  onChange={(e) => setFormData({ ...formData, division: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {QUICK_DIVISIONS.map((divLabel) => {
                    const active = (formData.division || "").trim().toLowerCase() === divLabel.toLowerCase();
                    return (
                      <button
                        key={divLabel}
                        type="button"
                        onClick={() => setFormData({ ...formData, division: divLabel })}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors ${
                          active
                            ? "bg-violet-600 text-white border-violet-500"
                            : "bg-[var(--input-bg)] text-[var(--text-muted)] border-[var(--border-card)] hover:border-violet-400"
                        }`}
                      >
                        {divLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Linked Current Year <-> Semester */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Current Year *</label>
                <select
                  required
                  value={formData.year || ""}
                  onChange={(e) => handleYearChange(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
                >
                  <option value="" disabled>Select Year</option>
                  <option value="1st Year">1st Year</option>
                  <option value="2nd Year">2nd Year</option>
                  <option value="3rd Year">3rd Year</option>
                  <option value="4th Year">4th Year</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Semester *</label>
                <select
                  required
                  value={formData.semester || ""}
                  onChange={(e) => handleSemesterChange(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-violet-500"
                >
                  <option value="" disabled>Select Semester</option>
                  {SEMESTER_OPTIONS.map((sem) => (
                    <option key={sem.value} value={sem.value}>
                      {sem.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">College PRN / Roll No</label>
                <input
                  type="text"
                  placeholder="Optional PRN or roll no"
                  value={formData.prnNumber || ""}
                  onChange={(e) => setFormData({ ...formData, prnNumber: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] font-mono focus:outline-none focus:border-violet-500"
                />
              </div>
            </div>

            {/* Live Same-Class Classmates Preview & Auto-Connect */}
            {liveCohortKey && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-400">
                    <UserPlus className="w-3.5 h-3.5" />
                    {loadingPreview ? (
                      <span>Checking classmates in your class...</span>
                    ) : sameClassPreview.length > 0 ? (
                      <span>
                        {sameClassPreview.length} classmate{sameClassPreview.length > 1 ? "s" : ""} found in{" "}
                        {formData.division} • {formData.year}
                      </span>
                    ) : (
                      <span>No classmates registered in this exact class yet (you&apos;ll be #1!)</span>
                    )}
                  </div>
                </div>

                {sameClassPreview.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {sameClassPreview.slice(0, 6).map((mate) => (
                      <span
                        key={mate.id}
                        className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300"
                      >
                        {mate.name} ({mate.handle})
                      </span>
                    ))}
                  </div>
                )}

                <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer pt-0.5">
                  <input
                    type="checkbox"
                    checked={autoConnectClassmates}
                    onChange={(e) => setAutoConnectClassmates(e.target.checked)}
                    className="w-3.5 h-3.5 accent-emerald-500"
                  />
                  <span>
                    Auto-connect as friends with classmates in the same class on save
                  </span>
                </label>
              </div>
            )}
          </div>

          {/* Daily Goal & Preferences */}
          <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-3">
            <div className="text-[11px] font-bold text-amber-500 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              Daily Study Goal Target
            </div>

            <div className="flex items-center gap-3">
              <input
                type="number"
                min={15}
                max={300}
                step={15}
                value={formData.dailyGoal || 60}
                onChange={(e) =>
                  setFormData({ ...formData, dailyGoal: parseInt(e.target.value, 10) || 60 })
                }
                className="w-28 h-9 px-3 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] font-bold text-center focus:outline-none focus:border-violet-500"
              />
              <span className="text-xs text-[var(--text-secondary)]">Minutes per day exam practice</span>
            </div>
          </div>

          {/* Connected Accounts & Cloud Integrations */}
          <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-3">
            <div className="text-[11px] font-bold text-blue-500 dark:text-blue-400 uppercase tracking-wider flex items-center gap-1.5">
              <Cloud className="w-3.5 h-3.5" />
              Connected Accounts & Storage
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)]">
                <div className="flex items-center gap-2">
                  <div className="w-5 h-5 rounded-full bg-white flex items-center justify-center font-bold text-blue-600 text-[10px] shrink-0 border border-slate-300">
                    G
                  </div>
                  <div>
                    <div className="font-semibold text-[var(--text-primary)]">Google Authentication</div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[200px]">
                      {authUser?.email || formData.email || "Not connected"}
                    </div>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                  Active
                </span>
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)]">
                <div className="flex items-center gap-2">
                  <div className="w-5 h-5 rounded-full bg-blue-500/15 flex items-center justify-center text-blue-500 text-[10px] shrink-0">
                    <Cloud className="w-3 h-3" />
                  </div>
                  <div>
                    <div className="font-semibold text-[var(--text-primary)]">Google Drive (BYOS)</div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {isDriveConnectedInStorage() ? "Connected (drive.file scope)" : "Optional cloud material import"}
                    </div>
                  </div>
                </div>
                <a
                  href="/upload"
                  onClick={onClose}
                  className="px-2.5 py-1 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 text-[11px] font-bold border border-blue-500/25 transition-colors flex items-center gap-1"
                >
                  <span>{isDriveConnectedInStorage() ? "Manage" : "Connect"}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-between pt-3 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={handleSignOut}
              className="px-4 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-bold flex items-center gap-2 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out Account</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                className="px-4 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-xs font-semibold text-slate-300 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-xs font-bold text-white flex items-center gap-1.5 shadow-lg shadow-violet-500/25 transition-all"
              >
                {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>{isSaving ? "Saving & Connecting..." : "Save Student Specs"}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
