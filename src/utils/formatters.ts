import type {LatLng} from '../types/fieldForce';

export const INDIA_TZ = 'Asia/Kolkata';

export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatKg(kg: number): string {
  return new Intl.NumberFormat('en-IN').format(Math.round(kg));
}

export function getIstDateString(value?: Date | string | null): string {
  const date = value ? (value instanceof Date ? value : new Date(value)) : new Date();
  if (Number.isNaN(date.getTime())) {
    return getIstDateString(new Date());
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: INDIA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value || '1970';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

export function getIstMonthString(value?: Date | string | null): string {
  return getIstDateString(value).slice(0, 7);
}

export function formatIstTime(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('en-IN', {
    timeZone: INDIA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatIstDateShort(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', {
    timeZone: INDIA_TZ,
    day: '2-digit',
    month: 'short',
  });
}

export function formatIstDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return `${formatIstDateShort(iso)} · ${formatIstTime(iso)}`;
}

export function isValidGps(loc?: LatLng | null): loc is LatLng {
  if (!loc || typeof loc !== 'object') return false;
  if (typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return false;
  if (!Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) return false;
  if (loc.lat < -90 || loc.lat > 90 || loc.lng < -180 || loc.lng > 180) return false;
  if (loc.lat === 0 && loc.lng === 0) return false;
  return true;
}

export function formatGpsText(loc?: LatLng | null, decimals = 5): string {
  if (!isValidGps(loc)) return 'GPS not captured';
  const coords = `${loc.lat.toFixed(decimals)}, ${loc.lng.toFixed(decimals)}`;
  if (typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy) && loc.accuracy > 0) {
    return `${coords} (±${Math.round(loc.accuracy)}m)`;
  }
  return coords;
}

export function captureDeviceGps(
  timeoutMs = 10000
): Promise<{location: LatLng | null; error?: string}> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve({location: null, error: 'GPS not available on this device.'});
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const accuracy =
          typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
            ? Math.round(pos.coords.accuracy)
            : undefined;
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
          resolve({location: null, error: 'GPS returned an invalid location.'});
          return;
        }
        resolve({location: {lat, lng, accuracy}});
      },
      (err) => {
        const msg =
          err.code === 1
            ? 'Location permission denied. Allow GPS access in phone settings.'
            : err.code === 3
            ? 'GPS signal timed out. Try moving outdoors.'
            : 'GPS signal unavailable right now.';
        resolve({location: null, error: msg});
      },
      {enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 15000}
    );
  });
}

export function createClientId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function parseIsoDateUtc(isoDate: string): number | null {
  if (!isoDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    const parsed = new Date(isoDate);
    return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  return Number.isNaN(ms) ? null : ms;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const startMs = parseIsoDateUtc(isoDate);
  if (startMs === null || !Number.isFinite(days)) return '';
  const target = new Date(startMs + Math.round(days) * 86_400_000);
  const y = target.getUTCFullYear();
  const m = String(target.getUTCMonth() + 1).padStart(2, '0');
  const d = String(target.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function daysBetween(startDate: string, endDate: string): number | null {
  const startMs = parseIsoDateUtc(startDate);
  const endMs = parseIsoDateUtc(endDate);
  if (startMs === null || endMs === null) return null;
  return Math.round((endMs - startMs) / 86_400_000);
}

export function formatVisitDuration(
  checkInIso: string,
  checkOutIso: string | null
): string | null {
  if (!checkInIso || !checkOutIso) return null;
  const startMs = new Date(checkInIso).getTime();
  const endMs = new Date(checkOutIso).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return null;
  const totalMins = Math.max(1, Math.round((endMs - startMs) / 60_000));
  if (totalMins < 60) return `${totalMins}m`;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export async function compressImageFileToDataUrl(
  file: File,
  maxDimension = 760,
  quality = 0.72
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        let {width, height} = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(reader.result as string);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}
