import type {
  ExpenseCategory,
  LatLng,
  PlotVisitSnapshot,
  SoilType,
  UserAccount,
  UserFieldWorkspace,
  VineyardPlot,
  VisitType,
} from '../types/fieldForce';

const DB_NAME = 'vitiforce_db_v1';
const DB_VERSION = 1;
const STORE_SESSION = 'session';
const STORE_WORKSPACE = 'workspace';
const STORE_QUEUE = 'queue';
const STORE_NEEDS_ATTENTION = 'needsAttention';
const ACTIVE_SESSION_KEY = 'active_session';

const LEGACY_CACHE_KEYS = [
  'vitiforce_workspace_cache_v2',
  'vitiforce_offline_queue_v2',
];

export interface PersistedSession {
  token: string;
  user: UserAccount;
  savedAt: string;
}

export type OfflineAction =
  | {
      id: string;
      createdAt: string;
      type: 'START_DAY';
      label: string;
      payload: {
        id: string;
        startKm: number;
        startTime: string;
        startPhotoDataUrl?: string;
        gpsLocation?: LatLng | null;
      };
    }
  | {
      id: string;
      createdAt: string;
      type: 'END_DAY';
      label: string;
      payload: {
        shiftId?: string;
        endKm: number;
        endTime: string;
        endPhotoDataUrl?: string;
        gpsLocation?: LatLng | null;
        confirmedHighDistance?: boolean;
      };
    }
  | {
      id: string;
      createdAt: string;
      type: 'CREATE_FARMER';
      label: string;
      payload: {
        id: string;
        farmerName: string;
        mobile: string;
        village: string;
        taluka: string;
        district: string;
        soilType: SoilType;
        gpsLocation: LatLng | null;
        createdAt: string;
        plots: (Omit<VineyardPlot, 'id'> & {id: string})[];
      };
    }
  | {
      id: string;
      createdAt: string;
      type: 'UPDATE_FARMER';
      label: string;
      payload: {
        farmerId: string;
        body: {
          soilType?: SoilType;
          addPlot?: Omit<VineyardPlot, 'id'> & {id?: string};
          updatePlot?: VineyardPlot;
        };
      };
    }
  | {
      id: string;
      createdAt: string;
      type: 'LOG_VISIT';
      label: string;
      payload: {
        id: string;
        farmerId: string;
        visitType: VisitType;
        checkInTime: string;
        checkOutTime?: string | null;
        status?: 'In Progress' | 'Completed';
        gpsLocation: LatLng | null;
        plotsInspected: PlotVisitSnapshot[];
        notes: string;
        photoDataUrl?: string;
        photoFileName?: string;
      };
    }
  | {
      id: string;
      createdAt: string;
      type: 'PUNCH_OUT_VISIT';
      label: string;
      payload: {
        visitId: string;
        checkOutTime: string;
        gpsLocation?: LatLng | null;
        notes?: string;
        photoDataUrl?: string;
        photoFileName?: string;
        plotsInspected?: PlotVisitSnapshot[];
      };
    }
  | {
      id: string;
      createdAt: string;
      type: 'CREATE_EXPENSE';
      label: string;
      payload: {
        id: string;
        date: string;
        category: ExpenseCategory;
        amountInr: number;
        distanceKm?: number;
        billPhotoDataUrl?: string;
        billFileName?: string;
        notes: string;
        createdAt: string;
      };
    }
  | {
      id: string;
      createdAt: string;
      type: 'DELETE_EXPENSE';
      label: string;
      payload: {
        expenseId: string;
      };
    };

export interface NeedsAttentionItem {
  action: OfflineAction;
  reason: string;
  failedAt: string;
  statusCode?: number;
}

export interface ReplayResult {
  syncedCount: number;
  remaining: OfflineAction[];
  needsAttention: NeedsAttentionItem[];
  sessionExpired: boolean;
  skippedConcurrent: boolean;
}

const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

let dbPromise: Promise<IDBDatabase> | null = null;
const activeSyncLocks = new Map<string, Promise<ReplayResult>>();

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Offline storage (IndexedDB) is not available on this device.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SESSION)) {
        db.createObjectStore(STORE_SESSION);
      }
      if (!db.objectStoreNames.contains(STORE_WORKSPACE)) {
        db.createObjectStore(STORE_WORKSPACE);
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE);
      }
      if (!db.objectStoreNames.contains(STORE_NEEDS_ATTENTION)) {
        db.createObjectStore(STORE_NEEDS_ATTENTION);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Unable to open offline storage.'));
    };
  });
  return dbPromise;
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
    req.onerror = () =>
      reject(req.error || new Error(`Failed reading offline store "${storeName}".`));
  });
}

async function idbPut<T>(storeName: string, key: string, value: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(
        tx.error ||
          new Error(`Failed saving to offline storage (${storeName}). Storage may be full.`)
      );
    tx.onabort = () =>
      reject(
        tx.error ||
          new Error(`Offline storage write was aborted (${storeName}). Storage may be full.`)
      );
  });
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error || new Error(`Failed clearing offline store "${storeName}".`));
  });
}

export function clearLegacyDemoCache(): void {
  try {
    LEGACY_CACHE_KEYS.forEach((k) => localStorage.removeItem(k));
    // Also remove legacy v3 localStorage workspace/queue keys so nothing sensitive sits there
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith('vitiforce_workspace_cache_v3_') ||
          k.startsWith('vitiforce_offline_queue_v3_'))
      ) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore restricted localStorage environments
  }
}

export async function savePersistedSession(session: PersistedSession): Promise<void> {
  await idbPut(STORE_SESSION, ACTIVE_SESSION_KEY, session);
}

export async function loadPersistedSession(): Promise<PersistedSession | null> {
  try {
    const session = await idbGet<PersistedSession>(STORE_SESSION, ACTIVE_SESSION_KEY);
    if (!session || !session.token || !session.user?.id) return null;
    const savedMs = new Date(session.savedAt).getTime();
    if (Number.isNaN(savedMs) || Date.now() - savedMs > SESSION_MAX_AGE_MS) {
      await idbDelete(STORE_SESSION, ACTIVE_SESSION_KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export async function clearPersistedSession(): Promise<void> {
  await idbDelete(STORE_SESSION, ACTIVE_SESSION_KEY);
}

export async function saveWorkspaceCache(
  userId: string,
  workspace: UserFieldWorkspace
): Promise<void> {
  await idbPut(STORE_WORKSPACE, userId, workspace);
}

export async function loadWorkspaceCache(
  userId: string
): Promise<UserFieldWorkspace | null> {
  try {
    return await idbGet<UserFieldWorkspace>(STORE_WORKSPACE, userId);
  } catch {
    return null;
  }
}

export async function loadOfflineQueue(userId: string): Promise<OfflineAction[]> {
  try {
    const list = await idbGet<OfflineAction[]>(STORE_QUEUE, userId);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function saveOfflineQueue(
  userId: string,
  queue: OfflineAction[]
): Promise<void> {
  await idbPut(STORE_QUEUE, userId, queue);
}

export async function loadNeedsAttention(
  userId: string
): Promise<NeedsAttentionItem[]> {
  try {
    const list = await idbGet<NeedsAttentionItem[]>(STORE_NEEDS_ATTENTION, userId);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function saveNeedsAttention(
  userId: string,
  items: NeedsAttentionItem[]
): Promise<void> {
  await idbPut(STORE_NEEDS_ATTENTION, userId, items);
}

export async function enqueueOfflineAction(
  userId: string,
  action: OfflineAction
): Promise<OfflineAction[]> {
  const current = await loadOfflineQueue(userId);
  // Deduplicate by exact action ID or exact record ID for creation actions
  if (current.some((item) => item.id === action.id)) {
    return current;
  }
  const next = [...current, action];
  await saveOfflineQueue(userId, next);
  return next;
}

export async function queueOfflineExpenseDeletion(
  userId: string,
  expenseId: string,
  actionId: string,
  createdAt: string
): Promise<OfflineAction[]> {
  const current = await loadOfflineQueue(userId);
  const unsyncedCreateIdx = current.findIndex(
    (item) => item.type === 'CREATE_EXPENSE' && item.payload.id === expenseId
  );
  if (unsyncedCreateIdx !== -1) {
    const next = current.filter((_, idx) => idx !== unsyncedCreateIdx);
    await saveOfflineQueue(userId, next);
    return next;
  }
  const alreadyQueuedDelete = current.some(
    (item) => item.type === 'DELETE_EXPENSE' && item.payload.expenseId === expenseId
  );
  if (alreadyQueuedDelete) {
    return current;
  }
  const next: OfflineAction[] = [
    ...current,
    {
      id: actionId,
      createdAt,
      type: 'DELETE_EXPENSE',
      label: `Delete Expense (${expenseId})`,
      payload: {expenseId},
    },
  ];
  await saveOfflineQueue(userId, next);
  return next;
}

export async function updateActiveVisitInQueue(
  userId: string,
  visitId: string,
  updates: {
    notes?: string;
    photoDataUrl?: string;
    photoFileName?: string;
    plotsInspected?: PlotVisitSnapshot[];
    gpsLocation?: LatLng | null;
  }
): Promise<void> {
  const q = await loadOfflineQueue(userId);
  const idx = q.findIndex(
    (item) => item.type === 'LOG_VISIT' && item.payload.id === visitId
  );
  if (idx !== -1 && q[idx].type === 'LOG_VISIT') {
    const updatedQ = [...q];
    updatedQ[idx] = {
      ...q[idx],
      payload: {
        ...q[idx].payload,
        notes: updates.notes !== undefined ? updates.notes : q[idx].payload.notes,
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
    await saveOfflineQueue(userId, updatedQ);
  }
}

export async function mergePunchOutIntoQueue(
  userId: string,
  actionId: string,
  payload: {
    visitId: string;
    checkOutTime: string;
    gpsLocation?: LatLng | null;
    notes?: string;
    photoDataUrl?: string;
    photoFileName?: string;
    plotsInspected?: PlotVisitSnapshot[];
  }
): Promise<OfflineAction[]> {
  const current = await loadOfflineQueue(userId);
  const existingIdx = current.findIndex(
    (item) => item.type === 'LOG_VISIT' && item.payload.id === payload.visitId
  );
  if (existingIdx !== -1 && current[existingIdx].type === 'LOG_VISIT') {
    const existing = current[existingIdx];
    const updated = [...current];
    updated[existingIdx] = {
      ...existing,
      payload: {
        ...existing.payload,
        checkOutTime: payload.checkOutTime,
        status: 'Completed',
        gpsLocation:
          payload.gpsLocation !== undefined
            ? payload.gpsLocation
            : existing.payload.gpsLocation,
        notes:
          payload.notes !== undefined ? payload.notes : existing.payload.notes,
        photoDataUrl:
          payload.photoDataUrl !== undefined
            ? payload.photoDataUrl
            : existing.payload.photoDataUrl,
        photoFileName:
          payload.photoFileName !== undefined
            ? payload.photoFileName
            : existing.payload.photoFileName,
        plotsInspected:
          payload.plotsInspected && payload.plotsInspected.length > 0
            ? payload.plotsInspected
            : existing.payload.plotsInspected,
      },
    };
    await saveOfflineQueue(userId, updated);
    return updated;
  }
  return enqueueOfflineAction(userId, {
    id: actionId,
    createdAt: payload.checkOutTime,
    type: 'PUNCH_OUT_VISIT',
    label: 'Punch Out Visit',
    payload,
  });
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) {
      return `Server rejected request (${res.status}).`;
    }
    const parsed = JSON.parse(text) as {error?: string};
    return parsed.error || `Server rejected request (${res.status}).`;
  } catch {
    return `Server rejected request (${res.status}).`;
  }
}

/**
 * Replays queued offline actions one at a time under a single-run per-user mutex lock.
 * Prevents duplicate syncs when login/online/interval triggers fire close together.
 */
export function replayOfflineQueue(
  userId: string,
  authToken: string
): Promise<ReplayResult> {
  const existingLock = activeSyncLocks.get(userId);
  if (existingLock) {
    return existingLock;
  }

  const runPromise = (async (): Promise<ReplayResult> => {
    const queue = await loadOfflineQueue(userId);
    const currentAttention = await loadNeedsAttention(userId);
    if (queue.length === 0) {
      return {
        syncedCount: 0,
        remaining: [],
        needsAttention: currentAttention,
        sessionExpired: false,
        skippedConcurrent: false,
      };
    }

    const remaining: OfflineAction[] = [];
    const nextAttention: NeedsAttentionItem[] = [...currentAttention];
    let syncedCount = 0;
    let sessionExpired = false;

    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
    };

    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      try {
        let res: Response;
        switch (item.type) {
          case 'START_DAY':
            res = await fetch('/api/me/shift/start', {
              method: 'POST',
              headers,
              body: JSON.stringify(item.payload),
            });
            break;
          case 'END_DAY':
            res = await fetch('/api/me/shift/end', {
              method: 'POST',
              headers,
              body: JSON.stringify(item.payload),
            });
            break;
          case 'CREATE_FARMER':
            res = await fetch('/api/me/farmers', {
              method: 'POST',
              headers,
              body: JSON.stringify(item.payload),
            });
            break;
          case 'UPDATE_FARMER':
            res = await fetch(`/api/me/farmers/${item.payload.farmerId}`, {
              method: 'PATCH',
              headers,
              body: JSON.stringify(item.payload.body),
            });
            break;
          case 'LOG_VISIT':
            res = await fetch('/api/me/visits', {
              method: 'POST',
              headers,
              body: JSON.stringify(item.payload),
            });
            break;
          case 'PUNCH_OUT_VISIT':
            res = await fetch(
              `/api/me/visits/${item.payload.visitId}/punch-out`,
              {
                method: 'PATCH',
                headers,
                body: JSON.stringify({
                  checkOutTime: item.payload.checkOutTime,
                  gpsLocation: item.payload.gpsLocation,
                  notes: item.payload.notes,
                  photoDataUrl: item.payload.photoDataUrl,
                  photoFileName: item.payload.photoFileName,
                  plotsInspected: item.payload.plotsInspected,
                }),
              }
            );
            break;
          case 'CREATE_EXPENSE':
            res = await fetch('/api/me/expenses', {
              method: 'POST',
              headers,
              body: JSON.stringify(item.payload),
            });
            break;
          case 'DELETE_EXPENSE':
            res = await fetch(`/api/me/expenses/${item.payload.expenseId}`, {
              method: 'DELETE',
              headers: {Authorization: `Bearer ${authToken}`},
            });
            break;
        }

        if (res.status === 401) {
          sessionExpired = true;
          remaining.push(...queue.slice(i));
          break;
        }

        if (res.ok) {
          syncedCount += 1;
          continue;
        }

        // Permanent validation / permission rejection — NEVER delete silently!
        if (
          res.status === 400 ||
          res.status === 403 ||
          res.status === 404 ||
          res.status === 422
        ) {
          const reason = await parseErrorMessage(res);
          const alreadyFlagged = nextAttention.some(
            (n) => n.action.id === item.id
          );
          if (!alreadyFlagged) {
            nextAttention.unshift({
              action: item,
              reason,
              failedAt: new Date().toISOString(),
              statusCode: res.status,
            });
          }
          continue;
        }

        // Transient server error (5xx / 503 Firestore unreachable) — stop & keep in queue
        remaining.push(...queue.slice(i));
        break;
      } catch {
        // Network lost — keep remaining items safely in IndexedDB
        remaining.push(...queue.slice(i));
        break;
      }
    }

    await saveOfflineQueue(userId, remaining);
    await saveNeedsAttention(userId, nextAttention);

    return {
      syncedCount,
      remaining,
      needsAttention: nextAttention,
      sessionExpired,
      skippedConcurrent: false,
    };
  })().finally(() => {
    activeSyncLocks.delete(userId);
  });

  activeSyncLocks.set(userId, runPromise);
  return runPromise;
}

export async function retryNeedsAttentionItem(
  userId: string,
  actionId: string,
  updatedAction?: OfflineAction
): Promise<{queue: OfflineAction[]; needsAttention: NeedsAttentionItem[]}> {
  const attention = await loadNeedsAttention(userId);
  const target = attention.find((n) => n.action.id === actionId);
  if (!target) {
    return {queue: await loadOfflineQueue(userId), needsAttention: attention};
  }
  const nextAttention = attention.filter((n) => n.action.id !== actionId);
  const queue = await loadOfflineQueue(userId);
  const nextQueue = [...queue, updatedAction || target.action];
  await saveNeedsAttention(userId, nextAttention);
  await saveOfflineQueue(userId, nextQueue);
  return {queue: nextQueue, needsAttention: nextAttention};
}

export async function dismissNeedsAttentionItem(
  userId: string,
  actionId: string
): Promise<NeedsAttentionItem[]> {
  const attention = await loadNeedsAttention(userId);
  const nextAttention = attention.filter((n) => n.action.id !== actionId);
  await saveNeedsAttention(userId, nextAttention);
  return nextAttention;
}
