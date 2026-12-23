import type {
  ExpenseCategory,
  PlotVisitSnapshot,
  SoilType,
  UserFieldWorkspace,
  VineyardPlot,
  VisitType,
} from '../types/fieldForce';

const LEGACY_CACHE_KEYS = [
  'vitiforce_workspace_cache_v2',
  'vitiforce_offline_queue_v2',
];

function workspaceCacheKey(userId: string): string {
  return `vitiforce_workspace_cache_v3_${userId}`;
}

function offlineQueueKey(userId: string): string {
  return `vitiforce_offline_queue_v3_${userId}`;
}

export function clearLegacyDemoCache(): void {
  try {
    LEGACY_CACHE_KEYS.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage errors
  }
}

export type OfflineAction =
  | {
      id: string;
      createdAt: string;
      type: 'START_DAY';
      label: string;
      payload: {
        startKm: number;
        startPhotoDataUrl?: string;
        gpsLocation?: {lat: number; lng: number};
      };
    }
  | {
      id: string;
      createdAt: string;
      type: 'END_DAY';
      label: string;
      payload: {
        endKm: number;
        endPhotoDataUrl?: string;
        gpsLocation?: {lat: number; lng: number};
      };
    }
  | {
      id: string;
      createdAt: string;
      type: 'CREATE_FARMER';
      label: string;
      payload: {
        id?: string;
        farmerName: string;
        mobile: string;
        village: string;
        taluka: string;
        district: string;
        soilType: SoilType;
        gpsLocation: {lat: number; lng: number};
        plots: (Omit<VineyardPlot, 'id'> & {id?: string})[];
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
          addPlot?: Omit<VineyardPlot, 'id'>;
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
        id?: string;
        farmerId: string;
        visitType: VisitType;
        checkInTime?: string;
        checkOutTime?: string | null;
        status?: 'In Progress' | 'Completed';
        gpsLocation: {lat: number; lng: number};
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
        checkOutTime?: string;
        gpsLocation?: {lat: number; lng: number};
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
        date: string;
        category: ExpenseCategory;
        amountInr: number;
        distanceKm?: number;
        ratePerKm?: number;
        billPhotoDataUrl?: string;
        billFileName?: string;
        notes: string;
      };
    };

export function saveWorkspaceCache(
  userId: string,
  workspace: UserFieldWorkspace
): void {
  try {
    localStorage.setItem(workspaceCacheKey(userId), JSON.stringify(workspace));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadWorkspaceCache(userId: string): UserFieldWorkspace | null {
  try {
    const raw = localStorage.getItem(workspaceCacheKey(userId));
    if (!raw) return null;
    return JSON.parse(raw) as UserFieldWorkspace;
  } catch {
    return null;
  }
}

export function clearWorkspaceCache(userId?: string): void {
  try {
    clearLegacyDemoCache();
    if (userId) {
      localStorage.removeItem(workspaceCacheKey(userId));
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadOfflineQueue(userId: string): OfflineAction[] {
  try {
    const raw = localStorage.getItem(offlineQueueKey(userId));
    if (!raw) return [];
    return JSON.parse(raw) as OfflineAction[];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(userId: string, queue: OfflineAction[]): void {
  try {
    localStorage.setItem(offlineQueueKey(userId), JSON.stringify(queue));
  } catch {
    // Ignore storage quota errors
  }
}

export function enqueueOfflineAction(
  userId: string,
  action: OfflineAction
): OfflineAction[] {
  const current = loadOfflineQueue(userId);
  const next = [...current, action];
  saveOfflineQueue(userId, next);
  return next;
}

export function getOfflineQueueCount(userId: string): number {
  return loadOfflineQueue(userId).length;
}

export function mergePunchOutIntoQueue(
  userId: string,
  payload: {
    visitId: string;
    checkOutTime: string;
    gpsLocation?: {lat: number; lng: number};
    notes?: string;
    photoDataUrl?: string;
    photoFileName?: string;
    plotsInspected?: PlotVisitSnapshot[];
  }
): OfflineAction[] {
  const current = loadOfflineQueue(userId);
  const existingIdx = current.findIndex(
    (item) => item.type === 'LOG_VISIT' && item.payload.id === payload.visitId
  );
  if (existingIdx !== -1) {
    const existing = current[existingIdx];
    if (existing.type === 'LOG_VISIT') {
      const updated = [...current];
      updated[existingIdx] = {
        ...existing,
        payload: {
          ...existing.payload,
          checkOutTime: payload.checkOutTime,
          status: 'Completed',
          gpsLocation: payload.gpsLocation || existing.payload.gpsLocation,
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
      saveOfflineQueue(userId, updated);
      return updated;
    }
  }
  return enqueueOfflineAction(userId, {
    id: `act-${Date.now()}`,
    createdAt: payload.checkOutTime,
    type: 'PUNCH_OUT_VISIT',
    label: 'Punch Out Visit',
    payload,
  });
}

export async function replayOfflineQueue(
  userId: string,
  queue: OfflineAction[],
  authToken: string
): Promise<{syncedCount: number; remaining: OfflineAction[]}> {
  const remaining: OfflineAction[] = [];
  let syncedCount = 0;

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
          res = await fetch(`/api/me/visits/${item.payload.visitId}/punch-out`, {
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
          });
          break;
        case 'CREATE_EXPENSE':
          res = await fetch('/api/me/expenses', {
            method: 'POST',
            headers,
            body: JSON.stringify(item.payload),
          });
          break;
      }
      if (res.status === 401 || res.status === 403) {
        remaining.push(...queue.slice(i));
        break;
      }
      if (res.ok || res.status === 400) {
        syncedCount += 1;
      } else {
        remaining.push(...queue.slice(i));
        break;
      }
    } catch {
      remaining.push(...queue.slice(i));
      break;
    }
  }

  saveOfflineQueue(userId, remaining);
  return {syncedCount, remaining};
}
