import {useState, type FormEvent} from 'react';
import {Eye, EyeOff, KeyRound, RefreshCw, Trash2, UserPlus, X} from 'lucide-react';
import type {
  GeneratedCredential,
  SheetWebhookConfig,
  UserAccount,
  UserRole,
} from '../types/fieldForce';
import {formatIstTime} from '../utils/formatters';

interface TeamManagementViewProps {
  currentUser: UserAccount;
  users: UserAccount[];
  sheetWebhookConfig?: SheetWebhookConfig;
  onSyncUsersFromSheet: () => Promise<number>;
  onCreateUser: (payload: {
    name: string;
    mobile: string;
    email?: string;
    role: UserRole;
    zone: string;
    password?: string;
  }) => Promise<GeneratedCredential>;
  onResetPassword: (userId: string, password?: string) => Promise<GeneratedCredential>;
  onUpdateUser: (
    userId: string,
    changes: {active?: boolean; petrolRatePerKm?: number; jobTitle?: string}
  ) => Promise<void>;
  onDeleteUser: (userId: string) => Promise<void>;
  onClearOperationalData: () => Promise<void>;
  onShowCredentials: (creds: GeneratedCredential[], title: string) => void;
}

function PetrolRateField({
  user,
  disabled,
  onSave,
}: {
  user: UserAccount;
  disabled: boolean;
  onSave: (rate: number) => void;
}) {
  const [value, setValue] = useState(String(user.petrolRatePerKm));
  const rate = Number(value);
  const changed = rate > 0 && rate !== user.petrolRatePerKm;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) onSave(rate);
      }}
      className="flex items-center gap-1.5"
    >
      <input
        type="number"
        min="0.01"
        max="100"
        step="0.01"
        required
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label={`Petrol rate per km for ${user.name}`}
        className="w-20 px-2 py-1.5 min-h-[34px] font-mono border border-slate-200 rounded-lg"
      />
      {changed && (
        <button
          type="submit"
          disabled={disabled}
          className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-medium cursor-pointer disabled:opacity-50"
        >
          Save
        </button>
      )}
    </form>
  );
}

function JobTitleField({
  user,
  disabled,
  onSave,
}: {
  user: UserAccount;
  disabled: boolean;
  onSave: (jobTitle: string) => void;
}) {
  const [value, setValue] = useState(user.jobTitle || '');
  const next = value.trim();
  const changed = next !== (user.jobTitle || '');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) onSave(next);
      }}
      className="flex items-center gap-1.5"
    >
      <input
        type="text"
        maxLength={60}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={user.role}
        aria-label={`Job title for ${user.name}`}
        className="w-44 px-2 py-1.5 min-h-[34px] border border-slate-200 rounded-lg"
      />
      {changed && (
        <button
          type="submit"
          disabled={disabled}
          className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-medium cursor-pointer disabled:opacity-50"
        >
          Save
        </button>
      )}
    </form>
  );
}

export function TeamManagementView({
  currentUser,
  users,
  sheetWebhookConfig,
  onSyncUsersFromSheet,
  onCreateUser,
  onResetPassword,
  onUpdateUser,
  onDeleteUser,
  onClearOperationalData,
  onShowCredentials,
}: TeamManagementViewProps) {
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('Field Executive');
  const [zone, setZone] = useState('Nashik Field Cluster');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [creating, setCreating] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<UserAccount | null>(null);
  const [customPassword, setCustomPassword] = useState('');
  const [showCustomPassword, setShowCustomPassword] = useState(false);
  const [passwordModalError, setPasswordModalError] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const handleSyncSheet = async () => {
    setError(null);
    setSyncNotice(null);
    setSyncingSheet(true);
    try {
      const count = await onSyncUsersFromSheet();
      setSyncNotice(`Synced ${count} active user(s) from the Google Sheet Users tab.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to sync Users tab from Google Sheets.'
      );
    } finally {
      setSyncingSheet(false);
    }
  };

  const handleAddUser = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !mobile.trim()) {
      setError('Name and mobile number are required.');
      return;
    }
    const trimmedPw = newUserPassword.trim();
    if (trimmedPw && trimmedPw.length < 6) {
      setError('Custom password must be at least 6 characters.');
      return;
    }
    setCreating(true);
    try {
      const cred = await onCreateUser({
        name: name.trim(),
        mobile: mobile.trim(),
        email: email.trim() || undefined,
        role,
        zone: zone.trim() || 'Nashik Field Cluster',
        password: trimmedPw || undefined,
      });
      setName('');
      setMobile('');
      setEmail('');
      setNewUserPassword('');
      setShowNewUserPassword(false);
      onShowCredentials([cred], `Account Created · ${cred.name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add user.');
    } finally {
      setCreating(false);
    }
  };

  const openPasswordModal = (user: UserAccount) => {
    setPasswordTarget(user);
    setCustomPassword('');
    setShowCustomPassword(false);
    setPasswordModalError(null);
  };

  const handleSavePassword = async (mode: 'custom' | 'generate') => {
    if (!passwordTarget) return;
    const target = passwordTarget;
    setPasswordModalError(null);
    setError(null);
    const trimmed = customPassword.trim();
    if (mode === 'custom' && trimmed.length < 6) {
      setPasswordModalError('Password must be at least 6 characters.');
      return;
    }
    setBusyUserId(target.id);
    try {
      const cred = await onResetPassword(
        target.id,
        mode === 'custom' ? trimmed : undefined
      );
      setPasswordTarget(null);
      setCustomPassword('');
      onShowCredentials(
        [cred],
        mode === 'custom'
          ? `Password Updated · ${target.name}`
          : `New Password · ${target.name}`
      );
    } catch (err) {
      setPasswordModalError(
        err instanceof Error ? err.message : 'Unable to update password.'
      );
    } finally {
      setBusyUserId(null);
    }
  };

  const handleUpdate = async (
    user: UserAccount,
    changes: Parameters<typeof onUpdateUser>[1]
  ) => {
    setError(null);
    setBusyUserId(user.id);
    try {
      await onUpdateUser(user.id, changes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update user.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRemove = async (user: UserAccount) => {
    setError(null);
    setBusyUserId(user.id);
    try {
      await onDeleteUser(user.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove user.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleConfirmClear = async () => {
    setClearing(true);
    setError(null);
    try {
      await onClearOperationalData();
      setConfirmClearOpen(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to clear operational data.'
      );
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Team Users &amp; Data Reset
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Maintain staff in the Google Sheet <strong>Users</strong> tab
            (Name, Phone Number, Password, Role). Passwords are stored only as
            hashes in Firestore, never sent to browsers, and a Sheet row cannot
            promote an account to Admin.
          </p>
        </div>
        <button
          type="button"
          disabled={syncingSheet || !sheetWebhookConfig?.appsScriptUrl}
          onClick={handleSyncSheet}
          className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncingSheet ? 'animate-spin' : ''}`} />
          <span>{syncingSheet ? 'Syncing Sheet...' : 'Sync Users from Sheet'}</span>
        </button>
      </div>

      {syncNotice && (
        <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-800">
          {syncNotice}
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs font-medium text-rose-800">
          {error}
        </div>
      )}

      {/* Existing Users Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Registered Users ({users.length})
          </h3>
          {sheetWebhookConfig?.lastUsersSyncAt ? (
            <span className="text-[11px] font-mono text-emerald-700">
              Users sheet synced: {formatIstTime(sheetWebhookConfig.lastUsersSyncAt)} IST
            </span>
          ) : sheetWebhookConfig?.lastUsersSyncError ? (
            <span className="text-[11px] text-amber-700">
              {sheetWebhookConfig.lastUsersSyncError}
            </span>
          ) : null}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-5">Name</th>
                <th className="py-2.5 px-3">Role</th>
                <th className="py-2.5 px-3">Job Title</th>
                <th className="py-2.5 px-3">Mobile / Login</th>
                <th className="py-2.5 px-3">Zone</th>
                <th className="py-2.5 px-3">Petrol ₹ / km</th>
                <th className="py-2.5 px-3">Password</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {users.map((u) => {
                const isSelf = u.id === currentUser.id;
                const busy = busyUserId === u.id;
                return (
                  <tr key={u.id} className="hover:bg-slate-50/60">
                    <td className="py-3 px-5">
                      <div className="font-semibold text-slate-900">
                        {u.name}
                      </div>
                      {u.email && (
                        <div className="text-[11px] font-mono text-slate-500">
                          {u.email}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 font-medium text-slate-700">
                      <div>{u.role}</div>
                      {u.source === 'sheet' && (
                        <div className="text-[10px] text-emerald-700 font-normal">
                          From Sheet
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <JobTitleField
                        key={u.jobTitle || ''}
                        user={u}
                        disabled={busy}
                        onSave={(jobTitle) => handleUpdate(u, {jobTitle})}
                      />
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-700">
                      {u.mobile}
                    </td>
                    <td className="py-3 px-3 text-slate-600">{u.zone}</td>
                    <td className="py-3 px-3">
                      <PetrolRateField
                        key={u.petrolRatePerKm}
                        user={u}
                        disabled={busy}
                        onSave={(petrolRatePerKm) => handleUpdate(u, {petrolRatePerKm})}
                      />
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={
                          u.hasPassword
                            ? 'text-emerald-700 font-medium'
                            : 'text-amber-700 font-medium'
                        }
                      >
                        {u.hasPassword ? 'Configured' : 'Pending'}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={
                          u.active
                            ? 'text-emerald-700 font-medium'
                            : 'text-slate-400 font-medium'
                        }
                      >
                        {u.active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-3 px-5">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openPasswordModal(u)}
                          hidden={u.id === 'usr-admin'}
                          className="[&[hidden]]:hidden inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <KeyRound className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Set Password</span>
                        </button>
                        {!isSelf && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleUpdate(u, {active: !u.active})}
                              className="px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                            >
                              {u.active ? 'Deactivate' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRemove(u)}
                              aria-label={`Remove ${u.name}`}
                              className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Add Team User Form */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4">
          <UserPlus className="w-4 h-4 text-emerald-800" />
          <h3 className="text-sm font-semibold text-slate-900">Add New User</h3>
        </div>
        <form
          onSubmit={handleAddUser}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Full Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Rohan Patil"
              className="w-full px-3 py-2 min-h-[40px] text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Mobile Number
            </label>
            <input
              type="tel"
              required
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              placeholder="+91 98220 00000"
              className="w-full px-3 py-2 min-h-[40px] text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Email (Optional)
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Optional"
              className="w-full px-3 py-2 min-h-[40px] text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Role
            </label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full px-3 py-2 min-h-[40px] text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="Field Executive">Field Executive</option>
              <option value="Admin">Admin</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Zone
            </label>
            <input
              type="text"
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              className="w-full px-3 py-2 min-h-[40px] text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Password (Optional — leave blank to auto-generate)
            </label>
            <div className="relative">
              <input
                type={showNewUserPassword ? 'text' : 'password'}
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                minLength={6}
                maxLength={128}
                autoComplete="new-password"
                placeholder="Min 6 characters or leave blank"
                className="w-full px-3 py-2 pr-10 min-h-[40px] text-sm border border-slate-200 rounded-lg"
              />
              <button
                type="button"
                onClick={() => setShowNewUserPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label={showNewUserPassword ? 'Hide password' : 'Show password'}
              >
                {showNewUserPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
          <div>
            <button
              type="submit"
              disabled={creating}
              className="w-full min-h-[40px] px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {creating ? 'Adding...' : 'Add User'}
            </button>
          </div>
        </form>
      </section>

      {/* Clear Operational Data */}
      <section className="bg-white border border-rose-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Clear Operational Data
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            Removes all shifts, farmers, vineyard plots, visits, expenses, and
            photos from Firestore while keeping all user accounts intact. Sheet
            tabs are not cleared automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setConfirmClearOpen(true)}
          className="px-4 py-2 min-h-[40px] rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
        >
          Clear All Data
        </button>
      </section>

      {confirmClearOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Clear all operational records?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              This will permanently delete all shifts, farmers, plots, visits,
              expenses, photos, and route points from Firestore. User accounts
              and existing Google Sheet rows are kept.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearing}
                onClick={handleConfirmClear}
                className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {clearing ? 'Clearing...' : 'Yes, Clear All Data'}
              </button>
            </div>
          </div>
        </div>
      )}
      {passwordTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSavePassword('custom');
            }}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Set Password · {passwordTarget.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 font-mono">
                  Login: {passwordTarget.email || passwordTarget.mobile}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPasswordTarget(null)}
                aria-label="Close"
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Enter a custom password (at least 6 characters) or generate a
              random one. Existing sessions for this user will be signed out and
              any failed-login lock will be cleared.
            </p>

            <div>
              <label
                htmlFor="custom-user-password"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Custom Password
              </label>
              <div className="relative">
                <input
                  id="custom-user-password"
                  type={showCustomPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  autoFocus
                  value={customPassword}
                  onChange={(e) => setCustomPassword(e.target.value)}
                  maxLength={128}
                  placeholder="Enter at least 6 characters"
                  className="w-full px-3 py-2.5 pr-10 min-h-[42px] text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
                <button
                  type="button"
                  onClick={() => setShowCustomPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showCustomPassword ? 'Hide password' : 'Show password'}
                >
                  {showCustomPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {passwordModalError && (
              <p className="text-xs font-medium text-rose-700">
                {passwordModalError}
              </p>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-2">
              <button
                type="button"
                disabled={busyUserId === passwordTarget.id}
                onClick={() => void handleSavePassword('generate')}
                className="px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer disabled:opacity-50"
              >
                Generate Random
              </button>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPasswordTarget(null)}
                  className="px-3.5 py-2 min-h-[40px] text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyUserId === passwordTarget.id || customPassword.trim().length < 6}
                  className="px-4 py-2 min-h-[40px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {busyUserId === passwordTarget.id ? 'Saving...' : 'Save Password'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
