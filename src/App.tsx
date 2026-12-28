/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  StorageService,
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_ACTIVITY_STORAGE_KEY,
  SESSION_EXPIRED_MESSAGE
} from './services/storageService';
import { AuthService } from './services/authService';
import { SupabaseService } from './services/supabaseService';
import { isSupabaseConfigured } from './utils/supabase';
import {
  bantuanRepository,
  vendorRepository,
  calendarRepository,
  articleRepository,
  configRepository,
  auditRepository,
  qrRepository,
  userRepository
} from './services/repositories';
import { syncRecipientPhotosToGoogleDrive } from './services/googleDriveService';
import { 
  AnomaliDistribusi, 
  ArtikelItem,
  BantuanItem, 
  JadwalSurveiMonitoringItem,
  LandingPageConfig, 
  SystemAuditLog, 
  UserAccount,
  VendorItem,
  KondisiItemBarang 
} from './types';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { LandingPage } from './components/LandingPage';
import { TrackingSubPage } from './components/tracking/TrackingSubPage';
import { ScanQrSubPage } from './components/tracking/ScanQrSubPage';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { PencatatanFullPage } from './components/admin/PencatatanFullPage';
import { VisualInfografisEpmlPage } from './components/admin/VisualInfografisEpmlPage';
import { KalenderSurveiMonitoring } from './components/admin/KalenderSurveiMonitoring';
import { InstallAppPage } from './components/InstallAppPage';
import { OfflineIndicator } from './components/OfflineIndicator';
import { usePWAInstall } from './hooks/usePWAInstall';
import { LoginModal } from './components/admin/LoginModal';
import { BantuanFormModal } from './components/admin/BantuanFormModal';
import { DetailBantuanModal } from './components/admin/DetailBantuanModal';
import { QrScannerModal } from './components/admin/QrScannerModal';
import { ExportReportModal } from './components/admin/ExportReportModal';
import { AnomaliModal } from './components/admin/AnomaliModal';
import { Bell } from 'lucide-react';

export default function App() {
  // Theme state
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('bi_epml_theme_mode_v1') === 'dark';
  });

  // Detect if a local session token existed on load but already exceeded the 3-hour idle limit
  const hadExpiredLocalSessionRef = useRef<boolean>(
    StorageService.hasStoredLocalSessionToken() && StorageService.isSessionIdleExpired()
  );

  // Current session user
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(() => {
    return StorageService.getSessionUser();
  });

  // Current View: 'home' | 'tracking' | 'scan_qr' | 'kalender_monitoring' | 'admin' | 'pencatatan_full' | 'visual_infografis' | 'install_app'
  const [currentView, setCurrentView] = useState<'home' | 'tracking' | 'scan_qr' | 'kalender_monitoring' | 'admin' | 'pencatatan_full' | 'visual_infografis' | 'install_app'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const page = params.get('page');
      if (page === 'install-app') {
        return 'install_app';
      }
      if (page === 'kalender-monitoring') {
        return 'kalender_monitoring';
      }
      if (page === 'visual-infografis-epml') {
        return 'visual_infografis';
      }
      if (page === 'pencatatan-full' && StorageService.getSessionUser()) {
        return 'pencatatan_full';
      }
    }
    return 'home';
  });

  // Bind global PWA install prompt listener immediately so beforeinstallprompt is captured early
  usePWAInstall();
  const previousViewRef = useRef<'home' | 'tracking' | 'scan_qr' | 'kalender_monitoring' | 'admin' | 'pencatatan_full' | 'visual_infografis'>('home');

  // Database states
  const [bantuanList, setBantuanList] = useState<BantuanItem[]>(() => {
    return StorageService.getBantuanList();
  });

  const [landingConfig, setLandingConfig] = useState<LandingPageConfig>(() => {
    return StorageService.getLandingConfig();
  });

  const [auditLogs, setAuditLogs] = useState<SystemAuditLog[]>(() => {
    return StorageService.getAuditLogs();
  });

  const [userAccounts, setUserAccounts] = useState<UserAccount[]>(() => {
    return StorageService.getUsers();
  });

  const [vendorList, setVendorList] = useState<VendorItem[]>(() => {
    return StorageService.getVendors();
  });

  const [artikelList, setArtikelList] = useState<ArtikelItem[]>(() => {
    return StorageService.getArtikelList();
  });

  const [jadwalKalender, setJadwalKalender] = useState<JadwalSurveiMonitoringItem[]>(() => {
    return StorageService.getJadwalKalender();
  });

  const [anomalies, setAnomalies] = useState<AnomaliDistribusi[]>(() => {
    return StorageService.detectAnomalies();
  });

  // Modals state
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [isBantuanFormOpen, setIsBantuanFormOpen] = useState(false);
  const [editingBantuan, setEditingBantuan] = useState<BantuanItem | null>(null);
  const [selectedDetailBantuan, setSelectedDetailBantuan] = useState<BantuanItem | null>(null);
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);
  const [qrScannerBantuanId, setQrScannerBantuanId] = useState<string | undefined>(undefined);
  const [isExportReportOpen, setIsExportReportOpen] = useState(false);
  const [isAnomalyModalOpen, setIsAnomalyModalOpen] = useState(false);
  const [activeSection, setActiveSection] = useState('hero');

  // Real-time Push Notification Toast & Supabase Hydration Loading State
  const [toastNotification, setToastNotification] = useState<{
    message: string;
    variant: 'info' | 'error';
  } | null>(null);
  const [isSyncingSupabase, setIsSyncingSupabase] = useState(false);

  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string>('');
  const lastSyncAtRef = useRef<number>(0);
  const realtimeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isHydratingRef = useRef<boolean>(false);
  const pendingRehydrateRef = useRef<boolean>(false);
  const warnedLocalOnlySessionRef = useRef<boolean>(false);
  const isExpiringSessionRef = useRef<boolean>(false);
  const currentUserRef = useRef<UserAccount | null>(currentUser);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  // Sync theme to HTML document element
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('bi_epml_theme_mode_v1', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('bi_epml_theme_mode_v1', 'light');
    }
  }, [darkMode]);

  const showPushToast = useCallback(
    (message: string, variant: 'info' | 'error' = 'info', durationMs = 5000) => {
      setToastNotification({ message, variant });
      setTimeout(() => {
        setToastNotification(prev => (prev?.message === message ? null : prev));
      }, durationMs);
    },
    []
  );

  // Authoritative, RLS-compliant hydration from Supabase that also updates local cache
  // so every browser/device (Chrome, Edge, laptop lain) always sees 100% identical balanced data.
  const hydrateFromSupabase = useCallback(async (includeAuthenticatedTables = false) => {
    if (!isSupabaseConfigured()) return;
    if (isHydratingRef.current) {
      if (includeAuthenticatedTables) {
        pendingRehydrateRef.current = true;
      }
      return;
    }
    isHydratingRef.current = true;
    setIsSyncingSupabase(true);
    try {
      const hasLiveSession = includeAuthenticatedTables
        ? await AuthService.hasActiveSupabaseSession()
        : false;

      if (!hasLiveSession) {
        if (includeAuthenticatedTables && !warnedLocalOnlySessionRef.current) {
          warnedLocalOnlySessionRef.current = true;
          showPushToast(
            'Sesi Supabase belum aktif (mode lokal). Silakan Logout lalu masuk ulang dengan Email Supabase agar input tersimpan ke server & tampil di semua browser/website.',
            'error'
          );
        }

        // Anon/Public visitors on any browser/website: query RLS-safe public views & tables
        const [publicBantuanRes, publicCalendarRes, publicArticleRes, publicConfigRes] =
          await Promise.all([
            bantuanRepository.listPublic(5000),
            calendarRepository.listPublicSchedules(),
            articleRepository.listPublicPublished(),
            configRepository.getPublicLandingConfig()
          ]);

        const cachePatch: Parameters<typeof StorageService.syncCacheFromSupabase>[0] = {};
        if (publicBantuanRes.source === 'supabase' && publicBantuanRes.data) {
          const syncedPublicBantuan = publicBantuanRes.data;
          setBantuanList(syncedPublicBantuan);
          setSelectedDetailBantuan(prev =>
            prev ? syncedPublicBantuan.find(b => b.id === prev.id) || null : null
          );
          setAnomalies(StorageService.detectAnomalies(syncedPublicBantuan));
          cachePatch.bantuan = syncedPublicBantuan;
        }
        if (publicCalendarRes.source === 'supabase' && publicCalendarRes.data) {
          setJadwalKalender(publicCalendarRes.data);
          cachePatch.jadwalKalender = publicCalendarRes.data;
        }
        if (publicArticleRes.source === 'supabase' && publicArticleRes.data) {
          setArtikelList(publicArticleRes.data);
          cachePatch.artikel = publicArticleRes.data;
        }
        if (publicConfigRes.source === 'supabase' && publicConfigRes.data) {
          setLandingConfig(prev => ({ ...prev, ...publicConfigRes.data }));
          cachePatch.landingConfig = publicConfigRes.data;
        }
        if (Object.keys(cachePatch).length > 0) {
          StorageService.syncCacheFromSupabase(cachePatch);
        }
        if (
          publicBantuanRes.source === 'supabase' &&
          publicBantuanRes.data &&
          publicBantuanRes.data.length > 0
        ) {
          void StorageService.ensureAllQrCodesGenerated().then(qrHydrated => {
            setBantuanList(qrHydrated);
            setSelectedDetailBantuan(prev =>
              prev ? qrHydrated.find(b => b.id === prev.id) || null : null
            );
          });
        }
        lastSyncAtRef.current = Date.now();
        return;
      }

      warnedLocalOnlySessionRef.current = false;

      // Authenticated Supabase session: hydrate ALL operational tables governed by PostgreSQL RLS
      const [bantuanRes, vendorRes, calendarRes, articleRes, configRes, usersRes, auditRes] =
        await Promise.all([
          bantuanRepository.listAll(5000),
          vendorRepository.listVendors(),
          calendarRepository.listSchedules(),
          articleRepository.listAllArticles(),
          configRepository.getFullSystemConfig(),
          userRepository.listUsers(),
          auditRepository.listSystemAuditLogs(150)
        ]);

      const cachePatch: Parameters<typeof StorageService.syncCacheFromSupabase>[0] = {};

      if (bantuanRes.source === 'supabase' && bantuanRes.data) {
        const syncedBantuan = bantuanRes.data;
        cachePatch.bantuan = syncedBantuan;
        setBantuanList(syncedBantuan);
        setSelectedDetailBantuan(prev =>
          prev ? syncedBantuan.find(b => b.id === prev.id) || null : null
        );
        setAnomalies(StorageService.detectAnomalies(syncedBantuan));
      }
      if (vendorRes.source === 'supabase' && vendorRes.data) {
        cachePatch.vendors = vendorRes.data;
        setVendorList(vendorRes.data);
      }
      if (calendarRes.source === 'supabase' && calendarRes.data) {
        cachePatch.jadwalKalender = calendarRes.data;
        setJadwalKalender(calendarRes.data);
      }
      if (articleRes.source === 'supabase' && articleRes.data) {
        cachePatch.artikel = articleRes.data;
        setArtikelList(articleRes.data);
      }
      if (configRes.source === 'supabase' && configRes.data) {
        cachePatch.landingConfig = configRes.data;
        setLandingConfig(prev => ({ ...prev, ...configRes.data }));
      }
      if (usersRes.source === 'supabase' && usersRes.data) {
        cachePatch.users = usersRes.data;
        setUserAccounts(usersRes.data);
      }
      if (auditRes.source === 'supabase' && auditRes.data) {
        cachePatch.auditLogs = auditRes.data;
        setAuditLogs(auditRes.data);
      }

      // Mirror authoritative Supabase data into browser cache so local helpers/modals stay 100% aligned
      if (Object.keys(cachePatch).length > 0) {
        StorageService.syncCacheFromSupabase(cachePatch);
      }

      // Generate QR code previews on the authoritative synced bantuan list (never overwrites with stale local data)
      if (bantuanRes.source === 'supabase' && bantuanRes.data && bantuanRes.data.length > 0) {
        void StorageService.ensureAllQrCodesGenerated().then(qrHydrated => {
          setBantuanList(qrHydrated);
          setSelectedDetailBantuan(prev =>
            prev ? qrHydrated.find(b => b.id === prev.id) || null : null
          );
        });
      }

      lastSyncAtRef.current = Date.now();

      if (typeof navigator !== 'undefined' && navigator.onLine) {
        void qrRepository.flushOfflineQueue();
      }
    } catch (err) {
      console.warn('[App.hydrateFromSupabase] Gagal memuat sebagian data dari Supabase:', err);
    } finally {
      isHydratingRef.current = false;
      setIsSyncingSupabase(false);
      if (pendingRehydrateRef.current) {
        pendingRehydrateRef.current = false;
        void hydrateFromSupabase(true);
      }
    }
  }, []);

  // Initial load & Supabase Auth session subscription (no localStorage race condition)
  // Force logout when user has been idle / not standby for >= 3 hours
  const expireIdleSession = useCallback(
    async (expiredUser?: UserAccount | null) => {
      if (isExpiringSessionRef.current) return;
      isExpiringSessionRef.current = true;
      try {
        const actor = expiredUser ?? currentUserRef.current;
        if (actor) {
          StorageService.logAudit({
            username: actor.username,
            role: actor.role,
            aksi: 'SESSION_EXPIRED',
            target: 'Sesi Pengguna',
            detail:
              'Sesi berakhir otomatis karena pengguna tidak aktif selama 3 jam.',
            status: 'WARNING'
          });
        }
        await AuthService.signOut();
        warnedLocalOnlySessionRef.current = false;
        setCurrentUser(null);
        setCurrentView('home');
        setSessionExpiredNotice(SESSION_EXPIRED_MESSAGE);
        setIsLoginModalOpen(true);
        showPushToast(SESSION_EXPIRED_MESSAGE, 'error', 8000);
        if (isSupabaseConfigured()) {
          void hydrateFromSupabase(false);
        }
      } finally {
        isExpiringSessionRef.current = false;
      }
    },
    [hydrateFromSupabase, showPushToast]
  );

  // Monitor user activity & enforce 3-hour standby (idle) session timeout across tabs & sleep/wake
  useEffect(() => {
    if (!currentUser) return;

    if (StorageService.getSessionLastActivity() === null) {
      StorageService.touchSessionActivity();
    }

    let lastWriteAt = StorageService.getSessionLastActivity() ?? Date.now();
    let expiryTimerId: ReturnType<typeof setTimeout> | null = null;

    const clearExpiryTimer = () => {
      if (expiryTimerId) {
        clearTimeout(expiryTimerId);
        expiryTimerId = null;
      }
    };

    const scheduleExpiryTimer = () => {
      clearExpiryTimer();
      const lastActivity = StorageService.getSessionLastActivity() ?? Date.now();
      const remaining = Math.max(0, SESSION_IDLE_TIMEOUT_MS - (Date.now() - lastActivity));
      if (remaining === 0) {
        void expireIdleSession(currentUserRef.current);
        return;
      }
      expiryTimerId = setTimeout(() => {
        if (StorageService.isSessionIdleExpired()) {
          void expireIdleSession(currentUserRef.current);
        } else {
          scheduleExpiryTimer();
        }
      }, remaining + 250);
    };

    const handleUserActivity = () => {
      if (StorageService.isSessionIdleExpired()) {
        void expireIdleSession(currentUserRef.current);
        return;
      }
      const now = Date.now();
      // Throttle localStorage writes to once every 15 seconds for performance
      if (now - lastWriteAt >= 15_000) {
        lastWriteAt = now;
        StorageService.touchSessionActivity(now);
        scheduleExpiryTimer();
      }
    };

    const handleResumeCheck = () => {
      if (document.visibilityState === 'hidden') return;
      if (StorageService.isSessionIdleExpired()) {
        void expireIdleSession(currentUserRef.current);
      } else {
        scheduleExpiryTimer();
      }
    };

    const handleStorageSync = (e: StorageEvent) => {
      if (e.key === SESSION_ACTIVITY_STORAGE_KEY) {
        if (!e.newValue) {
          // Cleared by another tab
          return;
        }
        const remoteTs = Number(e.newValue);
        if (Number.isFinite(remoteTs) && remoteTs > lastWriteAt) {
          lastWriteAt = remoteTs;
          scheduleExpiryTimer();
        }
      }
    };

    const activityEvents: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'click',
      'pointerdown'
    ];

    activityEvents.forEach(eventName => {
      window.addEventListener(eventName, handleUserActivity, { passive: true });
    });
    window.addEventListener('focus', handleResumeCheck);
    window.addEventListener('storage', handleStorageSync);
    document.addEventListener('visibilitychange', handleResumeCheck);

    const intervalId = setInterval(() => {
      if (StorageService.isSessionIdleExpired()) {
        void expireIdleSession(currentUserRef.current);
      }
    }, 30_000);

    scheduleExpiryTimer();

    return () => {
      clearExpiryTimer();
      clearInterval(intervalId);
      activityEvents.forEach(eventName => {
        window.removeEventListener(eventName, handleUserActivity);
      });
      window.removeEventListener('focus', handleResumeCheck);
      window.removeEventListener('storage', handleStorageSync);
      document.removeEventListener('visibilitychange', handleResumeCheck);
    };
  }, [currentUser?.id, expireIdleSession]);

  useEffect(() => {
    StorageService.hydratePersistedHeroVideo().then(hydratedConfig => {
      if (hydratedConfig) {
        setLandingConfig(prev => ({ ...prev, ...hydratedConfig }));
      }
    });

    if (!isSupabaseConfigured()) {
      StorageService.ensureAllQrCodesGenerated().then(hydratedList => {
        setBantuanList(hydratedList);
      });
      if (hadExpiredLocalSessionRef.current) {
        hadExpiredLocalSessionRef.current = false;
        void expireIdleSession(null);
      }
      return;
    }

    void (async () => {
      const hasLiveSupaSession = await AuthService.hasActiveSupabaseSession();
      if (
        (hasLiveSupaSession && StorageService.isSessionIdleExpired()) ||
        hadExpiredLocalSessionRef.current
      ) {
        hadExpiredLocalSessionRef.current = false;
        await expireIdleSession(null);
        return;
      }

      const activeUser = await AuthService.getCurrentUser();
      if (activeUser) {
        if (StorageService.getSessionLastActivity() === null) {
          StorageService.touchSessionActivity();
        }
        setCurrentUser(activeUser);
        void hydrateFromSupabase(true);
      } else {
        void hydrateFromSupabase(false);
      }
    })();

    const unsubscribeAuth = AuthService.onAuthStateChange((event, profileUser) => {
      if (event === 'SIGNED_OUT') {
        const localFallback = StorageService.getSessionUser();
        if (!localFallback) {
          setCurrentUser(null);
        }
        return;
      }
      if (StorageService.isSessionIdleExpired()) {
        return;
      }
      if (profileUser) {
        setCurrentUser(profileUser);
        if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
          void hydrateFromSupabase(true);
        }
      }
    });

    return () => {
      unsubscribeAuth();
    };
  }, [hydrateFromSupabase, expireIdleSession]);

  // Live Multi-Tab & Multi-Device Sync: Supabase Realtime + Cross-Tab Storage Event + Focus / Visibility auto-refresh
  useEffect(() => {
    const syncStateFromLocalCache = () => {
      const latestBantuan = StorageService.getBantuanList();
      setBantuanList(latestBantuan);
      setSelectedDetailBantuan(prev =>
        prev ? latestBantuan.find(b => b.id === prev.id) || null : null
      );
      setVendorList(StorageService.getVendors());
      setArtikelList(StorageService.getArtikelList());
      setJadwalKalender(StorageService.getJadwalKalender());
      setLandingConfig(prev => ({ ...prev, ...StorageService.getLandingConfig() }));
      setAuditLogs(StorageService.getAuditLogs());
      if (!isSupabaseConfigured()) {
        setUserAccounts(StorageService.getUsers());
      }
      setAnomalies(StorageService.detectAnomalies(latestBantuan));
    };

    const handleCrossTabStorage = (ev: StorageEvent) => {
      if (!ev.key) return;
      if (ev.key.startsWith('bi_epml_') || ev.key.startsWith('epml_')) {
        syncStateFromLocalCache();
      }
    };

    window.addEventListener('storage', handleCrossTabStorage);

    if (!isSupabaseConfigured()) {
      return () => {
        window.removeEventListener('storage', handleCrossTabStorage);
      };
    }

    const scheduleDebouncedHydration = () => {
      if (realtimeDebounceRef.current) {
        clearTimeout(realtimeDebounceRef.current);
      }
      realtimeDebounceRef.current = setTimeout(() => {
        void hydrateFromSupabase(Boolean(currentUser));
      }, 600);
    };

    const realtimeTables = currentUser
      ? [
          'bantuan',
          'bantuan_items',
          'bantuan_unit_satuan',
          'vendors',
          'jadwal_survei_monitoring',
          'artikel_berita',
          'system_configs',
          'map_custom_regions',
          'user_profiles',
          'user_invitations'
        ]
      : [
          'bantuan',
          'jadwal_survei_monitoring',
          'artikel_berita',
          'system_configs',
          'map_custom_regions'
        ];

    const unsubscribers = realtimeTables.map(table =>
      SupabaseService.subscribeToTable(table, () => {
        if (table === 'map_custom_regions') {
          window.dispatchEvent(new CustomEvent('epml-jatim-map-sync-remote'));
          return;
        }
        scheduleDebouncedHydration();
      })
    );

    // Cross-browser / cross-device Supabase Realtime Broadcast listener (works instantly even without publication changes)
    const unsubGlobalBroadcast = SupabaseService.subscribeGlobalSync(signal => {
      if (signal.scope === 'map') {
        window.dispatchEvent(new CustomEvent('epml-jatim-map-sync-remote'));
        return;
      }
      scheduleDebouncedHydration();
    });

    const handleFocusOrVisibility = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastSyncAtRef.current < 3000) return;
      void hydrateFromSupabase(Boolean(currentUser));
    };

    const handleOnlineReconnect = () => {
      void hydrateFromSupabase(Boolean(currentUser));
    };

    // Gentle visibility-gated background reconciliation every 15s so Chrome, Edge & all devices stay 100% balanced
    const syncInterval = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (Date.now() - lastSyncAtRef.current < 12000) return;
      void hydrateFromSupabase(Boolean(currentUser));
    }, 15000);

    window.addEventListener('focus', handleFocusOrVisibility);
    window.addEventListener('online', handleOnlineReconnect);
    document.addEventListener('visibilitychange', handleFocusOrVisibility);

    return () => {
      if (realtimeDebounceRef.current) {
        clearTimeout(realtimeDebounceRef.current);
      }
      clearInterval(syncInterval);
      unsubscribers.forEach(unsub => unsub());
      unsubGlobalBroadcast();
      window.removeEventListener('storage', handleCrossTabStorage);
      window.removeEventListener('focus', handleFocusOrVisibility);
      window.removeEventListener('online', handleOnlineReconnect);
      document.removeEventListener('visibilitychange', handleFocusOrVisibility);
    };
  }, [currentUser, hydrateFromSupabase]);

  const toggleDarkMode = () => {
    setDarkMode(prev => !prev);
  };

  const handleRefreshData = () => {
    const latestBantuan = StorageService.getBantuanList();
    setBantuanList(latestBantuan);
    setSelectedDetailBantuan(prev =>
      prev ? latestBantuan.find(b => b.id === prev.id) || null : null
    );
    setVendorList(StorageService.getVendors());
    setArtikelList(StorageService.getArtikelList());
    setJadwalKalender(StorageService.getJadwalKalender());
    const latestLanding = StorageService.getLandingConfig();
    setLandingConfig(latestLanding);
    setAuditLogs(StorageService.getAuditLogs());
    const updatedUsers = StorageService.getUsers();
    setUserAccounts(updatedUsers);
    setCurrentUser(prev => {
      if (!prev) return null;
      const synced = updatedUsers.find(
        u => u.id === prev.id || u.username.toLowerCase() === prev.username.toLowerCase()
      );
      return synced || prev;
    });
    setAnomalies(StorageService.detectAnomalies(latestBantuan));

    if (isSupabaseConfigured()) {
      void AuthService.hasActiveSupabaseSession().then(active => {
        void hydrateFromSupabase(active);
      });
    } else {
      StorageService.ensureAllQrCodesGenerated().then(hydratedList => {
        setBantuanList(hydratedList);
        setSelectedDetailBantuan(prev =>
          prev ? hydratedList.find(b => b.id === prev.id) || null : null
        );
      });
    }
  };

  // Login handler
  const handleLoginSuccess = (user: UserAccount) => {
    warnedLocalOnlySessionRef.current = false;
    setSessionExpiredNotice('');
    StorageService.touchSessionActivity();
    setCurrentUser(user);
    setCurrentView('admin');
    if (isSupabaseConfigured()) {
      void hydrateFromSupabase(true);
    } else {
      handleRefreshData();
    }
    showPushToast(`Selamat datang, ${user.namaLengkap}! Akses Administrator EPML aktif.`);
  };

  // Logout handler
  const handleLogout = async () => {
    setSessionExpiredNotice('');
    await AuthService.signOut();
    warnedLocalOnlySessionRef.current = false;
    setCurrentUser(null);
    setCurrentView('home');
    if (isSupabaseConfigured()) {
      void hydrateFromSupabase(false);
    }
    showPushToast('Anda telah keluar dari sesi administrator.');
  };

  // Save Bantuan item
  const handleSaveBantuan = async (item: BantuanItem) => {
    const isNew = !bantuanList.some(b => b.id === item.id);
    const saveRes = await bantuanRepository.save(
      item,
      currentUser?.namaLengkap || 'Admin',
      currentUser?.role,
      currentUser?.allowedMenus
    );
    if (saveRes.source === 'supabase') {
      void SupabaseService.broadcastGlobalSync('bantuan');
      await hydrateFromSupabase(true);
    } else {
      handleRefreshData();
    }
    if (!saveRes.success && saveRes.error) {
      showPushToast(`Tersimpan lokal, namun sinkronisasi Supabase tertunda: ${saveRes.error}`, 'error');
      return;
    }
    showPushToast(
      isNew
        ? `Entri baru bantuan ${item.id} berhasil ditambahkan & tersinkron ke Supabase!`
        : `Data bantuan ${item.id} (${item.namaPenerima}) berhasil diperbarui & tersinkron ke Supabase.`
    );
  };

  // Update physical condition via QR scanner
  const handleUpdateKondisiViaQr = async (
    id: string,
    kondisi: BantuanItem['statusKondisiFisik'],
    catatan: string,
    fotoUrl?: string,
    kondisiPerItem?: KondisiItemBarang[],
    actorOverride?: string
  ) => {
    const actor = actorOverride || currentUser?.namaLengkap || 'PIC Lapangan';
    const updated = StorageService.updateKondisiFisikViaQR(
      id,
      kondisi,
      catatan,
      fotoUrl,
      actor,
      kondisiPerItem
    );
    if (updated) {
      const saveRes = await bantuanRepository.save(
        updated,
        actor,
        currentUser?.role,
        currentUser?.allowedMenus
      );
      if (saveRes.source === 'supabase') {
        void SupabaseService.broadcastGlobalSync('bantuan');
        await hydrateFromSupabase(true);
      } else {
        handleRefreshData();
      }
      if (!saveRes.success && saveRes.error) {
        showPushToast(`Tersimpan lokal, sinkronisasi Supabase tertunda: ${saveRes.error}`, 'error');
      } else {
        showPushToast(
          `Pembaruan kondisi fisik ${id} (${kondisi}) via QR Informasi berhasil disimpan & tersinkron ke Supabase.`
        );
      }

      // If a new monitoring photo was uploaded and Google Drive is connected, sync it into EPML {tahun}/{namaPenerima}
      if (fotoUrl) {
        syncRecipientPhotosToGoogleDrive(updated, undefined, false)
          .then(async driveRes => {
            if (driveRes.synced) {
              await bantuanRepository.save(
                {
                  ...updated,
                  driveYearFolderId: driveRes.yearFolderId,
                  driveYearFolderName: driveRes.yearFolderName,
                  driveRecipientFolderId: driveRes.recipientFolderId,
                  driveRecipientFolderName: driveRes.recipientFolderName,
                  driveRecipientFolderUrl: driveRes.recipientFolderUrl,
                  driveUploadedPhotoMap: driveRes.uploadedPhotoMap,
                  driveLastSyncedAt: new Date().toLocaleString('id-ID')
                },
                actor,
                currentUser?.role,
                currentUser?.allowedMenus
              );
              await hydrateFromSupabase(true);
            }
          })
          .catch(() => {
            // Silent fallback if token not active
          });
      }
    }
  };

  const handleNavigateSection = (sectionId: string) => {
    setCurrentView('home');
    setActiveSection(sectionId);
    setTimeout(() => {
      const element = document.getElementById(sectionId);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }, 50);
  };

  return (
    <div className="min-h-screen flex flex-col font-sans bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 transition-colors">
      {/* Toast Notification for Real-Time Status & Audit Updates */}
      {toastNotification && (
        <div
          className={`fixed top-20 right-4 z-50 max-w-sm text-white text-xs px-4 py-3 rounded-xl shadow-2xl border flex items-center gap-3 animate-in slide-in-from-top-4 duration-200 ${
            toastNotification.variant === 'error'
              ? 'bg-red-900 border-red-700'
              : 'bg-blue-900 border-blue-700'
          }`}
        >
          <Bell className="w-4 h-4 text-amber-300 shrink-0" />
          <p className="flex-1 leading-snug">{toastNotification.message}</p>
          <button
            onClick={() => setToastNotification(null)}
            className="text-blue-200 hover:text-white"
          >
            &times;
          </button>
        </div>
      )}

      {/* Non-intrusive top progress bar while syncing Supabase */}
      {isSyncingSupabase && (
        <div
          aria-label="Menyinkronkan data Supabase"
          className="fixed top-0 left-0 right-0 z-50 h-0.5 bg-blue-600/80 animate-pulse"
        />
      )}

      {/* Top Navbar: hidden in Portal Admin ('admin'), Full Page Pencatatan ('pencatatan_full'), Visual Infografis EPML ('visual_infografis'), and Install App ('install_app') */}
      {currentView !== 'admin' && currentView !== 'pencatatan_full' && currentView !== 'visual_infografis' && currentView !== 'install_app' && (
        <Navbar
          currentUser={currentUser}
          onOpenLogin={() => {
            if (currentUser) {
              setCurrentView('admin');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            } else {
              setIsLoginModalOpen(true);
            }
          }}
          onOpenAdmin={() => setCurrentView('admin')}
          onLogout={handleLogout}
          darkMode={darkMode}
          onToggleDarkMode={toggleDarkMode}
          anomalyCount={anomalies.length}
          onOpenAnomalyModal={() => setIsAnomalyModalOpen(true)}
          activeSection={activeSection}
          onNavigateSection={handleNavigateSection}
          onNavigateToTracking={() => {
            setCurrentView('tracking');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onNavigateToScanQr={() => {
            setCurrentView('scan_qr');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onNavigateToKalender={() => {
            setCurrentView('kalender_monitoring');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          currentView={currentView}
        />
      )}

      {/* Main Content View Switcher */}
      <div className="flex-1">
        {currentView === 'admin' && currentUser ? (
          <AdminDashboard
            currentUser={currentUser}
            bantuanList={bantuanList}
            landingConfig={landingConfig}
            auditLogs={auditLogs}
            userAccounts={userAccounts}
            vendorList={vendorList}
            artikelList={artikelList}
            jadwalKalender={jadwalKalender}
            anomalies={anomalies}
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
            anomalyCount={anomalies.length}
            onOpenAnomalyModal={() => setIsAnomalyModalOpen(true)}
            onUpdateBantuanList={setBantuanList}
            onUpdateLandingConfig={setLandingConfig}
            onUpdateUserAccounts={setUserAccounts}
            onUpdateVendorList={setVendorList}
            onUpdateArtikelList={setArtikelList}
            onUpdateJadwalKalender={setJadwalKalender}
            onOpenKalenderFullPage={() => {
              setCurrentView('kalender_monitoring');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenPencatatanFullPage={() => {
              if (typeof window !== 'undefined') {
                const url = new URL(window.location.href);
                url.searchParams.set('page', 'pencatatan-full');
                window.history.replaceState({}, '', `${url.pathname}?${url.searchParams.toString()}`);
              }
              setCurrentView('pencatatan_full');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenVisualInfografis={() => {
              if (typeof window !== 'undefined') {
                const url = new URL(window.location.href);
                url.searchParams.set('page', 'visual-infografis-epml');
                window.history.replaceState({}, '', `${url.pathname}?${url.searchParams.toString()}`);
              }
              setCurrentView('visual_infografis');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onRefreshData={handleRefreshData}
            onHydrateFromSupabase={() => hydrateFromSupabase(true)}
            onOpenCreateBantuan={() => {
              setEditingBantuan(null);
              setIsBantuanFormOpen(true);
            }}
            onOpenEditBantuan={item => {
              setEditingBantuan(item);
              setIsBantuanFormOpen(true);
            }}
            onOpenDetailBantuan={item => setSelectedDetailBantuan(item)}
            onOpenQrScanner={bantuanId => {
              setQrScannerBantuanId(bantuanId);
              setIsQrScannerOpen(true);
            }}
            onOpenExportReport={() => setIsExportReportOpen(true)}
            onCloseAdmin={() => setCurrentView('home')}
            onLogout={handleLogout}
          />
        ) : currentView === 'pencatatan_full' && currentUser ? (
          <PencatatanFullPage
            currentUser={currentUser}
            bantuanList={bantuanList}
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
            onUpdateBantuanList={setBantuanList}
            onRefreshData={handleRefreshData}
            onHydrateFromSupabase={() => hydrateFromSupabase(true)}
            onOpenCreateBantuan={() => {
              setEditingBantuan(null);
              setIsBantuanFormOpen(true);
            }}
            onOpenEditBantuan={item => {
              setEditingBantuan(item);
              setIsBantuanFormOpen(true);
            }}
            onOpenDetailBantuan={item => setSelectedDetailBantuan(item)}
            onOpenExportReport={() => setIsExportReportOpen(true)}
            onOpenVisualInfografis={() => {
              if (typeof window !== 'undefined') {
                const url = new URL(window.location.href);
                url.searchParams.set('page', 'visual-infografis-epml');
                window.history.replaceState({}, '', `${url.pathname}?${url.searchParams.toString()}`);
              }
              setCurrentView('visual_infografis');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onBackToDashboard={() => {
              if (typeof window !== 'undefined' && window.location.search.includes('page=pencatatan-full')) {
                window.history.replaceState({}, '', window.location.pathname);
              }
              setCurrentView('admin');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onShowToast={showPushToast}
          />
        ) : currentView === 'visual_infografis' ? (
          <VisualInfografisEpmlPage
            currentUser={currentUser}
            bantuanList={bantuanList}
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
            onOpenPencatatanFullPage={
              currentUser
                ? () => {
                    if (typeof window !== 'undefined') {
                      const url = new URL(window.location.href);
                      url.searchParams.set('page', 'pencatatan-full');
                      window.history.replaceState({}, '', `${url.pathname}?${url.searchParams.toString()}`);
                    }
                    setCurrentView('pencatatan_full');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                : undefined
            }
            onOpenCreateBantuan={
              currentUser
                ? () => {
                    setEditingBantuan(null);
                    setIsBantuanFormOpen(true);
                  }
                : undefined
            }
            onOpenExportReport={currentUser ? () => setIsExportReportOpen(true) : undefined}
            onBackToDashboard={() => {
              if (typeof window !== 'undefined' && window.location.search.includes('page=visual-infografis-epml')) {
                window.history.replaceState({}, '', window.location.pathname);
              }
              setCurrentView(currentUser ? 'admin' : 'home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        ) : currentView === 'kalender_monitoring' ? (
          <KalenderSurveiMonitoring
            jadwalList={jadwalKalender}
            bantuanList={bantuanList}
            mode="full_page"
            canEdit={Boolean(
              currentUser &&
                currentUser.role !== 'Viewer' &&
                currentUser.role !== 'Auditor'
            )}
            actorName={currentUser?.namaLengkap || 'PIC Lapangan'}
            showOnTopDashboard={landingConfig.tampilkanKalenderDiDashboardAtas !== false}
            onToggleShowOnTopDashboard={
              currentUser &&
              currentUser.role !== 'Viewer' &&
              currentUser.role !== 'Auditor'
                ? show => {
                    const updatedConfig: LandingPageConfig = {
                      ...landingConfig,
                      tampilkanKalenderDiDashboardAtas: show
                    };
                    void configRepository
                      .saveSystemConfig(updatedConfig, currentUser?.namaLengkap || 'Admin')
                      .then(res => {
                        if (!res.success && res.error) {
                          showPushToast(`Tersimpan lokal, sinkronisasi Supabase tertunda: ${res.error}`, 'error');
                        }
                      });
                    setLandingConfig(updatedConfig);
                  }
                : undefined
            }
            onSaveJadwal={item => {
              void calendarRepository
                .saveSchedule(item, currentUser?.namaLengkap || 'PIC Lapangan', currentUser?.role)
                .then(async res => {
                  if (!res.success && res.error) {
                    showPushToast(`Jadwal tersimpan lokal, namun Supabase menolak: ${res.error}`, 'error');
                    handleRefreshData();
                  } else if (res.source === 'supabase') {
                    await hydrateFromSupabase(true);
                  } else {
                    handleRefreshData();
                  }
                });
              setJadwalKalender(StorageService.getJadwalKalender());
              showPushToast(`Jadwal kalender "${item.jenisKegiatan} - ${item.namaPenerima}" berhasil disimpan.`);
            }}
            onDeleteJadwal={id => {
              void calendarRepository
                .deleteScheduleById(id, currentUser?.namaLengkap || 'Admin')
                .then(async res => {
                  if (!res.success && res.error) {
                    showPushToast(`Dihapus lokal, namun sinkronisasi Supabase gagal: ${res.error}`, 'error');
                    handleRefreshData();
                  } else if (res.source === 'supabase') {
                    await hydrateFromSupabase(true);
                  } else {
                    handleRefreshData();
                  }
                });
              setJadwalKalender(StorageService.getJadwalKalender());
              showPushToast('Jadwal kalender berhasil dihapus.');
            }}
            onBackFromFullPage={() => {
              if (typeof window !== 'undefined' && window.location.search.includes('page=kalender-monitoring')) {
                window.history.replaceState({}, '', window.location.pathname);
              }
              setCurrentView(currentUser ? 'admin' : 'home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onSelectBantuan={item => setSelectedDetailBantuan(item)}
          />
        ) : currentView === 'scan_qr' ? (
          <ScanQrSubPage
            bantuanList={bantuanList}
            currentUser={currentUser}
            onBackToHome={() => {
              setCurrentView('home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onUpdateKondisiViaQr={handleUpdateKondisiViaQr}
          />
        ) : currentView === 'tracking' ? (
          <TrackingSubPage
            bantuanList={bantuanList}
            onBackToHome={() => {
              setCurrentView('home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onSelectBantuan={item => setSelectedDetailBantuan(item)}
            onOpenQrScanner={() => setIsQrScannerOpen(true)}
          />
        ) : currentView === 'install_app' ? (
          <InstallAppPage
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
            onBack={() => {
              const target = previousViewRef.current;
              if (target === 'admin' && !currentUser) {
                setCurrentView('home');
              } else {
                setCurrentView(target);
              }
              if (typeof window !== 'undefined') {
                const url = new URL(window.location.href);
                if (url.searchParams.get('page') === 'install-app') {
                  url.searchParams.delete('page');
                  window.history.replaceState({}, '', url.pathname + url.search + url.hash);
                }
              }
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        ) : (
          <LandingPage
            bantuanList={bantuanList}
            landingConfig={landingConfig}
            artikelList={artikelList}
            jadwalKalender={jadwalKalender}
            onOpenLogin={() => {
              if (currentUser) {
                setCurrentView('admin');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              } else {
                setIsLoginModalOpen(true);
              }
            }}
            onSelectBantuan={item => setSelectedDetailBantuan(item)}
            onOpenQrScanner={() => setIsQrScannerOpen(true)}
            onNavigateToTracking={() => {
              setCurrentView('tracking');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenKalenderPage={() => {
              setCurrentView('kalender_monitoring');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}
      </div>

      {/* Institutional Footer (hidden in dedicated Full Page Pencatatan, Visual Infografis EPML, and Install App) */}
      {currentView !== 'pencatatan_full' && currentView !== 'visual_infografis' && currentView !== 'install_app' && (
        <Footer
          officeAddress={landingConfig.officeAddress}
          contactEmail={landingConfig.contactEmail}
          contactPhone={landingConfig.contactPhone}
          googleMapsEmbedUrl={landingConfig.googleMapsEmbedUrl}
          onOpenInstallApp={() => {
            previousViewRef.current = currentView;
            setCurrentView('install_app');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}

      {/* MODAL 1: LOGIN ADMINISTRATOR & 2FA */}
      <LoginModal
        isOpen={isLoginModalOpen}
        onClose={() => {
          setIsLoginModalOpen(false);
          setSessionExpiredNotice('');
        }}
        onLoginSuccess={handleLoginSuccess}
        sessionExpiredMessage={sessionExpiredNotice}
        onClearSessionExpiredMessage={() => setSessionExpiredNotice('')}
      />

      {/* MODAL 2: INPUT / EDIT BANTUAN */}
      <BantuanFormModal
        isOpen={isBantuanFormOpen}
        onClose={() => {
          setIsBantuanFormOpen(false);
          setEditingBantuan(null);
        }}
        onSave={handleSaveBantuan}
        initialItem={editingBantuan}
        actorName={currentUser?.namaLengkap || 'Admin Pusat EPML'}
      />

      {/* MODAL 3: DETAIL BANTUAN & QR CODE */}
      <DetailBantuanModal
        isOpen={!!selectedDetailBantuan}
        onClose={() => setSelectedDetailBantuan(null)}
        bantuan={selectedDetailBantuan}
        onEdit={
          currentUser &&
          currentUser.role !== 'Viewer' &&
          currentUser.role !== 'Auditor'
            ? item => {
                setSelectedDetailBantuan(null);
                setEditingBantuan(item);
                setIsBantuanFormOpen(true);
              }
            : undefined
        }
        onOpenQrScanner={bantuanId => {
          setQrScannerBantuanId(bantuanId || selectedDetailBantuan?.id);
          setIsQrScannerOpen(true);
        }}
      />

      {/* MODAL 4: QR CODE SCANNER & LAPANGAN INSPECTION */}
      <QrScannerModal
        isOpen={isQrScannerOpen}
        onClose={() => {
          setIsQrScannerOpen(false);
          setQrScannerBantuanId(undefined);
        }}
        bantuanList={bantuanList}
        initialBantuanId={qrScannerBantuanId}
        onUpdateKondisiFisik={handleUpdateKondisiViaQr}
        actorName={currentUser?.namaLengkap || 'PIC Lapangan'}
      />

      {/* MODAL 5: EXPORT LAPORAN AUDIT & PDF */}
      <ExportReportModal
        isOpen={isExportReportOpen}
        onClose={() => setIsExportReportOpen(false)}
        bantuanList={bantuanList}
      />

      {/* MODAL 6: ANOMALI DISTRIBUSI ALERTS */}
      <AnomaliModal
        isOpen={isAnomalyModalOpen}
        onClose={() => setIsAnomalyModalOpen(false)}
        anomalies={anomalies}
        onSelectBantuan={id => {
          const item = bantuanList.find(b => b.id === id);
          if (item) {
            setSelectedDetailBantuan(item);
          }
        }}
      />

      <OfflineIndicator />
    </div>
  );
}
