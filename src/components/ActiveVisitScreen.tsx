import {useEffect, useMemo, useState, type ChangeEvent, type FormEvent} from 'react';
import {Camera, Clock, LogOut, MapPin, Navigation, WifiOff, X} from 'lucide-react';
import {
  EXPORT_GRADE_OPTIONS,
  type ExportGrade,
  type Farmer,
  type FarmerVisit,
  type GrowthStage,
  type PlotVisitSnapshot,
} from '../types/fieldForce';
import {
  addDaysToIsoDate,
  compressImageFileToDataUrl,
  daysBetween,
} from '../utils/formatters';

interface ActiveVisitScreenProps {
  visit: FarmerVisit;
  farmer?: Farmer;
  isOffline: boolean;
  onUpdateDraft: (
    visitId: string,
    updates: {
      notes?: string;
      photoDataUrl?: string;
      photoFileName?: string;
      plotsInspected?: PlotVisitSnapshot[];
      gpsLocation?: {lat: number; lng: number};
    }
  ) => void;
  onPunchOut: (
    visitId: string,
    payload: {
      notes: string;
      photoDataUrl?: string;
      photoFileName?: string;
      plotsInspected: PlotVisitSnapshot[];
      gpsLocation?: {lat: number; lng: number};
    }
  ) => Promise<void>;
}

const STAGE_OPTIONS: GrowthStage[] = [
  'Pruning',
  'Flowering & Berry Set',
  'Veraison',
  'Ready for Harvest',
  'Harvested',
];

function formatElapsed(startIso: string, nowMs: number): string {
  const startMs = new Date(startIso).getTime();
  if (Number.isNaN(startMs) || nowMs < startMs) return '00:00';
  const totalSec = Math.floor((nowMs - startMs) / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function ActiveVisitScreen({
  visit,
  farmer,
  isOffline,
  onUpdateDraft,
  onPunchOut,
}: ActiveVisitScreenProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [notes, setNotes] = useState(visit.notes || '');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(
    visit.photoDataUrl
  );
  const [photoFileName, setPhotoFileName] = useState<string | undefined>(
    visit.photoFileName
  );
  const [gpsLocation, setGpsLocation] = useState(visit.gpsLocation);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [plotRows, setPlotRows] = useState<
    Record<string, PlotVisitSnapshot & {included: boolean}>
  >(() => {
    const map: Record<string, PlotVisitSnapshot & {included: boolean}> = {};
    const inspectedIds = new Set(visit.plotsInspected.map((p) => p.plotId));
    for (const snap of visit.plotsInspected) {
      map[snap.plotId] = {...snap, included: true};
    }
    if (farmer) {
      for (const plot of farmer.plots) {
        if (!map[plot.id]) {
          map[plot.id] = {
            included: inspectedIds.has(plot.id),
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
          };
        }
      }
    }
    return map;
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setNotes(visit.notes || '');
    setPhotoDataUrl(visit.photoDataUrl);
    setPhotoFileName(visit.photoFileName);
    setGpsLocation(visit.gpsLocation);
  }, [visit.id]);

  const includedSnapshots = useMemo(
    () =>
      Object.values(plotRows)
        .filter((p) => p.included)
        .map(({included: _ignored, ...rest}) => rest),
    [plotRows]
  );

  const syncPlotRowsDraft = (
    nextMap: Record<string, PlotVisitSnapshot & {included: boolean}>
  ) => {
    setPlotRows(nextMap);
    const snapshots = Object.values(nextMap)
      .filter((p) => p.included)
      .map(({included: _ignored, ...rest}) => rest);
    onUpdateDraft(visit.id, {plotsInspected: snapshots});
  };

  const handleNotesChange = (val: string) => {
    setNotes(val);
    onUpdateDraft(visit.id, {notes: val});
  };

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setPhotoDataUrl(compressed);
      setPhotoFileName(file.name);
      setErrorMsg(null);
      onUpdateDraft(visit.id, {
        photoDataUrl: compressed,
        photoFileName: file.name,
      });
    } catch {
      setErrorMsg('Unable to read visit photograph.');
    }
  };

  const handleRemovePhoto = () => {
    setPhotoDataUrl(undefined);
    setPhotoFileName(undefined);
    onUpdateDraft(visit.id, {
      photoDataUrl: undefined,
      photoFileName: undefined,
    });
  };

  const handleRefreshGps = () => {
    if (!navigator.geolocation) {
      setGpsNotice('GPS unavailable on this device; keeping saved coordinates.');
      return;
    }
    setGpsNotice('Updating GPS...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLoc = {
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
        };
        setGpsLocation(nextLoc);
        onUpdateDraft(visit.id, {gpsLocation: nextLoc});
        setGpsNotice(`GPS updated (${nextLoc.lat.toFixed(4)}, ${nextLoc.lng.toFixed(4)})`);
      },
      () => {
        setGpsNotice('GPS access declined; keeping saved coordinates.');
      },
      {enableHighAccuracy: true, timeout: 6000}
    );
  };

  const handlePunchOutSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (includedSnapshots.length === 0) {
      setErrorMsg('Please keep at least one inspected plot selected before closing.');
      return;
    }
    setSubmitting(true);
    try {
      await onPunchOut(visit.id, {
        notes,
        photoDataUrl,
        photoFileName,
        plotsInspected: includedSnapshots,
        gpsLocation,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to close visit. Please try again.'
      );
      setSubmitting(false);
    }
  };

  const punchInFormatted = new Date(visit.checkInTime).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Focused Active Visit Top Header */}
      <header className="sticky top-0 z-30 bg-emerald-800 text-white border-b border-emerald-900 shadow-xs">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-300 animate-pulse shrink-0" />
              <span className="text-xs font-semibold uppercase tracking-wide text-emerald-100">
                Active Visit in Progress
              </span>
            </div>
            <h1 className="text-base font-bold truncate">{visit.farmerName}</h1>
          </div>

          <div className="text-right shrink-0">
            <div className="inline-flex items-center gap-1.5 font-mono tabular-nums text-lg font-bold leading-none">
              <Clock className="w-4 h-4 text-emerald-200" />
              <span>{formatElapsed(visit.checkInTime, nowMs)}</span>
            </div>
            <div className="text-[11px] font-mono text-emerald-200 mt-0.5">
              Punched in {punchInFormatted}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-5 pb-12">
        <form onSubmit={handlePunchOutSubmit} className="space-y-5">
          {isOffline && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 flex items-center gap-2.5 text-xs font-medium text-amber-900">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>
                Offline mode — your visit, remarks, and Punch Out are saved safely on
                your phone and will sync automatically when network returns.
              </span>
            </div>
          )}

          {/* Farmer Summary Card */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {visit.farmerName}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  <span className="font-mono">{visit.farmerMobile}</span> ·{' '}
                  {visit.village}
                  {farmer?.taluka ? `, ${farmer.taluka}` : ''}
                  {farmer?.soilType ? ` · Soil: ${farmer.soilType}` : ''}
                </p>
              </div>
              <span className="text-xs font-semibold text-emerald-800">
                {visit.visitType}
              </span>
            </div>

            <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="inline-flex items-center gap-1.5 text-slate-500 font-mono tabular-nums">
                <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                <span>
                  {gpsLocation.lat.toFixed(4)}, {gpsLocation.lng.toFixed(4)}
                </span>
              </div>
              <button
                type="button"
                onClick={handleRefreshGps}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-medium cursor-pointer"
              >
                <Navigation className="w-3 h-3" />
                <span>Update GPS</span>
              </button>
            </div>
            {gpsNotice && <p className="text-[11px] text-slate-500">{gpsNotice}</p>}
          </section>

          {/* Inspected Plots */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Plots Inspected ({includedSnapshots.length})
              </h3>
              <span className="text-xs text-slate-500">Auto-saved on phone</span>
            </div>

            <div className="space-y-3">
              {Object.values(plotRows).map((snap) => (
                <div
                  key={snap.plotId}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    snap.included
                      ? 'border-emerald-300 bg-emerald-50/30'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={snap.included}
                      onChange={(e) =>
                        syncPlotRowsDraft({
                          ...plotRows,
                          [snap.plotId]: {...snap, included: e.target.checked},
                        })
                      }
                      className="w-4 h-4 rounded accent-emerald-700"
                    />
                    <span className="text-sm font-mono font-semibold text-slate-900">
                      {snap.plotCode}
                    </span>
                    <span className="text-xs text-slate-700 font-medium">
                      {snap.plotName}
                    </span>
                    <span className="text-xs text-slate-500">
                      · {snap.varietyName} ({snap.exportGrade})
                    </span>
                  </label>

                  {snap.included && (
                    <div className="mt-3 pt-3 border-t border-slate-200/80 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="min-w-0">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Date of Pruning
                          </label>
                          <input
                            type="date"
                            value={snap.dateOfPruning}
                            onChange={(e) => {
                              const val = e.target.value;
                              const nextHarvest =
                                val && snap.maturityDays && snap.maturityDays > 0
                                  ? addDaysToIsoDate(val, snap.maturityDays)
                                  : snap.dateOfHarvest;
                              syncPlotRowsDraft({
                                ...plotRows,
                                [snap.plotId]: {
                                  ...snap,
                                  dateOfPruning: val,
                                  dateOfHarvest: nextHarvest,
                                },
                              });
                            }}
                            className="block w-full min-w-0 max-w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                          />
                        </div>

                        <div className="min-w-0">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Maturity Days
                          </label>
                          <input
                            type="number"
                            inputMode="numeric"
                            step="1"
                            min="1"
                            value={
                              snap.maturityDays && snap.maturityDays > 0
                                ? snap.maturityDays
                                : ''
                            }
                            placeholder="e.g. 90"
                            onChange={(e) => {
                              const raw = e.target.value;
                              const days =
                                raw === ''
                                  ? undefined
                                  : Math.max(1, Math.round(Number(raw)));
                              const nextHarvest =
                                days && snap.dateOfPruning
                                  ? addDaysToIsoDate(snap.dateOfPruning, days)
                                  : snap.dateOfHarvest;
                              syncPlotRowsDraft({
                                ...plotRows,
                                [snap.plotId]: {
                                  ...snap,
                                  maturityDays: days,
                                  dateOfHarvest: nextHarvest,
                                },
                              });
                            }}
                            className="block w-full min-w-0 max-w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                          />
                        </div>

                        <div className="min-w-0">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Date of Harvest
                          </label>
                          <input
                            type="date"
                            value={snap.dateOfHarvest}
                            onChange={(e) => {
                              const val = e.target.value;
                              const diff =
                                snap.dateOfPruning && val
                                  ? daysBetween(snap.dateOfPruning, val)
                                  : null;
                              syncPlotRowsDraft({
                                ...plotRows,
                                [snap.plotId]: {
                                  ...snap,
                                  dateOfHarvest: val,
                                  maturityDays:
                                    diff !== null && diff > 0
                                      ? diff
                                      : snap.maturityDays,
                                },
                              });
                            }}
                            className="block w-full min-w-0 max-w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div className="min-w-0">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Crop Stage
                          </label>
                          <select
                            value={snap.stage}
                            onChange={(e) =>
                              syncPlotRowsDraft({
                                ...plotRows,
                                [snap.plotId]: {
                                  ...snap,
                                  stage: e.target.value as GrowthStage | '',
                                },
                              })
                            }
                            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md"
                          >
                            <option value="">Select stage</option>
                            {STAGE_OPTIONS.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="min-w-0">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Exp. Yield (MT)
                          </label>
                          <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="0.5"
                            value={
                              snap.expectedHarvestYieldMt === 0
                                ? ''
                                : snap.expectedHarvestYieldMt
                            }
                            placeholder="0"
                            onChange={(e) => {
                              const raw = e.target.value;
                              syncPlotRowsDraft({
                                ...plotRows,
                                [snap.plotId]: {
                                  ...snap,
                                  expectedHarvestYieldMt:
                                    raw === '' ? 0 : Number(raw),
                                },
                              });
                            }}
                            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                          />
                        </div>

                        <div className="min-w-0">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Brix (°)
                          </label>
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.1"
                            value={snap.brixLevel === 0 ? '' : snap.brixLevel}
                            placeholder="0.0"
                            onChange={(e) => {
                              const raw = e.target.value;
                              syncPlotRowsDraft({
                                ...plotRows,
                                [snap.plotId]: {
                                  ...snap,
                                  brixLevel: raw === '' ? 0 : Number(raw),
                                },
                              });
                            }}
                            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                          />
                        </div>

                        <div className="min-w-0">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Export Grade
                          </label>
                          <select
                            value={snap.exportGrade}
                            onChange={(e) =>
                              syncPlotRowsDraft({
                                ...plotRows,
                                [snap.plotId]: {
                                  ...snap,
                                  exportGrade: e.target.value as ExportGrade,
                                },
                              })
                            }
                            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md"
                          >
                            {EXPORT_GRADE_OPTIONS.map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Remarks / Visit Notes (for Punch Out) */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
            <label
              htmlFor="active-visit-remarks"
              className="block text-sm font-semibold text-slate-900"
            >
              Punch Out Remarks &amp; Visit Notes
            </label>
            <textarea
              id="active-visit-remarks"
              rows={3}
              value={notes}
              onChange={(e) => handleNotesChange(e.target.value)}
              placeholder="Write discussion summary, deal terms, berry quality, residue status, next follow-up date..."
              className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <p className="text-[11px] text-slate-500">
              Complete this visit by tapping Punch Out below. This screen stays open
              until you close the visit so your activity is never lost.
            </p>
          </section>

          {/* Visit Photograph (below remarks) */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            <label className="block text-sm font-semibold text-slate-900">
              Visit Photograph
            </label>
            <div className="flex items-center gap-3">
              <label className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[46px] rounded-lg border border-dashed border-slate-300 hover:border-emerald-600 bg-slate-50 hover:bg-emerald-50/30 text-xs font-semibold text-slate-700 cursor-pointer transition-colors">
                <Camera className="w-4 h-4 text-emerald-800 shrink-0" />
                <span className="truncate">
                  {photoDataUrl
                    ? photoFileName || 'Change Visit Photograph'
                    : 'Capture / Upload Visit Photograph'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoChange}
                  className="hidden"
                />
              </label>
              {photoDataUrl && (
                <div className="relative shrink-0">
                  <img
                    src={photoDataUrl}
                    alt="Visit preview"
                    className="w-16 h-12 object-cover rounded-lg border border-emerald-400"
                  />
                  <button
                    type="button"
                    onClick={handleRemovePhoto}
                    aria-label="Remove visit photograph"
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Snap a photo of the vineyard plot, berries, or grower meeting during
              punch out (saved offline too).
            </p>
          </section>

          {errorMsg && (
            <p className="text-xs font-medium text-rose-700">{errorMsg}</p>
          )}

          {/* Primary Punch Out & Close Action */}
          <button
            type="submit"
            disabled={submitting || includedSnapshots.length === 0}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 min-h-[50px] rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] text-white text-sm font-semibold cursor-pointer disabled:opacity-50 shadow-sm"
          >
            <LogOut className="w-4 h-4" />
            <span>
              {submitting ? 'Closing Visit...' : 'Punch Out & Close Visit'}
            </span>
          </button>
        </form>
      </main>
    </div>
  );
}
