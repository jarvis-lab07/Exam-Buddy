"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Sidebar, type SidebarState } from "./Sidebar";
import { Header } from "./Header";
import { cn } from "@/lib/utils";
import { FocusDock } from "@/components/focus/FocusDock";
import { X } from "lucide-react";

interface AppShellProps {
  children: React.ReactNode;
}

const DOCK_EXPANDED_KEY = "exam_buddy_dock_expanded";

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname();
  const isFullCanvasRoute = pathname === "/chat";
  const [sidebarState, setSidebarState] = useState<SidebarState>("open");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dockExpanded, setDockExpanded] = useState<boolean>(false);
  const [isChatFullscreen, setIsChatFullscreen] = useState<boolean>(false);

  useEffect(() => {
    const onFullscreenChange = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean }>).detail;
      setIsChatFullscreen(Boolean(detail?.active));
    };
    window.addEventListener("exambuddy-chat-fullscreen", onFullscreenChange);
    return () => window.removeEventListener("exambuddy-chat-fullscreen", onFullscreenChange);
  }, []);

  const isFullScreenActive = isFullCanvasRoute && isChatFullscreen;

  useEffect(() => {
    try {
      const stored = localStorage.getItem(DOCK_EXPANDED_KEY);
      if (stored === "1") setDockExpanded(true);
    } catch {}
  }, []);

  const toggleFocusDock = () => {
    setDockExpanded((v) => {
      const next = !v;
      try {
        localStorage.setItem(DOCK_EXPANDED_KEY, next ? "1" : "0");
      } catch {}
      return next;
    });
  };

  const cycleDesktopSidebar = () => {
    setSidebarState((current) => {
      if (current === "open") return "icon";
      if (current === "icon") return "hidden";
      return "open";
    });
  };

  const toggleFromHeader = () => {
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) {
      cycleDesktopSidebar();
      return;
    }
    setMobileOpen((open) => !open);
  };

  const toggleFromSidebar = () => {
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) {
      setSidebarState((current) => (current === "open" ? "icon" : "open"));
      return;
    }
    setMobileOpen(false);
  };

  return (
    <div className="relative min-h-screen text-theme-primary selection:bg-violet-500/30 selection:text-violet-100">
      <div className="ambient-glow" />

      <div className={cn(isFullScreenActive && "hidden")}>
        <Sidebar
          state={sidebarState}
          onToggle={toggleFromSidebar}
          isMobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
        />
      </div>

      <div
        className={cn(
          "flex flex-col min-h-screen transition-[padding] duration-300 ease-in-out",
          !isFullScreenActive && "relative z-10",
          !isFullScreenActive && sidebarState === "open" && "lg:pl-64",
          !isFullScreenActive && sidebarState === "icon" && "lg:pl-16",
          !isFullScreenActive && sidebarState === "hidden" && "lg:pl-0"
        )}
      >
        <div className={cn(isFullScreenActive && "hidden")}>
          <Header
            onToggleSidebar={toggleFromHeader}
            onToggleFocusDock={toggleFocusDock}
            focusDockExpanded={dockExpanded}
          />
        </div>

        <div className="flex flex-1 w-full">
          <main
            className={cn(
              "flex-1 max-w-none w-full transition-all duration-300 ease-in-out",
              isFullScreenActive ? "p-0" : isFullCanvasRoute ? "p-2 sm:p-3 lg:p-4" : "p-4 sm:p-6 lg:p-8"
            )}
          >
            {children}
          </main>
        </div>
      </div>

      {/* Floating Focus Hub Drawer (Does NOT compress main workspace) */}
      {dockExpanded && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/40 backdrop-blur-xs lg:hidden"
            onClick={toggleFocusDock}
          />
          <div className="fixed top-16 right-4 z-50 w-80 sm:w-88 animate-in slide-in-from-right-4 duration-200 shadow-2xl rounded-2xl overflow-hidden border border-[var(--border-card)] bg-[var(--bg-elevated)]/95 backdrop-blur-2xl">
            <div className="flex items-center justify-between px-4 py-2.5 bg-[var(--bg-card)] border-b border-[var(--border-card)]">
              <span className="text-xs font-bold text-theme-primary uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-violet-500 animate-pulse" />
                Focus Hub Drawer
              </span>
              <button
                type="button"
                onClick={toggleFocusDock}
                className="p-1 rounded-lg text-theme-muted hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 max-h-[calc(100vh-100px)] overflow-y-auto">
              <FocusDock />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
