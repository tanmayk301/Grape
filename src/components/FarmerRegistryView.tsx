import {useMemo, useState, type FormEvent} from 'react';
import {Calendar, Edit3, Plus, Search, UserPlus} from 'lucide-react';
import {
  EXPORT_GRADE_OPTIONS,
  VARIETY_OPTIONS,
  optionsWithCurrent,
  type ExportGrade,
  type Farmer,
  type GrowthStage,
  type LatLng,
  type SoilType,
  type VineyardPlot,
} from '../types/fieldForce';
import {addDaysToIsoDate, daysBetween, formatGpsText, formatKg} from '../utils/formatters';
import {AddFarmerLocation} from './AddFarmerLocation';

interface FarmerRegistryViewProps {
  farmers: Farmer[];
  currentUserId: string;
  isAdmin: boolean;
  hasActiveShift: boolean;
  onOpenRegisterFarmer: () => void;
  onUpdateFarmer: (
    farmerId: string,
    payload: {
      soilType?: SoilType;
      addPlot?: Omit<VineyardPlot, 'id'>;
      updatePlot?: VineyardPlot;
      gpsLocation?: LatLng;
    }
  ) => Promise<void>;
  onLogVisitForFarmer: (farmerId: string) => void;
}

const SOIL_TYPE_OPTIONS: SoilType[] = [
  'Medium Black Loam',
  'Black Cotton (Regur)',
  'Red Sandy Loam',
  'Alluvial Clay Loam',
  'Calcareous Murum',
];

const STAGE_OPTIONS: GrowthStage[] = [
  'Pruning',
  'Flowering & Berry Set',
  'Veraison',
  'Ready for Harvest',
  'Harvested',
];

function getStageTextStyle(stage: GrowthStage | ''): string {
  switch (stage) {
    case 'Ready for Harvest':
    case 'Harvested':
      return 'text-emerald-700 font-semibold';
    case 'Veraison':
      return 'text-amber-700 font-semibold';
    case '':
      return 'text-slate-400';
    default:
      return 'text-slate-700 font-medium';
  }
}

function getPerAcreYield(plot: {
  acreage: number;
  expectedYieldPerAcreMt?: number;
  expectedYieldMt: number;
}): number {
  if (plot.expectedYieldPerAcreMt && plot.expectedYieldPerAcreMt > 0) {
    return plot.expectedYieldPerAcreMt;
  }
  if (plot.acreage > 0 && plot.expectedYieldMt > 0) {
    return Number((plot.expectedYieldMt / plot.acreage).toFixed(1));
  }
  return 0;
}

export function FarmerRegistryView({
  farmers,
  currentUserId,
  isAdmin,
  hasActiveShift,
  onOpenRegisterFarmer,
  onUpdateFarmer,
  onLogVisitForFarmer,
}: FarmerRegistryViewProps) {
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<'ALL' | GrowthStage>('ALL');
  const [gradeFilter, setGradeFilter] = useState<'ALL' | ExportGrade>('ALL');

  const [addingPlotForFarmer, setAddingPlotForFarmer] = useState<Farmer | null>(
    null
  );
  const [editingPlot, setEditingPlot] = useState<{
    farmerId: string;
    plot: VineyardPlot;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);

  const [singlePlot, setSinglePlot] = useState<Omit<VineyardPlot, 'id'>>({
    plotCode: 'PLT-P1',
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
  });

  const filteredFarmers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return farmers.filter((f) => {
      if (
        stageFilter !== 'ALL' &&
        !f.plots.some((p) => p.stage === stageFilter)
      ) {
        return false;
      }
      if (
        gradeFilter !== 'ALL' &&
        !f.plots.some((p) => p.exportGrade === gradeFilter)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        f.farmerName.toLowerCase().includes(q) ||
        f.mobile.toLowerCase().includes(q) ||
        f.village.toLowerCase().includes(q) ||
        f.soilType.toLowerCase().includes(q) ||
        f.plots.some(
          (p) =>
            p.plotCode.toLowerCase().includes(q) ||
            p.plotName.toLowerCase().includes(q) ||
            p.varietyName.toLowerCase().includes(q) ||
            p.exportGrade.toLowerCase().includes(q)
        )
      );
    });
  }, [farmers, search, stageFilter, gradeFilter]);

  const handleOpenAddPlotForFarmer = (farmer: Farmer) => {
    const nextNum = farmer.plots.length + 1;
    const prefix =
      farmer.village.slice(0, 3).toUpperCase().replace(/[^A-Z]/g, '') || 'PLT';
    setSinglePlot({
      plotCode: `${prefix}-P${nextNum}`,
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
    });
    setAddingPlotForFarmer(farmer);
  };

  const handleAddSinglePlotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!addingPlotForFarmer) return;
    setSubmitting(true);
    try {
      await onUpdateFarmer(addingPlotForFarmer.id, {addPlot: singlePlot});
      setAddingPlotForFarmer(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEditedPlot = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingPlot) return;
    setSubmitting(true);
    try {
      await onUpdateFarmer(editingPlot.farmerId, {updatePlot: editingPlot.plot});
      setEditingPlot(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            My Farmers &amp; Vineyard Plots
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Plot-wise vineyard records with separate grape variety and export grade, soil type,
            plantation age, and expected yields.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenRegisterFarmer}
          className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          <span>Register New Farmer</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search farmer, plot code, plot name, village, variety, or grade..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
          />
        </div>

        <select
          value={gradeFilter}
          onChange={(e) => setGradeFilter(e.target.value as 'ALL' | ExportGrade)}
          aria-label="Filter by export grade"
          className="px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
        >
          <option value="ALL">All Export Grades</option>
          {EXPORT_GRADE_OPTIONS.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>

        <select
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value as 'ALL' | GrowthStage)}
          aria-label="Filter by plot stage"
          className="px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
        >
          <option value="ALL">All Plot Stages</option>
          {STAGE_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {/* Farmer List */}
      {filteredFarmers.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <p className="text-sm font-medium text-slate-800">No matching farmers or plots</p>
          <p className="text-xs text-slate-500 mt-1">
            Adjust your search or add a new farmer with their vineyard plots.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredFarmers.map((farmer) => {
            const totalFarmerKg = farmer.plots.reduce(
              (sum, p) => sum + p.procuredQtyKg,
              0
            );
            const totalAcres = farmer.plots.reduce((sum, p) => sum + p.acreage, 0);
            const totalPlants = farmer.plots.reduce(
              (sum, p) => sum + (p.numberOfPlants || 0),
              0
            );
            const totalExpectedMt = farmer.plots.reduce(
              (sum, p) => sum + p.expectedYieldMt,
              0
            );

            return (
              <section
                key={farmer.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h3 className="text-base font-semibold text-slate-900">
                        {farmer.farmerName}
                      </h3>
                      <span className="text-xs text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-600">
                        {farmer.mobile}
                      </span>
                      <span className="text-xs text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs text-slate-600">
                        {farmer.village}, {farmer.taluka}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-slate-700 font-medium">
                        Soil: {farmer.soilType}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{farmer.plots.length} vineyard plots</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {totalAcres.toFixed(1)} acres
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {totalPlants > 0
                          ? `${totalPlants.toLocaleString('en-IN')} plants`
                          : 'Plants: —'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {totalExpectedMt > 0
                          ? `Exp. Yield ${totalExpectedMt.toFixed(1)} MT`
                          : 'Exp. Yield: —'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-emerald-800 font-medium">
                        Record Procured: {formatKg(totalFarmerKg)} kg
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-500">
                        GPS: {formatGpsText(farmer.gpsLocation, 4)}
                      </span>
                      {farmer.createdByName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500">
                            Registered by {farmer.createdByName}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {(() => {
                    const canEditFarmer =
                      isAdmin ||
                      !farmer.createdByUserId ||
                      farmer.createdByUserId === currentUserId;
                    return (
                      <div className="flex flex-wrap items-center gap-2">
                        {canEditFarmer && (
                          <>
                            <AddFarmerLocation
                              farmer={farmer}
                              onSave={(gpsLocation) =>
                                onUpdateFarmer(farmer.id, {gpsLocation})
                              }
                            />
                            <select
                              aria-label={`Soil type for ${farmer.farmerName}`}
                              value={farmer.soilType}
                              onChange={(e) =>
                                onUpdateFarmer(farmer.id, {
                                  soilType: e.target.value as SoilType,
                                })
                              }
                              className="px-2.5 py-1.5 min-h-[36px] text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 cursor-pointer"
                            >
                              {SOIL_TYPE_OPTIONS.map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => handleOpenAddPlotForFarmer(farmer)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add Plot</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => onLogVisitForFarmer(farmer.id)}
                          title={
                            hasActiveShift
                              ? 'Log farmer visit for this grower'
                              : 'Start Day required before logging a visit'
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap cursor-pointer"
                        >
                          <Calendar className="w-3.5 h-3.5" />
                          <span>Log Visit</span>
                        </button>
                      </div>
                    );
                  })()}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-semibold text-slate-500">
                        <th className="py-2.5 px-5">Plot Code &amp; Block</th>
                        <th className="py-2.5 px-3">Variety</th>
                        <th className="py-2.5 px-3">Export Grade</th>
                        <th className="py-2.5 px-3 text-right">Acres</th>
                        <th className="py-2.5 px-3 text-right">No. of Plants</th>
                        <th className="py-2.5 px-3 text-right">Age (Yrs)</th>
                        <th className="py-2.5 px-3">Date of Pruning</th>
                        <th className="py-2.5 px-3 text-right">Maturity Days</th>
                        <th className="py-2.5 px-3">Date of Harvest</th>
                        <th className="py-2.5 px-3 text-right">Exp. Yield / Acre</th>
                        <th className="py-2.5 px-3">Stage</th>
                        <th className="py-2.5 px-3 text-right">Brix</th>
                        <th className="py-2.5 px-3 text-right">Procured (Record)</th>
                        <th className="py-2.5 px-5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {farmer.plots.map((plot) => {
                        const cycleDays = daysBetween(
                          plot.dateOfPruning,
                          plot.dateOfHarvest
                        );
                        return (
                          <tr
                            key={plot.id}
                            className="hover:bg-slate-50/70 transition-colors"
                          >
                            <td className="py-3 px-5">
                              <div className="font-mono font-semibold text-slate-900">
                                {plot.plotCode}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {plot.plotName}
                              </div>
                            </td>
                            <td className="py-3 px-3 font-medium text-slate-900">
                              {plot.varietyName}
                            </td>
                            <td className="py-3 px-3 text-slate-700 font-medium">
                              {plot.exportGrade}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                              {plot.acreage.toFixed(1)}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                              {plot.numberOfPlants > 0
                                ? plot.numberOfPlants.toLocaleString('en-IN')
                                : '—'}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                              {plot.plantationAgeYears} yrs
                            </td>
                            <td className="py-3 px-3 font-mono tabular-nums text-slate-700">
                              {plot.dateOfPruning}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                              {plot.maturityDays && plot.maturityDays > 0
                                ? `${plot.maturityDays} d`
                                : cycleDays !== null && cycleDays > 0
                                ? `${cycleDays} d`
                                : '—'}
                            </td>
                            <td className="py-3 px-3 font-mono tabular-nums text-slate-700">
                              <div>{plot.dateOfHarvest || '—'}</div>
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                              {(() => {
                                const perAcre = getPerAcreYield(plot);
                                return perAcre > 0 ? `${perAcre.toFixed(1)} MT` : '—';
                              })()}
                            </td>
                            <td className={`py-3 px-3 ${getStageTextStyle(plot.stage)}`}>
                              {plot.stage || '—'}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                              {plot.brixLevel > 0 ? `${plot.brixLevel.toFixed(1)}°` : '—'}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-emerald-800">
                              {formatKg(plot.procuredQtyKg)} kg
                            </td>
                            <td className="py-3 px-5 text-right">
                              {isAdmin ||
                              !farmer.createdByUserId ||
                              farmer.createdByUserId === currentUserId ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingPlot({
                                      farmerId: farmer.id,
                                      plot: {
                                        ...plot,
                                        expectedYieldPerAcreMt: getPerAcreYield(plot),
                                      },
                                    })
                                  }
                                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-emerald-800 cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>Edit Plot</span>
                                </button>
                              ) : (
                                <span className="text-[11px] text-slate-400">
                                  View only
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Add Plot Modal for Existing Farmer */}
      {addingPlotForFarmer && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-slate-900">
                Add Vineyard Plot · {addingPlotForFarmer.farmerName}
              </h3>
              <button
                type="button"
                onClick={() => setAddingPlotForFarmer(null)}
                className="text-sm text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleAddSinglePlotSubmit} className="p-6 overflow-y-auto space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Plot Code
                  </label>
                  <input
                    type="text"
                    required
                    value={singlePlot.plotCode}
                    onChange={(e) =>
                      setSinglePlot({...singlePlot, plotCode: e.target.value})
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Plot Name / Block
                  </label>
                  <input
                    type="text"
                    required
                    value={singlePlot.plotName}
                    onChange={(e) =>
                      setSinglePlot({...singlePlot, plotName: e.target.value})
                    }
                    placeholder="e.g. Plot 4 · Canal Side"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Grape Variety
                  </label>
                  <select
                    value={singlePlot.varietyName}
                    onChange={(e) =>
                      setSinglePlot({...singlePlot, varietyName: e.target.value})
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  >
                    {VARIETY_OPTIONS.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Export Grade
                  </label>
                  <select
                    value={singlePlot.exportGrade}
                    onChange={(e) =>
                      setSinglePlot({
                        ...singlePlot,
                        exportGrade: e.target.value as ExportGrade,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  >
                    {EXPORT_GRADE_OPTIONS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Acreage
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.5"
                    min="0.5"
                    value={singlePlot.acreage === 0 ? '' : singlePlot.acreage}
                    placeholder="0"
                    onChange={(e) => {
                      const nextAcres = e.target.value === '' ? 0 : Number(e.target.value);
                      const perAcre = singlePlot.expectedYieldPerAcreMt || 0;
                      const total =
                        nextAcres > 0 && perAcre > 0
                          ? Number((nextAcres * perAcre).toFixed(1))
                          : 0;
                      setSinglePlot({
                        ...singlePlot,
                        acreage: nextAcres,
                        expectedYieldMt: total,
                        expectedHarvestYieldMt: total,
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Number of Plants
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    step="1"
                    min="0"
                    value={
                      singlePlot.numberOfPlants === 0
                        ? ''
                        : singlePlot.numberOfPlants
                    }
                    placeholder="e.g. 2500"
                    onChange={(e) =>
                      setSinglePlot({
                        ...singlePlot,
                        numberOfPlants:
                          e.target.value === ''
                            ? 0
                            : Math.max(0, Math.round(Number(e.target.value))),
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Age of Plantation (Years)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={
                      singlePlot.plantationAgeYears === 0
                        ? ''
                        : singlePlot.plantationAgeYears
                    }
                    placeholder="0"
                    onChange={(e) =>
                      setSinglePlot({
                        ...singlePlot,
                        plantationAgeYears:
                          e.target.value === '' ? 0 : Number(e.target.value),
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date of Pruning
                  </label>
                  <input
                    type="date"
                    value={singlePlot.dateOfPruning}
                    onChange={(e) => {
                      const val = e.target.value;
                      const nextHarvest =
                        val && singlePlot.maturityDays && singlePlot.maturityDays > 0
                          ? addDaysToIsoDate(val, singlePlot.maturityDays)
                          : singlePlot.dateOfHarvest;
                      setSinglePlot({
                        ...singlePlot,
                        dateOfPruning: val,
                        dateOfHarvest: nextHarvest,
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Maturity Days
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    step="1"
                    min="1"
                    value={
                      singlePlot.maturityDays && singlePlot.maturityDays > 0
                        ? singlePlot.maturityDays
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
                        days && singlePlot.dateOfPruning
                          ? addDaysToIsoDate(singlePlot.dateOfPruning, days)
                          : singlePlot.dateOfHarvest;
                      setSinglePlot({
                        ...singlePlot,
                        maturityDays: days,
                        dateOfHarvest: nextHarvest,
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date of Harvest
                  </label>
                  <input
                    type="date"
                    value={singlePlot.dateOfHarvest}
                    onChange={(e) => {
                      const val = e.target.value;
                      const diff =
                        singlePlot.dateOfPruning && val
                          ? daysBetween(singlePlot.dateOfPruning, val)
                          : null;
                      setSinglePlot({
                        ...singlePlot,
                        dateOfHarvest: val,
                        maturityDays:
                          diff !== null && diff > 0
                            ? diff
                            : singlePlot.maturityDays,
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Exp. Yield / Acre (MT)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.5"
                    min="0"
                    value={
                      singlePlot.expectedYieldPerAcreMt &&
                      singlePlot.expectedYieldPerAcreMt > 0
                        ? singlePlot.expectedYieldPerAcreMt
                        : ''
                    }
                    placeholder="e.g. 8"
                    onChange={(e) => {
                      const perAcre =
                        e.target.value === '' ? 0 : Math.max(0, Number(e.target.value));
                      const total =
                        singlePlot.acreage > 0 && perAcre > 0
                          ? Number((singlePlot.acreage * perAcre).toFixed(1))
                          : 0;
                      setSinglePlot({
                        ...singlePlot,
                        expectedYieldPerAcreMt: perAcre,
                        expectedYieldMt: total,
                        expectedHarvestYieldMt: total,
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                  {singlePlot.acreage > 0 &&
                    (singlePlot.expectedYieldPerAcreMt || 0) > 0 && (
                      <p className="text-[11px] text-slate-500 mt-1 font-mono">
                        Total: {singlePlot.expectedYieldMt.toFixed(1)} MT
                      </p>
                    )}
                </div>
              </div>
              <div className="pt-3 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setAddingPlotForFarmer(null)}
                  className="px-4 py-2 text-sm text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium cursor-pointer"
                >
                  {submitting ? 'Adding...' : 'Add Vineyard Plot'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Plot Modal */}
      {editingPlot && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-slate-900">
                Edit Plot · {editingPlot.plot.plotCode} ({editingPlot.plot.varietyName})
              </h3>
              <button
                type="button"
                onClick={() => setEditingPlot(null)}
                className="text-sm text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSaveEditedPlot} className="p-6 overflow-y-auto space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Plot Code
                  </label>
                  <input
                    type="text"
                    value={editingPlot.plot.plotCode}
                    onChange={(e) =>
                      setEditingPlot({
                        ...editingPlot,
                        plot: {...editingPlot.plot, plotCode: e.target.value},
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Plot Name / Block
                  </label>
                  <input
                    type="text"
                    value={editingPlot.plot.plotName}
                    onChange={(e) =>
                      setEditingPlot({
                        ...editingPlot,
                        plot: {...editingPlot.plot, plotName: e.target.value},
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Grape Variety
                  </label>
                  <select
                    value={editingPlot.plot.varietyName}
                    onChange={(e) =>
                      setEditingPlot({
                        ...editingPlot,
                        plot: {...editingPlot.plot, varietyName: e.target.value},
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  >
                    {optionsWithCurrent(VARIETY_OPTIONS, editingPlot.plot.varietyName).map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Export Grade
                  </label>
                  <select
                    value={editingPlot.plot.exportGrade}
                    onChange={(e) =>
                      setEditingPlot({
                        ...editingPlot,
                        plot: {
                          ...editingPlot.plot,
                          exportGrade: e.target.value as ExportGrade,
                        },
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  >
                    {optionsWithCurrent(EXPORT_GRADE_OPTIONS, editingPlot.plot.exportGrade).map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date of Pruning
                  </label>
                  <input
                    type="date"
                    value={editingPlot.plot.dateOfPruning}
                    onChange={(e) => {
                      const val = e.target.value;
                      const nextHarvest =
                        val &&
                        editingPlot.plot.maturityDays &&
                        editingPlot.plot.maturityDays > 0
                          ? addDaysToIsoDate(val, editingPlot.plot.maturityDays)
                          : editingPlot.plot.dateOfHarvest;
                      setEditingPlot({
                        ...editingPlot,
                        plot: {
                          ...editingPlot.plot,
                          dateOfPruning: val,
                          dateOfHarvest: nextHarvest,
                        },
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Maturity Days
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    step="1"
                    min="1"
                    value={
                      editingPlot.plot.maturityDays &&
                      editingPlot.plot.maturityDays > 0
                        ? editingPlot.plot.maturityDays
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
                        days && editingPlot.plot.dateOfPruning
                          ? addDaysToIsoDate(editingPlot.plot.dateOfPruning, days)
                          : editingPlot.plot.dateOfHarvest;
                      setEditingPlot({
                        ...editingPlot,
                        plot: {
                          ...editingPlot.plot,
                          maturityDays: days,
                          dateOfHarvest: nextHarvest,
                        },
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date of Harvest
                  </label>
                  <input
                    type="date"
                    value={editingPlot.plot.dateOfHarvest}
                    onChange={(e) => {
                      const val = e.target.value;
                      const diff =
                        editingPlot.plot.dateOfPruning && val
                          ? daysBetween(editingPlot.plot.dateOfPruning, val)
                          : null;
                      setEditingPlot({
                        ...editingPlot,
                        plot: {
                          ...editingPlot.plot,
                          dateOfHarvest: val,
                          maturityDays:
                            diff !== null && diff > 0
                              ? diff
                              : editingPlot.plot.maturityDays,
                        },
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Number of Plants
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    step="1"
                    min="0"
                    value={
                      editingPlot.plot.numberOfPlants === 0
                        ? ''
                        : editingPlot.plot.numberOfPlants
                    }
                    placeholder="e.g. 2500"
                    onChange={(e) =>
                      setEditingPlot({
                        ...editingPlot,
                        plot: {
                          ...editingPlot.plot,
                          numberOfPlants:
                            e.target.value === ''
                              ? 0
                              : Math.max(0, Math.round(Number(e.target.value))),
                        },
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Age of Plantation (Years)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={editingPlot.plot.plantationAgeYears}
                    onChange={(e) =>
                      setEditingPlot({
                        ...editingPlot,
                        plot: {
                          ...editingPlot.plot,
                          plantationAgeYears: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Growth Stage
                  </label>
                  <select
                    value={editingPlot.plot.stage}
                    onChange={(e) =>
                      setEditingPlot({
                        ...editingPlot,
                        plot: {
                          ...editingPlot.plot,
                          stage: e.target.value as GrowthStage | '',
                        },
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  >
                    <option value="">Not recorded yet</option>
                    {STAGE_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Exp. Yield / Acre (MT)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.5"
                    min="0"
                    value={
                      editingPlot.plot.expectedYieldPerAcreMt &&
                      editingPlot.plot.expectedYieldPerAcreMt > 0
                        ? editingPlot.plot.expectedYieldPerAcreMt
                        : ''
                    }
                    placeholder="e.g. 8"
                    onChange={(e) => {
                      const perAcre =
                        e.target.value === '' ? 0 : Math.max(0, Number(e.target.value));
                      const total =
                        editingPlot.plot.acreage > 0 && perAcre > 0
                          ? Number((editingPlot.plot.acreage * perAcre).toFixed(1))
                          : 0;
                      setEditingPlot({
                        ...editingPlot,
                        plot: {
                          ...editingPlot.plot,
                          expectedYieldPerAcreMt: perAcre,
                          expectedYieldMt: total,
                          expectedHarvestYieldMt: total,
                        },
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                  {editingPlot.plot.acreage > 0 &&
                    (editingPlot.plot.expectedYieldPerAcreMt || 0) > 0 && (
                      <p className="text-[11px] text-slate-500 mt-1 font-mono">
                        Total: {editingPlot.plot.expectedYieldMt.toFixed(1)} MT
                      </p>
                    )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Brix Level (°)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    min="0"
                    value={
                      editingPlot.plot.brixLevel === 0 ? '' : editingPlot.plot.brixLevel
                    }
                    placeholder="e.g. 18.0"
                    onChange={(e) =>
                      setEditingPlot({
                        ...editingPlot,
                        plot: {
                          ...editingPlot.plot,
                          brixLevel: e.target.value === '' ? 0 : Number(e.target.value),
                        },
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Procured Record (kg)
                  </label>
                  <input
                    type="number"
                    step="100"
                    min="0"
                    value={editingPlot.plot.procuredQtyKg}
                    onChange={(e) =>
                      setEditingPlot({
                        ...editingPlot,
                        plot: {
                          ...editingPlot.plot,
                          procuredQtyKg: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>
              <div className="pt-3 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingPlot(null)}
                  className="px-4 py-2 text-sm text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium cursor-pointer"
                >
                  {submitting ? 'Saving...' : 'Update Plot'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
