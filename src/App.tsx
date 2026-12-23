import {useCallback, useEffect, useState} from 'react';
import type {
  DayShiftRecord,
  ExpenseCategory,
  Farmer,
  FarmerVisit,
  FieldExpense,
  FieldOfficerProfile,
  GeneratedCredential,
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
  clearWorkspaceCache,
  enqueueOfflineAction,
  getOfflineQueueCount,
  loadOfflineQueue,
  loadWorkspaceCache,
  mergePunchOutIntoQueue,
  replayOfflineQueue,
  saveOfflineQueue,
  saveWorkspaceCache,
} from './utils/offlineSync';
import {WifiOff, RefreshCw} from 'lucide-react';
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

/**
 * Safely parses JSON from an API response without throwing WebKit/iOS Safari's
 * "The string did not match the expected pattern" when an HTML fallback or
 * proxy page is returned.
 */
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

export default function App() {
  // Auth state — session token is kept strictly in React memory (never localStorage)
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [adminEmail, setAdminEmail] = useState('Tanmayk301@gmail.com');
  const [sheetUsersError, setSheetUsersError] = useState<string | undefined>(
    undefined
  );
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);

  const [workspace, setWorkspace] = useState<UserFieldWorkspace | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  // Silent Automatic Offline & Sync Queue State
  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);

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

  // Check whether first-time Admin setup is required on initial load
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/auth/status');
        const data = await safeParseJson<{
          needsAdminSetup?: boolean;
          adminEmail?: string;
          sheetUsersError?: string;
        }>(res);
        if (active && data) {
          setNeedsAdminSetup(Boolean(data.needsAdminSetup));
          if (data.adminEmail) setAdminEmail(data.adminEmail);
          setSheetUsersError(data.sheetUsersError);
        }
      } catch {
        // Leave default sign-in screen available
      } finally {
        if (active) setCheckingAuth(false);
      }
    })();
    return () => {
      active = false;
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

  const handleSessionExpired = useCallback(() => {
    const uid = currentUser?.id;
    setAuthToken(null);
    setCurrentUser(null);
    setWorkspace(null);
    setActiveTab('overview');
    setLogVisitOpen(false);
    setRegisterFarmerOpen(false);
    clearWorkspaceCache(uid);
  }, [currentUser?.id]);

  const updateAndCacheWorkspace = useCallback(
    (updater: (prev: UserFieldWorkspace | null) => UserFieldWorkspace | null) => {
      setWorkspace((prev) => {
        const next = updater(prev);
        if (next && next.currentUser?.id) {
          saveWorkspaceCache(next.currentUser.id, next);
        }
        return next;
      });
    },
    []
  );

  const fetchWorkspace = useCallback(
    async (tokenOverride?: string, userIdOverride?: string) => {
      const token = tokenOverride ?? authToken;
      const uid = userIdOverride ?? currentUser?.id;
      if (!token) return;
      setLoading(true);
      setError(null);
      try {
        if (uid && navigator.onLine) {
          const pending = loadOfflineQueue(uid);
          if (pending.length > 0) {
            await replayOfflineQueue(uid, pending, token);
          }
          setPendingOfflineCount(getOfflineQueueCount(uid));
        }
        const res = await fetch('/api/me', {
          headers: {Authorization: `Bearer ${token}`},
        });
        if (res.status === 401) {
          handleSessionExpired();
          return;
        }
        if (!res.ok) {
          throw new Error(`Unable to load workspace (${res.status})`);
        }
        const data = await safeParseJson<UserFieldWorkspace>(res);
        if (!data || !data.profile || !Array.isArray(data.farmers)) {
          throw new Error('Invalid workspace response');
        }
        saveWorkspaceCache(data.currentUser.id, data);
        setCurrentUser(data.currentUser);
        setWorkspace(data);
        setPendingOfflineCount(getOfflineQueueCount(data.currentUser.id));
      } catch (err) {
        if (uid) {
          const cached = loadWorkspaceCache(uid);
          if (cached) {
            setWorkspace(cached);
            setPendingOfflineCount(getOfflineQueueCount(uid));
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
    [authToken, currentUser?.id, handleSessionExpired]
  );

  const handleSetupAdmin = useCallback(
    async (password: string) => {
      const res = await fetch('/api/auth/setup', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({password}),
      });
      const data = await safeParseJson<{
        token?: string;
        user?: UserAccount;
        generatedCredentials?: GeneratedCredential[];
        error?: string;
      }>(res);
      if (!res.ok || !data?.token || !data?.user) {
        throw new Error(data?.error || 'Unable to complete admin setup.');
      }
      setNeedsAdminSetup(false);
      setAuthToken(data.token);
      setCurrentUser(data.user);
      setActiveTab('overview');
      await fetchWorkspace(data.token, data.user.id);
      if (data.generatedCredentials && data.generatedCredentials.length > 0) {
        setCredentialsModal({
          title: 'Team Temporary Passwords Generated',
          credentials: data.generatedCredentials,
        });
      }
      return {
        token: data.token,
        user: data.user,
        generatedCredentials: data.generatedCredentials || [],
      };
    },
    [fetchWorkspace]
  );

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
      setAuthToken(data.token);
      setCurrentUser(data.user);
      setActiveTab('overview');
      await fetchWorkspace(data.token, data.user.id);
      return {token: data.token, user: data.user};
    },
    [fetchWorkspace]
  );

  const handleLogout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', {method: 'POST'});
    } catch {
      // Clear local session regardless
    }
    handleSessionExpired();
  }, [handleSessionExpired]);

  const handleSyncOfflineQueue = useCallback(async () => {
    if (!navigator.onLine || syncingOffline || !authToken || !currentUser) return;
    const currentQueue = loadOfflineQueue(currentUser.id);
    setPendingOfflineCount(currentQueue.length);
    if (currentQueue.length === 0) return;
    setSyncingOffline(true);
    try {
      const {remaining} = await replayOfflineQueue(
        currentUser.id,
        currentQueue,
        authToken
      );
      setPendingOfflineCount(remaining.length);
      const res = await fetch('/api/me', {
        headers: {Authorization: `Bearer ${authToken}`},
      });
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      if (res.ok) {
        const fresh = await safeParseJson<UserFieldWorkspace>(res);
        if (fresh && fresh.profile && Array.isArray(fresh.farmers)) {
          saveWorkspaceCache(currentUser.id, fresh);
          setWorkspace(fresh);
        }
      }
    } catch {
      // Will retry automatically on next online event or interval
    } finally {
      setSyncingOffline(false);
    }
  }, [authToken, currentUser, syncingOffline, handleSessionExpired]);

  // Automatically replay offline records whenever network returns or every 15s
  useEffect(() => {
    if (!authToken || !currentUser) return;
    if (browserOnline) {
      void handleSyncOfflineQueue();
    }
    const timer = window.setInterval(() => {
      if (navigator.onLine && loadOfflineQueue(currentUser.id).length > 0) {
        void handleSyncOfflineQueue();
      }
    }, 15000);
    return () => window.clearInterval(timer);
  }, [authToken, currentUser, browserOnline, handleSyncOfflineQueue]);

  const handleStartDay = useCallback(
    async (payload: {
      startKm: number;
      startPhotoDataUrl?: string;
      gpsLocation?: {lat: number; lng: number};
    }) => {
      if (!currentUser) return;
      if (navigator.onLine && authToken) {
        try {
          const res = await fetch('/api/me/shift/start', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(payload),
          });
          if (res.status === 401) {
            handleSessionExpired();
            throw new ApiValidationError('Session expired. Please sign in again.');
          }
          const data = await safeParseJson<{
            shifts?: DayShiftRecord[];
            profile?: FieldOfficerProfile;
            error?: string;
          }>(res);

          if (res.ok && data?.shifts && data?.profile) {
            updateAndCacheWorkspace((prev) =>
              prev ? {...prev, shifts: data.shifts!, profile: data.profile!} : prev
            );
            return;
          }
          if (res.status === 400 && data?.error) {
            throw new ApiValidationError(data.error);
          }
        } catch (err) {
          if (err instanceof ApiValidationError) {
            throw err;
          }
        }
      }

      const nowIso = new Date().toISOString();
      const offlineShift: DayShiftRecord = {
        id: `shf-offline-${Date.now()}`,
        userId: currentUser.id,
        officerName: currentUser.name,
        date: nowIso.slice(0, 10),
        startTime: nowIso,
        endTime: null,
        startKm: Math.round(payload.startKm),
        endKm: null,
        distanceKm: null,
        startPhotoDataUrl: payload.startPhotoDataUrl,
        status: 'Active',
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
      const nextQ = enqueueOfflineAction(currentUser.id, {
        id: `act-${Date.now()}`,
        createdAt: nowIso,
        type: 'START_DAY',
        label: `Start Day (${Math.round(payload.startKm)} km)`,
        payload,
      });
      setPendingOfflineCount(nextQ.length);
    },
    [authToken, authHeaders, currentUser, handleSessionExpired, updateAndCacheWorkspace]
  );

  const handleEndDay = useCallback(
    async (payload: {
      endKm: number;
      endPhotoDataUrl?: string;
      gpsLocation?: {lat: number; lng: number};
    }) => {
      if (!currentUser) return;
      if (navigator.onLine && authToken) {
        try {
          const res = await fetch('/api/me/shift/end', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(payload),
          });
          if (res.status === 401) {
            handleSessionExpired();
            throw new ApiValidationError('Session expired. Please sign in again.');
          }
          const data = await safeParseJson<{
            shifts?: DayShiftRecord[];
            profile?: FieldOfficerProfile;
            error?: string;
          }>(res);

          if (res.ok && data?.shifts && data?.profile) {
            updateAndCacheWorkspace((prev) =>
              prev ? {...prev, shifts: data.shifts!, profile: data.profile!} : prev
            );
            return;
          }
          if (
            res.status === 400 &&
            data?.error &&
            !data.error.includes('No active shift')
          ) {
            throw new ApiValidationError(data.error);
          }
        } catch (err) {
          if (err instanceof ApiValidationError) {
            throw err;
          }
        }
      }

      const nowIso = new Date().toISOString();
      const roundedEnd = Math.round(payload.endKm);
      updateAndCacheWorkspace((prev) => {
        if (!prev) return prev;
        const shifts = prev.shifts.map((s) =>
          s.status === 'Active' && s.userId === currentUser.id
            ? {
                ...s,
                endKm: roundedEnd,
                endTime: nowIso,
                distanceKm: roundedEnd - s.startKm,
                endPhotoDataUrl: payload.endPhotoDataUrl || s.endPhotoDataUrl,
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
      const nextQ = enqueueOfflineAction(currentUser.id, {
        id: `act-${Date.now()}`,
        createdAt: nowIso,
        type: 'END_DAY',
        label: `End Day (${roundedEnd} km)`,
        payload,
      });
      setPendingOfflineCount(nextQ.length);
    },
    [authToken, authHeaders, currentUser, handleSessionExpired, updateAndCacheWorkspace]
  );

  const handleCreateFarmer = useCallback(
    async (payload: {
      farmerName: string;
      mobile: string;
      village: string;
      taluka: string;
      district: string;
      soilType: SoilType;
      gpsLocation: {lat: number; lng: number};
      plots: Omit<VineyardPlot, 'id'>[];
    }): Promise<Farmer> => {
      if (!currentUser) {
        throw new Error('Sign in required.');
      }
      if (navigator.onLine && authToken) {
        try {
          const res = await fetch('/api/me/farmers', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(payload),
          });
          if (res.status === 401) {
            handleSessionExpired();
            throw new ApiValidationError('Session expired. Please sign in again.');
          }
          const created = await safeParseJson<Farmer>(res);
          if (res.ok && created && created.id) {
            updateAndCacheWorkspace((prev) =>
              prev ? {...prev, farmers: [created, ...prev.farmers]} : prev
            );
            return created;
          }
        } catch (err) {
          if (err instanceof ApiValidationError) {
            throw err;
          }
        }
      }

      const nowIso = new Date().toISOString();
      const stamp = Date.now();
      const clientFarmerId = `frm-${stamp}`;
      const plotsWithIds = payload.plots.map((p, idx) => ({
        ...p,
        id: `plt-${stamp}-${idx}`,
      }));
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
        createdAt: nowIso.slice(0, 10),
        plots: plotsWithIds,
      };
      updateAndCacheWorkspace((prev) =>
        prev ? {...prev, farmers: [offlineFarmer, ...prev.farmers]} : prev
      );
      const nextQ = enqueueOfflineAction(currentUser.id, {
        id: `act-${stamp}`,
        createdAt: nowIso,
        type: 'CREATE_FARMER',
        label: `Add Farmer (${payload.farmerName})`,
        payload: {
          ...payload,
          id: clientFarmerId,
          plots: plotsWithIds,
        },
      });
      setPendingOfflineCount(nextQ.length);
      return offlineFarmer;
    },
    [authToken, authHeaders, currentUser, handleSessionExpired, updateAndCacheWorkspace]
  );

  const handleUpdateFarmer = useCallback(
    async (
      farmerId: string,
      payload: {
        soilType?: SoilType;
        addPlot?: Omit<VineyardPlot, 'id'>;
        updatePlot?: VineyardPlot;
      }
    ) => {
      if (!currentUser) return;
      if (navigator.onLine && authToken) {
        try {
          const res = await fetch(`/api/me/farmers/${farmerId}`, {
            method: 'PATCH',
            headers: authHeaders(true),
            body: JSON.stringify(payload),
          });
          if (res.status === 401) {
            handleSessionExpired();
            return;
          }
          const updated = await safeParseJson<Farmer>(res);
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
        } catch {
          // Fall through to silent offline capture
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
            if (payload.addPlot) {
              nextPlots.push({
                ...payload.addPlot,
                id: `plt-offline-${Date.now()}`,
              });
            }
            if (payload.updatePlot) {
              nextPlots = nextPlots.map((p) =>
                p.id === payload.updatePlot!.id ? payload.updatePlot! : p
              );
            }
            return {
              ...f,
              soilType: payload.soilType || f.soilType,
              plots: nextPlots,
            };
          }),
        };
      });
      const nextQ = enqueueOfflineAction(currentUser.id, {
        id: `act-${Date.now()}`,
        createdAt: nowIso,
        type: 'UPDATE_FARMER',
        label: `Update Farmer Plot (${farmerId})`,
        payload: {farmerId, body: payload},
      });
      setPendingOfflineCount(nextQ.length);
    },
    [authToken, authHeaders, currentUser, handleSessionExpired, updateAndCacheWorkspace]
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
      gpsLocation: {lat: number; lng: number};
      plotsInspected: PlotVisitSnapshot[];
      notes: string;
    }) => {
      if (!currentUser) return;
      if (!hasActiveShift) {
        throw new Error(
          'Please start your daily odometer shift on the Home screen before punching in.'
        );
      }

      const clientVisitId = `vis-${Date.now()}`;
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

      if (navigator.onLine && authToken) {
        try {
          const res = await fetch('/api/me/visits', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(bodyPayload),
          });
          if (res.status === 401) {
            handleSessionExpired();
            throw new ApiValidationError('Session expired. Please sign in again.');
          }
          const data = await safeParseJson<{
            visit?: FarmerVisit;
            farmer?: Farmer;
            profile?: FieldOfficerProfile;
            error?: string;
          }>(res);

          if (res.ok && data?.visit && data?.farmer && data?.profile) {
            updateAndCacheWorkspace((prev) =>
              prev
                ? {
                    ...prev,
                    profile: data.profile!,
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
          if (err instanceof ApiValidationError) {
            throw err;
          }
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
      const nextQ = enqueueOfflineAction(currentUser.id, {
        id: `act-${Date.now()}`,
        createdAt: payload.checkInTime,
        type: 'LOG_VISIT',
        label: `Farmer Visit Punch In (${payload.visitType})`,
        payload: bodyPayload,
      });
      setPendingOfflineCount(nextQ.length);
    },
    [
      authToken,
      authHeaders,
      currentUser,
      hasActiveShift,
      handleSessionExpired,
      updateAndCacheWorkspace,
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
        gpsLocation?: {lat: number; lng: number};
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
      const q = loadOfflineQueue(currentUser.id);
      const idx = q.findIndex(
        (item) => item.type === 'LOG_VISIT' && item.payload.id === visitId
      );
      if (idx !== -1 && q[idx].type === 'LOG_VISIT') {
        const updatedQ = [...q];
        updatedQ[idx] = {
          ...q[idx],
          payload: {
            ...q[idx].payload,
            notes:
              updates.notes !== undefined ? updates.notes : q[idx].payload.notes,
            photoDataUrl:
              'photoDataUrl' in updates
                ? updates.photoDataUrl
                : q[idx].payload.photoDataUrl,
            photoFileName:
              'photoFileName' in updates
                ? updates.photoFileName
                : q[idx].payload.photoFileName,
            plotsInspected:
              updates.plotsInspected !== undefined
                ? updates.plotsInspected
                : q[idx].payload.plotsInspected,
            gpsLocation:
              updates.gpsLocation !== undefined
                ? updates.gpsLocation
                : q[idx].payload.gpsLocation,
          },
        };
        saveOfflineQueue(currentUser.id, updatedQ);
      }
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
        gpsLocation?: {lat: number; lng: number};
      }
    ) => {
      if (!currentUser) return;
      const outIso = new Date().toISOString();
      const gpsLocation =
        details?.gpsLocation ||
        (await new Promise<{lat: number; lng: number} | undefined>((resolve) => {
          if (!navigator.geolocation) {
            resolve(undefined);
            return;
          }
          navigator.geolocation.getCurrentPosition(
            (pos) =>
              resolve({
                lat: Number(pos.coords.latitude.toFixed(5)),
                lng: Number(pos.coords.longitude.toFixed(5)),
              }),
            () => resolve(undefined),
            {enableHighAccuracy: true, timeout: 4000}
          );
        }));

      const patchBody = {
        checkOutTime: outIso,
        gpsLocation,
        notes: details?.notes,
        photoDataUrl: details?.photoDataUrl,
        photoFileName: details?.photoFileName,
        plotsInspected: details?.plotsInspected,
      };

      if (navigator.onLine && authToken) {
        try {
          const res = await fetch(`/api/me/visits/${visitId}/punch-out`, {
            method: 'PATCH',
            headers: authHeaders(true),
            body: JSON.stringify(patchBody),
          });
          if (res.status === 401) {
            handleSessionExpired();
            throw new ApiValidationError('Session expired. Please sign in again.');
          }
          const data = await safeParseJson<{
            visit?: FarmerVisit;
            farmer?: Farmer;
            profile?: FieldOfficerProfile;
            error?: string;
          }>(res);
          if (res.ok && data?.visit) {
            updateAndCacheWorkspace((prev) =>
              prev
                ? {
                    ...prev,
                    profile: data.profile || prev.profile,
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
        } catch (err) {
          if (err instanceof ApiValidationError) {
            throw err;
          }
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
                  gpsLocation: gpsLocation || v.gpsLocation,
                }
              : v
          ),
        };
      });
      const nextQ = mergePunchOutIntoQueue(currentUser.id, {
        visitId,
        checkOutTime: outIso,
        gpsLocation,
        notes: details?.notes,
        photoDataUrl: details?.photoDataUrl,
        photoFileName: details?.photoFileName,
        plotsInspected: details?.plotsInspected,
      });
      setPendingOfflineCount(nextQ.length);
      setActiveTab('overview');
    },
    [authToken, authHeaders, currentUser, handleSessionExpired, updateAndCacheWorkspace]
  );

  const handleCreateExpense = useCallback(
    async (payload: {
      date: string;
      category: ExpenseCategory;
      amountInr: number;
      distanceKm?: number;
      ratePerKm?: number;
      billPhotoDataUrl?: string;
      billFileName?: string;
      notes: string;
    }) => {
      if (!currentUser) return;
      if (navigator.onLine && authToken) {
        try {
          const res = await fetch('/api/me/expenses', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(payload),
          });
          if (res.status === 401) {
            handleSessionExpired();
            return;
          }
          const data = await safeParseJson<FieldExpense & {error?: string}>(res);
          if (res.ok && data && data.id) {
            updateAndCacheWorkspace((prev) =>
              prev ? {...prev, expenses: [data, ...prev.expenses]} : prev
            );
            return;
          }
        } catch {
          // Fall through to local capture
        }
      }

      const nowIso = new Date().toISOString();
      const offlineExpense: FieldExpense = {
        id: `exp-offline-${Date.now()}`,
        userId: currentUser.id,
        officerName: currentUser.name,
        date: payload.date,
        category: payload.category,
        amountInr: payload.amountInr,
        distanceKm: payload.distanceKm,
        ratePerKm: payload.ratePerKm,
        billPhotoDataUrl: payload.billPhotoDataUrl,
        billFileName: payload.billFileName,
        notes: payload.notes,
        status: 'Submitted',
        createdAt: nowIso,
      };
      updateAndCacheWorkspace((prev) =>
        prev ? {...prev, expenses: [offlineExpense, ...prev.expenses]} : prev
      );
      const nextQ = enqueueOfflineAction(currentUser.id, {
        id: `act-${Date.now()}`,
        createdAt: nowIso,
        type: 'CREATE_EXPENSE',
        label: `Expense (${payload.category} · ₹${payload.amountInr})`,
        payload,
      });
      setPendingOfflineCount(nextQ.length);
    },
    [authToken, authHeaders, currentUser, handleSessionExpired, updateAndCacheWorkspace]
  );

  const handleDeleteExpense = useCallback(
    async (expenseId: string) => {
      if (navigator.onLine && authToken && !expenseId.startsWith('exp-offline-')) {
        try {
          await fetch(`/api/me/expenses/${expenseId}`, {
            method: 'DELETE',
            headers: authHeaders(false),
          });
        } catch {
          // Proceed with local removal
        }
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
    [authToken, authHeaders, updateAndCacheWorkspace]
  );

  const handleSaveSheetWebhookUrl = useCallback(
    async (appsScriptUrl: string) => {
      const res = await fetch('/api/me/sheet-webhook', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({appsScriptUrl}),
      });
      if (res.status === 401) {
        handleSessionExpired();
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
    [authHeaders, handleSessionExpired, updateAndCacheWorkspace]
  );

  const handleSyncSheetNow = useCallback(
    async (appsScriptUrl: string) => {
      const res = await fetch('/api/me/sheet-webhook/sync-all', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({appsScriptUrl}),
      });
      if (res.status === 401) {
        handleSessionExpired();
        throw new Error('Session expired. Please sign in again.');
      }
      const data = await safeParseJson<{
        sheetWebhookConfig?: SheetWebhookConfig;
        users?: UserAccount[];
        error?: string;
      }>(res);
      if (!res.ok || !data?.sheetWebhookConfig) {
        throw new Error(
          data?.error || 'Failed to push data to "Grape Monitoring" Apps Script.'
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
    [authHeaders, handleSessionExpired, updateAndCacheWorkspace]
  );

  const handleSyncUsersFromSheet = useCallback(async () => {
    const res = await fetch('/api/admin/users/sync-sheet', {
      method: 'POST',
      headers: authHeaders(false),
    });
    if (res.status === 401) {
      handleSessionExpired();
      throw new Error('Session expired. Please sign in again.');
    }
    const data = await safeParseJson<{
      syncedCount?: number;
      users?: UserAccount[];
      sheetWebhookConfig?: SheetWebhookConfig;
      error?: string;
    }>(res);
    if (!res.ok || !data?.users) {
      throw new Error(data?.error || 'Unable to sync Users tab from Google Sheets.');
    }
    updateAndCacheWorkspace((prev) =>
      prev
        ? {
            ...prev,
            users: data.users,
            sheetWebhookConfig: data.sheetWebhookConfig ?? prev.sheetWebhookConfig,
          }
        : prev
    );
    return data.syncedCount || 0;
  }, [authHeaders, handleSessionExpired, updateAndCacheWorkspace]);

  // Admin Team Management Handlers
  const handleCreateUser = useCallback(
    async (payload: {
      name: string;
      mobile: string;
      email?: string;
      role: UserRole;
      zone: string;
    }): Promise<GeneratedCredential> => {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        handleSessionExpired();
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
    [authHeaders, handleSessionExpired, updateAndCacheWorkspace]
  );

  const handleResetPassword = useCallback(
    async (userId: string): Promise<GeneratedCredential> => {
      const res = await fetch(`/api/admin/users/${userId}/reset-password`, {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({}),
      });
      if (res.status === 401) {
        handleSessionExpired();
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
    [authHeaders, handleSessionExpired, updateAndCacheWorkspace]
  );

  const handleToggleUserActive = useCallback(
    async (userId: string, active: boolean) => {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        headers: authHeaders(true),
        body: JSON.stringify({active}),
      });
      if (res.status === 401) {
        handleSessionExpired();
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
    [authHeaders, handleSessionExpired, updateAndCacheWorkspace]
  );

  const handleDeleteUser = useCallback(
    async (userId: string) => {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: 'DELETE',
        headers: authHeaders(false),
      });
      if (res.status === 401) {
        handleSessionExpired();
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
    [authHeaders, handleSessionExpired, updateAndCacheWorkspace]
  );

  const handleClearOperationalData = useCallback(async () => {
    const res = await fetch('/api/admin/clear-data', {
      method: 'POST',
      headers: authHeaders(false),
    });
    if (res.status === 401) {
      handleSessionExpired();
      return;
    }
    const data = await safeParseJson<UserFieldWorkspace & {error?: string}>(res);
    if (!res.ok || !data || !data.profile) {
      throw new Error(data?.error || 'Failed to clear operational data.');
    }
    if (currentUser?.id) {
      saveWorkspaceCache(currentUser.id, data);
    }
    setWorkspace(data);
  }, [authHeaders, currentUser?.id, handleSessionExpired]);

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm font-medium text-slate-600">Loading VitiForce...</div>
      </div>
    );
  }

  if (!authToken || !currentUser) {
    return (
      <AuthScreen
        needsAdminSetup={needsAdminSetup}
        adminEmail={adminEmail}
        sheetUsersError={sheetUsersError}
        onSetupAdmin={handleSetupAdmin}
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
                isAdmin={isAdmin}
                shifts={workspace.shifts}
                farmers={workspace.farmers}
                visits={workspace.visits}
                expenses={workspace.expenses}
                sheetWebhookConfig={workspace.sheetWebhookConfig}
                onStartDay={handleStartDay}
                onEndDay={handleEndDay}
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
              />
            )}

            {activeTab === 'expenses' && (
              <ExpensesView
                profile={workspace.profile}
                shifts={workspace.shifts}
                expenses={workspace.expenses}
                onCreateExpense={handleCreateExpense}
                onDeleteExpense={handleDeleteExpense}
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
                onToggleActive={handleToggleUserActive}
                onDeleteUser={handleDeleteUser}
                onClearOperationalData={handleClearOperationalData}
                onShowCredentials={(credentials, title) =>
                  setCredentialsModal({credentials, title})
                }
              />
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
          </>
        ) : null}
      </main>
    </div>
  );
}
