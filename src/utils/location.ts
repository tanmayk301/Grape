import {useCallback, useEffect, useRef, useState} from 'react';
import type {LatLng} from '../types/fieldForce';

export interface GpsResult {
  location: LatLng | null;
  error?: string;
}

/** Good enough to find the farm. A rougher fix is kept, but we try to improve it. */
export const GOOD_ACCURACY_M = 100;

const PRECISE_TIMEOUT_MS = 20_000;
const APPROXIMATE_TIMEOUT_MS = 8_000;
const IMPROVE_FOR_MS = 8_000;
const RECENT_FIX_MS = 60_000;
const APPROXIMATE_RECENT_FIX_MS = 5 * 60_000;

const MSG_DENIED =
  'Location permission is off for VitiForce. Allow it in phone Settings > Apps > VitiForce > Permissions > Location.';
const MSG_SWITCHED_OFF = 'Location is switched off on this phone. Turn it on and try again.';
const MSG_TIMEOUT = 'The phone could not find its location in time. Move into the open and try again.';
const MSG_UNAVAILABLE = 'Location is not available right now. Check that Location is on and try again.';

type FailReason = 'denied' | 'off' | 'timeout' | 'unavailable';

const FAIL_MESSAGES: Record<FailReason, string> = {
  denied: MSG_DENIED,
  off: MSG_SWITCHED_OFF,
  timeout: MSG_TIMEOUT,
  unavailable: MSG_UNAVAILABLE,
};

class GpsError extends Error {
  constructor(readonly reason: FailReason) {
    super(FAIL_MESSAGES[reason]);
  }
}

interface FixRequest {
  precise: boolean;
  timeoutMs: number;
  maximumAgeMs: number;
}

type FixSource = (request: FixRequest) => Promise<LatLng>;

interface PositionLike {
  coords: {latitude: number; longitude: number; accuracy?: number | null};
}

/** The parts of Capacitor's Geolocation plugin we use. Only newer Android apps have it. */
interface NativeGeolocation {
  checkPermissions(): Promise<{location: string; coarseLocation: string}>;
  requestPermissions(): Promise<{location: string; coarseLocation: string}>;
  getCurrentPosition(options: {
    enableHighAccuracy: boolean;
    maximumAge: number;
  }): Promise<PositionLike>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function toLatLng(pos: PositionLike): LatLng {
  const lat = Number(pos.coords.latitude.toFixed(6));
  const lng = Number(pos.coords.longitude.toFixed(6));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    throw new GpsError('unavailable');
  }
  const accuracy = pos.coords.accuracy;
  return {
    lat,
    lng,
    accuracy:
      typeof accuracy === 'number' && Number.isFinite(accuracy)
        ? Math.round(accuracy)
        : undefined,
  };
}

function getNativeGeolocation(): NativeGeolocation | null {
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: {Geolocation?: NativeGeolocation};
      };
    }
  ).Capacitor;
  return (cap?.isNativePlatform?.() && cap.Plugins?.Geolocation) || null;
}

const browserFix: FixSource = ({precise, timeoutMs, maximumAgeMs}) =>
  new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new GpsError('unavailable'));
      return;
    }
    // The browser starts this timeout only after the permission question is answered
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        try {
          resolve(toLatLng(pos));
        } catch (err) {
          reject(err);
        }
      },
      (err) =>
        reject(
          new GpsError(err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable')
        ),
      {enableHighAccuracy: precise, timeout: timeoutMs, maximumAge: maximumAgeMs}
    );
  });

function nativeFix(plugin: NativeGeolocation): FixSource {
  return async ({precise, timeoutMs, maximumAgeMs}) => {
    // The plugin has no timeout of its own, so ask for permission before starting the clock
    let granted = false;
    try {
      let status = await plugin.checkPermissions();
      if (status.location !== 'granted' && status.coarseLocation !== 'granted') {
        status = await plugin.requestPermissions();
      }
      granted = status.location === 'granted' || status.coarseLocation === 'granted';
    } catch {
      throw new GpsError('off');
    }
    if (!granted) throw new GpsError('denied');

    return Promise.race([
      plugin
        .getCurrentPosition({enableHighAccuracy: precise, maximumAge: maximumAgeMs})
        .then(toLatLng, () => {
          throw new GpsError('unavailable');
        }),
      wait(timeoutMs).then(() => {
        throw new GpsError('timeout');
      }),
    ]);
  };
}

function isGood(loc: LatLng): boolean {
  return loc.accuracy === undefined || loc.accuracy <= GOOD_ACCURACY_M;
}

async function locateWith(getFix: FixSource): Promise<LatLng> {
  let best: LatLng;
  try {
    best = await getFix({
      precise: true,
      timeoutMs: PRECISE_TIMEOUT_MS,
      maximumAgeMs: RECENT_FIX_MS,
    });
  } catch (err) {
    if (err instanceof GpsError && (err.reason === 'denied' || err.reason === 'off')) throw err;
    // No precise fix: a rough or slightly older one is still better than a blank
    return getFix({
      precise: false,
      timeoutMs: APPROXIMATE_TIMEOUT_MS,
      maximumAgeMs: APPROXIMATE_RECENT_FIX_MS,
    });
  }

  const improveUntil = Date.now() + IMPROVE_FOR_MS;
  while (!isGood(best)) {
    await wait(1000);
    const remaining = improveUntil - Date.now();
    if (remaining <= 0) break;
    try {
      const next = await getFix({precise: true, timeoutMs: remaining, maximumAgeMs: 0});
      if ((next.accuracy ?? 0) < (best.accuracy ?? 0)) best = next;
    } catch {
      break;
    }
  }
  return best;
}

/** Finds the phone's location. Never throws: `error` says why there is none. */
export async function captureDeviceGps(): Promise<GpsResult> {
  const native = getNativeGeolocation();
  try {
    return {location: await locateWith(native ? nativeFix(native) : browserFix)};
  } catch (err) {
    return {location: null, error: err instanceof GpsError ? err.message : MSG_UNAVAILABLE};
  }
}

export interface GpsCapture {
  status: 'idle' | 'locating' | 'captured' | 'failed';
  location: LatLng | null;
  error?: string;
  /** Starts a new attempt. */
  retry: () => void;
  /** The captured location, waiting for a running attempt. Null when it failed. */
  getLocation: () => Promise<LatLng | null>;
}

/** Looks for the location in the background while `active` (for example, while a form is open). */
export function useGpsCapture(active: boolean): GpsCapture {
  const [state, setState] = useState<Pick<GpsCapture, 'status' | 'location' | 'error'>>({
    status: 'idle',
    location: null,
  });
  const attemptRef = useRef<Promise<GpsResult> | null>(null);

  const start = useCallback((): Promise<GpsResult> => {
    const attempt = captureDeviceGps();
    attemptRef.current = attempt;
    setState({status: 'locating', location: null});
    void attempt.then((result) => {
      if (attemptRef.current !== attempt) return; // Closed or retried meanwhile
      setState({
        status: result.location ? 'captured' : 'failed',
        location: result.location,
        error: result.error,
      });
    });
    return attempt;
  }, []);

  useEffect(() => {
    if (!active) return;
    void start();
    return () => {
      attemptRef.current = null;
      setState({status: 'idle', location: null});
    };
  }, [active, start]);

  const retry = useCallback(() => void start(), [start]);
  const getLocation = useCallback(
    async () => (await (attemptRef.current ?? start())).location,
    [start]
  );

  return {...state, retry, getLocation};
}
