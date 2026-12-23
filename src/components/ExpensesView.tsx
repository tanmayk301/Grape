import {useMemo, useState, type ChangeEvent, type FormEvent} from 'react';
import {Camera, Fuel, Image as ImageIcon, Plus, Trash2, Utensils} from 'lucide-react';
import type {
  DayShiftRecord,
  ExpenseCategory,
  FieldExpense,
  FieldOfficerProfile,
} from '../types/fieldForce';
import {compressImageFileToDataUrl, formatInr} from '../utils/formatters';

interface ExpensesViewProps {
  profile: FieldOfficerProfile;
  shifts: DayShiftRecord[];
  expenses: FieldExpense[];
  onCreateExpense: (payload: {
    date: string;
    category: ExpenseCategory;
    amountInr: number;
    distanceKm?: number;
    ratePerKm?: number;
    billPhotoDataUrl?: string;
    billFileName?: string;
    notes: string;
  }) => Promise<void>;
  onDeleteExpense: (expenseId: string) => Promise<void>;
}

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Food Allowance',
  'Petrol Allowance',
  'Other',
];

function getCategoryLabel(category: ExpenseCategory): string {
  return category === 'Food Allowance' ? 'Food' : category;
}

export function ExpensesView({
  profile,
  shifts,
  expenses,
  onCreateExpense,
  onDeleteExpense,
}: ExpensesViewProps) {
  const [category, setCategory] = useState<ExpenseCategory>('Petrol Allowance');
  const [date, setDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [distanceKm, setDistanceKm] = useState<string>(() => {
    const completed = shifts.find((s) => s.status === 'Completed' && s.distanceKm);
    return completed?.distanceKm ? String(completed.distanceKm) : '45';
  });
  const [ratePerKm, setRatePerKm] = useState<string>(
    String(profile.petrolRatePerKm)
  );
  const [manualAmount, setManualAmount] = useState<string>('');
  const [billPhotoDataUrl, setBillPhotoDataUrl] = useState<string | undefined>(
    undefined
  );
  const [billFileName, setBillFileName] = useState<string | undefined>(undefined);
  const [notes, setNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewBillModal, setPreviewBillModal] = useState<{
    title: string;
    url: string;
  } | null>(null);

  const latestCompletedShift = useMemo(
    () => shifts.find((s) => s.status === 'Completed' && s.distanceKm != null) || null,
    [shifts]
  );

  const petrolCalculatedAmount = useMemo(() => {
    const km = Number(distanceKm) || 0;
    const rate = Number(ratePerKm) || 0;
    return Math.round(km * rate);
  }, [distanceKm, ratePerKm]);

  const effectiveAmount =
    category === 'Petrol Allowance'
      ? petrolCalculatedAmount
      : Math.round(Number(manualAmount) || 0);

  const summary = useMemo(() => {
    let totalClaimed = 0;
    let foodTotal = 0;
    let petrolTotal = 0;
    let approvedTotal = 0;

    for (const exp of expenses) {
      totalClaimed += exp.amountInr;
      if (exp.category === 'Food Allowance') foodTotal += exp.amountInr;
      if (exp.category === 'Petrol Allowance') petrolTotal += exp.amountInr;
      if (exp.status === 'Approved') approvedTotal += exp.amountInr;
    }

    return {totalClaimed, foodTotal, petrolTotal, approvedTotal};
  }, [expenses]);

  const handleFillFromShift = () => {
    if (!latestCompletedShift || latestCompletedShift.distanceKm == null) return;
    setDate(latestCompletedShift.date);
    setDistanceKm(String(latestCompletedShift.distanceKm));
    setRatePerKm(String(profile.petrolRatePerKm));
    setNotes(
      `Shift odometer round (${latestCompletedShift.startKm} – ${latestCompletedShift.endKm} km)`
    );
  };

  const handleBillPhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setBillPhotoDataUrl(compressed);
      setBillFileName(file.name);
      setErrorMsg(null);
    } catch {
      setErrorMsg('Unable to read bill photograph.');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (effectiveAmount <= 0) {
      setErrorMsg('Enter a valid positive claim amount.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreateExpense({
        date,
        category,
        amountInr: effectiveAmount,
        distanceKm:
          category === 'Petrol Allowance' ? Number(distanceKm) || undefined : undefined,
        ratePerKm:
          category === 'Petrol Allowance' ? Number(ratePerKm) || undefined : undefined,
        billPhotoDataUrl,
        billFileName,
        notes:
          notes.trim() ||
          (category === 'Petrol Allowance'
            ? `Field travel (${distanceKm} km @ ₹${ratePerKm}/km)`
            : `${category} claim`),
      });
      setNotes('');
      setManualAmount('');
      setBillPhotoDataUrl(undefined);
      setBillFileName(undefined);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit expense.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">
          My Field Expenses
        </h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Submit Food and Petrol Allowance claims with bill/voucher photographs.
        </p>
      </div>

      {/* 4-Column Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Claimed</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatInr(summary.totalClaimed)}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 mt-1">
            {expenses.length} claims logged
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Petrol Allowance</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-800 mt-1">
            {formatInr(summary.petrolTotal)}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 mt-1">
            Standard rate ₹{profile.petrolRatePerKm.toFixed(2)}/km
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Food</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatInr(summary.foodTotal)}
          </div>
          <div className="text-xs text-slate-500 mt-1">Meal expenses</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Last Completed Shift KM</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {latestCompletedShift?.distanceKm != null
              ? `${latestCompletedShift.distanceKm} km`
              : '—'}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 mt-1">
            {latestCompletedShift ? latestCompletedShift.date : 'No completed shift'}
          </div>
        </div>
      </div>

      {/* Main Split: New Expense Form + Claims Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Expense Form */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Submit Allowance Claim
            </h3>
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Expense Category
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {EXPENSE_CATEGORIES.map((cat) => {
                  const selected = category === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`px-3 py-2 min-h-[44px] rounded-lg border text-xs font-medium text-left flex items-center gap-2 transition-colors cursor-pointer ${
                        selected
                          ? 'bg-emerald-50 border-emerald-600 text-emerald-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {cat === 'Petrol Allowance' ? (
                        <Fuel className="w-3.5 h-3.5 shrink-0" />
                      ) : cat === 'Food Allowance' ? (
                        <Utensils className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">{getCategoryLabel(cat)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="expense-date"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Expense Date
              </label>
              <input
                id="expense-date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            {category === 'Petrol Allowance' ? (
              <div className="space-y-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Odometer Fuel Calculation
                  </span>
                  {latestCompletedShift?.distanceKm != null && (
                    <button
                      type="button"
                      onClick={handleFillFromShift}
                      className="text-xs font-medium text-emerald-800 hover:underline cursor-pointer"
                    >
                      Use Last Shift ({latestCompletedShift.distanceKm} km)
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Distance (km)
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      required
                      value={distanceKm}
                      onChange={(e) => setDistanceKm(e.target.value)}
                      className="w-full px-2.5 py-2 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Rate (₹ / km)
                    </label>
                    <input
                      type="number"
                      min="0.5"
                      step="0.25"
                      required
                      value={ratePerKm}
                      onChange={(e) => setRatePerKm(e.target.value)}
                      className="w-full px-2.5 py-2 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
                  <span className="text-slate-600">Calculated Petrol Claim</span>
                  <span className="text-base font-bold font-mono tabular-nums text-emerald-800">
                    {formatInr(petrolCalculatedAmount)}
                  </span>
                </div>
              </div>
            ) : (
              <div>
                <label
                  htmlFor="expense-amount"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Amount (₹)
                </label>
                <input
                  id="expense-amount"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  required
                  value={manualAmount}
                  placeholder="Enter amount"
                  onChange={(e) => setManualAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            )}

            {/* Bill Photograph Upload */}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bill / Receipt Photograph
              </label>
              <div className="flex items-center gap-3">
                <label className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[42px] rounded-lg border border-dashed border-slate-300 hover:border-emerald-600 bg-slate-50 hover:bg-emerald-50/30 text-xs font-medium text-slate-700 cursor-pointer transition-colors">
                  <Camera className="w-4 h-4 text-emerald-800 shrink-0" />
                  <span className="truncate">
                    {billPhotoDataUrl
                      ? billFileName || 'Change Bill Photo'
                      : 'Capture / Upload Bill Photo'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleBillPhotoChange}
                    className="hidden"
                  />
                </label>
                {billPhotoDataUrl && (
                  <img
                    src={billPhotoDataUrl}
                    alt="Bill preview"
                    className="w-14 h-10 object-cover rounded-lg border border-emerald-400 shrink-0"
                  />
                )}
              </div>
            </div>

            {category !== 'Food Allowance' && (
              <div>
                <label
                  htmlFor="expense-notes"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Notes / Particulars
                </label>
                <textarea
                  id="expense-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={
                    category === 'Petrol Allowance'
                      ? 'Route villages covered or pump receipt note...'
                      : 'Expense details...'
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            )}

            {errorMsg && (
              <p className="text-xs text-rose-700 font-medium">{errorMsg}</p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 min-h-[44px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium cursor-pointer disabled:opacity-50"
            >
              {submitting
                ? 'Submitting Claim...'
                : `Submit ${getCategoryLabel(category)} (${formatInr(effectiveAmount)})`}
            </button>
          </form>
        </section>

        {/* Submitted Expense Claims Table */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Expense Claims Ledger
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              Approved: {formatInr(summary.approvedTotal)}
            </span>
          </div>

          {expenses.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No food or petrol allowance claims submitted yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-5">Date</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Details</th>
                    <th className="py-2.5 px-3 text-center">Bill Photo</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    <th className="py-2.5 px-3 text-right">Status</th>
                    <th className="py-2.5 px-5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {expenses.map((exp) => (
                    <tr key={exp.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {exp.date}
                      </td>
                      <td className="py-3 px-3 font-medium text-slate-900 whitespace-nowrap">
                        {getCategoryLabel(exp.category)}
                      </td>
                      <td className="py-3 px-3 text-slate-600">
                        <div>{exp.notes || '—'}</div>
                        {exp.distanceKm != null && exp.ratePerKm != null && (
                          <div className="text-[11px] font-mono tabular-nums text-slate-500">
                            {exp.distanceKm} km @ ₹{exp.ratePerKm.toFixed(2)}/km
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center">
                        {exp.billPhotoDataUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewBillModal({
                                title: `${exp.category} Bill · ${exp.date} (${formatInr(
                                  exp.amountInr
                                )})`,
                                url: exp.billPhotoDataUrl!,
                              })
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 hover:underline cursor-pointer whitespace-nowrap"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>View Bill</span>
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatInr(exp.amountInr)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-medium whitespace-nowrap ${
                          exp.status === 'Approved'
                            ? 'text-emerald-800'
                            : 'text-amber-700'
                        }`}
                      >
                        {exp.status}
                      </td>
                      <td className="py-3 px-5 text-right">
                        {exp.status === 'Submitted' ? (
                          <button
                            type="button"
                            onClick={() => onDeleteExpense(exp.id)}
                            aria-label="Delete submitted expense"
                            className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Bill Photo Preview Modal */}
      {previewBillModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewBillModal(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {previewBillModal.title}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewBillModal(null)}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-4 bg-slate-950 flex items-center justify-center">
              <img
                src={previewBillModal.url}
                alt={previewBillModal.title}
                className="max-h-[65vh] w-auto rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
