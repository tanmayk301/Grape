import {useState} from 'react';
import {MapPin} from 'lucide-react';
import type {Farmer, LatLng} from '../types/fieldForce';
import {GOOD_ACCURACY_M, useGpsCapture} from '../utils/location';
import {GpsStatus} from './GpsStatus';

interface AddFarmerLocationProps {
  farmer: Farmer;
  onSave: (gpsLocation: LatLng) => Promise<void>;
}

/** Lets staff add a farm's location later, or replace a rough one, while standing there. */
export function AddFarmerLocation({farmer, onSave}: AddFarmerLocationProps) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gps = useGpsCapture(open);

  const current = farmer.gpsLocation;
  if (current && (current.accuracy ?? 0) <= GOOD_ACCURACY_M) return null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 whitespace-nowrap cursor-pointer"
      >
        <MapPin className="w-3.5 h-3.5" />
        <span>{current ? 'Improve Location' : 'Add Location'}</span>
      </button>
    );
  }

  const handleSave = async () => {
    if (!gps.location) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(gps.location);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save the location.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="w-full p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
      <p className="text-xs text-slate-700">
        Save this only while you are at <strong>{farmer.farmerName}</strong>&rsquo;s farm.
      </p>
      <GpsStatus gps={gps} saving={saving} />
      {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={saving || !gps.location}
          onClick={() => void handleSave()}
          className="px-3.5 py-1.5 min-h-[36px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Location'}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => setOpen(false)}
          className="px-3.5 py-1.5 min-h-[36px] text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
