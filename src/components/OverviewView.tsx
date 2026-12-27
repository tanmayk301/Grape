import {useMemo, useState, type ChangeEvent, type FormEvent} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Camera,
  Edit3,
  Gauge,
  LogOut,
  Play,
  Settings,
  Square,
  Users,
} from 'lucide-react';
import type {
  ActiveStaffShiftSummary,
  DayShiftRecord,
  Farmer,
  FarmerVisit,
  FieldExpense,
  FieldOfficerProfile,
  LatLng,
  SheetWebhookConfig,
} from '../types/fieldForce';
import {
  compressImageFileToDataUrl,
  formatIstDateTime,
  formatIstTime,
  formatVisitDuration,
  getIstDateString,
  getIstMonthString,
} from '../utils/formatters';
import {getOfficerAvatar} from '../utils/officerAvatars';
import {SheetSetupModal} from './SheetSetupModal';
import {useGpsCapture} from '../utils/location';
import {GpsStatus} from './GpsStatus';
import type {AppTab} from './TopBar';

interface OverviewViewProps {
  profile: FieldOfficerProfile;
  currentUserId: string;
  isAdmin: boolean;
  shifts: DayShiftRecord[];
  otherActiveShifts?: ActiveStaffShiftSummary[];
  farmers: Farmer[];
  visits: FarmerVisit[];
  expenses: FieldExpense[];
  sheetWebhookConfig?: SheetWebhookConfig;
  onStartDay: (payload: {
    startKm: number;
    startPhotoDataUrl?: string;
    gpsLocation?: LatLng | null;
  }) => Promise<void>;
  onEndDay: (payload: {
    shiftId?: string;
    endKm: number;
    endPhotoDataUrl?: string;
    gpsLocation?: LatLng | null;
    confirmedHighDistance?: boolean;
  }) => Promise<void>;
  onAdjustOdometer?: (
    shiftId: string,
    payload: {startKm?: number; endKm?: number | null; reason: string}
  ) => Promise<void>;
  onLoadPhoto?: (photoId: string) => Promise<string | null>;
  onSaveSheetWebhookUrl: (appsScriptUrl: string) => Promise<void>;
  onSyncSheetNow: (appsScriptUrl: string, full?: boolean) => Promise<void>;
  onNavigateTab: (tab: AppTab) => void;
  onLogVisitForFarmer: (farmerId?: string) => void;
  onPunchOutVisit: (visitId: string) => Promise<void>;
}

const HIGH_DISTANCE_THRESHOLD_KM = 300;

export function OverviewView({
  profile,
  currentUserId,
  isAdmin,
  shifts,
  otherActiveShifts = [],
  visits,
  sheetWebhookConfig,
  onStartDay,
  onEndDay,
  onAdjustOdometer,
  onLoadPhoto,
  onSaveSheetWebhookUrl,
  onSyncSheetNow,
  onNavigateTab,
  onPunchOutVisit,
}: OverviewViewProps) {
  // Strictly show ONLY the logged-in user's own shift in the Home odometer card (E1)
  const myShifts = useMemo(
    () =>
      shifts.filter((s) => !s.userId || s.userId === currentUserId),
    [shifts, currentUserId]
  );

  const activeShift = useMemo(
    () => myShifts.find((s) => s.status === 'Active') || null,
    [myShifts]
  );

  // Dashboard Visit Scope Toggle: Today Visits vs Month Visits (IST timezone)
  const [visitPeriod, setVisitPeriod] = useState<'today' | 'month'>('today');

  // Never pre-fill Start Day or End Day reading (E2)
  const [startKmInput, setStartKmInput] = useState<string>('');
  const [startPhotoDataUrl, setStartPhotoDataUrl] = useState<string | undefined>(
    undefined
  );
  const [endKmInput, setEndKmInput] = useState<string>('');
  const [endPhotoDataUrl, setEndPhotoDataUrl] = useState<string | undefined>(
    undefined
  );
  const [highDistanceConfirmKm, setHighDistanceConfirmKm] = useState<number | null>(
    null
  );
  const [shiftError, setShiftError] = useState<string | null>(null);
  const [submittingShift, setSubmittingShift] = useState(false);
  // Look for the location as soon as the odometer photo is attached
  const gps = useGpsCapture(Boolean(activeShift ? endPhotoDataUrl : startPhotoDataUrl));
  const [locationMissing, setLocationMissing] = useState(false);

  const [previewModalPhoto, setPreviewModalPhoto] = useState<{
    title: string;
    url: string;
  } | null>(null);
  const [loadingPhotoId, setLoadingPhotoId] = useState<string | null>(null);

  const [sheetSetupOpen, setSheetSetupOpen] = useState(false);
  const [punchingOutVisitId, setPunchingOutVisitId] = useState<string | null>(null);

  // Admin odometer edit modal state (E2)
  const [editingShift, setEditingShift] = useState<DayShiftRecord | null>(null);
  const [editStartKm, setEditStartKm] = useState('');
  const [editEndKm, setEditEndKm] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const referenceDateStr = useMemo(() => getIstDateString(), []);
  const referenceMonthPrefix = useMemo(() => getIstMonthString(), []);

  const todayVisits = useMemo(
    () =>
      visits.filter(
        (v) => getIstDateString(v.checkInTime) === referenceDateStr
      ),
    [visits, referenceDateStr]
  );

  const monthVisits = useMemo(
    () =>
      visits.filter(
        (v) => getIstMonthString(v.checkInTime) === referenceMonthPrefix
      ),
    [visits, referenceMonthPrefix]
  );

  const periodVisits = visitPeriod === 'today' ? todayVisits : monthVisits;

  const flaggedShifts = useMemo(
    () => shifts.filter((s) => s.needsReadingCheck || (s.adjustments?.length || 0) > 0),
    [shifts]
  );

  const openPhoto = async (
    title: string,
    inlineUrl?: string,
    photoId?: string
  ) => {
    if (inlineUrl) {
      setPreviewModalPhoto({title, url: inlineUrl});
      return;
    }
    if (photoId && onLoadPhoto) {
      setLoadingPhotoId(photoId);
      try {
        const url = await onLoadPhoto(photoId);
        if (url) {
          setPreviewModalPhoto({title, url});
        } else {
          setShiftError('Photo is unavailable offline or could not be loaded.');
        }
      } finally {
        setLoadingPhotoId(null);
      }
    }
  };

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

  const handleStartDaySubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitStartDay(false);
  };

  const submitStartDay = async (withoutLocation: boolean) => {
    setShiftError(null);
    if (!startKmInput.trim()) {
      setShiftError('Enter your starting odometer KM reading.');
      return;
    }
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
      const gpsLocation = withoutLocation ? null : await gps.getLocation();
      if (!gpsLocation && !withoutLocation) {
        setLocationMissing(true);
        return;
      }
      await onStartDay({
        startKm: km,
        startPhotoDataUrl,
        gpsLocation,
      });
      setLocationMissing(false);
      setStartKmInput('');
      setEndKmInput('');
      setStartPhotoDataUrl(undefined);
    } catch (err) {
      setShiftError(err instanceof Error ? err.message : 'Unable to start day.');
    } finally {
      setSubmittingShift(false);
    }
  };

  const submitEndDay = async (
    km: number,
    confirmedHighDistance: boolean,
    withoutLocation: boolean
  ) => {
    if (!activeShift) return;
    setSubmittingShift(true);
    setShiftError(null);
    try {
      const gpsLocation = withoutLocation ? null : await gps.getLocation();
      if (!gpsLocation && !withoutLocation) {
        setLocationMissing(true);
        return;
      }
      await onEndDay({
        shiftId: activeShift.id,
        endKm: km,
        endPhotoDataUrl,
        gpsLocation,
        confirmedHighDistance,
      });
      setLocationMissing(false);
      setEndKmInput('');
      setEndPhotoDataUrl(undefined);
      setHighDistanceConfirmKm(null);
    } catch (err) {
      setShiftError(err instanceof Error ? err.message : 'Unable to end day.');
    } finally {
      setSubmittingShift(false);
    }
  };

  const handleEndDaySubmit = (e: FormEvent) => {
    e.preventDefault();
    void checkAndEndDay(false);
  };

  const checkAndEndDay = async (withoutLocation: boolean) => {
    if (!activeShift) return;
    setShiftError(null);
    if (!endKmInput.trim()) {
      setShiftError('Enter your actual End Day odometer reading.');
      return;
    }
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
    const distance = Math.round(km) - activeShift.startKm;
    // Once the warning for this reading is showing, continuing confirms it
    const confirmed = highDistanceConfirmKm === km && withoutLocation;
    if (distance > HIGH_DISTANCE_THRESHOLD_KM && !confirmed) {
      setHighDistanceConfirmKm(km);
      return;
    }
    await submitEndDay(km, confirmed, withoutLocation);
  };

  const handlePunchOut = async (visitId: string) => {
    setPunchingOutVisitId(visitId);
    try {
      await onPunchOutVisit(visitId);
    } finally {
      setPunchingOutVisitId(null);
    }
  };

  const handleSaveAdjustment = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingShift || !onAdjustOdometer) return;
    setEditError(null);
    const reason = editReason.trim();
    if (!reason) {
      setEditError('Enter a reason for correcting this odometer reading.');
      return;
    }
    const nextStart = Number(editStartKm);
    if (!Number.isFinite(nextStart) || nextStart < 0) {
      setEditError('Enter a valid Start KM.');
      return;
    }
    const nextEnd =
      editEndKm.trim() === '' ? null : Number(editEndKm);
    if (nextEnd !== null && (!Number.isFinite(nextEnd) || nextEnd < nextStart)) {
      setEditError('End KM must be greater than or equal to Start KM.');
      return;
    }
    setSavingEdit(true);
    try {
      await onAdjustOdometer(editingShift.id, {
        startKm: nextStart,
        endKm: nextEnd,
        reason,
      });
      setEditingShift(null);
      setEditReason('');
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'Unable to save correction.'
      );
    } finally {
      setSavingEdit(false);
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
      {/* Header with Admin-only Google Sheet Settings Gear */}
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
              {profile.jobTitle || profile.role} · {profile.zone} ·{' '}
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
              title="Configure Google Sheet Auto-Sync"
              className="ml-1 p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label="Configure Google Sheet Auto-Sync"
            >
              <Settings className="w-4 h-4" />
            </button>
          )}
        </div>
      </section>

      {/* My Daily Odometer Shift Card (ONLY logged-in user's own shift) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Gauge className="w-4 h-4 text-emerald-800 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                My Daily Odometer · Start Day / End Day KM &amp; Photo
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
                    {formatIstDateTime(activeShift.startTime)}
                  </div>
                </div>
                {(activeShift.startPhotoDataUrl || activeShift.startPhotoId) && (
                  <button
                    type="button"
                    disabled={loadingPhotoId === activeShift.startPhotoId}
                    onClick={() =>
                      void openPhoto(
                        `Start Day Odometer (${activeShift.startKm} km)`,
                        activeShift.startPhotoDataUrl,
                        activeShift.startPhotoId
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:border-emerald-600 text-xs font-medium text-slate-700 cursor-pointer disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5 text-emerald-700" />
                    <span>
                      {loadingPhotoId === activeShift.startPhotoId
                        ? 'Loading...'
                        : 'View Start Photo'}
                    </span>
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
                    placeholder="Enter actual closing KM"
                    onChange={(e) => {
                      setEndKmInput(e.target.value);
                      setHighDistanceConfirmKm(null);
                    }}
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
                    <span>
                      {submittingShift ? 'Ending Shift...' : 'End Day & Save Photo'}
                    </span>
                  </button>
                </div>
              </div>

              {highDistanceConfirmKm !== null && (
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <strong>High distance detected:</strong>{' '}
                      {Math.round(highDistanceConfirmKm) - activeShift.startKm} km
                      (over {HIGH_DISTANCE_THRESHOLD_KM} km). It will be marked{' '}
                      <strong>&ldquo;Check reading&rdquo;</strong> for Admin review.
                      Are you sure this closing reading ({Math.round(highDistanceConfirmKm)} km)
                      is correct?
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={submittingShift}
                      onClick={() => void submitEndDay(highDistanceConfirmKm, true, false)}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold cursor-pointer"
                    >
                      Yes, Confirm &amp; End Day
                    </button>
                    <button
                      type="button"
                      onClick={() => setHighDistanceConfirmKm(null)}
                      className="px-3.5 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-900 text-xs font-medium cursor-pointer"
                    >
                      Edit Reading
                    </button>
                  </div>
                </div>
              )}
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
                    placeholder="Enter starting KM"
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
                    <span>
                      {submittingShift ? 'Starting Shift...' : 'Start Day & Save Photo'}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="mt-3">
            <GpsStatus
              gps={gps}
              saving={submittingShift}
              onSaveWithout={
                locationMissing
                  ? () => void (activeShift ? checkAndEndDay(true) : submitStartDay(true))
                  : undefined
              }
            />
          </div>

          {shiftError && (
            <p className="mt-3 text-xs text-rose-700 font-medium">{shiftError}</p>
          )}
        </div>
      </section>

      {/* Admin-only: Separate list of Other Staff currently on shift (E1) */}
      {isAdmin && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-800 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900">
              Other Staff On Shift ({otherActiveShifts.length})
            </h2>
          </div>
          {otherActiveShifts.length === 0 ? (
            <div className="px-5 py-4 text-xs text-slate-500">
              No other staff members are currently on an active shift.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {otherActiveShifts.map((s) => (
                <div
                  key={s.id}
                  className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <span className="font-semibold text-slate-900">
                      {s.officerName}
                    </span>
                    <span className="text-slate-500 ml-2 font-mono">
                      Started {formatIstDateTime(s.startTime)}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-slate-700">
                      Start: {s.startKm.toLocaleString('en-IN')} km
                    </span>
                    {onAdjustOdometer && (
                      <button
                        type="button"
                        onClick={() => {
                          const full = shifts.find((x) => x.id === s.id);
                          if (!full) return;
                          setEditingShift(full);
                          setEditStartKm(String(full.startKm));
                          setEditEndKm(full.endKm != null ? String(full.endKm) : '');
                          setEditReason('');
                          setEditError(null);
                        }}
                        className="inline-flex items-center gap-1 text-emerald-800 hover:underline font-medium cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Correct KM</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Admin-only: Recent Shifts / Check Reading & Audit Log (E2) */}
      {isAdmin && shifts.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Gauge className="w-4 h-4 text-slate-700 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900">
                Team Odometer Shifts
                {flaggedShifts.length > 0
                  ? ` · ${flaggedShifts.length} flagged / adjusted`
                  : ''}
              </h2>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-5">Date</th>
                  <th className="py-2.5 px-3">Officer</th>
                  <th className="py-2.5 px-3 text-right">Start KM</th>
                  <th className="py-2.5 px-3 text-right">End KM</th>
                  <th className="py-2.5 px-3 text-right">Distance</th>
                  <th className="py-2.5 px-3">Status / Review</th>
                  <th className="py-2.5 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shifts.slice(0, 12).map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/60">
                    <td className="py-2.5 px-5 font-mono text-slate-700 whitespace-nowrap">
                      {s.date}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">
                      {s.officerName || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      {s.startKm.toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      {s.endKm != null ? s.endKm.toLocaleString('en-IN') : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold">
                      {s.distanceKm != null ? `${s.distanceKm} km` : '—'}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={
                            s.status === 'Active'
                              ? 'text-emerald-700 font-semibold'
                              : 'text-slate-600'
                          }
                        >
                          {s.status}
                        </span>
                        {s.needsReadingCheck && (
                          <span className="text-amber-800 font-semibold">
                            · Check reading
                          </span>
                        )}
                      </div>
                      {s.adjustments && s.adjustments.length > 0 && (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Last edit by {s.adjustments[s.adjustments.length - 1].editedByName}{' '}
                          ({s.adjustments[s.adjustments.length - 1].oldStartKm}→
                          {s.adjustments[s.adjustments.length - 1].newStartKm},{' '}
                          {s.adjustments[s.adjustments.length - 1].oldEndKm ?? '—'}→
                          {s.adjustments[s.adjustments.length - 1].newEndKm ?? '—'})
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-5 text-right whitespace-nowrap">
                      {onAdjustOdometer && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingShift(s);
                            setEditStartKm(String(s.startKm));
                            setEditEndKm(s.endKm != null ? String(s.endKm) : '');
                            setEditReason('');
                            setEditError(null);
                          }}
                          className="inline-flex items-center gap-1 text-emerald-800 hover:underline font-medium cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Edit</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Visited Farmers Dashboard with Today / Month Toggle (IST) */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Visited Farmers
            </h2>
            <p className="text-xs text-slate-500">
              {visitPeriod === 'today'
                ? `Today (${referenceDateStr} IST)`
                : `This Month (${referenceMonthPrefix} IST)`}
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
                    <th className="py-2.5 px-3">Punch In / Out (IST)</th>
                    <th className="py-2.5 px-5 text-right">Status / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {periodVisits.map((v) => {
                    const isOpen = v.status === 'In Progress' || !v.checkOutTime;
                    const duration = formatVisitDuration(
                      v.checkInTime,
                      v.checkOutTime
                    );
                    return (
                      <tr key={v.id} className="hover:bg-slate-50/60">
                        <td className="py-3 px-5">
                          <div className="font-medium text-slate-900">
                            {v.farmerName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {v.village}
                            {isAdmin && v.officerName ? ` · ${v.officerName}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-medium text-emerald-800">
                          {v.visitType}
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-800">
                          {v.plotsInspected.map((p) => p.plotCode).join(', ')}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          <div>In: {formatIstTime(v.checkInTime)}</div>
                          <div className="text-[11px] text-slate-500">
                            {v.checkOutTime
                              ? `Out: ${formatIstTime(v.checkOutTime)}${
                                  duration ? ` · ${duration}` : ''
                                }`
                              : 'Waiting for Punch Out'}
                          </div>
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          {isOpen ? (
                            <button
                              type="button"
                              disabled={punchingOutVisitId === v.id}
                              onClick={() => void handlePunchOut(v.id)}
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

      {/* Admin Odometer Correction Modal (keeps old value audit trail) */}
      {editingShift && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditingShift(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Correct Odometer Reading · {editingShift.officerName}
              </h3>
              <button
                type="button"
                onClick={() => setEditingShift(null)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSaveAdjustment} className="p-5 space-y-4">
              <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                Current recorded values: Start{' '}
                <strong className="font-mono">{editingShift.startKm} km</strong> ·
                End{' '}
                <strong className="font-mono">
                  {editingShift.endKm != null ? `${editingShift.endKm} km` : '—'}
                </strong>
                . The previous values will be preserved in the audit log.
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    New Start KM
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editStartKm}
                    onChange={(e) => setEditStartKm(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    New End KM
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editEndKm}
                    placeholder="Blank if active"
                    onChange={(e) => setEditEndKm(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Reason for Correction (required)
                </label>
                <textarea
                  rows={2}
                  required
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="e.g. Photo shows 42150 instead of 42510"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              {editError && (
                <p className="text-xs text-rose-700 font-medium">{editError}</p>
              )}
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingShift(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingEdit ? 'Saving...' : 'Save Correction'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin-only Google Sheet Settings Modal */}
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
