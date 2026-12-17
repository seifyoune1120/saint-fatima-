import React, { useEffect, useRef, useState } from 'react';
import {
  Award,
  Bell,
  BookOpen,
  Cake,
  Calendar,
  CheckCheck,
  CheckCircle2,
  Clock,
  CloudOff,
  GraduationCap,
  HelpCircle,
  LayoutDashboard,
  Loader2,
  LogOut,
  Megaphone,
  Menu,
  MessageCircle,
  MessageSquare,
  Moon,
  RefreshCw,
  Settings,
  Shield,
  Sparkles,
  Sun,
  Trophy,
  User,
  Users,
  X,
} from 'lucide-react';
import { AdminControlPanelView } from './components/AdminControlPanelView';
import { AiAssistantView } from './components/AiAssistantView';
import { AuthView } from './components/AuthView';
import { BirthdayCelebrationModal } from './components/BirthdayCelebrationModal';
import { ClassCommunityView } from './components/ClassCommunityView';
import { AnnouncementsView, DirectoryView, MyProfileView } from './components/CommunityViews';
import { DashboardView } from './components/DashboardView';
import { DirectMessagesView } from './components/DirectMessagesView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExamsView } from './components/ExamsView';
import {
  GlobalFestiveBackdrop,
  HeaderFestivePill,
  SeasonalThemeTransitionWrapper,
  SidebarFestiveBanner,
} from './components/FestiveDecorations';
import { HomeworkView } from './components/HomeworkView';
import { LeaderboardView } from './components/LeaderboardView';
import { QuizzesView } from './components/QuizzesView';
import { RewardCelebrationModal } from './components/RewardCelebrationModal';
import { BirthdaysView, CalendarView, TimetableView } from './components/ScheduleViews';
import { SchoolIdentity } from './components/SchoolLogo';
import { SettingsView } from './components/SettingsView';
import { StudyGroupsView } from './components/StudyGroupsView';
import { SubjectsView } from './components/SubjectsView';
import { onAuthStateChanged } from 'firebase/auth';
import { apiRequest, getAuthToken, setAuthToken } from './lib/api';
import {
  type CloudSaveState,
  fetchReturningUserProfileFromFirestore,
  hydrateAppFromFirestore,
  retryPendingCloudWrites,
  subscribeCloudSaveStatus,
  subscribeLiveAppSync,
} from './lib/cloudPersistence';
import { auth, signOutFirebase, syncSignedInProfileToFirestore } from './lib/firebase';
import {
  applyGlobalThemeToDocument,
  DEFAULT_GLOBAL_THEME_CONFIG,
  fetchPublicGlobalTheme,
  getCachedGlobalThemeMode,
  getLocalCalendarDateString,
  markBirthdayCelebratedInFirestore,
  subscribeGlobalThemeFromFirestore,
} from './lib/globalTheme';
import { formatRoleLabel, formatStudentNumberLabel, isAdminRole } from './lib/phone';
import type {
  BirthdayCelebrationStatus,
  ChannelStatus,
  DirectMessageItem,
  GlobalThemeConfig,
  GroupFile,
  GroupMessage,
  NavPage,
  NotificationItem,
  RewardCelebrationPayload,
  UserProfile,
} from './types';

interface NavGroup {
  heading: string;
  items: Array<{ id: NavPage; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: 'MAIN',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'profile', label: 'My Profile', icon: User },
    ],
  },
  {
    heading: 'LEARNING',
    items: [
      { id: 'homework', label: 'Homework', icon: Clock },
      { id: 'subjects', label: 'Subjects & Lessons', icon: BookOpen },
      { id: 'quizzes', label: 'Pop Quizzes', icon: HelpCircle },
      { id: 'exams', label: 'Exams & Past Papers', icon: Award },
      { id: 'ai-assistant', label: 'AI Study Assistant', icon: Sparkles },
    ],
  },
  {
    heading: 'COMMUNITY',
    items: [
      { id: 'class-community', label: 'Class Community', icon: MessageCircle },
      { id: 'leaderboard', label: 'Leaderboard & Badges', icon: Trophy },
      { id: 'study-groups', label: 'Study Groups', icon: Users },
      { id: 'messages', label: 'Direct Messages', icon: MessageSquare },
      { id: 'directory', label: 'Student Directory', icon: GraduationCap },
      { id: 'announcements', label: 'Class Announcements', icon: Megaphone },
    ],
  },
  {
    heading: 'SCHEDULE',
    items: [
      { id: 'timetable', label: 'Class Timetable', icon: Calendar },
      { id: 'calendar', label: 'Calendar & Events', icon: Calendar },
      { id: 'birthdays', label: 'Birthday Calendar', icon: Cake },
    ],
  },
  {
    heading: 'PREFERENCES',
    items: [{ id: 'settings', label: 'Settings', icon: Settings }],
  },
];

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authRestoring, setAuthRestoring] = useState(true);
  const [channels, setChannels] = useState<ChannelStatus>({
    smtpConfigured: false,
    whatsappConfigured: false,
    googleClientConfigured: false,
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  );
  const [globalThemeConfig, setGlobalThemeConfig] = useState<GlobalThemeConfig>(() => ({
    ...DEFAULT_GLOBAL_THEME_CONFIG,
    active_theme: getCachedGlobalThemeMode(),
  }));
  const [birthdayCelebration, setBirthdayCelebration] = useState<BirthdayCelebrationStatus | null>(null);
  const [birthdayModalOpen, setBirthdayModalOpen] = useState(false);

  const [activePage, setActivePage] = useState<NavPage>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/admin' ? 'admin-panel' : 'dashboard'
  );
  const [pageContext, setPageContext] = useState<string | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accessDeniedNotice, setAccessDeniedNotice] = useState('');

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [communityUnreadCount, setCommunityUnreadCount] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);
  const [rewardsRefreshKey, setRewardsRefreshKey] = useState(0);
  const [saveState, setSaveState] = useState<CloudSaveState>({
    status: 'idle',
    lastSavedAt: null,
    lastError: null,
    pendingCount: 0,
  });
  const [activeCelebration, setActiveCelebration] = useState<RewardCelebrationPayload | null>(null);
  const [latestWsEvent, setLatestWsEvent] = useState<{
    event: string;
    groupId?: string;
    conversationId?: string;
    message?: GroupMessage;
    dmMessage?: DirectMessageItem;
    file?: GroupFile;
    [key: string]: unknown;
  } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activePageRef = useRef<NavPage>(activePage);
  const birthdayCheckedKeyRef = useRef<string>('');

  useEffect(() => {
    activePageRef.current = activePage;
  }, [activePage]);

  useEffect(() => {
    return subscribeCloudSaveStatus(setSaveState);
  }, []);

  // Automatically restore persistent session across refreshes (cookie session + Firebase Auth state)
  useEffect(() => {
    let cancelled = false;
    let handledInitial = false;

    const restoreSession = async (fbUser: import('firebase/auth').User | null) => {
      try {
        // 1. Try existing HttpOnly server session cookie first (works for Passkey, Apple, Google, Password)
        try {
          const me = await apiRequest<{ user: UserProfile; channels?: ChannelStatus; token?: string }>('/api/auth/me');
          if (!cancelled && me?.user) {
            if (me.channels) setChannels(me.channels);
            handleAuthenticated(me.user, me.token || '', true);
            return;
          }
        } catch {
          // Session cookie absent/expired (e.g. after Cloud Run restart); continue to Firebase Auth restore
        }

        // 2. Restore cleanly from persisted Firebase Auth credential (even after server container restart)
        if (fbUser && !fbUser.isAnonymous) {
          const idToken = await fbUser.getIdToken();
          let fbRes = await apiRequest<
            | { token: string; user: UserProfile }
            | { needsProfileCompletion: true; firebaseName?: string }
          >('/api/auth/firebase', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${idToken}`,
              'X-Firebase-Id-Token': idToken,
            },
            body: JSON.stringify({ idToken }),
          });

          if ('needsProfileCompletion' in fbRes && fbRes.needsProfileCompletion) {
            const restored = await fetchReturningUserProfileFromFirestore();
            if (restored?.dateOfBirth && restored?.phone && restored?.className) {
              fbRes = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/firebase', {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${idToken}`,
                  'X-Firebase-Id-Token': idToken,
                },
                body: JSON.stringify({
                  idToken,
                  registrationProfile: {
                    fullName: restored.fullName || fbRes.firebaseName || fbUser.displayName || 'Student',
                    dateOfBirth: restored.dateOfBirth,
                    countryCode: '+20',
                    phone: restored.phone,
                    className: restored.className,
                    avatarUrl: restored.avatarUrl,
                    aboutMe: restored.aboutMe,
                    birthdayVisibility: restored.birthdayVisibility,
                    themePreference: restored.themePreference,
                    emailNotifications: restored.emailNotifications,
                    whatsappNotifications: restored.whatsappNotifications,
                    whatsappConsent: restored.whatsappConsent,
                  },
                }),
              });
            }
          }

          if (!cancelled && 'token' in fbRes && 'user' in fbRes) {
            handleAuthenticated(fbRes.user, fbRes.token, true);
            return;
          }
        }
      } catch {
        // Stay on AuthView if no active persistent session
      } finally {
        if (!cancelled) {
          setAuthRestoring(false);
        }
      }
    };

    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (handledInitial) return;
      handledInitial = true;
      void restoreSession(fbUser);
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  // Apply data-global-theme to <html> whenever globalThemeConfig updates
  useEffect(() => {
    applyGlobalThemeToDocument(globalThemeConfig.active_theme);
  }, [globalThemeConfig.active_theme]);

  // Load initial Global Theme from backend + subscribe to live Firestore updates
  useEffect(() => {
    let active = true;
    void fetchPublicGlobalTheme().then((cfg) => {
      if (!active) return;
      setGlobalThemeConfig(cfg);
      applyGlobalThemeToDocument(cfg.active_theme);
    });

    const unsub = subscribeGlobalThemeFromFirestore((partial) => {
      if (!active) return;
      setGlobalThemeConfig((prev) => {
        const merged: GlobalThemeConfig = {
          ...prev,
          ...partial,
          active_theme: partial.active_theme || prev.active_theme,
        };
        applyGlobalThemeToDocument(merged.active_theme);
        return merged;
      });
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  function sendWsMessage(payload: Record<string, unknown>): boolean {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
  }

  // Sync Tailwind v4 dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
  }, [theme]);

  // Automatic local-date Birthday Celebration check on authenticated user load / login
  useEffect(() => {
    if (!user || !getAuthToken()) return;
    const localDate = getLocalCalendarDateString();
    const checkKey = `${user.id}:${localDate}:${globalThemeConfig.birthday_system_enabled ? '1' : '0'}`;
    if (birthdayCheckedKeyRef.current === checkKey) return;
    birthdayCheckedKeyRef.current = checkKey;

    if (!globalThemeConfig.birthday_system_enabled) return;

    void apiRequest<BirthdayCelebrationStatus>(
      `/api/birthday-celebration/status?localDate=${encodeURIComponent(localDate)}`
    )
      .then(async (status) => {
        if (!status.shouldCelebrate) return;
        setBirthdayCelebration(status);
        setBirthdayModalOpen(true);
        // Immediately persist per-year celebration acknowledgement so refreshes on the same day never repeat it
        await apiRequest('/api/birthday-celebration/acknowledge', {
          method: 'POST',
          body: JSON.stringify({ year: status.celebrationYear, localDate: status.localDate }),
        }).catch(() => {});
        void markBirthdayCelebratedInFirestore(status.celebrationYear, status.localDate).catch(() => {});
      })
      .catch(() => {});
  }, [user?.id, globalThemeConfig.birthday_system_enabled]);

  // Listen to browser back/forward navigation for /admin path protection
  useEffect(() => {
    function handlePopState() {
      const requestedAdmin = window.location.pathname === '/admin';
      if (requestedAdmin) {
        if (user && !isAdminRole(user.role)) {
          setAccessDeniedNotice('Access Restricted: Administrator privileges are required to view /admin.');
          setActivePage('dashboard');
          window.history.replaceState({}, '', '/');
        } else {
          setActivePage('admin-panel');
        }
      } else if (activePage === 'admin-panel') {
        setActivePage('dashboard');
      }
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [user, activePage]);

  // Enforce strict URL guard whenever user session or activePage updates
  useEffect(() => {
    if (!user) return;
    if (activePage === 'admin-panel' && !isAdminRole(user.role)) {
      setAccessDeniedNotice('Access Restricted: Only authorized administrators can open the Admin Dashboard.');
      setActivePage('dashboard');
      if (window.location.pathname === '/admin') {
        window.history.replaceState({}, '', '/');
      }
    }
  }, [user, activePage]);

  async function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (user) {
      try {
        const res = await apiRequest<{ user: UserProfile }>('/api/profile', {
          method: 'PATCH',
          body: JSON.stringify({ theme_preference: next }),
        });
        setUser(res.user);
        if (res.user.firebase_uid) {
          await syncSignedInProfileToFirestore(res.user);
        }
      } catch {
        // ignore offline theme persistence error
      }
    }
  }

  async function loadNotifications() {
    if (!getAuthToken()) return;
    try {
      const res = await apiRequest<{ notifications: NotificationItem[] }>('/api/notifications');
      setNotifications(res.notifications);
    } catch {
      // ignore
    }
  }

  // Real-time WebSocket connection for notifications, study group chat, & live global theme sync
  useEffect(() => {
    const token = getAuthToken();
    if (!user || !token) return;

    void loadNotifications();
    apiRequest<{ channels: ChannelStatus }>('/api/auth/me')
      .then((res) => setChannels(res.channels))
      .catch(() => {});
    apiRequest<{ unreadCount?: number }>('/api/class-community')
      .then((res) => {
        if (typeof res.unreadCount === 'number') {
          setCommunityUnreadCount(res.unreadCount);
        }
      })
      .catch(() => {});

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);
    wsRef.current = ws;

    ws.onmessage = (evt) => {
      try {
        const payload = JSON.parse(evt.data);
        if (payload.event === 'theme:global-updated' && payload.globalTheme) {
          const next = payload.globalTheme as GlobalThemeConfig;
          setGlobalThemeConfig(next);
          applyGlobalThemeToDocument(next.active_theme);
        } else if (payload.event === 'notification:new' && payload.notification) {
          setNotifications((prev) => [payload.notification, ...prev]);
        } else if (payload.event === 'reward:received' && payload.reward) {
          const reward = payload.reward as RewardCelebrationPayload;
          setUser((prev) =>
            prev ? { ...prev, points: Number(reward.newBalance ?? prev.points ?? 0) } : prev
          );
          setRewardsRefreshKey((k) => k + 1);
          if (reward.pointsDelta > 0 || (reward.badges && reward.badges.length > 0)) {
            setActiveCelebration(reward);
          }
        } else if (
          typeof payload.event === 'string' &&
          (payload.event.startsWith('group:') ||
            payload.event.startsWith('rtc:') ||
            payload.event.startsWith('community:'))
        ) {
          setLatestWsEvent(payload);
          if (
            payload.event === 'community:message' &&
            activePageRef.current !== 'class-community' &&
            payload.message?.senderId !== user.id
          ) {
            setCommunityUnreadCount((c) => c + 1);
          }
        } else if (payload.event === 'dm:message' && payload.message) {
          setLatestWsEvent({
            event: 'dm:message',
            conversationId: payload.conversationId,
            dmMessage: payload.message as DirectMessageItem,
          });
        }
      } catch {
        // ignore malformed message
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [user?.id]);

  // Real-time Firestore listener so remote changes across devices stay synchronized
  useEffect(() => {
    if (!user || !user.firebase_uid || !getAuthToken()) return;
    let debounceTimer: number | null = null;
    let pendingDomain: 'profile' | 'homework' | 'announcements' | 'settings' | 'community' | null = null;

    const unsub = subscribeLiveAppSync(user, (domain) => {
      pendingDomain = domain;
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        const activeDomain = pendingDomain;
        pendingDomain = null;
        if (activeDomain === 'profile' || activeDomain === 'settings') {
          apiRequest<{ user: UserProfile; channels?: ChannelStatus }>('/api/auth/me')
            .then((res) => {
              if (res?.user) setUser(res.user);
              if (res?.channels) setChannels(res.channels);
            })
            .catch(() => {});
        }
        if (activeDomain === 'community') {
          apiRequest<{ unreadCount?: number }>('/api/class-community')
            .then((res) => {
              if (typeof res.unreadCount === 'number') {
                setCommunityUnreadCount(res.unreadCount);
              }
            })
            .catch(() => {});
        }
        void loadNotifications();
        setRewardsRefreshKey((k) => k + 1);
      }, 500);
    });

    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      unsub();
    };
  }, [user?.id, user?.firebase_uid]);

  function handleAuthenticated(authenticatedUser: UserProfile, token: string, isRestore = false) {
    setAuthToken(token);
    birthdayCheckedKeyRef.current = '';
    setUser(authenticatedUser);
    setAccessDeniedNotice('');
    if (authenticatedUser.theme_preference === 'dark' || authenticatedUser.theme_preference === 'light') {
      setTheme(authenticatedUser.theme_preference);
    }
    if (authenticatedUser.firebase_uid) {
      void syncSignedInProfileToFirestore(authenticatedUser)
        .then(() => hydrateAppFromFirestore(authenticatedUser))
        .then(() => {
          setRewardsRefreshKey((k) => k + 1);
        })
        .catch(() => {});
    }

    const currentPath = typeof window !== 'undefined' ? window.location.pathname : '/';
    const isUserAdmin = isAdminRole(authenticatedUser.role);

    if (isRestore) {
      // Automatic background session restore (page refresh, tab reopen):
      // Only set activePage to 'admin-panel' if the user was explicitly visiting /admin
      if (currentPath === '/admin') {
        if (isUserAdmin) {
          setActivePage('admin-panel');
        } else {
          setAccessDeniedNotice('Access Restricted: Administrator privileges are required to view /admin.');
          setActivePage('dashboard');
          window.history.replaceState({}, '', '/');
        }
      } else {
        // Keep user on the regular dashboard/content without forcibly routing to /admin
        setActivePage('dashboard');
      }
    } else {
      // Explicit user login action from the login form:
      if (isUserAdmin) {
        setActivePage('admin-panel');
        if (currentPath !== '/admin') {
          window.history.pushState({}, '', '/admin');
        }
      } else {
        setActivePage('dashboard');
        if (currentPath === '/admin') {
          window.history.pushState({}, '', '/');
        }
      }
    }
  }

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    await signOutFirebase().catch(() => {});
    setAuthToken(null);
    setUser(null);
    setNotifications([]);
    setCommunityUnreadCount(0);
    setBirthdayCelebration(null);
    setBirthdayModalOpen(false);
    birthdayCheckedKeyRef.current = '';
    setAccessDeniedNotice('');
    setActivePage('dashboard');
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
    wsRef.current?.close();
  }

  function navigateTo(page: NavPage, contextId?: string) {
    if (page === 'admin-panel' && (!user || !isAdminRole(user.role))) {
      setAccessDeniedNotice('Access Restricted: Administrator privileges are required for the Admin Dashboard.');
      setActivePage('dashboard');
      if (window.location.pathname === '/admin') {
        window.history.replaceState({}, '', '/');
      }
      return;
    }
    setAccessDeniedNotice('');
    setActivePage(page);
    setPageContext(contextId);
    setMobileMenuOpen(false);
    setNotifOpen(false);
    if (page === 'admin-panel' && window.location.pathname !== '/admin') {
      window.history.pushState({}, '', '/admin');
    } else if (page !== 'admin-panel' && window.location.pathname === '/admin') {
      window.history.pushState({}, '', '/');
    }
  }

  async function markNotificationRead(n: NotificationItem) {
    if (!n.is_read) {
      await apiRequest(`/api/notifications/${n.id}/read`, { method: 'PATCH' });
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: 1 } : x)));
    }
    navigateTo(n.link_page || 'dashboard', n.link_ref_id || undefined);
  }

  async function markAllRead() {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((x) => ({ ...x, is_read: 1 })));
  }

  if (authRestoring) {
    return (
      <ErrorBoundary>
        <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-main)] flex flex-col items-center justify-center p-6">
          <GlobalFestiveBackdrop activeTheme={globalThemeConfig.active_theme} />
          <div className="relative z-10 flex flex-col items-center gap-3 text-center">
            <Loader2 className="w-8 h-8 animate-spin text-[var(--text-link)]" />
            <div className="font-display text-base font-semibold text-[var(--text-heading)]">
              YEAR 10 – CLASS 10 D
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Restoring your verified account and syncing cloud data...
            </p>
          </div>
        </div>
      </ErrorBoundary>
    );
  }

  if (!user) {
    return (
      <ErrorBoundary>
        <GlobalFestiveBackdrop activeTheme={globalThemeConfig.active_theme} />
        <AuthView
          theme={theme}
          globalTheme={globalThemeConfig.active_theme}
          onToggleTheme={toggleTheme}
          onAuthenticated={handleAuthenticated}
        />
      </ErrorBoundary>
    );
  }

  const unreadCount = notifications.filter((n) => n.is_read === 0).length;
  const userIsAdmin = isAdminRole(user.role);
  const activeItem =
    activePage === 'admin-panel'
      ? { id: 'admin-panel' as NavPage, label: 'Admin Dashboard' }
      : NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === activePage);

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-main)] flex overflow-x-hidden transition-colors duration-300 relative">
        <GlobalFestiveBackdrop activeTheme={globalThemeConfig.active_theme} />

        {/* Mobile Drawer Backdrop */}
        {mobileMenuOpen && (
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs transition-opacity lg:hidden"
          />
        )}

        {/* Left Sidebar Navigation (Desktop Fixed / Mobile Drawer) */}
        <aside
          className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] bg-[var(--bg-card)] border-r border-[var(--border-color)] flex flex-col transition-all duration-250 ease-out lg:translate-x-0 lg:w-64 lg:static shrink-0 ${
            mobileMenuOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
          }`}
        >
          <div className="px-4 py-3.5 border-b border-[var(--border-color)] bg-[var(--bg-secondary)]/55 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('dashboard')}
              className="text-left min-w-0 flex-1 touch-hitbox flex items-center"
            >
              <SchoolIdentity variant="sidebar" />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close menu"
              className="lg:hidden p-2 rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-main)] shrink-0 touch-hitbox flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <SidebarFestiveBanner activeTheme={globalThemeConfig.active_theme} />

          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5 no-scrollbar">
            {NAV_GROUPS.map((group) => (
              <div key={group.heading} className="space-y-1">
                <div className="px-3 text-[11px] font-semibold tracking-wider text-[var(--text-secondary)] dark:text-[var(--text-section)]">
                  {group.heading}
                </div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activePage === item.id;
                  const isAi = item.id === 'ai-assistant';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigateTo(item.id)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap min-h-[42px] touch-hitbox ${
                        isActive
                          ? isAi
                            ? 'bg-[var(--accent-secondary)] text-white dark:bg-[var(--accent-primary)] dark:text-[#101C32] font-semibold shadow-sm'
                            : 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] border border-[var(--accent-primary)]/40 shadow-sm font-semibold'
                          : 'text-[var(--text-main)] hover:bg-[var(--bg-secondary)]/75'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate flex-1 text-left">{item.label}</span>
                      {item.id === 'class-community' && communityUnreadCount > 0 && !isActive && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-secondary)] dark:bg-[var(--accent-primary)] text-white dark:text-[#101C32] text-[10px] font-bold tabular-nums">
                          {communityUnreadCount > 99 ? '99+' : communityUnreadCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
            {userIsAdmin && (
              <div className="space-y-1 pt-2 border-t border-[var(--border-color)]">
                <div className="px-3 text-[11px] font-semibold tracking-wider text-[var(--text-link)] dark:text-[var(--text-section)]">
                  ADMINISTRATION
                </div>
                <button
                  type="button"
                  onClick={() => navigateTo('admin-panel')}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap min-h-[44px] ${
                    activePage === 'admin-panel'
                      ? 'bg-[var(--accent-secondary)] text-white dark:bg-[var(--accent-primary)] dark:text-[#101C32] shadow-sm'
                      : 'bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] border border-[var(--accent-primary)]/40'
                  }`}
                >
                  <Shield className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    {user.role === 'super_admin' ? 'Super Admin Dashboard' : 'Admin Dashboard'}
                  </span>
                </button>
              </div>
            )}
          </nav>

          <div className="p-3 border-t border-[var(--border-color)] space-y-2">
            <button
              type="button"
              onClick={() => navigateTo('profile')}
              className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-[var(--bg-secondary)]/70 text-left transition-colors"
            >
              <img
                src={user.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                alt={user.full_name}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-lg object-cover border border-[var(--accent-primary)]/45 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[var(--text-main)] truncate">{user.full_name}</div>
                <div className="text-[11px] text-[var(--text-secondary)] truncate">
                  {formatRoleLabel(user.role)} · {formatStudentNumberLabel(user.student_number)}
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold text-[var(--text-secondary)] hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Log Out</span>
            </button>
          </div>
        </aside>

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0 relative z-10">
          {/* Top Navigation Bar */}
          <header className="h-16 px-3 sm:px-6 border-b border-[var(--border-color)] bg-[var(--bg-card)]/95 backdrop-blur-md flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30 transition-colors">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] touch-hitbox flex items-center justify-center shrink-0"
                aria-label="Open navigation menu"
              >
                <Menu className="w-5 h-5 text-[var(--text-heading)]" />
              </button>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-display font-semibold text-[var(--text-heading)] truncate">
                  {activeItem?.label || 'Dashboard'}
                </div>
                <div className="text-[10px] sm:text-[11px] text-[var(--text-secondary)] truncate">
                  YEAR 10 · <span className="font-semibold text-[var(--text-link)]">CLASS 10 D</span>
                  <span className="hidden sm:inline"> · SAINT FATIMA INTERNATIONAL SCHOOL</span>
                  <span className="hidden md:inline"> · IGCSE MAY/JUNE 2027</span>
                </div>
              </div>
              <HeaderFestivePill activeTheme={globalThemeConfig.active_theme} />
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              {saveState.status !== 'idle' && (
                <div
                  title={saveState.lastError || (saveState.lastSavedAt ? `Last saved at ${new Date(saveState.lastSavedAt).toLocaleTimeString()}` : 'Cloud backup active')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-colors ${
                    saveState.status === 'saving'
                      ? 'bg-[var(--bg-main)] text-[var(--text-link)] border-[var(--border-color)]'
                      : saveState.status === 'error'
                      ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-200 border-rose-200 dark:border-rose-800'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-main)] border-[var(--border-color)]'
                  }`}
                >
                  {saveState.status === 'saving' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span className="hidden sm:inline">Saving...</span>
                    </>
                  ) : saveState.status === 'error' ? (
                    <>
                      <CloudOff className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">Save Failed</span>
                      <button
                        type="button"
                        onClick={() => void retryPendingCloudWrites()}
                        className="ml-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Retry</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">Saved</span>
                    </>
                  )}
                </div>
              )}
              {userIsAdmin && (
                <button
                  type="button"
                  onClick={() => navigateTo(activePage === 'admin-panel' ? 'dashboard' : 'admin-panel')}
                  aria-label={activePage === 'admin-panel' ? 'View Student Hub' : 'Admin Dashboard'}
                  className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors min-h-[40px] ${
                    activePage === 'admin-panel'
                      ? 'bg-[var(--bg-main)] hover:bg-[var(--bg-secondary)] text-[var(--text-main)] border border-[var(--border-color)]'
                      : 'bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] border border-[var(--accent-primary)]/40'
                  }`}
                >
                  {activePage === 'admin-panel' ? (
                    <>
                      <BookOpen className="w-4 h-4 shrink-0" />
                      <span className="hidden sm:inline">Student Hub View</span>
                    </>
                  ) : (
                    <>
                      <Shield className="w-4 h-4 shrink-0" />
                      <span className="hidden sm:inline">
                        {user.role === 'super_admin' ? 'Super Admin Dashboard' : 'Admin Dashboard'}
                      </span>
                    </>
                  )}
                </button>
              )}
              {/* Notification Center Button */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  aria-label="Notifications"
                  className="relative p-2 sm:p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] hover:bg-[var(--bg-secondary)] text-[var(--text-main)] transition-colors min-w-[40px] min-h-[40px] flex items-center justify-center"
                >
                  <Bell className="w-4 h-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--accent-secondary)] dark:bg-[var(--accent-primary)] text-white dark:text-[#101C32] text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="fixed sm:absolute inset-x-3 top-18 sm:inset-x-auto sm:right-0 sm:top-full mt-2 w-auto sm:w-96 max-w-[calc(100vw-1.5rem)] rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-2xl z-50 overflow-hidden">
                    <div className="px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between">
                      <span className="font-display text-xs font-semibold text-[var(--text-section)]">
                        Notifications ({unreadCount} unread)
                      </span>
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-link)] hover:underline"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>Mark all read</span>
                      </button>
                    </div>
                    <div className="max-h-80 sm:max-h-96 overflow-y-auto divide-y divide-[var(--border-color)]">
                      {notifications.length === 0 ? (
                        <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                          No notifications yet.
                        </div>
                      ) : (
                        notifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => markNotificationRead(n)}
                            className={`w-full text-left p-3.5 hover:bg-[var(--bg-secondary)]/60 transition-colors ${
                              n.is_read === 0 ? 'bg-[var(--bg-secondary)]/45' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-[var(--text-main)] truncate">{n.title}</span>
                              {n.is_read === 0 && (
                                <span className="text-[10px] font-semibold text-[var(--text-link)] shrink-0">
                                  New
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5 line-clamp-2">
                              {n.body}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Theme Switch */}
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle Light/Dark theme"
                className="inline-flex items-center gap-1.5 p-2 sm:px-3 sm:py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] hover:bg-[var(--bg-secondary)] text-[var(--text-main)] text-xs font-medium whitespace-nowrap transition-colors min-h-[40px]"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4 text-[var(--accent-primary)]" /> : <Moon className="w-4 h-4 text-[var(--text-heading)]" />}
                <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>

              {/* Log Out Button */}
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Log Out"
                title="Log Out"
                className="inline-flex items-center gap-1.5 p-2 sm:px-3 sm:py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[var(--text-secondary)] hover:text-rose-600 dark:hover:text-rose-400 text-xs font-medium whitespace-nowrap transition-colors min-h-[40px]"
              >
                <LogOut className="w-4 h-4" />
                <span className="hidden sm:inline">Log Out</span>
              </button>
            </div>
          </header>

          {/* Active Page Viewport with safe mobile bottom spacing */}
          <main className="flex-1 p-3.5 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto pb-24 lg:pb-8">
            <SeasonalThemeTransitionWrapper activeTheme={globalThemeConfig.active_theme} pageKey={activePage}>
            {accessDeniedNotice && (
              <div className="mb-4 p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300">
                <span>{accessDeniedNotice}</span>
                <button
                  type="button"
                  onClick={() => setAccessDeniedNotice('')}
                  className="font-semibold hover:underline shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}
            {activePage === 'dashboard' && (
              <DashboardView
                user={user}
                globalTheme={globalThemeConfig.active_theme}
                onNavigate={navigateTo}
                refreshKey={rewardsRefreshKey}
              />
            )}
            {activePage === 'profile' && (
              <MyProfileView
                user={user}
                globalTheme={globalThemeConfig.active_theme}
                onUserUpdated={setUser}
                refreshKey={rewardsRefreshKey}
              />
            )}
            {activePage === 'homework' && <HomeworkView user={user} />}
            {activePage === 'subjects' && (
              <SubjectsView
                user={user}
                globalTheme={globalThemeConfig.active_theme}
                initialSubjectId={pageContext}
                onNavigate={navigateTo}
              />
            )}
            {activePage === 'quizzes' && (
              <QuizzesView
                user={user}
                globalTheme={globalThemeConfig.active_theme}
                onUserPointsRefresh={(pts) => setUser((prev) => (prev ? { ...prev, points: pts } : prev))}
              />
            )}
            {activePage === 'exams' && (
              <ExamsView user={user} globalTheme={globalThemeConfig.active_theme} />
            )}
            {activePage === 'ai-assistant' && (
              <AiAssistantView
                initialContext={pageContext}
                globalTheme={globalThemeConfig.active_theme}
              />
            )}
            {activePage === 'class-community' && (
              <ClassCommunityView
                user={user}
                latestWsEvent={latestWsEvent}
                sendWsMessage={sendWsMessage}
                onUnreadCountChange={setCommunityUnreadCount}
              />
            )}
            {activePage === 'leaderboard' && (
              <LeaderboardView
                user={user}
                globalTheme={globalThemeConfig.active_theme}
                refreshKey={rewardsRefreshKey}
              />
            )}
            {activePage === 'study-groups' && (
              <StudyGroupsView user={user} latestWsEvent={latestWsEvent} sendWsMessage={sendWsMessage} />
            )}
            {activePage === 'messages' && (
              <DirectMessagesView user={user} initialPeerId={pageContext} latestWsEvent={latestWsEvent} />
            )}
            {activePage === 'directory' && (
              <DirectoryView currentUser={user} globalTheme={globalThemeConfig.active_theme} />
            )}
            {activePage === 'announcements' && (
              <AnnouncementsView user={user} globalTheme={globalThemeConfig.active_theme} />
            )}
            {activePage === 'timetable' && (
              <TimetableView user={user} globalTheme={globalThemeConfig.active_theme} />
            )}
            {activePage === 'calendar' && (
              <CalendarView user={user} globalTheme={globalThemeConfig.active_theme} />
            )}
            {activePage === 'birthdays' && (
              <BirthdaysView currentUser={user} globalTheme={globalThemeConfig.active_theme} />
            )}
            {activePage === 'admin-panel' && userIsAdmin && (
              <AdminControlPanelView
                user={user}
                onUserUpdated={setUser}
                onNavigate={navigateTo}
                globalTheme={globalThemeConfig}
                onGlobalThemeUpdated={(next) => {
                  setGlobalThemeConfig(next);
                  applyGlobalThemeToDocument(next.active_theme);
                }}
                onLogout={handleLogout}
              />
            )}
            {activePage === 'settings' && (
              <SettingsView
                user={user}
                globalTheme={globalThemeConfig.active_theme}
                channels={channels}
                theme={theme}
                onToggleTheme={toggleTheme}
                onUserUpdated={setUser}
                onNavigate={navigateTo}
                onLogout={handleLogout}
              />
            )}
            </SeasonalThemeTransitionWrapper>
          </main>
        </div>

        {/* Mobile Fixed Bottom Navigation Bar (< lg screens) */}
        <nav
          aria-label="Mobile Navigation Bar"
          className="fixed bottom-0 inset-x-0 z-40 bg-[var(--bg-card)]/95 backdrop-blur-md border-t border-[var(--border-color)] lg:hidden pb-safe"
        >
          <div className="grid grid-cols-5 h-16 items-center px-1">
            <button
              type="button"
              onClick={() => navigateTo('dashboard')}
              className={`flex flex-col items-center justify-center h-full text-[10px] font-medium transition-colors ${
                activePage === 'dashboard'
                  ? 'text-[var(--text-link)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-main)]'
              }`}
            >
              <LayoutDashboard className="w-5 h-5 mb-0.5" />
              <span className="truncate">Home</span>
            </button>
            <button
              type="button"
              onClick={() => navigateTo('homework')}
              className={`flex flex-col items-center justify-center h-full text-[10px] font-medium transition-colors ${
                activePage === 'homework'
                  ? 'text-[var(--text-link)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-main)]'
              }`}
            >
              <Clock className="w-5 h-5 mb-0.5" />
              <span className="truncate">Homework</span>
            </button>
            <button
              type="button"
              onClick={() => navigateTo('subjects')}
              className={`flex flex-col items-center justify-center h-full text-[10px] font-medium transition-colors ${
                activePage === 'subjects'
                  ? 'text-[var(--text-link)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-main)]'
              }`}
            >
              <BookOpen className="w-5 h-5 mb-0.5" />
              <span className="truncate">Subjects</span>
            </button>
            <button
              type="button"
              onClick={() => navigateTo('leaderboard')}
              className={`flex flex-col items-center justify-center h-full text-[10px] font-medium transition-colors ${
                activePage === 'leaderboard'
                  ? 'text-[var(--text-link)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-main)]'
              }`}
            >
              <Trophy className="w-5 h-5 mb-0.5" />
              <span className="truncate">Ranks</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="flex flex-col items-center justify-center h-full text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-main)] transition-colors"
            >
              <Menu className="w-5 h-5 mb-0.5" />
              <span className="truncate">More</span>
            </button>
          </div>
        </nav>

        {activeCelebration && (
          <RewardCelebrationModal
            reward={activeCelebration}
            onClose={() => setActiveCelebration(null)}
            onViewLeaderboard={() => {
              setActiveCelebration(null);
              navigateTo('leaderboard');
            }}
          />
        )}

        <BirthdayCelebrationModal
          open={birthdayModalOpen}
          celebration={birthdayCelebration}
          onClose={() => setBirthdayModalOpen(false)}
        />
      </div>
    </ErrorBoundary>
  );
}
