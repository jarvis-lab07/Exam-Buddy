'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { syncGoogleUserToDatabase } from '@/lib/db-service';
import { setActiveUserScope } from '@/lib/user-storage';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isConfigured: boolean;
  isDailyUnlocked: boolean;
  isSecurityModalOpen: boolean;
  unlockDailySecurity: () => void;
  relockDailySecurity: () => void;
  setIsSecurityModalOpen: (open: boolean) => void;
  signInWithGoogle: (redirectTo?: string) => Promise<{ error: Error | null; url?: string | null }>;
  loginWithGoogleDemo: (email?: string, name?: string) => void;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  loading: true,
  isConfigured: false,
  isDailyUnlocked: false,
  isSecurityModalOpen: false,
  unlockDailySecurity: () => {},
  relockDailySecurity: () => {},
  setIsSecurityModalOpen: () => {},
  signInWithGoogle: async () => ({ error: null, url: null }),
  loginWithGoogleDemo: () => {},
  signOut: async () => {},
  refreshSession: async () => {},
});

const getTodayKey = (userId?: string) => {
  const today = new Date().toISOString().split('T')[0];
  return `exambuddy_daily_unlocked_${userId || 'demo'}_${today}`;
};

const createDemoUser = (profileData: any): User => {
  const email = profileData?.email || '';
  const name = profileData?.name || profileData?.full_name || 'Student';
  const provider = profileData?.provider || 'demo';
  const avatar = profileData?.avatar || null;
  
  return {
    id: profileData?.id || 'demo-user-id',
    app_metadata: { provider },
    user_metadata: {
      full_name: name,
      avatar_url: avatar,
      provider_type: provider,
      ...profileData,
    },
    aud: 'authenticated',
    created_at: new Date().toISOString(),
    email,
    phone: '',
    role: 'authenticated',
    updated_at: new Date().toISOString(),
  } as User;
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isConfigured, setIsConfigured] = useState(false);

  // Daily Security State (Unlocked by default)
  const [isDailyUnlocked, setIsDailyUnlocked] = useState<boolean>(true);
  const [isSecurityModalOpen, setIsSecurityModalOpen] = useState<boolean>(false);

  const supabase = createClient();

  const checkDailyUnlockedState = (_currentUser: User | null) => {
    setIsDailyUnlocked(true);
    setIsSecurityModalOpen(false);
  };

  const unlockDailySecurity = () => {
    setIsDailyUnlocked(true);
    setIsSecurityModalOpen(false);
  };

  const relockDailySecurity = () => {
    setIsDailyUnlocked(true);
    setIsSecurityModalOpen(false);
  };

  const loadDemoUser = () => {
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('exambuddy_cohort_user');
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          if (parsed?.email) {
            const demoUser = createDemoUser(parsed);
            setActiveUserScope(parsed.id || parsed.email);
            setUser(demoUser);
            checkDailyUnlockedState(demoUser);
            return true;
          }
        } catch {}
      }
    }
    setActiveUserScope(null);
    setUser(null);
    return false;
  };

  const loginWithGoogleDemo = (emailInput?: string, nameInput?: string) => {
    const userEmail = emailInput || '';
    const userName = nameInput || (userEmail ? userEmail.split('@')[0] : 'Student');
    const demoGoogleProfile = {
      email: userEmail,
      full_name: userName,
      name: userName,
      provider: 'google',
      avatar: null,
      college: '',
      department: '',
      division: '',
      currentYear: '',
      semester: '',
    };
    if (typeof window !== 'undefined') {
      localStorage.setItem('exambuddy_cohort_user', JSON.stringify(demoGoogleProfile));
    }
    const demoUser = createDemoUser(demoGoogleProfile);
    setActiveUserScope(userEmail || demoUser.id);
    setUser(demoUser);
    checkDailyUnlockedState(demoUser);
  };

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    const configured = Boolean(url && !url.includes('placeholder'));
    setIsConfigured(configured);

    if (!configured) {
      loadDemoUser();
      setLoading(false);
      return;
    }

    // Get initial session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      if (session?.user) {
        setActiveUserScope(session.user.id || session.user.email);
        setUser(session.user);
        checkDailyUnlockedState(session.user);
        syncGoogleUserToDatabase(session.user);
      } else {
        loadDemoUser();
      }
      setLoading(false);
    });

    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setSession(session);
        if (session?.user) {
          setActiveUserScope(session.user.id || session.user.email);
          setUser(session.user);
          checkDailyUnlockedState(session.user);
          syncGoogleUserToDatabase(session.user);
        } else if (event === 'SIGNED_OUT') {
          if (typeof window !== 'undefined') {
            localStorage.removeItem('exambuddy_cohort_user');
            localStorage.removeItem('exam_buddy_user_profile');
          }
          setActiveUserScope(null);
          setUser(null);
        } else {
          loadDemoUser();
        }
        setLoading(false);
      }
    );

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const signInWithGoogle = async (redirectTo?: string): Promise<{ error: Error | null; url?: string | null }> => {
    const targetOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    const targetPath = redirectTo || (typeof window !== 'undefined' ? window.location.pathname : '/');
    const callbackUrl = `${targetOrigin}/auth/callback?next=${encodeURIComponent(targetPath)}`;

    // 1. Supabase Google OAuth PKCE flow (Real Google accounts.google.com redirect)
    if (isConfigured) {
      try {
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: callbackUrl,
            queryParams: {
              access_type: 'offline',
              prompt: 'select_account',
            },
          },
        });

        if (error) {
          console.error('[Supabase Google OAuth Error]', error);
          return { error, url: null };
        }
        if (data?.url && typeof window !== 'undefined') {
          window.location.href = data.url;
        }
        return { error: null, url: data?.url ?? null };
      } catch (err: any) {
        console.error('[Supabase Google Sign-In Exception]', err);
        return { error: err instanceof Error ? err : new Error(String(err)), url: null };
      }
    }

    // 2. Direct Google OAuth 2.0 Web Client redirect (if Google Client ID configured in env)
    const googleClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    if (googleClientId && !googleClientId.includes('placeholder')) {
      const googleAuthUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      googleAuthUrl.searchParams.set('client_id', googleClientId);
      googleAuthUrl.searchParams.set('redirect_uri', callbackUrl);
      googleAuthUrl.searchParams.set('response_type', 'code');
      googleAuthUrl.searchParams.set('scope', 'openid email profile');
      googleAuthUrl.searchParams.set('access_type', 'offline');
      googleAuthUrl.searchParams.set('prompt', 'select_account');
      if (typeof window !== 'undefined') {
        window.location.href = googleAuthUrl.toString();
      }
      return { error: null, url: googleAuthUrl.toString() };
    }

    // 3. Inform user that Google Cloud credentials are required for live accounts.google.com redirection
    return {
      error: new Error(
        'Real Google Authentication requires your Supabase Project URL or Google Client ID. Please provide your Supabase URL & Key or Google Client ID in frontend/.env.local.'
      ),
      url: null,
    };
  };

  const signOut = async () => {
    if (isConfigured) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.warn('[SignOut Warning]', err);
      }
    }
    if (typeof window !== 'undefined') {
      localStorage.removeItem('exambuddy_cohort_user');
      localStorage.removeItem('exam_buddy_user_profile');
      localStorage.removeItem('exambuddy_drive_connected');
      localStorage.removeItem('exambuddy_drive_access_token');
    }
    setUser(null);
    setSession(null);
    setActiveUserScope(null);
    setIsDailyUnlocked(true);
    setIsSecurityModalOpen(false);
  };

  const refreshSession = async () => {
    if (isConfigured) {
      const { data: { session } } = await supabase.auth.getSession();
      setSession(session);
      if (session?.user) {
        setActiveUserScope(session.user.id || session.user.email);
        setUser(session.user);
        checkDailyUnlockedState(session.user);
        return;
      }
    }
    loadDemoUser();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        loading,
        isConfigured,
        isDailyUnlocked,
        isSecurityModalOpen,
        unlockDailySecurity,
        relockDailySecurity,
        setIsSecurityModalOpen,
        signInWithGoogle,
        loginWithGoogleDemo,
        signOut,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

