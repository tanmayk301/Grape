import {useCallback, useEffect, useRef, useState} from 'react';
import type {
  DayShiftRecord,
  ExpenseCategory,
  Farmer,
  FarmerVisit,
  FieldExpense,
  FieldOfficerProfile,
  GeneratedCredential,
  LatLng,
  OlderRecords,
  PlotVisitSnapshot,
  SheetWebhookConfig,
  SoilType,
  UserAccount,
  UserFieldWorkspace,
  UserRole,
  VineyardPlot,
  VisitType,
} from './types/fieldForce';
import {
  clearLegacyDemoCache,
  clearPersistedSession,
  dismissNeedsAttentionItem,
  enqueueOfflineAction,
  keepUnsentWork,
  loadNeedsAttention,
  loadOfflineQueue,
  loadPersistedSession,
  loadWorkspaceCache,
  mergePunchOutIntoQueue,
  queueOfflineExpenseDeletion,
  replayOfflineQueue,
  retryNeedsAttentionItem,
  savePersistedSession,
  saveWorkspaceCache,
  updateActiveVisitInQueue,
  type NeedsAttentionItem,
  type OfflineAction,
} from './utils/offlineSync';
import {
  createClientId,
  getIstDateString,
} from './utils/formatters';
import {captureDeviceGps} from './utils/location';
import {AlertTriangle, RefreshCw, WifiOff, X} from 'lucide-react';
import {TopBar, type AppTab} from './components/TopBar';
import {OverviewView} from './components/OverviewView';
import {FarmerRegistryView} from './components/FarmerRegistryView';
import {VisitHistoryView} from './components/VisitHistoryView';
import {ExpensesView} from './components/ExpensesView';
import {TeamManagementView} from './components/TeamManagementView';
import {LogVisitModal} from './components/LogVisitModal';
import {ActiveVisitScreen} from './components/ActiveVisitScreen';
import {RegisterFarmerModal} from './components/RegisterFarmerModal';
import {AuthScreen} from './components/AuthScreen';
import {CredentialsModal} from './components/CredentialsModal';

class ApiValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiValidationError';
  }
}

async function safeParseJson<T>(res: Response): Promise<T | null> {
  try {
    const contentType = res.headers.get('content-type') || '';
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) {
      return null;
    }
    if (!contentType.includes('application/json') && !text.trim().startsWith('{')) {
      return null;
    }
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function withShift(shifts: DayShiftRecord[], shift: DayShiftRecord): DayShiftRecord[] {
  return [shift, ...shifts.filter((s) => s.id !== shift.id)].sort((a, b) =>
    b.startTime.localeCompare(a.startTime)
  );
}

function addOlder<T extends {id: string}>(current: T[], older: T[]): T[] {
  const known = new Set(current.map((r) => r.id));
  return [...current, ...older.filter((r) => !known.has(r.id))];
}

export default function App() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [adminConfigured, setAdminConfigured] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);

  const [workspace, setWorkspace] = useState<UserFieldWorkspace | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('overview');
  const [logVisitOpen, setLogVisitOpen] = useState(false);
  const [logVisitFarmerId, setLogVisitFarmerId] = useState<string | undefined>(
    undefined
  );
  const [registerFarmerOpen, setRegisterFarmerOpen] = useState(false);
  const [returnToVisitAfterRegister, setReturnToVisitAfterRegister] =
    useState(false);

  const [credentialsModal, setCredentialsModal] = useState<{
    title: string;
    credentials: GeneratedCredential[];
  } | null>(null);

  // Offline & Needs Attention state
  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [needsAttention, setNeedsAttention] = useState<NeedsAttentionItem[]>([]);
  const [attentionModalOpen, setAttentionModalOpen] = useState(false);
  const [editingAttentionId, setEditingAttentionId] = useState<string | null>(null);
  const [editingAttentionDraft, setEditingAttentionDraft] = useState('');
  const [attentionEditError, setAttentionEditError] = useState<string | null>(null);

  // In-memory photo cache (loaded only when user opens a photo)
  const photoCacheRef = useRef<Map<string, string>>(new Map());
  const syncInFlightRef = useRef(false);

  useEffect(() => {
    clearLegacyDemoCache();
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const authHeaders = useCallback(
    (includeJson = true): HeadersInit => {
      const headers: Record<string, string> = {};
      if (includeJson) headers['Content-Type'] = 'application/json';
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      return headers;
    },
    [authToken]
  );

  // Logout NEVER deletes unsynced IndexedDB queue or needsAttention items (B3)
  const clearActiveSessionOnly = useCallback(async () => {
    photoCacheRef.current.clear();
    setAuthToken(null);
    setCurrentUser(null);
    setWorkspace(null);
    setActiveTab('overview');
    setLogVisitOpen(false);
    setRegisterFarmerOpen(false);
    setAttentionModalOpen(false);
    await clearPersistedSession().catch(() => undefined);
  }, []);

  const updateAndCacheWorkspace = useCallback(
    (updater: (prev: UserFieldWorkspace | null) => UserFieldWorkspace | null) => {
      setWorkspace((prev) => {
        const next = updater(prev);
        if (next && next.currentUser?.id) {
          void saveWorkspaceCache(next.currentUser.id, next).catch((err) => {
            setStorageError(
              err instanceof Error
                ? err.message
                : 'Unable to save offline data on this device.'
            );
          });
        }
        return next;
      });
    },
    []
  );

  // Shows data from the server together with work that is still waiting to sync
  const showFreshWorkspace = useCallback(
    async (fresh: UserFieldWorkspace) => {
      const uid = fresh.currentUser.id;
      const [cached, queue] = await Promise.all([
        loadWorkspaceCache(uid),
        loadOfflineQueue(uid),
      ]);
      updateAndCacheWorkspace((prev) =>
        keepUnsentWork(fresh, prev?.currentUser.id === uid ? prev : cached, queue)
      );
    },
    [updateAndCacheWorkspace]
  );

  const refreshQueueCounts = useCallback(async (uid: string) => {
    const [q, att] = await Promise.all([
      loadOfflineQueue(uid),
      loadNeedsAttention(uid),
    ]);
    setPendingOfflineCount(q.length);
    setNeedsAttention(att);
    return {queue: q, attention: att};
  }, []);

  const fetchWorkspace = useCallback(
    async (tokenOverride?: string, userIdOverride?: string) => {
      const token = tokenOverride ?? authToken;
      const uid = userIdOverride ?? currentUser?.id;
      if (!token) return;
      setLoading(true);
      setError(null);
      try {
        if (uid) {
          await refreshQueueCounts(uid);
          if (navigator.onLine && !syncInFlightRef.current) {
            syncInFlightRef.current = true;
            setSyncingOffline(true);
            try {
              const replay = await replayOfflineQueue(uid, token);
              setPendingOfflineCount(replay.remaining.length);
              setNeedsAttention(replay.needsAttention);
              if (replay.sessionExpired) {
                await clearActiveSessionOnly();
                return;
              }
            } finally {
              syncInFlightRef.current = false;
              setSyncingOffline(false);
            }
          }
        }

        const res = await fetch('/api/me', {
          headers: {Authorization: `Bearer ${token}`},
        });
        if (res.status === 401) {
          await clearActiveSessionOnly();
          return;
        }
        if (!res.ok) {
          const errData = await safeParseJson<{error?: string}>(res);
          throw new Error(
            errData?.error || `Unable to load workspace (${res.status})`
          );
        }
        const data = await safeParseJson<UserFieldWorkspace>(res);
        if (!data || !data.profile || !Array.isArray(data.farmers)) {
          throw new Error('Invalid workspace response');
        }
        await showFreshWorkspace(data);
        await savePersistedSession({
          token,
          user: data.currentUser,
          savedAt: new Date().toISOString(),
        }).catch(() => undefined);
        setCurrentUser(data.currentUser);
        setDbError(null);
        await refreshQueueCounts(data.currentUser.id);
      } catch (err) {
        if (uid) {
          const cached = await loadWorkspaceCache(uid);
          if (cached) {
            setWorkspace(cached);
            await refreshQueueCounts(uid);
            return;
          }
        }
        setError(
          err instanceof Error ? err.message : 'Unable to load workspace.'
        );
      } finally {
        setLoading(false);
      }
    },
    [
      authToken,
      currentUser?.id,
      clearActiveSessionOnly,
      refreshQueueCounts,
      showFreshWorkspace,
    ]
  );

  // Restore 7-day persisted session (works offline!) & check server status
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const persisted = await loadPersistedSession();
        if (persisted && active) {
          setAuthToken(persisted.token);
          setCurrentUser(persisted.user);
          const cached = await loadWorkspaceCache(persisted.user.id);
          if (cached && active) {
            setWorkspace(cached);
          }
          await refreshQueueCounts(persisted.user.id);
          if (active) setCheckingAuth(false);
          if (navigator.onLine) {
            void fetchWorkspace(persisted.token, persisted.user.id);
          }
          return;
        }

        if (navigator.onLine) {
          const res = await fetch('/api/auth/status');
          const data = await safeParseJson<{
            adminConfigured?: boolean;
            dbError?: string | null;
          }>(res);
          if (active) {
            if (!res.ok) {
              setDbError(
                data?.dbError ||
                  'Database is currently unavailable. Please check Firestore access.'
              );
            } else if (data) {
              setAdminConfigured(data.adminConfigured !== false);
              setDbError(data.dbError || null);
            }
          }
        }
      } catch {
        // Offline with no saved session — show Sign In screen
      } finally {
        if (active) setCheckingAuth(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleLogin = useCallback(
    async (identifier: string, password: string) => {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({identifier, password}),
      });
      const data = await safeParseJson<{
        token?: string;
        user?: UserAccount;
        error?: string;
      }>(res);
      if (!res.ok || !data?.token || !data?.user) {
        throw new Error(data?.error || 'Invalid login details.');
      }
      await savePersistedSession({
        token: data.token,
        user: data.user,
        savedAt: new Date().toISOString(),
      }).catch(() => undefined);
      setAuthToken(data.token);
      setCurrentUser(data.user);
      setActiveTab('overview');
      setDbError(null);
      await fetchWorkspace(data.token, data.user.id);
      return {token: data.token, user: data.user};
    },
    [fetchWorkspace]
  );

  const handleLogout = useCallback(async () => {
    try {
      if (navigator.onLine && authToken) {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: {Authorization: `Bearer ${authToken}`},
        });
      }
    } catch {
      // Clear local session regardless; keep unsynced IndexedDB queue safe
    }
    await clearActiveSessionOnly();
  }, [authToken, clearActiveSessionOnly]);

  const handleSyncOfflineQueue = useCallback(async () => {
    if (!navigator.onLine || syncInFlightRef.current || !authToken || !currentUser) {
      return;
    }
    const q = await loadOfflineQueue(currentUser.id);
    setPendingOfflineCount(q.length);
    if (q.length === 0) return;

    syncInFlightRef.current = true;
    setSyncingOffline(true);
    try {
      const replay = await replayOfflineQueue(currentUser.id, authToken);
      setPendingOfflineCount(replay.remaining.length);
      setNeedsAttention(replay.needsAttention);
      if (replay.sessionExpired) {
        await clearActiveSessionOnly();
        return;
      }
      if (replay.syncedCount === 0) return;
      const res = await fetch('/api/me', {
        headers: {Authorization: `Bearer ${authToken}`},
      });
      if (res.status === 401) {
        await clearActiveSessionOnly();
        return;
      }
      if (res.ok) {
        const fresh = await safeParseJson<UserFieldWorkspace>(res);
        if (fresh && fresh.profile && Array.isArray(fresh.farmers)) {
          await showFreshWorkspace(fresh);
        }
      }
    } catch {
      // Retry automatically on next online event or interval
    } finally {
      syncInFlightRef.current = false;
      setSyncingOffline(false);
    }
  }, [authToken, currentUser, clearActiveSessionOnly, showFreshWorkspace]);

  // Single-run replay whenever network returns or every 15s
  useEffect(() => {
    if (!authToken || !currentUser) return;
    if (browserOnline) {
      void handleSyncOfflineQueue();
    }
    const timer = window.setInterval(() => {
      if (!navigator.onLine || syncInFlightRef.current) return;
      void loadOfflineQueue(currentUser.id).then((q) => {
        if (q.length > 0) void handleSyncOfflineQueue();
      });
    }, 15000);
    return () => window.clearInterval(timer);
  }, [authToken, currentUser, browserOnline, handleSyncOfflineQueue]);

  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const loadedSince = workspace?.loadedSince;
  const handleLoadOlder = useCallback(async () => {
    if (!loadedSince) return;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const res = await fetch(`/api/me/older?before=${encodeURIComponent(loadedSince)}`, {
        headers: authHeaders(false),
      });
      if (res.status === 401) {
        await clearActiveSessionOnly();
        return;
      }
      const older = await safeParseJson<OlderRecords>(res);
      if (!res.ok || !older) throw new Error();
      updateAndCacheWorkspace((prev) =>
        prev
          ? {
              ...prev,
              shifts: addOlder(prev.shifts, older.shifts),
              visits: addOlder(prev.visits, older.visits),
              expenses: addOlder(prev.expenses, older.expenses),
              loadedSince: older.loadedSince,
              hasOlder: older.hasOlder,
            }
          : prev
      );
    } catch {
      setOlderError('Older records could not be loaded. Please check your network.');
    } finally {
      setLoadingOlder(false);
    }
  }, [loadedSince, authHeaders, clearActiveSessionOnly, updateAndCacheWorkspace]);

  // Lazy-load photo document from server only when user opens it (A2)
  const handleLoadPhoto = useCallback(
    async (photoId: string): Promise<string | null> => {
      const cached = photoCacheRef.current.get(photoId);
      if (cached) return cached;
      if (!authToken || !navigator.onLine) return null;
      const res = await fetch(`/api/photos/${encodeURIComponent(photoId)}`, {
        headers: {Authorization: `Bearer ${authToken}`},
      });
      if (res.status === 401) {
        await clearActiveSessionOnly();
        return null;
      }
      if (!res.ok) return null;
      const data = await safeParseJson<{dataUrl?: string}>(res);
      if (data?.dataUrl) {
        photoCacheRef.current.set(photoId, data.dataUrl);
        return data.dataUrl;
      }
      return null;
    },
    [authToken, clearActiveSessionOnly]
  );

  // Records are sent directly only when nothing older is waiting, so the server
  // always receives them in the order they were made.
  const canSendDirectly = useCallback(async (): Promise<boolean> => {
    if (!navigator.onLine || !authToken || !currentUser) return false;
    return (await loadOfflineQueue(currentUser.id)).length === 0;
  }, [authToken, currentUser]);

  const enqueueSafely = useCallback(
    async (userId: string, action: OfflineAction) => {
      try {
        const nextQ = await enqueueOfflineAction(userId, action);
        setPendingOfflineCount(nextQ.length);
        void handleSyncOfflineQueue();
      } catch (err) {
        setStorageError(
          err instanceof Error
            ? err.message
            : 'Unable to save this action offline.'
        );
        throw err;
      }
    },
    [handleSyncOfflineQueue]
  );

  const handleStartDay = useCallback(
    async (payload: {
      startKm: number;
      startPhotoDataUrl?: string;
      gpsLocation?: LatLng | null;
    }) => {
      if (!currentUser) return;
      const nowIso = new Date().toISOString();
      const shiftId = createClientId('shf');
      const fullPayload = {
        id: shiftId,
        startKm: Math.round(payload.startKm),
        startTime: nowIso,
        startPhotoDataUrl: payload.startPhotoDataUrl,
        gpsLocation: payload.gpsLocation ?? null,
      };

      if (await canSendDirectly()) {
        try {
          const res = await fetch('/api/me/shift/start', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(fullPayload),
          });
          if (res.status === 401) {
            await clearActiveSessionOnly();
            throw new ApiValidationError('Session expired. Please sign in again.');
          }
          const data = await safeParseJson<{
            shift?: DayShiftRecord;
            profile?: FieldOfficerProfile;
            error?: string;
          }>(res);

          if (res.ok && data?.shift && data?.profile) {
            updateAndCacheWorkspace((prev) =>
              prev
                ? {
                    ...prev,
                    shifts: withShift(prev.shifts, data.shift!),
                    profile: data.profile!,
                  }
                : prev
            );
            return;
          }
          if (res.status === 400 && data?.error) {
            throw new ApiValidationError(data.error);
          }
        } catch (err) {
          if (err instanceof ApiValidationError) throw err;
        }
      }

      const offlineShift: DayShiftRecord = {
        id: shiftId,
        userId: currentUser.id,
        officerName: currentUser.name,
        date: getIstDateString(nowIso),
        startTime: nowIso,
        endTime: null,
        startKm: fullPayload.startKm,
        endKm: null,
        distanceKm: null,
        startGps: fullPayload.gpsLocation,
        startPhotoDataUrl: payload.startPhotoDataUrl,
        status: 'Active',
        needsReadingCheck: false,
        adjustments: [],
      };
      updateAndCacheWorkspace((prev) =>
        prev
          ? {
              ...prev,
              shifts: [offlineShift, ...prev.shifts],
              profile: {...prev.profile, status: 'In Field'},
            }
          : prev
      );
      await enqueueSafely(currentUser.id, {
        id: createClientId('act'),
        createdAt: nowIso,
        type: 'START_DAY',
        label: `Start Day (${fullPayload.startKm} km)`,
        payload: fullPayload,
      });
    },
    [
      canSendDirectly,
      authHeaders,
      currentUser,
      clearActiveSessionOnly,
      updateAndCacheWorkspace,
      enqueueSafely,
    ]
  );

  const handleEndDay = useCallback(
    async (payload: {
      shiftId?: string;
      endKm: number;
      endPhotoDataUrl?: string;
      gpsLocation?: LatLng | null;
      confirmedHighDistance?: boolean;
    }) => {
      if (!currentUser) return;
      const nowIso = new Date().toISOString();
      const roundedEnd = Math.round(payload.endKm);
      const activeOwnShift = workspace?.shifts.find(
        (s) => s.status === 'Active' && s.userId === currentUser.id
      );
      const fullPayload = {
        shiftId: payload.shiftId || activeOwnShift?.id,
        endKm: roundedEnd,
        endTime: nowIso,
        endPhotoDataUrl: payload.endPhotoDataUrl,
        gpsLocation: payload.gpsLocation ?? null,
        confirmedHighDistance: payload.confirmedHighDistance,
      };

      if (await canSendDirectly()) {
        try {
          const res = await fetch('/api/me/shift/end', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(fullPayload),
          });
          if (res.status === 401) {
            await clearActiveSessionOnly();
            throw new ApiValidationError('Session expired. Please sign in again.');
          }
          const data = await safeParseJson<{
            shift?: DayShiftRecord;
            profile?: FieldOfficerProfile;
            error?: string;
          }>(res);

          if (res.ok && data?.shift && data?.profile) {
            updateAndCacheWorkspace((prev) =>
              prev
                ? {
                    ...prev,
                    shifts: withShift(prev.shifts, data.shift!),
                    profile: data.profile!,
                  }
                : prev
            );
            return;
          }
          if (res.status === 400 && data?.error) {
            throw new ApiValidationError(data.error);
          }
        } catch (err) {
          if (err instanceof ApiValidationError) throw err;
        }
      }

      updateAndCacheWorkspace((prev) => {
        if (!prev) return prev;
        const shifts = prev.shifts.map((s) =>
          s.status === 'Active' && s.userId === currentUser.id
            ? {
                ...s,
                endKm: roundedEnd,
                endTime: nowIso,
                distanceKm: roundedEnd - s.startKm,
                endGps: fullPayload.gpsLocation,
                endPhotoDataUrl: payload.endPhotoDataUrl || s.endPhotoDataUrl,
                needsReadingCheck: roundedEnd - s.startKm > 300,
                status: 'Completed' as const,
              }
            : s
        );
        return {
          ...prev,
          shifts,
          profile: {...prev.profile, status: 'Off Duty'},
        };
      });
      await enqueueSafely(currentUser.id, {
        id: createClientId('act'),
        createdAt: nowIso,
        type: 'END_DAY',
        label: `End Day (${roundedEnd} km)`,
        payload: fullPayload,
      });
    },
    [
      canSendDirectly,
      authHeaders,
      currentUser,
      workspace?.shifts,
      clearActiveSessionOnly,
      updateAndCacheWorkspace,
      enqueueSafely,
    ]
  );

  const handleAdjustOdometer = useCallback(
    async (
      shiftId: string,
      payload: {startKm?: number; endKm?: number | null; reason: string}
    ) => {
      const res = await fetch(
        `/api/admin/shifts/${encodeURIComponent(shiftId)}/odometer`,
        {
          method: 'PATCH',
          headers: authHeaders(true),
          body: JSON.stringify(payload),
        }
      );
      if (res.status === 401) {
        await clearActiveSessionOnly();
        throw new Error('Session expired. Please sign in again.');
      }
      const data = await safeParseJson<{
        shift?: DayShiftRecord;
        error?: string;
      }>(res);
      const shift = data?.shift;
      if (!res.ok || !shift) {
        throw new Error(data?.error || 'Failed to update odometer reading.');
      }
      updateAndCacheWorkspace((prev) =>
        prev
          ? {
              ...prev,
              shifts: withShift(prev.shifts, shift),
              otherActiveShifts: prev.otherActiveShifts?.map((s) =>
                s.id === shift.id ? {...s, startKm: shift.startKm} : s
              ),
            }
          : prev
      );
    },
    [authHeaders, clearActiveSessionOnly, updateAndCacheWorkspace]
  );

  const handleCreateFarmer = useCallback(
    async (payload: {
      farmerName: string;
      mobile: string;
      village: string;
      taluka: string;
      district: string;
      soilType: SoilType;
      gpsLocation: LatLng | null;
      plots: Omit<VineyardPlot, 'id'>[];
    }): Promise<Farmer> => {
      if (!currentUser) {
        throw new Error('Sign in required.');
      }
      const nowIso = new Date().toISOString();
      const clientFarmerId = createClientId('frm');
      const plotsWithIds = payload.plots.map((p) => ({
        ...p,
        id: createClientId('plt'),
      }));
      const fullPayload = {
        ...payload,
        id: clientFarmerId,
        createdAt: getIstDateString(nowIso),
        plots: plotsWithIds,
      };

      if (await canSendDirectly()) {
        try {
          const res = await fetch('/api/me/farmers', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(fullPayload),
          });
          if (res.status === 401) {
            await clearActiveSessionOnly();
            throw new ApiValidationError('Session expired. Please sign in again.');
          }
          const created = await safeParseJson<Farmer & {error?: string}>(res);
          if (res.ok && created && created.id) {
            updateAndCacheWorkspace((prev) =>
              prev ? {...prev, farmers: [created, ...prev.farmers]} : prev
            );
            return created;
          }
          if (res.status === 400 && created?.error) {
            throw new ApiValidationError(created.error);
          }
        } catch (err) {
          if (err instanceof ApiValidationError) throw err;
        }
      }

      const offlineFarmer: Farmer = {
        id: clientFarmerId,
        farmerName: payload.farmerName,
        mobile: payload.mobile,
        village: payload.village,
        taluka: payload.taluka,
        district: payload.district,
        soilType: payload.soilType,
        gpsLocation: payload.gpsLocation,
        createdByUserId: currentUser.id,
        createdByName: currentUser.name,
        createdAt: fullPayload.createdAt,
        plots: plotsWithIds,
      };
      updateAndCacheWorkspace((prev) =>
        prev ? {...prev, farmers: [offlineFarmer, ...prev.farmers]} : prev
      );
      await enqueueSafely(currentUser.id, {
        id: createClientId('act'),
        createdAt: nowIso,
        type: 'CREATE_FARMER',
        label: `Add Farmer (${payload.farmerName})`,
        payload: fullPayload,
      });
      return offlineFarmer;
    },
    [
      canSendDirectly,
      authHeaders,
      currentUser,
      clearActiveSessionOnly,
      updateAndCacheWorkspace,
      enqueueSafely,
    ]
  );

  const handleUpdateFarmer = useCallback(
    async (
      farmerId: string,
      payload: {
        soilType?: SoilType;
        addPlot?: Omit<VineyardPlot, 'id'>;
        updatePlot?: VineyardPlot;
        gpsLocation?: LatLng;
      }
    ) => {
      if (!currentUser) return;
      const bodyWithPlotId = {
        ...payload,
        addPlot: payload.addPlot
          ? {...payload.addPlot, id: createClientId('plt')}
          : undefined,
      };

      if (await canSendDirectly()) {
        try {
          const res = await fetch(`/api/me/farmers/${farmerId}`, {
            method: 'PATCH',
            headers: authHeaders(true),
            body: JSON.stringify(bodyWithPlotId),
          });
          if (res.status === 401) {
            await clearActiveSessionOnly();
            return;
          }
          const updated = await safeParseJson<Farmer & {error?: string}>(res);
          if (res.ok && updated && updated.id) {
            updateAndCacheWorkspace((prev) =>
              prev
                ? {
                    ...prev,
                    farmers: prev.farmers.map((f) =>
                      f.id === farmerId ? updated : f
                    ),
                  }
                : prev
            );
            return;
          }
          if ((res.status === 400 || res.status === 403) && updated?.error) {
            throw new ApiValidationError(updated.error);
          }
        } catch (err) {
          if (err instanceof ApiValidationError) throw err;
        }
      }

      const nowIso = new Date().toISOString();
      updateAndCacheWorkspace((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          farmers: prev.farmers.map((f) => {
            if (f.id !== farmerId) return f;
            let nextPlots = [...f.plots];
            if (bodyWithPlotId.addPlot) {
              nextPlots.push(bodyWithPlotId.addPlot as VineyardPlot);
            }
            if (bodyWithPlotId.updatePlot) {
              nextPlots = nextPlots.map((p) =>
                p.id === bodyWithPlotId.updatePlot!.id
                  ? bodyWithPlotId.updatePlot!
                  : p
              );
            }
            return {
              ...f,
              soilType: payload.soilType || f.soilType,
              gpsLocation: payload.gpsLocation || f.gpsLocation,
              plots: nextPlots,
            };
          }),
        };
      });
      await enqueueSafely(currentUser.id, {
        id: createClientId('act'),
        createdAt: nowIso,
        type: 'UPDATE_FARMER',
        label: `Update Farmer (${farmerId})`,
        payload: {farmerId, body: bodyWithPlotId},
      });
    },
    [
      canSendDirectly,
      authHeaders,
      currentUser,
      clearActiveSessionOnly,
      updateAndCacheWorkspace,
      enqueueSafely,
    ]
  );

  const hasActiveShift = Boolean(
    workspace?.shifts.some(
      (s) => s.status === 'Active' && s.userId === currentUser?.id
    )
  );

  const handlePunchInVisit = useCallback(
    async (payload: {
      farmerId: string;
      visitType: VisitType;
      checkInTime: string;
      gpsLocation: LatLng | null;
      plotsInspected: PlotVisitSnapshot[];
      notes: string;
    }) => {
      if (!currentUser) return;
      if (!hasActiveShift) {
        throw new Error(
          'Please start your daily odometer shift on the Home screen before punching in.'
        );
      }

      const clientVisitId = createClientId('vis');
      const bodyPayload = {
        id: clientVisitId,
        farmerId: payload.farmerId,
        visitType: payload.visitType,
        checkInTime: payload.checkInTime,
        checkOutTime: null as string | null,
        status: 'In Progress' as const,
        gpsLocation: payload.gpsLocation,
        plotsInspected: payload.plotsInspected,
        notes: payload.notes,
      };

      if (await canSendDirectly()) {
        try {
          const res = await fetch('/api/me/visits', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(bodyPayload),
          });
          if (res.status === 401) {
            await clearActiveSessionOnly();
            throw new ApiValidationError('Session expired. Please sign in again.');
          }
          const data = await safeParseJson<{
            visit?: FarmerVisit;
            farmer?: Farmer;
            error?: string;
          }>(res);

          if (res.ok && data?.visit && data?.farmer) {
            updateAndCacheWorkspace((prev) =>
              prev
                ? {
                    ...prev,
                    visits: [data.visit!, ...prev.visits],
                    farmers: prev.farmers.map((f) =>
                      f.id === data.farmer!.id ? data.farmer! : f
                    ),
                  }
                : prev
            );
            return;
          }
          if (res.status === 400 && data?.error) {
            throw new ApiValidationError(data.error);
          }
        } catch (err) {
          if (err instanceof ApiValidationError) throw err;
        }
      }

      updateAndCacheWorkspace((prev) => {
        if (!prev) return prev;
        const farmer = prev.farmers.find((f) => f.id === payload.farmerId);
        if (!farmer) return prev;
        const offlineVisit: FarmerVisit = {
          id: clientVisitId,
          userId: currentUser.id,
          officerName: currentUser.name,
          farmerId: farmer.id,
          farmerName: farmer.farmerName,
          farmerMobile: farmer.mobile,
          village: farmer.village,
          visitType: payload.visitType,
          checkInTime: payload.checkInTime,
          checkOutTime: null,
          status: 'In Progress',
          gpsLocation: payload.gpsLocation,
          plotsInspected: payload.plotsInspected,
          notes: payload.notes,
        };
        return {
          ...prev,
          visits: [offlineVisit, ...prev.visits],
        };
      });
      await enqueueSafely(currentUser.id, {
        id: createClientId('act'),
        createdAt: payload.checkInTime,
        type: 'LOG_VISIT',
        label: `Farmer Visit Punch In (${payload.visitType})`,
        payload: bodyPayload,
      });
    },
    [
      canSendDirectly,
      authHeaders,
      currentUser,
      hasActiveShift,
      clearActiveSessionOnly,
      updateAndCacheWorkspace,
      enqueueSafely,
    ]
  );

  const handleUpdateActiveVisitDraft = useCallback(
    (
      visitId: string,
      updates: {
        notes?: string;
        photoDataUrl?: string;
        photoFileName?: string;
        plotsInspected?: PlotVisitSnapshot[];
        gpsLocation?: LatLng | null;
      }
    ) => {
      if (!currentUser) return;
      updateAndCacheWorkspace((prev) =>
        prev
          ? {
              ...prev,
              visits: prev.visits.map((v) =>
                v.id === visitId
                  ? {
                      ...v,
                      notes:
                        updates.notes !== undefined ? updates.notes : v.notes,
                      photoDataUrl:
                        'photoDataUrl' in updates
                          ? updates.photoDataUrl
                          : v.photoDataUrl,
                      photoFileName:
                        'photoFileName' in updates
                          ? updates.photoFileName
                          : v.photoFileName,
                      plotsInspected:
                        updates.plotsInspected !== undefined
                          ? updates.plotsInspected
                          : v.plotsInspected,
                      gpsLocation:
                        updates.gpsLocation !== undefined
                          ? updates.gpsLocation
                          : v.gpsLocation,
                    }
                  : v
              ),
            }
          : prev
      );
      void updateActiveVisitInQueue(currentUser.id, visitId, updates).catch(
        () => undefined
      );
    },
    [currentUser, updateAndCacheWorkspace]
  );

  const handlePunchOutVisit = useCallback(
    async (
      visitId: string,
      details?: {
        notes?: string;
        photoDataUrl?: string;
        photoFileName?: string;
        plotsInspected?: PlotVisitSnapshot[];
        gpsLocation?: LatLng | null;
      }
    ) => {
      if (!currentUser) return;
      const outIso = new Date().toISOString();
      let gpsLocation: LatLng | null | undefined = details?.gpsLocation;
      if (gpsLocation === undefined) {
        const result = await captureDeviceGps();
        gpsLocation = result.location;
      }

      const patchBody = {
        checkOutTime: outIso,
        gpsLocation: gpsLocation ?? null,
        notes: details?.notes,
        photoDataUrl: details?.photoDataUrl,
        photoFileName: details?.photoFileName,
        plotsInspected: details?.plotsInspected,
      };

      if (await canSendDirectly()) {
        try {
          const res = await fetch(`/api/me/visits/${visitId}/punch-out`, {
            method: 'PATCH',
            headers: authHeaders(true),
            body: JSON.stringify(patchBody),
          });
          if (res.status === 401) {
            await clearActiveSessionOnly();
            throw new ApiValidationError('Session expired. Please sign in again.');
          }
          const data = await safeParseJson<{
            visit?: FarmerVisit;
            farmer?: Farmer;
            error?: string;
          }>(res);
          if (res.ok && data?.visit) {
            updateAndCacheWorkspace((prev) =>
              prev
                ? {
                    ...prev,
                    visits: prev.visits.map((v) =>
                      v.id === data.visit!.id ? data.visit! : v
                    ),
                    farmers: data.farmer
                      ? prev.farmers.map((f) =>
                          f.id === data.farmer!.id ? data.farmer! : f
                        )
                      : prev.farmers,
                  }
                : prev
            );
            setActiveTab('overview');
            return;
          }
          if (res.status === 400 && data?.error) {
            throw new ApiValidationError(data.error);
          }
        } catch (err) {
          if (err instanceof ApiValidationError) throw err;
        }
      }

      updateAndCacheWorkspace((prev) => {
        if (!prev) return prev;
        const targetVisit = prev.visits.find((v) => v.id === visitId);
        const nextFarmers =
          details?.plotsInspected && targetVisit
            ? prev.farmers.map((f) => {
                if (f.id !== targetVisit.farmerId) return f;
                return {
                  ...f,
                  plots: f.plots.map((p) => {
                    const snap = details.plotsInspected!.find(
                      (s) => s.plotId === p.id
                    );
                    if (!snap) return p;
                    return {
                      ...p,
                      dateOfPruning: snap.dateOfPruning || p.dateOfPruning,
                      maturityDays: snap.maturityDays ?? p.maturityDays,
                      dateOfHarvest: snap.dateOfHarvest || p.dateOfHarvest,
                      stage: snap.stage || p.stage,
                      expectedHarvestYieldMt:
                        snap.expectedHarvestYieldMt > 0
                          ? snap.expectedHarvestYieldMt
                          : p.expectedHarvestYieldMt,
                      brixLevel: snap.brixLevel > 0 ? snap.brixLevel : p.brixLevel,
                      exportGrade: snap.exportGrade,
                    };
                  }),
                };
              })
            : prev.farmers;
        return {
          ...prev,
          farmers: nextFarmers,
          visits: prev.visits.map((v) =>
            v.id === visitId
              ? {
                  ...v,
                  checkOutTime: outIso,
                  status: 'Completed',
                  notes:
                    details?.notes !== undefined ? details.notes : v.notes,
                  photoDataUrl:
                    details && 'photoDataUrl' in details
                      ? details.photoDataUrl
                      : v.photoDataUrl,
                  photoFileName:
                    details && 'photoFileName' in details
                      ? details.photoFileName
                      : v.photoFileName,
                  plotsInspected:
                    details?.plotsInspected && details.plotsInspected.length > 0
                      ? details.plotsInspected
                      : v.plotsInspected,
                  gpsLocation: gpsLocation ?? v.gpsLocation,
                }
              : v
          ),
        };
      });
      const nextQ = await mergePunchOutIntoQueue(
        currentUser.id,
        createClientId('act'),
        {
          visitId,
          checkOutTime: outIso,
          gpsLocation: gpsLocation ?? null,
          notes: details?.notes,
          photoDataUrl: details?.photoDataUrl,
          photoFileName: details?.photoFileName,
          plotsInspected: details?.plotsInspected,
        }
      );
      setPendingOfflineCount(nextQ.length);
      void handleSyncOfflineQueue();
      setActiveTab('overview');
    },
    [
      canSendDirectly,
      authHeaders,
      currentUser,
      clearActiveSessionOnly,
      updateAndCacheWorkspace,
    ]
  );

  const handleCreateExpense = useCallback(
    async (payload: {
      date: string;
      category: ExpenseCategory;
      amountInr: number;
      distanceKm?: number;
      billPhotoDataUrl?: string;
      billFileName?: string;
      notes: string;
    }) => {
      if (!currentUser) return;
      const nowIso = new Date().toISOString();
      const clientExpenseId = createClientId('exp');
      // Petrol rate is calculated strictly on the server from user's profile rate
      const fullPayload = {
        id: clientExpenseId,
        date: payload.date,
        category: payload.category,
        amountInr: payload.amountInr,
        distanceKm: payload.distanceKm,
        billPhotoDataUrl: payload.billPhotoDataUrl,
        billFileName: payload.billFileName,
        notes: payload.notes,
        createdAt: nowIso,
      };

      if (await canSendDirectly()) {
        try {
          const res = await fetch('/api/me/expenses', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(fullPayload),
          });
          if (res.status === 401) {
            await clearActiveSessionOnly();
            return;
          }
          const data = await safeParseJson<FieldExpense & {error?: string}>(res);
          if (res.ok && data && data.id) {
            updateAndCacheWorkspace((prev) =>
              prev ? {...prev, expenses: [data, ...prev.expenses]} : prev
            );
            return;
          }
          if (res.status === 400 && data?.error) {
            throw new ApiValidationError(data.error);
          }
        } catch (err) {
          if (err instanceof ApiValidationError) throw err;
        }
      }

      const rate = currentUser.petrolRatePerKm || 4.5;
      const computedAmount =
        payload.category === 'Petrol Allowance' && payload.distanceKm
          ? Math.round(payload.distanceKm * rate)
          : Math.round(payload.amountInr);

      const offlineExpense: FieldExpense = {
        id: clientExpenseId,
        userId: currentUser.id,
        officerName: currentUser.name,
        date: payload.date,
        category: payload.category,
        amountInr: computedAmount,
        distanceKm: payload.distanceKm,
        ratePerKm: payload.category === 'Petrol Allowance' ? rate : undefined,
        billPhotoDataUrl: payload.billPhotoDataUrl,
        billFileName: payload.billFileName,
        notes: payload.notes,
        status: 'Submitted',
        createdAt: nowIso,
      };
      updateAndCacheWorkspace((prev) =>
        prev ? {...prev, expenses: [offlineExpense, ...prev.expenses]} : prev
      );
      await enqueueSafely(currentUser.id, {
        id: createClientId('act'),
        createdAt: nowIso,
        type: 'CREATE_EXPENSE',
        label: `Expense (${payload.category} · ₹${computedAmount})`,
        payload: fullPayload,
      });
    },
    [
      canSendDirectly,
      authHeaders,
      currentUser,
      clearActiveSessionOnly,
      updateAndCacheWorkspace,
      enqueueSafely,
    ]
  );

  const handleDeleteExpense = useCallback(
    async (expenseId: string) => {
      if (!currentUser) return;
      let deletedOnServer = false;
      if (await canSendDirectly()) {
        try {
          const res = await fetch(
            `/api/me/expenses/${encodeURIComponent(expenseId)}`,
            {
              method: 'DELETE',
              headers: authHeaders(false),
            }
          );
          if (res.status === 401) {
            await clearActiveSessionOnly();
            return;
          }
          if (res.status === 403) {
            const errData = await safeParseJson<{error?: string}>(res);
            throw new ApiValidationError(
              errData?.error || 'Approved expense claims cannot be deleted.'
            );
          }
          if (res.ok) deletedOnServer = true;
        } catch (err) {
          if (err instanceof ApiValidationError) throw err;
        }
      }

      if (!deletedOnServer) {
        const nextQ = await queueOfflineExpenseDeletion(
          currentUser.id,
          expenseId,
          createClientId('act'),
          new Date().toISOString()
        );
        setPendingOfflineCount(nextQ.length);
        void handleSyncOfflineQueue();
      }

      updateAndCacheWorkspace((prev) =>
        prev
          ? {
              ...prev,
              expenses: prev.expenses.filter((e) => e.id !== expenseId),
            }
          : prev
      );
    },
    [
      canSendDirectly,
      authHeaders,
      currentUser,
      clearActiveSessionOnly,
      updateAndCacheWorkspace,
      handleSyncOfflineQueue,
    ]
  );

  const handleExpenseDecision = useCallback(
    async (
      expenseId: string,
      status: 'Approved' | 'Rejected',
      reason?: string
    ) => {
      const res = await fetch(
        `/api/admin/expenses/${encodeURIComponent(expenseId)}/decision`,
        {
          method: 'PATCH',
          headers: authHeaders(true),
          body: JSON.stringify({status, reason}),
        }
      );
      if (res.status === 401) {
        await clearActiveSessionOnly();
        throw new Error('Session expired. Please sign in again.');
      }
      const data = await safeParseJson<FieldExpense & {error?: string}>(res);
      if (!res.ok || !data?.id) {
        throw new Error(data?.error || 'Unable to save expense decision.');
      }
      updateAndCacheWorkspace((prev) =>
        prev
          ? {
              ...prev,
              expenses: prev.expenses.map((e) =>
                e.id === expenseId ? data : e
              ),
            }
          : prev
      );
    },
    [authHeaders, clearActiveSessionOnly, updateAndCacheWorkspace]
  );

  const handleSaveSheetWebhookUrl = useCallback(
    async (appsScriptUrl: string) => {
      const res = await fetch('/api/me/sheet-webhook', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({appsScriptUrl}),
      });
      if (res.status === 401) {
        await clearActiveSessionOnly();
        throw new Error('Session expired. Please sign in again.');
      }
      const data = await safeParseJson<{
        sheetWebhookConfig?: SheetWebhookConfig;
        error?: string;
      }>(res);
      if (!res.ok || !data?.sheetWebhookConfig) {
        throw new Error(data?.error || 'Failed to save Apps Script URL.');
      }
      updateAndCacheWorkspace((prev) =>
        prev ? {...prev, sheetWebhookConfig: data.sheetWebhookConfig} : prev
      );
    },
    [authHeaders, clearActiveSessionOnly, updateAndCacheWorkspace]
  );

  const handleSyncSheetNow = useCallback(
    async (appsScriptUrl: string, full = false) => {
      const res = await fetch('/api/me/sheet-webhook/sync-all', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({appsScriptUrl, full}),
      });
      if (res.status === 401) {
        await clearActiveSessionOnly();
        throw new Error('Session expired. Please sign in again.');
      }
      const data = await safeParseJson<{
        sheetWebhookConfig?: SheetWebhookConfig;
        users?: UserAccount[];
        error?: string;
      }>(res);
      if (!res.ok || !data?.sheetWebhookConfig) {
        throw new Error(
          data?.error || 'Failed to push data to Apps Script.'
        );
      }
      updateAndCacheWorkspace((prev) =>
        prev
          ? {
              ...prev,
              sheetWebhookConfig: data.sheetWebhookConfig,
              users: data.users ?? prev.users,
            }
          : prev
      );
    },
    [authHeaders, clearActiveSessionOnly, updateAndCacheWorkspace]
  );

  const handleSyncUsersFromSheet = useCallback(async () => {
    const res = await fetch('/api/admin/users/sync-sheet', {
      method: 'POST',
      headers: authHeaders(false),
    });
    if (res.status === 401) {
      await clearActiveSessionOnly();
      throw new Error('Session expired. Please sign in again.');
    }
    const data = await safeParseJson<{
      syncedCount?: number;
      users?: UserAccount[];
      sheetWebhookConfig?: SheetWebhookConfig;
      error?: string;
    }>(res);
    if (!res.ok || !data?.users) {
      throw new Error(
        data?.error || 'Unable to sync Users tab from Google Sheets.'
      );
    }
    updateAndCacheWorkspace((prev) =>
      prev
        ? {
            ...prev,
            users: data.users,
            sheetWebhookConfig:
              data.sheetWebhookConfig ?? prev.sheetWebhookConfig,
          }
        : prev
    );
    return data.syncedCount || 0;
  }, [authHeaders, clearActiveSessionOnly, updateAndCacheWorkspace]);

  // Admin Team Management Handlers
  const handleCreateUser = useCallback(
    async (payload: {
      name: string;
      mobile: string;
      email?: string;
      role: UserRole;
      zone: string;
      password?: string;
    }): Promise<GeneratedCredential> => {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        await clearActiveSessionOnly();
        throw new Error('Session expired. Please sign in again.');
      }
      const data = await safeParseJson<{
        users?: UserAccount[];
        generatedCredential?: GeneratedCredential;
        error?: string;
      }>(res);
      if (!res.ok || !data?.users || !data?.generatedCredential) {
        throw new Error(data?.error || 'Failed to create user.');
      }
      updateAndCacheWorkspace((prev) =>
        prev ? {...prev, users: data.users} : prev
      );
      return data.generatedCredential;
    },
    [authHeaders, clearActiveSessionOnly, updateAndCacheWorkspace]
  );

  const handleResetPassword = useCallback(
    async (userId: string, password?: string): Promise<GeneratedCredential> => {
      const trimmed = typeof password === 'string' ? password.trim() : '';
      const res = await fetch(`/api/admin/users/${userId}/reset-password`, {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify(trimmed ? {password: trimmed} : {}),
      });
      if (res.status === 401) {
        await clearActiveSessionOnly();
        throw new Error('Session expired. Please sign in again.');
      }
      const data = await safeParseJson<{
        users?: UserAccount[];
        generatedCredential?: GeneratedCredential;
        error?: string;
      }>(res);
      if (!res.ok || !data?.users || !data?.generatedCredential) {
        throw new Error(data?.error || 'Failed to generate new password.');
      }
      updateAndCacheWorkspace((prev) =>
        prev ? {...prev, users: data.users} : prev
      );
      return data.generatedCredential;
    },
    [authHeaders, clearActiveSessionOnly, updateAndCacheWorkspace]
  );

  const handleUpdateUser = useCallback(
    async (
      userId: string,
      changes: {active?: boolean; petrolRatePerKm?: number; jobTitle?: string}
    ) => {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        headers: authHeaders(true),
        body: JSON.stringify(changes),
      });
      if (res.status === 401) {
        await clearActiveSessionOnly();
        return;
      }
      const data = await safeParseJson<{users?: UserAccount[]; error?: string}>(
        res
      );
      if (!res.ok || !data?.users) {
        throw new Error(data?.error || 'Failed to update user.');
      }
      updateAndCacheWorkspace((prev) =>
        prev ? {...prev, users: data.users} : prev
      );
    },
    [authHeaders, clearActiveSessionOnly, updateAndCacheWorkspace]
  );

  const handleDeleteUser = useCallback(
    async (userId: string) => {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: 'DELETE',
        headers: authHeaders(false),
      });
      if (res.status === 401) {
        await clearActiveSessionOnly();
        return;
      }
      const data = await safeParseJson<{users?: UserAccount[]; error?: string}>(
        res
      );
      if (!res.ok || !data?.users) {
        throw new Error(data?.error || 'Failed to remove user.');
      }
      updateAndCacheWorkspace((prev) =>
        prev ? {...prev, users: data.users} : prev
      );
    },
    [authHeaders, clearActiveSessionOnly, updateAndCacheWorkspace]
  );

  const handleClearOperationalData = useCallback(async () => {
    const res = await fetch('/api/admin/clear-data', {
      method: 'POST',
      headers: authHeaders(false),
    });
    if (res.status === 401) {
      await clearActiveSessionOnly();
      return;
    }
    const data = await safeParseJson<UserFieldWorkspace & {error?: string}>(res);
    if (!res.ok || !data || !data.profile) {
      throw new Error(data?.error || 'Failed to clear operational data.');
    }
    if (currentUser?.id) {
      await saveWorkspaceCache(currentUser.id, data).catch(() => undefined);
    }
    setWorkspace(data);
  }, [authHeaders, currentUser?.id, clearActiveSessionOnly]);

  const handleRetryAttention = useCallback(
    async (item: NeedsAttentionItem, modifiedAction?: OfflineAction) => {
      if (!currentUser) return;
      const result = await retryNeedsAttentionItem(
        currentUser.id,
        item.action.id,
        modifiedAction
      );
      setNeedsAttention(result.needsAttention);
      setPendingOfflineCount(result.queue.length);
      setEditingAttentionId(null);
      setEditingAttentionDraft('');
      setAttentionEditError(null);
      if (navigator.onLine) {
        void handleSyncOfflineQueue();
      }
    },
    [currentUser, handleSyncOfflineQueue]
  );

  const handleDismissAttention = useCallback(
    async (actionId: string) => {
      if (!currentUser) return;
      const next = await dismissNeedsAttentionItem(currentUser.id, actionId);
      setNeedsAttention(next);
    },
    [currentUser]
  );

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm font-medium text-slate-600">
          Loading VitiForce...
        </div>
      </div>
    );
  }

  if (!authToken || !currentUser) {
    return (
      <AuthScreen
        adminConfigured={adminConfigured}
        dbError={dbError}
        onLogin={handleLogin}
      />
    );
  }

  const isAdmin = currentUser.role === 'Admin';
  const activeVisit = workspace?.visits.find(
    (v) =>
      (v.status === 'In Progress' || !v.checkOutTime) &&
      (!v.userId || v.userId === currentUser.id)
  );

  // Exclusive Active Visit screen while punched into a farmer visit
  if (activeVisit) {
    const activeFarmer = workspace?.farmers.find(
      (f) => f.id === activeVisit.farmerId
    );
    return (
      <ActiveVisitScreen
        visit={activeVisit}
        farmer={activeFarmer}
        isOffline={!browserOnline}
        onUpdateDraft={handleUpdateActiveVisitDraft}
        onPunchOut={handlePunchOutVisit}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-20 md:pb-10">
      <TopBar
        activeTab={activeTab}
        isAdmin={isAdmin}
        onSelectTab={setActiveTab}
        onOpenLogVisit={() => {
          setLogVisitFarmerId(undefined);
          setLogVisitOpen(true);
        }}
        onLogout={handleLogout}
      />

      {storageError && (
        <div className="border-b bg-rose-50 border-rose-200 text-rose-900 px-4 py-2 text-xs font-medium flex items-center justify-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{storageError}</span>
          <button
            type="button"
            onClick={() => setStorageError(null)}
            className="ml-2 underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {needsAttention.length > 0 && (
        <div className="border-b bg-rose-50 border-rose-200 text-rose-900 px-4 py-2 text-xs font-medium flex items-center justify-center gap-3">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            Needs attention: {needsAttention.length} record
            {needsAttention.length === 1 ? '' : 's'} could not sync.
          </span>
          <button
            type="button"
            onClick={() => setAttentionModalOpen(true)}
            className="underline font-semibold cursor-pointer"
          >
            Review &amp; Resend
          </button>
        </div>
      )}

      {(!browserOnline || pendingOfflineCount > 0) && (
        <div
          className={`border-b px-4 py-2 text-xs font-medium flex items-center justify-center gap-3 ${
            !browserOnline
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {!browserOnline ? (
            <>
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>
                Offline mode — activities are saved on your phone
                {pendingOfflineCount > 0
                  ? ` (${pendingOfflineCount} pending sync)`
                  : ''}
                .
              </span>
            </>
          ) : (
            <>
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${
                  syncingOffline ? 'animate-spin' : ''
                }`}
              />
              <span>
                {syncingOffline
                  ? `Syncing ${pendingOfflineCount} offline activit${
                      pendingOfflineCount === 1 ? 'y' : 'ies'
                    }...`
                  : `${pendingOfflineCount} offline activit${
                      pendingOfflineCount === 1 ? 'y' : 'ies'
                    } waiting to sync.`}
              </span>
              {!syncingOffline && (
                <button
                  type="button"
                  onClick={() => void handleSyncOfflineQueue()}
                  className="underline font-semibold cursor-pointer"
                >
                  Sync Now
                </button>
              )}
            </>
          )}
        </div>
      )}

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        {loading && !workspace ? (
          <div className="space-y-4 animate-pulse">
            <div className="h-20 bg-white border border-slate-200 rounded-xl" />
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="h-24 bg-white border border-slate-200 rounded-xl"
                />
              ))}
            </div>
            <div className="h-80 bg-white border border-slate-200 rounded-xl" />
          </div>
        ) : error && !workspace ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
            <p className="text-sm font-medium text-slate-900">{error}</p>
            <button
              type="button"
              onClick={() => fetchWorkspace()}
              className="mt-4 px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-medium cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : workspace ? (
          <>
            {activeTab === 'overview' && (
              <OverviewView
                profile={workspace.profile}
                currentUserId={currentUser.id}
                isAdmin={isAdmin}
                shifts={workspace.shifts}
                otherActiveShifts={workspace.otherActiveShifts || []}
                farmers={workspace.farmers}
                visits={workspace.visits}
                expenses={workspace.expenses}
                sheetWebhookConfig={workspace.sheetWebhookConfig}
                onStartDay={handleStartDay}
                onEndDay={handleEndDay}
                onAdjustOdometer={handleAdjustOdometer}
                onLoadPhoto={handleLoadPhoto}
                onSaveSheetWebhookUrl={handleSaveSheetWebhookUrl}
                onSyncSheetNow={handleSyncSheetNow}
                onNavigateTab={setActiveTab}
                onLogVisitForFarmer={(fId) => {
                  setLogVisitFarmerId(fId);
                  setLogVisitOpen(true);
                }}
                onPunchOutVisit={handlePunchOutVisit}
              />
            )}

            {activeTab === 'farmers' && (
              <FarmerRegistryView
                farmers={workspace.farmers}
                currentUserId={currentUser.id}
                isAdmin={isAdmin}
                hasActiveShift={hasActiveShift}
                onOpenRegisterFarmer={() => {
                  setReturnToVisitAfterRegister(false);
                  setRegisterFarmerOpen(true);
                }}
                onUpdateFarmer={handleUpdateFarmer}
                onLogVisitForFarmer={(fId) => {
                  setLogVisitFarmerId(fId);
                  setLogVisitOpen(true);
                }}
              />
            )}

            {activeTab === 'visits' && (
              <VisitHistoryView
                visits={workspace.visits}
                onPunchOutVisit={handlePunchOutVisit}
                onLoadPhoto={handleLoadPhoto}
              />
            )}

            {activeTab === 'expenses' && (
              <ExpensesView
                profile={workspace.profile}
                isAdmin={isAdmin}
                shifts={workspace.shifts}
                expenses={workspace.expenses}
                onCreateExpense={handleCreateExpense}
                onDeleteExpense={handleDeleteExpense}
                onExpenseDecision={handleExpenseDecision}
                onLoadPhoto={handleLoadPhoto}
              />
            )}

            {activeTab === 'team' && isAdmin && (
              <TeamManagementView
                currentUser={currentUser}
                users={workspace.users || []}
                sheetWebhookConfig={workspace.sheetWebhookConfig}
                onSyncUsersFromSheet={handleSyncUsersFromSheet}
                onCreateUser={handleCreateUser}
                onResetPassword={handleResetPassword}
                onUpdateUser={handleUpdateUser}
                onDeleteUser={handleDeleteUser}
                onClearOperationalData={handleClearOperationalData}
                onShowCredentials={(credentials, title) =>
                  setCredentialsModal({credentials, title})
                }
              />
            )}

            {['overview', 'visits', 'expenses'].includes(activeTab) &&
              workspace.hasOlder && (
                <div className="mt-6 text-center text-xs text-slate-600 space-y-2">
                  <p>
                    Showing records since {getIstDateString(workspace.loadedSince)}, and
                    anything older that is still open.
                  </p>
                  <button
                    type="button"
                    disabled={loadingOlder || !browserOnline}
                    onClick={() => void handleLoadOlder()}
                    className="px-4 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-medium text-slate-700 cursor-pointer disabled:opacity-50"
                  >
                    {loadingOlder ? 'Loading...' : 'Load Older Records'}
                  </button>
                  {olderError && <p className="text-rose-700">{olderError}</p>}
                </div>
              )}

            <LogVisitModal
              open={logVisitOpen}
              hasActiveShift={hasActiveShift}
              initialFarmerId={logVisitFarmerId}
              farmers={workspace.farmers}
              onClose={() => setLogVisitOpen(false)}
              onGoToStartDay={() => {
                setLogVisitOpen(false);
                setActiveTab('overview');
              }}
              onOpenRegisterFarmer={() => {
                setLogVisitOpen(false);
                setReturnToVisitAfterRegister(true);
                setRegisterFarmerOpen(true);
              }}
              onPunchInVisit={handlePunchInVisit}
            />

            <RegisterFarmerModal
              open={registerFarmerOpen}
              onClose={() => {
                setRegisterFarmerOpen(false);
                if (returnToVisitAfterRegister) {
                  setReturnToVisitAfterRegister(false);
                  setLogVisitOpen(true);
                }
              }}
              onCreateFarmer={handleCreateFarmer}
              onRegistered={(farmer) => {
                setRegisterFarmerOpen(false);
                if (returnToVisitAfterRegister) {
                  setReturnToVisitAfterRegister(false);
                  setLogVisitFarmerId(farmer.id);
                  setLogVisitOpen(true);
                }
              }}
            />

            {credentialsModal && (
              <CredentialsModal
                title={credentialsModal.title}
                credentials={credentialsModal.credentials}
                onClose={() => setCredentialsModal(null)}
              />
            )}

            {attentionModalOpen && (
              <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
                <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[85vh] overflow-y-auto">
                  <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Needs Attention ({needsAttention.length})
                      </h2>
                      <p className="text-xs text-slate-500">
                        These records were kept safely on your phone. Correct and
                        resend them.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttentionModalOpen(false)}
                      className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="p-5 space-y-3">
                    {needsAttention.length === 0 ? (
                      <p className="text-xs text-slate-500 text-center py-6">
                        No failed records remaining.
                      </p>
                    ) : (
                      needsAttention.map((item) => {
                        const isEditing = editingAttentionId === item.action.id;
                        return (
                          <div
                            key={item.action.id}
                            className="p-3.5 rounded-lg border border-rose-200 bg-rose-50/40 space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-xs font-semibold text-slate-900">
                                  {item.action.label}
                                </div>
                                <div className="text-[11px] text-rose-700 mt-0.5">
                                  Reason: {item.reason}
                                </div>
                              </div>
                              <span className="text-[10px] font-medium text-slate-500 shrink-0">
                                {item.action.type}
                              </span>
                            </div>

                            {isEditing ? (
                              <div className="space-y-2">
                                <textarea
                                  rows={6}
                                  value={editingAttentionDraft}
                                  onChange={(e) =>
                                    setEditingAttentionDraft(e.target.value)
                                  }
                                  className="w-full p-2 text-[11px] font-mono bg-white border border-slate-300 rounded-md"
                                />
                                {attentionEditError && (
                                  <p className="text-[11px] text-rose-700">
                                    {attentionEditError}
                                  </p>
                                )}
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      try {
                                        const parsedPayload = JSON.parse(
                                          editingAttentionDraft
                                        );
                                        const modified: OfflineAction = {
                                          ...item.action,
                                          payload: parsedPayload,
                                        } as OfflineAction;
                                        void handleRetryAttention(item, modified);
                                      } catch {
                                        setAttentionEditError(
                                          'Invalid JSON format.'
                                        );
                                      }
                                    }}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-medium cursor-pointer"
                                  >
                                    Save &amp; Resend
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingAttentionId(null);
                                      setAttentionEditError(null);
                                    }}
                                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => void handleRetryAttention(item)}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-[11px] font-medium cursor-pointer"
                                >
                                  Resend
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingAttentionId(item.action.id);
                                    setEditingAttentionDraft(
                                      JSON.stringify(item.action.payload, null, 2)
                                    );
                                    setAttentionEditError(null);
                                  }}
                                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700 cursor-pointer"
                                >
                                  Edit &amp; Resend
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleDismissAttention(item.action.id)
                                  }
                                  className="px-3 py-1.5 rounded-lg text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer ml-auto"
                                >
                                  Discard
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        ) : null}
      </main>
    </div>
  );
}
