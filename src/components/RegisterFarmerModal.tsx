import {useEffect, useState, type FormEvent} from 'react';
import {Plus, Trash2, UserPlus} from 'lucide-react';
import {
  EXPORT_GRADE_OPTIONS,
  type ExportGrade,
  type Farmer,
  type LatLng,
  type SoilType,
  type VineyardPlot,
} from '../types/fieldForce';
import {
  addDaysToIsoDate,
  captureDeviceGps,
  daysBetween,
  formatGpsText,
} from '../utils/formatters';

interface RegisterFarmerModalProps {
  open: boolean;
  onClose: () => void;
  onCreateFarmer: (payload: {
    farmerName: string;
    mobile: string;
    village: string;
    taluka: string;
    district: string;
    soilType: SoilType;
    gpsLocation: LatLng | null;
    plots: Omit<VineyardPlot, 'id'>[];
  }) => Promise<Farmer>;
  onRegistered?: (farmer: Farmer) => void;
}

const VARIETY_OPTIONS = [
  'Thompson Seedless',
  'Sharad Seedless',
  'Sonaka',
  'Crimson Seedless',
  'Flame Seedless',
  'Jumbo Black',
  'Manik Chaman',
];

const SOIL_TYPE_OPTIONS: SoilType[] = [
  'Medium Black Loam',
  'Black Cotton (Regur)',
  'Red Sandy Loam',
  'Alluvial Clay Loam',
  'Calcareous Murum',
];

function createDefaultPlot(index: number): Omit<VineyardPlot, 'id'> {
  return {
    plotCode: `PLT-P${index}`,
    plotName: '',
    varietyName: 'Thompson Seedless',
    acreage: 0,
    numberOfPlants: 0,
    plantationAgeYears: 0,
    dateOfPruning: '',
    maturityDays: undefined,
    dateOfHarvest: '',
    stage: '',
    expectedYieldPerAcreMt: 0,
    expectedYieldMt: 0,
    expectedHarvestYieldMt: 0,
    procuredQtyKg: 0,
    brixLevel: 0,
    exportGrade: 'EU Grade',
  };
}

export function RegisterFarmerModal({
  open,
  onClose,
  onCreateFarmer,
  onRegistered,
}: RegisterFarmerModalProps) {
  const [farmerName, setFarmerName] = useState('');
  const [mobile, setMobile] = useState('');
  const [village, setVillage] = useState('');
  const [taluka, setTaluka] = useState('Niphad');
  const [district, setDistrict] = useState('Nashik');
  const [soilType, setSoilType] = useState<SoilType>('Medium Black Loam');
  const [newPlots, setNewPlots] = useState<Omit<VineyardPlot, 'id'>[]>([
    createDefaultPlot(1),
  ]);
  const [gpsLocation, setGpsLocation] = useState<LatLng | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string>('Acquiring phone GPS...');
  const [capturingGps, setCapturingGps] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const runGpsCapture = async () => {
    setCapturingGps(true);
    setGpsStatus('Acquiring phone GPS...');
    const res = await captureDeviceGps(10000);
    setGpsLocation(res.location);
    setGpsStatus(
      res.location
        ? `Live GPS captured (${formatGpsText(res.location)})`
        : res.error || 'GPS not captured'
    );
    setCapturingGps(false);
  };

  useEffect(() => {
    if (open) {
      setSubmitError(null);
      void runGpsCapture();
    } else {
      setGpsLocation(null);
    }
  }, [open]);

  if (!open) return null;

  const handleAddPlotSlot = () => {
    const nextIdx = newPlots.length + 1;
    setNewPlots((prev) => [...prev, createDefaultPlot(nextIdx)]);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (!farmerName.trim() || !mobile.trim() || newPlots.length === 0) {
      setSubmitError('Please enter farmer name, mobile number, and at least one plot.');
      return;
    }
    setSubmitting(true);
    try {
      const created = await onCreateFarmer({
        farmerName: farmerName.trim(),
        mobile: mobile.trim(),
        village: village.trim() || 'Unknown Village',
        taluka: taluka.trim(),
        district: district.trim(),
        soilType,
        gpsLocation,
        plots: newPlots,
      });

      setFarmerName('');
      setMobile('');
      setVillage('');
      setGpsLocation(null);
      setNewPlots([createDefaultPlot(1)]);
      if (onRegistered) {
        onRegistered(created);
      } else {
        onClose();
      }
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to register farmer.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
              <UserPlus className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 truncate">
                Register New Farmer &amp; Vineyard Plots
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Enter farmer details and each plot&rsquo;s variety, export grade, and
                number of plants.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-sm font-medium text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
          >
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 overflow-y-auto space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Farmer Name
              </label>
              <input
                required
                type="text"
                value={farmerName}
                onChange={(e) => setFarmerName(e.target.value)}
                placeholder="e.g. Dattatray Shinde"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mobile Number
              </label>
              <input
                required
                type="tel"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="+91 98220 12345"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Soil Type
              </label>
              <select
                value={soilType}
                onChange={(e) => setSoilType(e.target.value as SoilType)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                {SOIL_TYPE_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Village
              </label>
              <input
                required
                type="text"
                value={village}
                onChange={(e) => setVillage(e.target.value)}
                placeholder="e.g. Pimpalgaon Baswant"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Taluka
              </label>
              <input
                type="text"
                value={taluka}
                onChange={(e) => setTaluka(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                District
              </label>
              <input
                type="text"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-800">
                Phone GPS Location:{' '}
                <span className="font-mono font-normal text-slate-700">
                  {formatGpsText(gpsLocation)}
                </span>
              </div>
              <div className="text-[11px] text-slate-500">{gpsStatus}</div>
            </div>
            <button
              type="button"
              onClick={() => void runGpsCapture()}
              disabled={capturingGps}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer disabled:opacity-50"
            >
              {capturingGps ? 'Capturing...' : 'Capture GPS Again'}
            </button>
          </div>

          <div className="pt-4 border-t border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">
                  Vineyard Plots ({newPlots.length})
                </h4>
                <p className="text-xs text-slate-500">
                  Add every vineyard plot with its variety, export grade, and plant count.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddPlotSlot}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Plot</span>
              </button>
            </div>

            <div className="space-y-3">
              {newPlots.map((p, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">
                      Plot #{idx + 1}
                    </span>
                    {newPlots.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setNewPlots((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="Remove plot"
                        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Plot Code
                      </label>
                      <input
                        type="text"
                        value={p.plotCode}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewPlots((prev) =>
                            prev.map((item, i) =>
                              i === idx ? {...item, plotCode: val} : item
                            )
                          );
                        }}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Plot Name / Block
                      </label>
                      <input
                        type="text"
                        value={p.plotName}
                        placeholder="e.g. North Block"
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewPlots((prev) =>
                            prev.map((item, i) =>
                              i === idx ? {...item, plotName: val} : item
                            )
                          );
                        }}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Variety
                      </label>
                      <select
                        value={p.varietyName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewPlots((prev) =>
                            prev.map((item, i) =>
                              i === idx ? {...item, varietyName: val} : item
                            )
                          );
                        }}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md"
                      >
                        {VARIETY_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Export Grade
                      </label>
                      <select
                        value={p.exportGrade}
                        onChange={(e) => {
                          const val = e.target.value as ExportGrade;
                          setNewPlots((prev) =>
                            prev.map((item, i) =>
                              i === idx ? {...item, exportGrade: val} : item
                            )
                          );
                        }}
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

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Acres
                      </label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        min="0.5"
                        value={p.acreage === 0 ? '' : p.acreage}
                        placeholder="0"
                        onChange={(e) => {
                          const raw = e.target.value;
                          const nextAcres = raw === '' ? 0 : Number(raw);
                          setNewPlots((prev) =>
                            prev.map((item, i) => {
                              if (i !== idx) return item;
                              const perAcre = item.expectedYieldPerAcreMt || 0;
                              const total =
                                perAcre > 0 && nextAcres > 0
                                  ? Number((nextAcres * perAcre).toFixed(1))
                                  : 0;
                              return {
                                ...item,
                                acreage: nextAcres,
                                expectedYieldMt: total,
                                expectedHarvestYieldMt: total,
                              };
                            })
                          );
                        }}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Number of Plants
                      </label>
                      <input
                        type="number"
                        inputMode="numeric"
                        step="1"
                        min="0"
                        value={p.numberOfPlants === 0 ? '' : p.numberOfPlants}
                        placeholder="e.g. 2500"
                        onChange={(e) => {
                          const raw = e.target.value;
                          setNewPlots((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? {
                                    ...item,
                                    numberOfPlants:
                                      raw === '' ? 0 : Math.max(0, Math.round(Number(raw))),
                                  }
                                : item
                            )
                          );
                        }}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Age (Yrs)
                      </label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        min="0.5"
                        value={
                          p.plantationAgeYears === 0 ? '' : p.plantationAgeYears
                        }
                        placeholder="0"
                        onChange={(e) => {
                          const raw = e.target.value;
                          setNewPlots((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? {
                                    ...item,
                                    plantationAgeYears:
                                      raw === '' ? 0 : Number(raw),
                                  }
                                : item
                            )
                          );
                        }}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Exp. Yield / Acre (MT)
                      </label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        min="0"
                        value={
                          p.expectedYieldPerAcreMt && p.expectedYieldPerAcreMt > 0
                            ? p.expectedYieldPerAcreMt
                            : ''
                        }
                        placeholder="e.g. 8"
                        onChange={(e) => {
                          const raw = e.target.value;
                          const perAcre = raw === '' ? 0 : Number(raw);
                          setNewPlots((prev) =>
                            prev.map((item, i) => {
                              if (i !== idx) return item;
                              const total =
                                perAcre > 0 && item.acreage > 0
                                  ? Number((item.acreage * perAcre).toFixed(1))
                                  : 0;
                              return {
                                ...item,
                                expectedYieldPerAcreMt: perAcre,
                                expectedYieldMt: total,
                                expectedHarvestYieldMt: total,
                              };
                            })
                          );
                        }}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                      />
                      {p.expectedYieldPerAcreMt &&
                      p.expectedYieldPerAcreMt > 0 &&
                      p.acreage > 0 ? (
                        <p className="text-[10px] text-slate-500 mt-1 font-mono">
                          Total: {(p.acreage * p.expectedYieldPerAcreMt).toFixed(1)} MT
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Date of Pruning
                      </label>
                      <input
                        type="date"
                        value={p.dateOfPruning}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewPlots((prev) =>
                            prev.map((item, i) => {
                              if (i !== idx) return item;
                              const nextHarvest =
                                val && item.maturityDays && item.maturityDays > 0
                                  ? addDaysToIsoDate(val, item.maturityDays)
                                  : item.dateOfHarvest;
                              return {
                                ...item,
                                dateOfPruning: val,
                                dateOfHarvest: nextHarvest,
                              };
                            })
                          );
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
                        value={p.maturityDays && p.maturityDays > 0 ? p.maturityDays : ''}
                        placeholder="e.g. 90"
                        onChange={(e) => {
                          const raw = e.target.value;
                          const days =
                            raw === ''
                              ? undefined
                              : Math.max(1, Math.round(Number(raw)));
                          setNewPlots((prev) =>
                            prev.map((item, i) => {
                              if (i !== idx) return item;
                              const nextHarvest =
                                days && item.dateOfPruning
                                  ? addDaysToIsoDate(item.dateOfPruning, days)
                                  : item.dateOfHarvest;
                              return {
                                ...item,
                                maturityDays: days,
                                dateOfHarvest: nextHarvest,
                              };
                            })
                          );
                        }}
                        className="block w-full min-w-0 max-w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                      />
                      <p className="text-[10px] text-slate-500 mt-1">
                        Auto-fills Harvest Date
                      </p>
                    </div>

                    <div className="min-w-0">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Date of Harvest
                      </label>
                      <input
                        type="date"
                        value={p.dateOfHarvest}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewPlots((prev) =>
                            prev.map((item, i) => {
                              if (i !== idx) return item;
                              const diff =
                                item.dateOfPruning && val
                                  ? daysBetween(item.dateOfPruning, val)
                                  : null;
                              return {
                                ...item,
                                dateOfHarvest: val,
                                maturityDays:
                                  diff !== null && diff > 0 ? diff : item.maturityDays,
                              };
                            })
                          );
                        }}
                        className="block w-full min-w-0 max-w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md font-mono"
                      />
                      {p.maturityDays && p.maturityDays > 0 && p.dateOfHarvest && (
                        <p className="text-[10px] text-emerald-700 mt-1">
                          Pruning + {p.maturityDays} days
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {submitError && (
            <p className="text-xs font-medium text-rose-700">{submitError}</p>
          )}

          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 min-h-[42px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save Farmer & Plots'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
