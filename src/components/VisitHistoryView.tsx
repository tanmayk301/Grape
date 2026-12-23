import {useMemo, useState} from 'react';
import {Camera, ChevronDown, ChevronRight, LogOut, MapPin, Search} from 'lucide-react';
import type {FarmerVisit, VisitType} from '../types/fieldForce';
import {
  formatGpsText,
  formatIstDateShort,
  formatIstTime,
  formatVisitDuration,
} from '../utils/formatters';

interface VisitHistoryViewProps {
  visits: FarmerVisit[];
  onPunchOutVisit: (visitId: string) => Promise<void>;
  onLoadPhoto?: (photoId: string) => Promise<string | null>;
}

const VISIT_TYPES: ('ALL' | VisitType)[] = [
  'ALL',
  'Deal Finalization / Negotiation',
  'Pre-Harvest Brix Audit',
  'Agronomy Advisory',
  'Pruning Verification',
  'Export Lot Procurement',
];

export function VisitHistoryView({
  visits,
  onPunchOutVisit,
  onLoadPhoto,
}: VisitHistoryViewProps) {
  const [search, setSearch] = useState('');
  const [visitTypeFilter, setVisitTypeFilter] = useState<'ALL' | VisitType>('ALL');
  const [expandedVisitId, setExpandedVisitId] = useState<string | null>(
    visits[0]?.id || null
  );
  const [punchingOutId, setPunchingOutId] = useState<string | null>(null);
  const [loadingPhotoId, setLoadingPhotoId] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{
    title: string;
    url: string;
  } | null>(null);

  const filteredVisits = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visits.filter((v) => {
      if (visitTypeFilter !== 'ALL' && v.visitType !== visitTypeFilter) return false;
      if (!q) return true;
      return (
        v.farmerName.toLowerCase().includes(q) ||
        v.farmerMobile.toLowerCase().includes(q) ||
        v.village.toLowerCase().includes(q) ||
        v.plotsInspected.some(
          (item) =>
            item.plotCode.toLowerCase().includes(q) ||
            item.plotName.toLowerCase().includes(q) ||
            item.varietyName.toLowerCase().includes(q)
        )
      );
    });
  }, [visits, search, visitTypeFilter]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">My Visit History</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Your logged farmer check-ins, plot-wise agronomy updates, and deal finalization
          notes.
        </p>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search farmer name, mobile, village, plot code, or variety..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
          />
        </div>

        <select
          value={visitTypeFilter}
          onChange={(e) => setVisitTypeFilter(e.target.value as 'ALL' | VisitType)}
          aria-label="Filter by visit focus"
          className="px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
        >
          {VISIT_TYPES.map((vt) => (
            <option key={vt} value={vt}>
              {vt === 'ALL' ? 'All Visit Types' : vt}
            </option>
          ))}
        </select>
      </div>

      {/* Visit List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filteredVisits.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No farmer visits match the selected filters.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredVisits.map((visit) => {
              const isExpanded = expandedVisitId === visit.id;
              const isOpen = visit.status === 'In Progress' || !visit.checkOutTime;
              const duration = formatVisitDuration(
                visit.checkInTime,
                visit.checkOutTime
              );
              return (
                <div key={visit.id}>
                  <div className="w-full px-5 py-4 hover:bg-slate-50/70 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setExpandedVisitId(isExpanded ? null : visit.id)}
                      className="flex items-start gap-3 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <span className="mt-0.5 text-slate-400 shrink-0">
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-semibold text-slate-900">
                            {visit.farmerName}
                          </span>
                          <span className="text-xs text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-xs font-mono tabular-nums text-slate-600">
                            {visit.farmerMobile}
                          </span>
                          <span className="text-xs text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-xs text-slate-600">{visit.village}</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-2">
                          <span className="font-medium text-emerald-800">
                            {visit.visitType}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            Plots:{' '}
                            {visit.plotsInspected
                              .map((item) => item.plotCode)
                              .join(', ')}
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="flex flex-wrap items-center gap-4 lg:gap-6 pl-7 lg:pl-0 shrink-0">
                      {isOpen && (
                        <button
                          type="button"
                          disabled={punchingOutId === visit.id}
                          onClick={async () => {
                            setPunchingOutId(visit.id);
                            try {
                              await onPunchOutVisit(visit.id);
                            } finally {
                              setPunchingOutId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>
                            {punchingOutId === visit.id
                              ? 'Punching Out...'
                              : 'Punch Out'}
                          </span>
                        </button>
                      )}
                      <div className="text-right min-w-[140px]">
                        <div className="text-xs font-mono tabular-nums text-slate-800">
                          {formatIstDateShort(visit.checkInTime)} · In{' '}
                          {formatIstTime(visit.checkInTime)}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500">
                          {visit.checkOutTime
                            ? `Out ${formatIstTime(visit.checkOutTime)}${
                                duration ? ` · ${duration}` : ''
                              }`
                            : 'In Progress'}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-400 inline-flex items-center gap-1 justify-end">
                          <MapPin className="w-3 h-3" />
                          <span>{formatGpsText(visit.gpsLocation, 4)}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="px-5 pb-5 pt-2 bg-slate-50/70 border-t border-slate-100 space-y-3">
                      {visit.officerName && (
                        <p className="text-xs text-slate-500">
                          Officer:{' '}
                          <span className="font-medium text-slate-800">
                            {visit.officerName}
                          </span>
                        </p>
                      )}
                      {visit.notes && (
                        <p className="text-xs text-slate-700 leading-relaxed">
                          <span className="font-semibold text-slate-900">
                            Field Notes:{' '}
                          </span>
                          {visit.notes}
                        </p>
                      )}

                      {(visit.photoDataUrl || visit.photoId) && (
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            disabled={loadingPhotoId === visit.id}
                            onClick={async () => {
                              if (visit.photoDataUrl) {
                                setPreviewPhoto({
                                  title: `${visit.farmerName} · Visit Photo`,
                                  url: visit.photoDataUrl,
                                });
                                return;
                              }
                              if (visit.photoId && onLoadPhoto) {
                                setLoadingPhotoId(visit.id);
                                try {
                                  const url = await onLoadPhoto(visit.photoId);
                                  if (url) {
                                    setPreviewPhoto({
                                      title: `${visit.farmerName} · Visit Photo`,
                                      url,
                                    });
                                  }
                                } finally {
                                  setLoadingPhotoId(null);
                                }
                              }
                            }}
                            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-white border border-slate-200 hover:border-emerald-500 text-xs font-medium text-slate-700 cursor-pointer disabled:opacity-50"
                          >
                            {visit.photoDataUrl && (
                              <img
                                src={visit.photoDataUrl}
                                alt={`Visit photo for ${visit.farmerName}`}
                                className="w-10 h-8 object-cover rounded"
                              />
                            )}
                            <Camera className="w-3.5 h-3.5 text-emerald-700" />
                            <span>
                              {loadingPhotoId === visit.id
                                ? 'Loading Photo...'
                                : 'View Visit Photo'}
                            </span>
                          </button>
                        </div>
                      )}

                      <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-100 text-[11px] font-semibold text-slate-500 bg-slate-50/50">
                              <th className="py-2 px-3">Plot Code &amp; Block</th>
                              <th className="py-2 px-3">Variety</th>
                              <th className="py-2 px-3">Date of Pruning</th>
                              <th className="py-2 px-3">Date of Harvest</th>
                              <th className="py-2 px-3">Stage</th>
                              <th className="py-2 px-3 text-right">Exp. Harvest</th>
                              <th className="py-2 px-3 text-right">Brix</th>
                              <th className="py-2 px-3">Export Grade</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-xs">
                            {visit.plotsInspected.map((item) => (
                              <tr key={item.plotId}>
                                <td className="py-2.5 px-3">
                                  <span className="font-mono font-semibold text-slate-900">
                                    {item.plotCode}
                                  </span>{' '}
                                  <span className="text-[11px] text-slate-500">
                                    ({item.plotName})
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 font-medium text-slate-900">
                                  {item.varietyName}
                                </td>
                                <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                                  {item.dateOfPruning}
                                </td>
                                <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                                  {item.dateOfHarvest}
                                </td>
                                <td className="py-2.5 px-3 text-slate-700">
                                  {item.stage || '—'}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                                  {item.expectedHarvestYieldMt > 0
                                    ? `${item.expectedHarvestYieldMt.toFixed(1)} MT`
                                    : '—'}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                                  {item.brixLevel > 0
                                    ? `${item.brixLevel.toFixed(1)}°`
                                    : '—'}
                                </td>
                                <td className="py-2.5 px-3 text-slate-700">
                                  {item.exportGrade}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {previewPhoto.title}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-4 bg-slate-950 flex items-center justify-center">
              <img
                src={previewPhoto.url}
                alt={previewPhoto.title}
                className="max-h-[65vh] w-auto rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
