"use client";

import React, { useEffect, useState } from "react";
import {
  Search,
  Flame,
  Bell,
  Menu,
  Sparkles,
  Key,
  Timer,
  LogIn,
  Moon,
  Sun,
  Trees,
  ShieldCheck,
  ShieldAlert,
} from "lucide-react";
import { AiSearchModal } from "@/components/search/AiSearchModal";
import { ApiKeyModal } from "@/components/ai/ApiKeyModal";
import { AuthModal } from "@/components/auth/AuthModal";
import { ClassroomExamSyncModal } from "@/components/cohorts/ClassroomExamSyncModal";
import { ProfileEditModal } from "@/components/profile/ProfileEditModal";
import { CalendarCheck, User } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import {
  getActiveProvider,
  getStoredApiKey,
  hydrateEncryptedApiKeys,
  AI_KEYS_UPDATED_EVENT,
  AI_PROVIDERS,
  type AIProvider,
} from "@/lib/ai-service";
import { cn } from "@/lib/utils";

interface HeaderProps {
  onToggleSidebar: () => void;
  onToggleFocusDock?: () => void;
  focusDockExpanded?: boolean;
}

export function Header({ onToggleSidebar, onToggleFocusDock, focusDockExpanded }: HeaderProps) {
  const [showNotifications, setShowNotifications] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isKeyModalOpen, setIsKeyModalOpen] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isExamSyncOpen, setIsExamSyncOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [activeProvider, setActiveProvider] = useState<AIProvider>("gemini");
  const [hasApiKey, setHasApiKey] = useState(false);

  const { user, signOut } = useAuth();
  const { theme, setTheme } = useTheme();

  const refreshKeyStatus = () => {
    const prov = getActiveProvider();
    setActiveProvider(prov);
    const key = getStoredApiKey(prov);
    setHasApiKey(Boolean(key));
  };

  useEffect(() => {
    void hydrateEncryptedApiKeys().then(() => {
      refreshKeyStatus();
    });
    window.addEventListener(AI_KEYS_UPDATED_EVENT, refreshKeyStatus);
    return () => window.removeEventListener(AI_KEYS_UPDATED_EVENT, refreshKeyStatus);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const isGoogleUser = user?.user_metadata?.provider_type === "google" || user?.app_metadata?.provider === "google";

  return (
    <>
      <header className="sticky top-0 z-30 grid grid-cols-[auto_1fr_auto] items-center gap-3 h-14 px-3 sm:px-5 bg-[var(--bg-surface)]/90 backdrop-blur-xl border-b border-[var(--border-card)]">
        <div className="flex items-center gap-2">
          <button
            onClick={onToggleSidebar}
            className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
            aria-label="Toggle sidebar"
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* Focus Drawer Toggle */}
          {onToggleFocusDock !== undefined && (
            <button
              onClick={onToggleFocusDock}
              className={cn(
                "flex items-center gap-1.5 h-8 px-2.5 rounded-xl text-xs font-semibold transition-all border",
                focusDockExpanded
                  ? "bg-violet-600 text-white border-violet-500 shadow-md shadow-violet-500/20"
                  : "bg-[var(--input-bg)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] border-[var(--border-card)]"
              )}
              title="Toggle Focus Hub (Pomodoro & Ambient Lo-Fi)"
            >
              <Timer className="w-3.5 h-3.5 text-violet-400" />
              <span className="hidden sm:inline">Focus</span>
            </button>
          )}

          {/* Classroom Exam Sync Button */}
          <button
            type="button"
            onClick={() => setIsExamSyncOpen(true)}
            className="hidden xs:flex items-center gap-1.5 h-8 px-2.5 rounded-xl bg-violet-600/10 hover:bg-violet-600/20 text-violet-700 dark:text-violet-300 border border-violet-500/30 text-xs font-bold transition-all"
            title="Classroom Exam Sync & Batch Countdowns"
          >
            <CalendarCheck className="w-3.5 h-3.5 text-violet-500 dark:text-violet-400" />
            <span className="hidden md:inline">Exam Sync</span>
          </button>
        </div>

        {/* Global Search Bar */}
        <div className="flex justify-center min-w-0">
          <button
            type="button"
            onClick={() => setIsSearchOpen(true)}
            className="relative flex items-center w-full max-w-xl h-9 pl-9 pr-16 rounded-xl bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] border border-[var(--input-border)] hover:border-violet-500/40 text-sm text-[var(--text-muted)] hover:text-[var(--text-secondary)] transition-all text-left group"
          >
            <Search className="absolute left-3 w-4 h-4 text-[var(--text-muted)] group-hover:text-violet-400 transition-colors" />
            <span className="truncate">Ask AI Tutor or search syllabus...</span>
            <span className="hidden sm:inline-flex absolute right-2 items-center gap-1 px-1.5 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[10px] font-medium text-[var(--text-muted)]">
              <Sparkles className="w-2.5 h-2.5 text-violet-400" />
              Ctrl+K
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* Mobile Theme Cycle Button */}
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : theme === "light" ? "nature" : "dark")}
            className="sm:hidden p-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
            title={`Current theme: ${theme}. Click to switch theme`}
          >
            {theme === "dark" && <Moon className="w-4 h-4 text-emerald-400" />}
            {theme === "light" && <Sun className="w-4 h-4 text-amber-500" />}
            {theme === "nature" && <Trees className="w-4 h-4 text-emerald-400" />}
          </button>

          {/* Desktop 3-Way Theme Switcher Toggle */}
          <div className="hidden sm:flex items-center p-1 rounded-xl bg-[var(--input-bg)] border border-[var(--border-card)] gap-1">
            <button
              onClick={() => setTheme("dark")}
              className={cn(
                "p-1.5 rounded-lg text-xs transition-colors",
                theme === "dark"
                  ? "bg-[#10a37f] text-white shadow-sm font-medium"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              )}
              title="ChatGPT Dark Theme"
            >
              <Moon className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => setTheme("light")}
              className={cn(
                "p-1.5 rounded-lg text-xs transition-colors",
                theme === "light"
                  ? "bg-emerald-600 text-white shadow-sm font-medium"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              )}
              title="Pro Daylight (Clean White)"
            >
              <Sun className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => setTheme("nature")}
              className={cn(
                "p-1.5 rounded-lg text-xs transition-colors",
                theme === "nature"
                  ? "bg-emerald-600 text-white shadow-sm font-medium"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              )}
              title="Nature Calm (Live Motion Wallpaper)"
            >
              <Trees className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Quick BYOK Key Badge */}
          <button
            type="button"
            onClick={() => setIsKeyModalOpen(true)}
            className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] border border-[var(--border-card)] text-xs transition-colors"
            title="Configure AI API Key (Gemini, Groq, OpenAI)"
          >
            <Key className="w-3 h-3 text-amber-500 dark:text-amber-400" />
            {hasApiKey ? (
              <span className="text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
                {AI_PROVIDERS[activeProvider].name.split(" ")[0]}
              </span>
            ) : (
              <span className="text-amber-700 dark:text-amber-300 font-medium text-[11px]">API Key</span>
            )}
          </button>

          <div className="badge-streak hidden xs:inline-flex sm:inline-flex h-8 px-2.5 border border-amber-500/35 bg-amber-500/10">
            <Flame className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 fill-amber-400/30" />
            <span>0 Days</span>
          </div>

          <div className="relative">
            <button
              onClick={() => setShowNotifications((v) => !v)}
              className="relative p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
              aria-label="Notifications"
            >
              <Bell className="w-5 h-5" />
            </button>

            {showNotifications && (
              <div className="absolute right-0 mt-2 w-80 p-3 card shadow-2xl z-50">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--border-card)]">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">Notifications</span>
                  <button
                    className="text-[10px] text-violet-600 dark:text-violet-400 hover:underline"
                    onClick={() => setShowNotifications(false)}
                  >
                    Close
                  </button>
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  No new notifications right now. Start a study session or upload notes to track progress.
                </p>
              </div>
            )}
          </div>

          {/* User Account / Auth Trigger */}
          {user ? (
            <button
              onClick={() => setIsProfileModalOpen(true)}
              title={`Logged in as ${user.email}. Click to view & edit student profile or sign out.`}
              className="relative flex items-center gap-2 p-1 pr-2.5 rounded-full bg-[var(--input-bg)] hover:bg-[var(--bg-elevated)] border border-[var(--border-card)] hover:border-violet-500/40 transition-all group"
            >
              <div className="relative w-7 h-7 rounded-full bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center text-white font-bold text-xs ring-1 ring-violet-500/40 overflow-hidden">
                {user.user_metadata?.avatar_url || user.user_metadata?.picture ? (
                  <img
                    src={user.user_metadata?.avatar_url || user.user_metadata?.picture}
                    alt={user.user_metadata?.full_name || 'User avatar'}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span>{user.email?.charAt(0).toUpperCase() || 'U'}</span>
                )}
                {isGoogleUser && (
                  <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-white flex items-center justify-center text-[8px] font-black text-blue-600 border border-slate-900 shadow-xs">
                    G
                  </span>
                )}
              </div>
              <div className="hidden md:flex flex-col text-left">
                <span className="text-xs text-[var(--text-primary)] max-w-[90px] truncate leading-none font-semibold">
                  {user.user_metadata?.full_name?.split(' ')[0] || user.email?.split('@')[0]}
                </span>
                <span className="text-[9px] text-[var(--text-muted)] leading-none mt-0.5">
                  {isGoogleUser ? 'Google User' : 'Student Specs'}
                </span>
              </div>
            </button>
          ) : (
            <button
              onClick={() => setIsAuthModalOpen(true)}
              className="flex items-center gap-1.5 h-8 px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-all shadow-md shadow-violet-500/20"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </header>

      {/* Global Modals */}
      <AiSearchModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onOpenKeyModal={() => {
          setIsSearchOpen(false);
          setIsKeyModalOpen(true);
        }}
      />

      <ApiKeyModal
        isOpen={isKeyModalOpen}
        onClose={() => setIsKeyModalOpen(false)}
        onKeysUpdated={refreshKeyStatus}
      />

      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
      />

      <ClassroomExamSyncModal
        isOpen={isExamSyncOpen}
        onClose={() => setIsExamSyncOpen(false)}
      />

      {user && (
        <ProfileEditModal
          isOpen={isProfileModalOpen}
          onClose={() => setIsProfileModalOpen(false)}
          user={(() => {
            let localData: any = null;
            if (typeof window !== 'undefined') {
              try {
                const stored = localStorage.getItem('exam_buddy_user_profile') || localStorage.getItem('exambuddy_cohort_user');
                if (stored) {
                  const parsed = JSON.parse(stored);
                  if (!parsed?.email || parsed.email === user.email) {
                    localData = parsed;
                  }
                }
              } catch {}
            }
            const col = localData?.college || user.user_metadata?.college || user.user_metadata?.college_name || '';
            const dept = localData?.branch || localData?.department || user.user_metadata?.department || user.user_metadata?.branch || '';
            const div = localData?.division || user.user_metadata?.division || '';
            return {
              id: user.id || 'demo-user-id',
              name: localData?.name || user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || '',
              email: user.email || '',
              username: `@${user.email?.split('@')[0] || 'student'}`,
              college: col,
              branch: dept,
              department: dept,
              year: localData?.year || user.user_metadata?.currentYear || user.user_metadata?.current_year || '',
              semester: localData?.semester || user.user_metadata?.semester || '',
              division: div,
              prnNumber: localData?.prnNumber || user.user_metadata?.prnNumber || user.user_metadata?.prn_number || '',
              activeCohort: [col.split(' ')[0], dept.split(' ')[0], div].filter(Boolean).join(' • '),
              dailyGoal: localData?.dailyGoal || 60,
            };
          })()}
          onSave={(updatedProfile) => {
            if (typeof window !== 'undefined') {
              localStorage.setItem('exambuddy_cohort_user', JSON.stringify(updatedProfile));
              localStorage.setItem('exam_buddy_user_profile', JSON.stringify(updatedProfile));
              window.dispatchEvent(new Event('exambuddy-profile-updated'));
            }
          }}
        />
      )}
    </>
  );
}
