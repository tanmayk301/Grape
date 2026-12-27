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
          gpsLocation?: LatLng;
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

interface OfflineRecords {
  queue: OfflineAction[];
  needsAttention: NeedsAttentionItem[];
}

/**
 * The only way the offline queue and the Needs Attention list are changed.
 * Reading and writing happen in one IndexedDB transaction, so two changes can
 * never overwrite each other, not even from two open tabs.
 */
async function changeOfflineRecords(
  userId: string,
  change: (current: OfflineRecords) => OfflineRecords
): Promise<OfflineRecords> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_QUEUE, STORE_NEEDS_ATTENTION], 'readwrite');
    const queueStore = tx.objectStore(STORE_QUEUE);
    const attentionStore = tx.objectStore(STORE_NEEDS_ATTENTION);
    let result: OfflineRecords;

    const queueReq = queueStore.get(userId);
    const attentionReq = attentionStore.get(userId);
    // Requests finish in order, so the queue is already loaded here
    attentionReq.onsuccess = () => {
      const current: OfflineRecords = {
        queue: Array.isArray(queueReq.result) ? queueReq.result : [],
        needsAttention: Array.isArray(attentionReq.result) ? attentionReq.result : [],
      };
      result = change(current);
      if (result.queue !== current.queue) queueStore.put(result.queue, userId);
      if (result.needsAttention !== current.needsAttention) {
        attentionStore.put(result.needsAttention, userId);
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = tx.onabort = () =>
      reject(
        tx.error || new Error('Failed saving to offline storage. Storage may be full.')
      );
  });
}

async function changeQueue(
  userId: string,
  change: (queue: OfflineAction[]) => OfflineAction[]
): Promise<OfflineAction[]> {
  const result = await changeOfflineRecords(userId, (current) => ({
    ...current,
    queue: change(current.queue),
  }));
  return result.queue;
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

export function enqueueOfflineAction(
  userId: string,
  action: OfflineAction
): Promise<OfflineAction[]> {
  return changeQueue(userId, (queue) =>
    queue.some((item) => item.id === action.id) ? queue : [...queue, action]
  );
}

// The action being sent right now. It must not be removed from the queue by an edit.
let sendingActionId: string | null = null;

/**
 * Deletes a claim that may still be waiting in the queue. The delete is always
 * queued too, because an earlier attempt to send the claim may have reached the
 * server without its answer reaching the phone.
 */
export function queueOfflineExpenseDeletion(
  userId: string,
  expenseId: string,
  actionId: string,
  createdAt: string
): Promise<OfflineAction[]> {
  return changeQueue(userId, (queue) => {
    const kept = queue.filter(
      (item) =>
        item.id === sendingActionId ||
        !(item.type === 'CREATE_EXPENSE' && item.payload.id === expenseId)
    );
    const alreadyQueued = kept.some(
      (item) => item.type === 'DELETE_EXPENSE' && item.payload.expenseId === expenseId
    );
    if (alreadyQueued) return kept;
    return [
      ...kept,
      {
        id: actionId,
        createdAt,
        type: 'DELETE_EXPENSE',
        label: `Delete Expense (${expenseId})`,
        payload: {expenseId},
      },
    ];
  });
}

type QueuedVisit = Extract<OfflineAction, {type: 'LOG_VISIT'}>;

export async function updateActiveVisitInQueue(
  userId: string,
  visitId: string,
  updates: Partial<
    Pick<
      QueuedVisit['payload'],
      'notes' | 'photoDataUrl' | 'photoFileName' | 'plotsInspected' | 'gpsLocation'
    >
  >
): Promise<void> {
  await changeQueue(userId, (queue) =>
    queue.some((item) => item.type === 'LOG_VISIT' && item.payload.id === visitId)
      ? queue.map((item) =>
          item.type === 'LOG_VISIT' && item.payload.id === visitId
            ? {...item, payload: {...item.payload, ...updates}}
            : item
        )
      : queue
  );
}

/**
 * Adds a punch out. If the punch in is still waiting and not being sent right
 * now, both become one record; otherwise the punch out is queued behind it.
 */
export function mergePunchOutIntoQueue(
  userId: string,
  actionId: string,
  payload: Extract<OfflineAction, {type: 'PUNCH_OUT_VISIT'}>['payload']
): Promise<OfflineAction[]> {
  return changeQueue(userId, (queue) => {
    const waitingPunchIn = queue.find(
      (item): item is QueuedVisit =>
        item.type === 'LOG_VISIT' &&
        item.payload.id === payload.visitId &&
        item.id !== sendingActionId
    );
    if (!waitingPunchIn) {
      return [
        ...queue,
        {
          id: actionId,
          createdAt: payload.checkOutTime,
          type: 'PUNCH_OUT_VISIT',
          label: 'Punch Out Visit',
          payload,
        },
      ];
    }
    const visit = waitingPunchIn.payload;
    const merged: QueuedVisit = {
      ...waitingPunchIn,
      payload: {
        ...visit,
        checkOutTime: payload.checkOutTime,
        status: 'Completed',
        gpsLocation: payload.gpsLocation ?? visit.gpsLocation,
        notes: payload.notes ?? visit.notes,
        photoDataUrl: payload.photoDataUrl ?? visit.photoDataUrl,
        photoFileName: payload.photoFileName ?? visit.photoFileName,
        plotsInspected: payload.plotsInspected?.length
          ? payload.plotsInspected
          : visit.plotsInspected,
      },
    };
    return queue.map((item) => (item.id === merged.id ? merged : item));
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

function sendAction(action: OfflineAction, authToken: string): Promise<Response> {
  const send = (method: string, url: string, body?: unknown) =>
    fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${authToken}`,
        ...(body !== undefined ? {'Content-Type': 'application/json'} : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  switch (action.type) {
    case 'START_DAY':
      return send('POST', '/api/me/shift/start', action.payload);
    case 'END_DAY':
      return send('POST', '/api/me/shift/end', action.payload);
    case 'CREATE_FARMER':
      return send('POST', '/api/me/farmers', action.payload);
    case 'UPDATE_FARMER':
      return send(
        'PATCH',
        `/api/me/farmers/${action.payload.farmerId}`,
        action.payload.body
      );
    case 'LOG_VISIT':
      return send('POST', '/api/me/visits', action.payload);
    case 'PUNCH_OUT_VISIT': {
      const {visitId, ...body} = action.payload;
      return send('PATCH', `/api/me/visits/${visitId}/punch-out`, body);
    }
    case 'CREATE_EXPENSE':
      return send('POST', '/api/me/expenses', action.payload);
    case 'DELETE_EXPENSE':
      return send('DELETE', `/api/me/expenses/${action.payload.expenseId}`);
  }
}

// Errors that may go away by themselves: keep the record and try again later
const TEMPORARY_STATUS_CODES = new Set([408, 425, 429]);

/**
 * Sends queued actions one at a time, oldest first. Each finished action is
 * removed by its own ID, so records added while sending are kept and sent too.
 */
export function replayOfflineQueue(
  userId: string,
  authToken: string
): Promise<ReplayResult> {
  const running = activeSyncLocks.get(userId);
  if (running) return running;

  const runPromise = (async (): Promise<ReplayResult> => {
    let syncedCount = 0;
    let sessionExpired = false;

    for (;;) {
      const [action] = await loadOfflineQueue(userId);
      if (!action) break;

      sendingActionId = action.id;
      try {
        let res: Response;
        try {
          res = await sendAction(action, authToken);
        } catch {
          break; // Network lost
        }
        if (res.status === 401) {
          sessionExpired = true;
          break;
        }
        if (!res.ok && (res.status >= 500 || TEMPORARY_STATUS_CODES.has(res.status))) {
          break;
        }

        // Rejected for good: move it to Needs Attention, never delete it silently
        const failure: NeedsAttentionItem | null = res.ok
          ? null
          : {
              action,
              reason: await parseErrorMessage(res),
              failedAt: new Date().toISOString(),
              statusCode: res.status,
            };
        await changeOfflineRecords(userId, ({queue, needsAttention}) => ({
          queue: queue.filter((item) => item.id !== action.id),
          needsAttention: failure
            ? [failure, ...needsAttention.filter((n) => n.action.id !== action.id)]
            : needsAttention,
        }));
        if (res.ok) syncedCount += 1;
      } finally {
        sendingActionId = null;
      }
    }

    const [remaining, needsAttention] = await Promise.all([
      loadOfflineQueue(userId),
      loadNeedsAttention(userId),
    ]);
    return {syncedCount, remaining, needsAttention, sessionExpired};
  })().finally(() => {
    activeSyncLocks.delete(userId);
  });

  activeSyncLocks.set(userId, runPromise);
  return runPromise;
}

export function retryNeedsAttentionItem(
  userId: string,
  actionId: string,
  updatedAction?: OfflineAction
): Promise<OfflineRecords> {
  return changeOfflineRecords(userId, (current) => {
    const target = current.needsAttention.find((n) => n.action.id === actionId);
    if (!target) return current;
    return {
      queue: [...current.queue, updatedAction || target.action],
      needsAttention: current.needsAttention.filter((n) => n.action.id !== actionId),
    };
  });
}

export async function dismissNeedsAttentionItem(
  userId: string,
  actionId: string
): Promise<NeedsAttentionItem[]> {
  const result = await changeOfflineRecords(userId, (current) => ({
    ...current,
    needsAttention: current.needsAttention.filter((n) => n.action.id !== actionId),
  }));
  return result.needsAttention;
}

function replaceOrAdd<T extends {id: string}>(list: T[], record?: T): T[] {
  if (!record) return list;
  return list.some((item) => item.id === record.id)
    ? list.map((item) => (item.id === record.id ? record : item))
    : [record, ...list];
}

/**
 * Puts unsent work back on top of fresh server data, so records waiting to sync
 * and notes typed during a visit do not disappear from the screen on a refresh.
 */
export function keepUnsentWork(
  fresh: UserFieldWorkspace,
  local: UserFieldWorkspace | null,
  queue: OfflineAction[]
): UserFieldWorkspace {
  if (!local || local.currentUser.id !== fresh.currentUser.id) return fresh;
  const next = {...fresh};

  const openVisit = local.visits.find(
    (v) => v.userId === fresh.currentUser.id && v.status === 'In Progress'
  );
  if (openVisit) {
    next.visits = next.visits.map((v) =>
      v.id === openVisit.id && v.status === 'In Progress'
        ? {
            ...v,
            notes: openVisit.notes,
            photoDataUrl: openVisit.photoDataUrl,
            photoFileName: openVisit.photoFileName,
            plotsInspected: openVisit.plotsInspected,
            gpsLocation: openVisit.gpsLocation,
          }
        : v
    );
  }

  for (const action of queue) {
    switch (action.type) {
      case 'START_DAY':
      case 'END_DAY': {
        const id =
          action.type === 'START_DAY' ? action.payload.id : action.payload.shiftId;
        next.shifts = replaceOrAdd(
          next.shifts,
          local.shifts.find((s) => s.id === id)
        );
        break;
      }
      case 'CREATE_FARMER':
      case 'UPDATE_FARMER': {
        const id =
          action.type === 'CREATE_FARMER' ? action.payload.id : action.payload.farmerId;
        next.farmers = replaceOrAdd(
          next.farmers,
          local.farmers.find((f) => f.id === id)
        );
        break;
      }
      case 'LOG_VISIT':
      case 'PUNCH_OUT_VISIT': {
        const id =
          action.type === 'LOG_VISIT' ? action.payload.id : action.payload.visitId;
        next.visits = replaceOrAdd(
          next.visits,
          local.visits.find((v) => v.id === id)
        );
        break;
      }
      case 'CREATE_EXPENSE':
        next.expenses = replaceOrAdd(
          next.expenses,
          local.expenses.find((e) => e.id === action.payload.id)
        );
        break;
      case 'DELETE_EXPENSE':
        next.expenses = next.expenses.filter((e) => e.id !== action.payload.expenseId);
        break;
    }
  }

  const onShift = next.shifts.some(
    (s) => s.status === 'Active' && s.userId === fresh.currentUser.id
  );
  next.profile = {...next.profile, status: onShift ? 'In Field' : 'Off Duty'};
  return next;
}
