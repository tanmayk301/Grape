import {useEffect, useMemo, useState, type ChangeEvent, type FormEvent} from 'react';
import {
  ArrowRight,
  Calendar,
  Camera,
  Gauge,
  LogOut,
  Play,
  Settings,
  Square,
} from 'lucide-react';
import type {
  DayShiftRecord,
  Farmer,
  FarmerVisit,
  FieldExpense,
  FieldOfficerProfile,
  SheetWebhookConfig,
} from '../types/fieldForce';
import {
  compressImageFileToDataUrl,
  formatVisitDuration,
} from '../utils/formatters';
import {getOfficerAvatar} from '../utils/officerAvatars';
import {SheetSetupModal} from './SheetSetupModal';
import type {AppTab} from './TopBar';

interface OverviewViewProps {
  profile: FieldOfficerProfile;
  isAdmin: boolean;
  shifts: DayShiftRecord[];
  farmers: Farmer[];
  visits: FarmerVisit[];
  expenses: FieldExpense[];
  sheetWebhookConfig?: SheetWebhookConfig;
  onStartDay: (payload: {
    startKm: number;
    startPhotoDataUrl?: string;
    gpsLocation?: {lat: number; lng: number};
  }) => Promise<void>;
  onEndDay: (payload: {
    endKm: number;
    endPhotoDataUrl?: string;
    gpsLocation?: {lat: number; lng: number};
  }) => Promise<void>;
  onSaveSheetWebhookUrl: (appsScriptUrl: string) => Promise<void>;
  onSyncSheetNow: (appsScriptUrl: string) => Promise<void>;
  onNavigateTab: (tab: AppTab) => void;
  onLogVisitForFarmer: (farmerId?: string) => void;
  onPunchOutVisit: (visitId: string) => Promise<void>;
}

export function OverviewView({
  profile,
  isAdmin,
  shifts,
  visits,
  sheetWebhookConfig,
  onStartDay,
  onEndDay,
  onSaveSheetWebhookUrl,
  onSyncSheetNow,
  onNavigateTab,
  onPunchOutVisit,
}: OverviewViewProps) {
  const activeShift = useMemo(
    () => shifts.find((s) => s.status === 'Active') || null,
    [shifts]
  );

  const lastCompletedShift = useMemo(
    () => shifts.find((s) => s.status === 'Completed') || null,
    [shifts]
  );

  // Dashboard Visit Scope Toggle: Today Visits vs Month Visits
  const [visitPeriod, setVisitPeriod] = useState<'today' | 'month'>('today');

  const [startKmInput, setStartKmInput] = useState<string>(() =>
    lastCompletedShift?.endKm != null ? String(lastCompletedShift.endKm) : ''
  );
  const [startPhotoDataUrl, setStartPhotoDataUrl] = useState<string | undefined>(
    undefined
  );
  const [endKmInput, setEndKmInput] = useState<string>(() =>
    activeShift ? String(activeShift.startKm + 42) : ''
  );
  const [endPhotoDataUrl, setEndPhotoDataUrl] = useState<string | undefined>(
    undefined
  );
  const [shiftError, setShiftError] = useState<string | null>(null);
  const [submittingShift, setSubmittingShift] = useState(false);
  const [previewModalPhoto, setPreviewModalPhoto] = useState<{
    title: string;
    url: string;
  } | null>(null);
  const [sheetSetupOpen, setSheetSetupOpen] = useState(false);
  const [punchingOutVisitId, setPunchingOutVisitId] = useState<string | null>(null);

  useEffect(() => {
    if (activeShift) {
      setEndKmInput((prev) => {
        const parsed = Number(prev);
        if (!prev || Number.isNaN(parsed) || parsed < activeShift.startKm) {
          return String(activeShift.startKm);
        }
        return prev;
      });
    } else if (lastCompletedShift?.endKm != null) {
      setStartKmInput(String(lastCompletedShift.endKm));
    }
  }, [activeShift, lastCompletedShift]);

  // Reference "today" date string (YYYY-MM-DD) and "month" prefix (YYYY-MM)
  const referenceDateStr = useMemo(() => {
    if (activeShift?.date) return activeShift.date;
    const nowIsoDate = new Date().toISOString().slice(0, 10);
    return nowIsoDate;
  }, [activeShift]);

  const referenceMonthPrefix = useMemo(
    () => referenceDateStr.slice(0, 7),
    [referenceDateStr]
  );

  const todayVisits = useMemo(
    () =>
      visits.filter((v) => v.checkInTime.slice(0, 10) === referenceDateStr),
    [visits, referenceDateStr]
  );

  const monthVisits = useMemo(
    () =>
      visits.filter((v) => v.checkInTime.slice(0, 7) === referenceMonthPrefix),
    [visits, referenceMonthPrefix]
  );

  const periodVisits = visitPeriod === 'today' ? todayVisits : monthVisits;

  const handleStartPhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setStartPhotoDataUrl(compressed);
      setShiftError(null);
    } catch {
      setShiftError('Unable to read odometer photo.');
    }
  };

  const handleEndPhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setEndPhotoDataUrl(compressed);
      setShiftError(null);
    } catch {
      setShiftError('Unable to read odometer photo.');
    }
  };

  const getDeviceGpsSilent = (): Promise<{lat: number; lng: number} | undefined> => {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        resolve(undefined);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            lat: Number(pos.coords.latitude.toFixed(5)),
            lng: Number(pos.coords.longitude.toFixed(5)),
          }),
        () => resolve(undefined),
        {enableHighAccuracy: true, timeout: 4000}
      );
    });
  };

  const handleStartDaySubmit = async (e: FormEvent) => {
    e.preventDefault();
    setShiftError(null);
    const km = Number(startKmInput);
    if (Number.isNaN(km) || km < 0) {
      setShiftError('Enter a valid starting odometer KM.');
      return;
    }
    if (!startPhotoDataUrl) {
      setShiftError('Please attach or capture the Start Day odometer photograph.');
      return;
    }
    setSubmittingShift(true);
    try {
      const gpsLocation = await getDeviceGpsSilent();
      await onStartDay({startKm: km, startPhotoDataUrl, gpsLocation});
      setEndKmInput(String(km));
      setStartPhotoDataUrl(undefined);
    } catch (err) {
      setShiftError(err instanceof Error ? err.message : 'Unable to start day.');
    } finally {
      setSubmittingShift(false);
    }
  };

  const handleEndDaySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    setShiftError(null);
    const km = Number(endKmInput);
    if (Number.isNaN(km) || km < activeShift.startKm) {
      setShiftError(
        `End Day KM must be at least ${activeShift.startKm.toLocaleString('en-IN')} km.`
      );
      return;
    }
    if (!endPhotoDataUrl) {
      setShiftError('Please attach or capture the End Day odometer photograph.');
      return;
    }
    setSubmittingShift(true);
    try {
      const gpsLocation = await getDeviceGpsSilent();
      await onEndDay({endKm: km, endPhotoDataUrl, gpsLocation});
      setStartKmInput(String(Math.round(km)));
      setEndPhotoDataUrl(undefined);
    } catch (err) {
      setShiftError(err instanceof Error ? err.message : 'Unable to end day.');
    } finally {
      setSubmittingShift(false);
    }
  };

  const handlePunchOut = async (visitId: string) => {
    setPunchingOutVisitId(visitId);
    try {
      await onPunchOutVisit(visitId);
    } finally {
      setPunchingOutVisitId(null);
    }
  };

  const avatar = getOfficerAvatar(profile.id);
  const initials = profile.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="space-y-6">
      {/* Field Executive Header with Subtle Gear Icon for Google Sheet Setup (Admin only) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          {avatar ? (
            <img
              src={avatar}
              alt={profile.name}
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-full object-cover border border-slate-200 shrink-0"
            />
          ) : (
            <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-200 flex items-center justify-center font-bold text-sm shrink-0">
              {initials || 'VF'}
            </div>
          )}
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              {profile.name}
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              {profile.role} · {profile.zone} ·{' '}
              <span className="font-mono tabular-nums">{profile.mobile}</span>
            </p>
          </div>
        </div>

        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            Status: <strong className="text-slate-900">{profile.status}</strong>
          </span>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setSheetSetupOpen(true)}
              title='Configure "Grape Monitoring" Google Sheet Auto-Sync & Map Script'
              className="ml-1 p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label='Configure "Grape Monitoring" Google Sheet Auto-Sync'
            >
              <Settings className="w-4 h-4" />
            </button>
          )}
        </div>
      </section>

      {/* Start Day / End Day KM Odometer Card (Active Shift Control Only) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Gauge className="w-4 h-4 text-emerald-800 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Daily Odometer · Start Day / End Day KM &amp; Photo
              </h2>
              <p className="text-xs text-slate-500">
                Start Day odometer reading is required before logging farmer visits.
              </p>
            </div>
          </div>

          <div className="text-xs font-medium">
            {activeShift ? (
              <span className="text-emerald-800 font-mono tabular-nums">
                Active Shift · Started at {activeShift.startKm.toLocaleString('en-IN')} km
              </span>
            ) : (
              <span className="text-amber-800 font-medium">
                Day not started · Start Day to unlock Visit Logging
              </span>
            )}
          </div>
        </div>

        <div className="p-5">
          {activeShift ? (
            <form onSubmit={handleEndDaySubmit} className="space-y-4">
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="text-slate-500">Start Day KM</div>
                  <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {activeShift.startKm.toLocaleString('en-IN')} km
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                    {new Date(activeShift.startTime).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
                {activeShift.startPhotoDataUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewModalPhoto({
                        title: `Start Day Odometer (${activeShift.startKm} km)`,
                        url: activeShift.startPhotoDataUrl!,
                      })
                    }
                    className="shrink-0 group cursor-pointer"
                    title="View Start Odometer Photo"
                  >
                    <img
                      src={activeShift.startPhotoDataUrl}
                      alt="Start odometer"
                      className="w-14 h-11 object-cover rounded border border-slate-300 group-hover:border-emerald-600"
                    />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                <div className="md:col-span-4">
                  <label
                    htmlFor="end-day-km"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    End Day Odometer Reading (km)
                  </label>
                  <input
                    id="end-day-km"
                    type="number"
                    min={activeShift.startKm}
                    required
                    value={endKmInput}
                    onChange={(e) => setEndKmInput(e.target.value)}
                    className="w-full px-3 py-2 min-h-[42px] text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div className="md:col-span-5">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    End Day Odometer Photograph
                  </label>
                  <div className="flex items-center gap-3">
                    <label className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[42px] rounded-lg border border-dashed border-slate-300 hover:border-emerald-600 bg-slate-50 hover:bg-emerald-50/30 text-xs font-medium text-slate-700 cursor-pointer transition-colors">
                      <Camera className="w-4 h-4 text-emerald-800 shrink-0" />
                      <span>
                        {endPhotoDataUrl
                          ? 'Retake / Change End KM Photo'
                          : 'Capture / Upload End KM Photo'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={handleEndPhotoChange}
                        className="hidden"
                      />
                    </label>
                    {endPhotoDataUrl && (
                      <img
                        src={endPhotoDataUrl}
                        alt="End odometer preview"
                        className="w-14 h-10 object-cover rounded-lg border border-emerald-400 shrink-0"
                      />
                    )}
                  </div>
                </div>

                <div className="md:col-span-3">
                  <button
                    type="submit"
                    disabled={submittingShift}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <Square className="w-3.5 h-3.5 shrink-0" />
                    <span>{submittingShift ? 'Ending Shift...' : 'End Day & Save Photo'}</span>
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <form onSubmit={handleStartDaySubmit} className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                <div className="md:col-span-4">
                  <label
                    htmlFor="start-day-km"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Start Day Odometer Reading (km)
                  </label>
                  <input
                    id="start-day-km"
                    type="number"
                    min={0}
                    required
                    value={startKmInput}
                    onChange={(e) => setStartKmInput(e.target.value)}
                    placeholder="e.g. 42180"
                    className="w-full px-3 py-2 min-h-[42px] text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div className="md:col-span-5">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Start Day Odometer Photograph
                  </label>
                  <div className="flex items-center gap-3">
                    <label className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[42px] rounded-lg border border-dashed border-slate-300 hover:border-emerald-600 bg-slate-50 hover:bg-emerald-50/30 text-xs font-medium text-slate-700 cursor-pointer transition-colors">
                      <Camera className="w-4 h-4 text-emerald-800 shrink-0" />
                      <span>
                        {startPhotoDataUrl
                          ? 'Retake / Change Start KM Photo'
                          : 'Capture / Upload Start KM Photo'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={handleStartPhotoChange}
                        className="hidden"
                      />
                    </label>
                    {startPhotoDataUrl && (
                      <img
                        src={startPhotoDataUrl}
                        alt="Start odometer preview"
                        className="w-14 h-10 object-cover rounded-lg border border-emerald-400 shrink-0"
                      />
                    )}
                  </div>
                </div>

                <div className="md:col-span-3">
                  <button
                    type="submit"
                    disabled={submittingShift}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5 shrink-0" />
                    <span>{submittingShift ? 'Starting Shift...' : 'Start Day & Save Photo'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {shiftError && (
            <p className="mt-3 text-xs text-rose-700 font-medium">{shiftError}</p>
          )}
        </div>
      </section>

      {/* Visited Farmers Dashboard with Today / Month Toggle */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Visited Farmers
            </h2>
            <p className="text-xs text-slate-500">
              {visitPeriod === 'today'
                ? `Today (${referenceDateStr})`
                : `This Month (${referenceMonthPrefix})`}
            </p>
          </div>

          <div
            role="group"
            aria-label="Toggle between Today Visits and Month Visits"
            className="inline-flex items-center p-1 rounded-lg bg-slate-200/80 border border-slate-200"
          >
            <button
              type="button"
              onClick={() => setVisitPeriod('today')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                visitPeriod === 'today'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Today ({todayVisits.length})
            </button>
            <button
              type="button"
              onClick={() => setVisitPeriod('month')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                visitPeriod === 'month'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Month ({monthVisits.length})
            </button>
          </div>
        </div>

        {/* Visited Farmers Table */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-800 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900">
                {visitPeriod === 'today'
                  ? `Today's Visited Farmers (${todayVisits.length})`
                  : `This Month's Visited Farmers (${monthVisits.length})`}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('visits')}
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 hover:text-emerald-900 cursor-pointer"
            >
              <span>Full visit history</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {periodVisits.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No visited farmers recorded for{' '}
              {visitPeriod === 'today' ? 'today yet' : 'this month yet'}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-5">Farmer &amp; Village</th>
                    <th className="py-2.5 px-3">Visit Focus</th>
                    <th className="py-2.5 px-3">Plots Audited</th>
                    <th className="py-2.5 px-3">Punch In / Out</th>
                    <th className="py-2.5 px-5 text-right">Status / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {periodVisits.map((v) => {
                    const isOpen = v.status === 'In Progress' || !v.checkOutTime;
                    const duration = formatVisitDuration(v.checkInTime, v.checkOutTime);
                    return (
                      <tr key={v.id} className="hover:bg-slate-50/60">
                        <td className="py-3 px-5">
                          <div className="font-medium text-slate-900">{v.farmerName}</div>
                          <div className="text-[11px] text-slate-500">{v.village}</div>
                        </td>
                        <td className="py-3 px-3 font-medium text-emerald-800">
                          {v.visitType}
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-800">
                          {v.plotsInspected.map((p) => p.plotCode).join(', ')}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          <div>
                            In:{' '}
                            {new Date(v.checkInTime).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {v.checkOutTime
                              ? `Out: ${new Date(v.checkOutTime).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}${duration ? ` · ${duration}` : ''}`
                              : 'Waiting for Punch Out'}
                          </div>
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          {isOpen ? (
                            <button
                              type="button"
                              disabled={punchingOutVisitId === v.id}
                              onClick={() => handlePunchOut(v.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>
                                {punchingOutVisitId === v.id
                                  ? 'Punching Out...'
                                  : 'Punch Out'}
                              </span>
                            </button>
                          ) : (
                            <span className="text-xs font-semibold text-emerald-700">
                              Completed
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Subtle Gear Setup Modal for "Grape Monitoring" Google Sheet Auto-Sync & Map Script (Admin only) */}
      {isAdmin && (
        <SheetSetupModal
          open={sheetSetupOpen}
          config={sheetWebhookConfig}
          onClose={() => setSheetSetupOpen(false)}
          onSaveUrl={onSaveSheetWebhookUrl}
          onSyncNow={onSyncSheetNow}
        />
      )}

      {/* Odometer Photo Preview Modal */}
      {previewModalPhoto && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewModalPhoto(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {previewModalPhoto.title}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewModalPhoto(null)}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-4 bg-slate-950 flex items-center justify-center">
              <img
                src={previewModalPhoto.url}
                alt={previewModalPhoto.title}
                className="max-h-[65vh] w-auto rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
