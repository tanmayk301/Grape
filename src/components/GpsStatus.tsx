import {AlertTriangle, Loader2, MapPin} from 'lucide-react';
import {formatGpsText} from '../utils/formatters';
import type {GpsCapture} from '../utils/location';

interface GpsStatusProps {
  gps: GpsCapture;
  /** Set after the user tried to save without a location. */
  onSaveWithout?: () => void;
  saving?: boolean;
}

/** Shows whether the location was captured and, if not, why and what to do. */
export function GpsStatus({gps, onSaveWithout, saving}: GpsStatusProps) {
  if (gps.status === 'idle') return null;

  if (gps.status === 'locating') {
    return (
      <p role="status" className="flex items-center gap-1.5 text-xs text-slate-600">
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        <span>Finding location. This can take up to 30 seconds.</span>
      </p>
    );
  }

  if (gps.status === 'captured') {
    return (
      <p role="status" className="flex items-center gap-1.5 text-xs font-medium text-emerald-800">
        <MapPin className="w-3.5 h-3.5 shrink-0" />
        <span>Location captured: {formatGpsText(gps.location)}</span>
      </p>
    );
  }

  return (
    <div
      role="alert"
      className="p-3.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-2.5"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        <div>
          <strong>Location not captured.</strong> {gps.error}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={gps.retry}
          className="px-3.5 py-1.5 min-h-[36px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          Try Again
        </button>
        {onSaveWithout && (
          <button
            type="button"
            disabled={saving}
            onClick={onSaveWithout}
            className="px-3.5 py-1.5 min-h-[36px] rounded-lg border border-amber-300 bg-white text-amber-900 text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            Save Without Location
          </button>
        )}
      </div>
    </div>
  );
}
