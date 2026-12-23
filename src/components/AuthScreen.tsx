import {useState, type FormEvent} from 'react';
import {Eye, EyeOff, Lock, ShieldCheck, Smartphone} from 'lucide-react';
import type {GeneratedCredential, UserAccount} from '../types/fieldForce';

interface AuthScreenProps {
  needsAdminSetup: boolean;
  adminEmail: string;
  sheetUsersError?: string;
  onSetupAdmin: (password: string) => Promise<{
    token: string;
    user: UserAccount;
    generatedCredentials: GeneratedCredential[];
  }>;
  onLogin: (
    identifier: string,
    password: string
  ) => Promise<{token: string; user: UserAccount}>;
}

export function AuthScreen({
  needsAdminSetup,
  adminEmail,
  sheetUsersError,
  onSetupAdmin,
  onLogin,
}: AuthScreenProps) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSetupSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.trim().length < 6) {
      setError('Admin password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await onSetupAdmin(password.trim());
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to complete admin setup.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!identifier.trim() || !password) {
      setError('Enter your mobile number or email and password.');
      return;
    }
    setSubmitting(true);
    try {
      await onLogin(identifier.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid login details.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-1.5">
          <div className="text-2xl font-bold tracking-tight text-slate-900">
            VitiForce
          </div>
          <p className="text-xs text-slate-600">
            Grape Export Field Force · Plot &amp; Visit Monitoring
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          {needsAdminSetup ? (
            <>
              <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h1 className="text-sm font-semibold text-slate-900">
                    First-Time Admin Setup
                  </h1>
                  <p className="text-xs text-slate-500">
                    Set the Admin password to activate the workspace.
                  </p>
                </div>
              </div>

              <form onSubmit={handleSetupSubmit} className="p-6 space-y-4">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
                  <div>
                    Admin Account:{' '}
                    <strong className="font-mono text-slate-900">
                      {adminEmail}
                    </strong>
                  </div>
                  <div className="text-slate-500">
                    Random temporary passwords will automatically be generated
                    for <strong>Shahrukh Shaikh</strong> and{' '}
                    <strong>Mahesh Jadhav</strong> and shown once after setup.
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-admin-password"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Create Admin Password
                  </label>
                  <div className="relative">
                    <input
                      id="setup-admin-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full px-3 py-2.5 pr-10 min-h-[44px] text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-admin-confirm"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Confirm Admin Password
                  </label>
                  <input
                    id="setup-admin-confirm"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full px-3 py-2.5 min-h-[44px] text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                {error && (
                  <p className="text-xs font-medium text-rose-700">{error}</p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
                >
                  {submitting
                    ? 'Setting up...'
                    : 'Activate Admin & Generate Team Passwords'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h1 className="text-sm font-semibold text-slate-900">
                    Sign In to VitiForce
                  </h1>
                  <p className="text-xs text-slate-500">
                    Sign in with the phone number and password listed in your
                    Users sheet (or Admin email).
                  </p>
                </div>
              </div>

              <form onSubmit={handleLoginSubmit} className="p-6 space-y-4">
                <div>
                  <label
                    htmlFor="login-identifier"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Mobile Number or Email
                  </label>
                  <div className="relative">
                    <Smartphone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-identifier"
                      type="text"
                      autoComplete="username"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="e.g. 7028606085 or email"
                      className="w-full pl-9 pr-3 py-2.5 min-h-[44px] text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full px-3 py-2.5 pr-10 min-h-[44px] text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {error && (
                  <p className="text-xs font-medium text-rose-700">{error}</p>
                )}

                {!error && sheetUsersError && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800 leading-relaxed">
                    Users sheet not connected yet: {sheetUsersError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Signing in...' : 'Sign In'}
                </button>
              </form>
            </>
          )}
        </div>

        <p className="text-center text-[11px] text-slate-500">
          Need a password reset? Contact your Admin to generate a new temporary
          password from the Team tab.
        </p>
      </div>
    </div>
  );
}
