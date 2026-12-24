import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {Check, Gauge, LogIn, Play, Search, UserPlus, X} from 'lucide-react';
import {
  type Farmer,
  type LatLng,
  type PlotVisitSnapshot,
  type VisitType,
} from '../types/fieldForce';
import {captureDeviceGps} from '../utils/formatters';

interface LogVisitModalProps {
  open: boolean;
  hasActiveShift: boolean;
  initialFarmerId?: string;
  farmers: Farmer[];
  onClose: () => void;
  onGoToStartDay: () => void;
  onOpenRegisterFarmer: () => void;
  onPunchInVisit: (payload: {
    farmerId: string;
    visitType: VisitType;
    checkInTime: string;
    gpsLocation: LatLng | null;
    plotsInspected: PlotVisitSnapshot[];
    notes: string;
  }) => Promise<void>;
}

const VISIT_TYPE_OPTIONS: VisitType[] = [
  'Deal Finalization / Negotiation',
  'Pre-Harvest Brix Audit',
  'Agronomy Advisory',
  'Pruning Verification',
  'Export Lot Procurement',
];

export function LogVisitModal({
  open,
  hasActiveShift,
  initialFarmerId,
  farmers,
  onClose,
  onGoToStartDay,
  onOpenRegisterFarmer,
  onPunchInVisit,
}: LogVisitModalProps) {
  const [farmerId, setFarmerId] = useState(initialFarmerId || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [visitType, setVisitType] = useState<VisitType>(
    'Deal Finalization / Negotiation'
  );
  const [gpsLocation, setGpsLocation] = useState<LatLng | null>(null);
  const gpsPromiseRef = useRef<Promise<LatLng | null> | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const selectedFarmer = useMemo(
    () => farmers.find((f) => f.id === farmerId) || null,
    [farmers, farmerId]
  );

  const filteredFarmers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    if (!q) return farmers;
    return farmers.filter((f) => {
      const nameMatch = f.farmerName.toLowerCase().includes(q);
      const mobileLower = f.mobile.toLowerCase();
      const mobileDigits = f.mobile.replace(/\D/g, '');
      const mobileMatch =
        mobileLower.includes(q) || (qDigits.length > 0 && mobileDigits.includes(qDigits));
      const villageMatch = f.village.toLowerCase().includes(q);
      return nameMatch || mobileMatch || villageMatch;
    });
  }, [farmers, searchQuery]);

  useEffect(() => {
    if (initialFarmerId) {
      setFarmerId(initialFarmerId);
    }
  }, [initialFarmerId]);

  useEffect(() => {
    if (open) {
      let active = true;
      const promise = captureDeviceGps(10000).then((res) => {
        if (active && res.location) {
          setGpsLocation(res.location);
        }
        return res.location;
      });
      gpsPromiseRef.current = promise;
      return () => {
        active = false;
      };
    }
    setSubmitError(null);
    setSearchQuery('');
    setGpsLocation(null);
    gpsPromiseRef.current = null;
    if (!initialFarmerId) {
      setFarmerId('');
    }
  }, [open, initialFarmerId]);

  if (!open) return null;

  const resolveBackgroundGps = async (): Promise<LatLng | null> => {
    if (gpsLocation) return gpsLocation;
    const pending = gpsPromiseRef.current;
    if (pending) {
      const waited = await Promise.race<LatLng | null>([
        pending,
        new Promise<LatLng | null>((resolve) => setTimeout(() => resolve(null), 3500)),
      ]);
      if (waited) return waited;
    }
    const retry = await captureDeviceGps(3500);
    return retry.location;
  };

  const handlePunchIn = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (!hasActiveShift) {
      setSubmitError('Please start your day shift before punching in.');
      return;
    }
    if (!selectedFarmer) {
      setSubmitError('Select a farmer from the list or register a new farmer first.');
      return;
    }
    if (selectedFarmer.plots.length === 0) {
      setSubmitError('This farmer has no plots registered yet.');
      return;
    }

    const snapshots: PlotVisitSnapshot[] = selectedFarmer.plots.map((plot) => ({
      plotId: plot.id,
      plotCode: plot.plotCode,
      plotName: plot.plotName,
      varietyName: plot.varietyName,
      dateOfPruning: plot.dateOfPruning,
      maturityDays: plot.maturityDays,
      dateOfHarvest: plot.dateOfHarvest,
      stage: plot.stage,
      expectedHarvestYieldMt: plot.expectedHarvestYieldMt,
      brixLevel: plot.brixLevel,
      exportGrade: plot.exportGrade,
    }));

    setSubmitting(true);
    try {
      const resolvedGps = await resolveBackgroundGps();
      await onPunchInVisit({
        farmerId: selectedFarmer.id,
        visitType,
        checkInTime: new Date().toISOString(),
        gpsLocation: resolvedGps,
        plotsInspected: snapshots,
        notes: '',
      });
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to punch in visit.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  // Enforce Start Day before allowing any Visit Punch In
  if (!hasActiveShift) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md overflow-hidden shadow-xl">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                <Gauge className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-semibold text-slate-900">
                Start Day Required First
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="p-6 space-y-4">
            <p className="text-sm text-slate-700 leading-relaxed">
              Visit records cannot be started until your daily shift has started.
              Please record your <strong>Start Day Odometer KM &amp; Photograph</strong>{' '}
              on the Home screen first.
            </p>

            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onGoToStartDay}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Go to Start Day Odometer</span>
              </button>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500">
                Need to add a grower first?
              </span>
              <button
                type="button"
                onClick={onOpenRegisterFarmer}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5 text-emerald-700" />
                <span>Register New Farmer</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Select Farmer &amp; Punch In
            </h3>
            <p className="text-xs text-slate-500">
              Search and tap a farmer below (or register a new farmer), then tap Punch In.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-sm text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            Close
          </button>
        </div>

        <form onSubmit={handlePunchIn} className="p-6 overflow-y-auto space-y-5">
          {/* Step 1: Search & Select Farmer */}
          <div className="space-y-2.5">
            <label
              htmlFor="visit-farmer-search"
              className="block text-xs font-semibold text-slate-700"
            >
              1. Farmer
            </label>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="visit-farmer-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by farmer name or phone number..."
                className="w-full pl-9 pr-9 py-2.5 min-h-[42px] text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
              {farmers.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-slate-500">
                  No farmers registered yet.
                </div>
              ) : filteredFarmers.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-slate-500">
                  No farmers match &ldquo;{searchQuery.trim()}&rdquo;.
                </div>
              ) : (
                <ul
                  role="listbox"
                  aria-label="Registered farmers"
                  className="max-h-56 overflow-y-auto divide-y divide-slate-100"
                >
                  {filteredFarmers.map((f) => {
                    const isSelected = selectedFarmer?.id === f.id;
                    return (
                      <li key={f.id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => setFarmerId(f.id)}
                          className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-emerald-50 text-emerald-950'
                              : 'hover:bg-slate-50 text-slate-900'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-semibold truncate">
                              {f.farmerName}
                            </div>
                            <div className="text-xs font-mono tabular-nums text-slate-600 mt-0.5">
                              {f.mobile}
                            </div>
                          </div>
                          {isSelected && (
                            <span className="w-6 h-6 rounded-full bg-emerald-700 text-white flex items-center justify-center shrink-0">
                              <Check className="w-3.5 h-3.5" />
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <button
              type="button"
              onClick={onOpenRegisterFarmer}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[42px] rounded-lg border border-emerald-300 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-900 text-xs font-semibold cursor-pointer transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Register New Farmer</span>
            </button>
          </div>

          {/* Step 2: Farmer Details Preview */}
          {selectedFarmer && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-sm text-slate-900">
                  {selectedFarmer.farmerName}
                </div>
                <span className="font-mono tabular-nums text-slate-600">
                  {selectedFarmer.mobile}
                </span>
              </div>
              <div className="text-slate-600">
                {selectedFarmer.village}, {selectedFarmer.taluka} · Soil:{' '}
                <strong className="text-slate-800">
                  {selectedFarmer.soilType}
                </strong>
              </div>
              {selectedFarmer.plots.length > 0 && (
                <div className="pt-2 border-t border-slate-200/80 flex flex-wrap gap-2 text-[11px] text-slate-700">
                  {selectedFarmer.plots.map((p) => (
                    <span key={p.id} className="font-mono">
                      {p.plotCode}: {p.varietyName} ({p.exportGrade})
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Step 3: Visit Focus */}
          <div>
            <label
              htmlFor="visit-focus-select"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              2. Visit Focus
            </label>
            <select
              id="visit-focus-select"
              value={visitType}
              onChange={(e) => setVisitType(e.target.value as VisitType)}
              className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              {VISIT_TYPE_OPTIONS.map((vt) => (
                <option key={vt} value={vt}>
                  {vt}
                </option>
              ))}
            </select>
          </div>

          {submitError && (
            <p className="text-xs font-medium text-rose-700">{submitError}</p>
          )}

          {/* Step 4: Punch In Action (AFTER Farmer Details) */}
          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedFarmer}
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <LogIn className="w-4 h-4" />
              <span>{submitting ? 'Punching In...' : 'Punch In'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
