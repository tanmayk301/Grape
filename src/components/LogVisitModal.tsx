import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {Gauge, LogIn, Navigation, Play, UserPlus} from 'lucide-react';
import {
  type Farmer,
  type PlotVisitSnapshot,
  type VisitType,
} from '../types/fieldForce';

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
    gpsLocation: {lat: number; lng: number};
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
  const [farmerId, setFarmerId] = useState(initialFarmerId || farmers[0]?.id || '');
  const [visitType, setVisitType] = useState<VisitType>(
    'Deal Finalization / Negotiation'
  );
  const [gpsLocation, setGpsLocation] = useState<{lat: number; lng: number}>({
    lat: 20.1654,
    lng: 74.0012,
  });
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const selectedFarmer = useMemo(
    () => farmers.find((f) => f.id === farmerId) || farmers[0],
    [farmers, farmerId]
  );

  useEffect(() => {
    if (initialFarmerId) {
      setFarmerId(initialFarmerId);
    } else if (!farmerId && farmers[0]?.id) {
      setFarmerId(farmers[0].id);
    }
  }, [initialFarmerId, farmers, farmerId]);

  useEffect(() => {
    if (!selectedFarmer) return;
    setGpsLocation(selectedFarmer.gpsLocation);
    setGpsNotice(null);
  }, [selectedFarmer]);

  useEffect(() => {
    if (!open) {
      setSubmitError(null);
      setGpsNotice(null);
    }
  }, [open]);

  if (!open) return null;

  const handleCaptureBrowserGps = () => {
    if (!navigator.geolocation) {
      setGpsNotice('Browser GPS unavailable; using vineyard coordinates.');
      return;
    }
    setGpsNotice('Acquiring GPS fix...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLocation({
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
        });
        setGpsNotice(
          `Captured live GPS (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`
        );
      },
      () => {
        setGpsNotice('GPS access declined; retaining vineyard coordinates.');
      },
      {enableHighAccuracy: true, timeout: 6000}
    );
  };

  const handlePunchIn = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (!hasActiveShift) {
      setSubmitError('Please start your day shift before punching in.');
      return;
    }
    if (!selectedFarmer) {
      setSubmitError('Select a farmer or register a new farmer first.');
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
      await onPunchInVisit({
        farmerId: selectedFarmer.id,
        visitType,
        checkInTime: new Date().toISOString(),
        gpsLocation,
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
              Pick the farmer first (or register a new farmer), then tap Punch In.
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
          {/* Step 1: Select Farmer or Register New Farmer */}
          <div className="space-y-2">
            <label
              htmlFor="visit-farmer-select"
              className="block text-xs font-semibold text-slate-700"
            >
              1. Farmer
            </label>
            <select
              id="visit-farmer-select"
              value={selectedFarmer?.id || ''}
              onChange={(e) => setFarmerId(e.target.value)}
              disabled={farmers.length === 0}
              className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:bg-slate-100 disabled:text-slate-500"
            >
              {farmers.length === 0 ? (
                <option value="">No farmers registered yet</option>
              ) : (
                farmers.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.farmerName} · {f.village} ({f.plots.length} plot
                    {f.plots.length === 1 ? '' : 's'})
                  </option>
                ))
              )}
            </select>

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
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5 text-xs">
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
              <div className="pt-2 border-t border-slate-200/80 flex flex-wrap gap-2 text-[11px] text-slate-700">
                {selectedFarmer.plots.map((p) => (
                  <span key={p.id} className="font-mono">
                    {p.plotCode}: {p.varietyName} ({p.exportGrade})
                  </span>
                ))}
              </div>
              <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono tabular-nums text-slate-500">
                  GPS: {gpsLocation.lat.toFixed(4)}, {gpsLocation.lng.toFixed(4)}
                </span>
                <button
                  type="button"
                  onClick={handleCaptureBrowserGps}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Navigation className="w-3 h-3" />
                  <span>Use My GPS</span>
                </button>
              </div>
              {gpsNotice && <p className="text-[11px] text-slate-500">{gpsNotice}</p>}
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
