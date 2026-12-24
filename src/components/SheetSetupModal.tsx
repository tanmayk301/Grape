import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  FileCode2,
  MapPin,
  RefreshCw,
  Save,
  Sheet,
  X,
} from 'lucide-react';
import type { SheetWebhookConfig } from '../types/fieldForce';
import { formatIstTime } from '../utils/formatters';
import {
  GOOGLE_APPS_SCRIPT_CODE_GS,
  GOOGLE_SHEET_MAP_DIALOG_HTML,
} from '../utils/googleSheetScripts';

interface SheetSetupModalProps {
  open: boolean;
  config?: SheetWebhookConfig;
  onClose: () => void;
  onSaveUrl: (appsScriptUrl: string) => Promise<void>;
  onSyncNow: (appsScriptUrl: string, full?: boolean) => Promise<void>;
}

export const SheetSetupModal: React.FC<SheetSetupModalProps> = ({
  open,
  config,
  onClose,
  onSaveUrl,
  onSyncNow,
}) => {
  const [url, setUrl] = useState(config?.appsScriptUrl || '');
  const [activeTab, setActiveTab] = useState<'code_gs' | 'map_html'>('code_gs');
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [copiedFile, setCopiedFile] = useState<'code_gs' | 'map_html' | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setUrl(config?.appsScriptUrl || '');
      setStatusMessage(null);
    }
  }, [open, config?.appsScriptUrl]);

  if (!open) return null;

  const handleCopy = async (target: 'code_gs' | 'map_html') => {
    const content =
      target === 'code_gs' ? GOOGLE_APPS_SCRIPT_CODE_GS : GOOGLE_SHEET_MAP_DIALOG_HTML;
    let copiedOk = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(content);
        copiedOk = true;
      } catch {
        copiedOk = false;
      }
    }
    if (!copiedOk) {
      const textarea = document.createElement('textarea');
      textarea.value = content;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '0';
      textarea.style.left = '0';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, content.length);
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedFile(target);
    setTimeout(() => setCopiedFile(null), 2200);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMessage(null);
    try {
      await onSaveUrl(url.trim());
      setStatusMessage(
        url.trim()
          ? 'Webhook URL saved and initial sync triggered.'
          : 'Webhook URL cleared.'
      );
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : 'Unable to save Apps Script URL.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSyncNow = async (full: boolean) => {
    if (!url.trim()) return;
    setSyncing(true);
    setStatusMessage(null);
    try {
      await onSyncNow(url.trim(), full);
      setStatusMessage(
        full
          ? 'Every record was sent to the Sheet again.'
          : 'New and changed records were sent to the Sheet.'
      );
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : 'Failed to push data to Apps Script URL.'
      );
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-950 text-white flex items-center justify-center shrink-0">
              <Sheet className="w-4 h-4 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                "Grape Monitoring" Google Sheet · Auto-Sync & Map Script
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Reads Users directly from your Sheet (Name, Phone Number, Password, Role), syncs all 5 operational tabs, saves photos to Drive, and includes a Live Map
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Close setup modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 overflow-y-auto space-y-5">
          {/* Step 1: Apps Script Web App URL */}
          <form
            onSubmit={handleSave}
            className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                  Google Apps Script Web App URL (Auto-Sync Endpoint)
                </label>
                <p className="text-xs text-slate-500 mt-0.5">
                  Uses POST with <span className="font-mono">SHEET_SYNC_SECRET</span> in the JSON body (never in the URL). Updates rows by record ID without clearing tabs.
                </p>
              </div>
              {config?.lastAutoSyncAt && (
                <span className="text-[11px] font-mono text-emerald-700 whitespace-nowrap shrink-0">
                  Last sync: {formatIstTime(config.lastAutoSyncAt)} IST
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                className="flex-1 min-h-[42px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-emerald-600"
              />
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Auto-Sync URL'}
              </button>
              <button
                type="button"
                disabled={syncing || !url.trim()}
                onClick={() => handleSyncNow(false)}
                className="min-h-[42px] px-3.5 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Sending...' : 'Sync Now'}
              </button>
            </div>

            <p className="text-xs text-slate-500">
              Only new and changed records are sent. If rows were deleted from the Sheet,{' '}
              <button
                type="button"
                disabled={syncing || !url.trim()}
                onClick={() => handleSyncNow(true)}
                className="font-semibold text-emerald-800 underline cursor-pointer disabled:opacity-50"
              >
                sync everything again
              </button>
              . This reads every record, so use it only when needed.
            </p>

            {statusMessage && (
              <p className="text-xs font-medium text-emerald-700">{statusMessage}</p>
            )}
            {config?.lastError && (
              <p className="text-xs font-medium text-amber-700">
                Last sync note: {config.lastError}
              </p>
            )}
            {config?.lastUsersSyncError && (
              <p className="text-xs font-medium text-amber-700">
                Users sheet sync note: {config.lastUsersSyncError}
              </p>
            )}
            {config?.lastUsersSyncStatus === 'Synced' && (
              <p className="text-xs font-medium text-emerald-700">
                Users tab connected: {config.usersSyncCount || 0} active account(s) loaded directly from your sheet.
              </p>
            )}
          </form>

          {/* Quick 4-step guide */}
          <div className="border border-slate-200 rounded-xl p-4 bg-white">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2.5">
              How to Connect Your "Grape Monitoring" Google Sheet (No Manual Column Setup Needed)
            </h3>
            <ol className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-600">
              <li className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                <strong className="text-slate-900">1. Open Extensions → Apps Script:</strong> Inside your{' '}
                <span className="font-semibold text-slate-800">"Grape Monitoring"</span> Google Sheet, click{' '}
                <span className="font-mono text-[11px] text-slate-800">Extensions → Apps Script</span>.
              </li>
              <li className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                <strong className="text-slate-900">2. Paste Code.gs & MapDialog.html:</strong> Copy{' '}
                <span className="font-mono text-[11px] text-slate-800">Code.gs</span> into the default script file, then click{' '}
                <span className="font-mono text-[11px] text-slate-800">+ → HTML</span> named{' '}
                <span className="font-mono text-[11px] text-slate-800">MapDialog</span> and paste the HTML below.
              </li>
              <li className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                <strong className="text-slate-900">3. Set SHEET_SYNC_SECRET:</strong> In Apps Script, open{' '}
                <span className="font-mono text-[11px] text-slate-800">Project Settings → Script Properties</span>, add key{' '}
                <span className="font-mono text-[11px] text-slate-800">SHEET_SYNC_SECRET</span>, and add the exact same value in app Secrets.
              </li>
              <li className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                <strong className="text-slate-900">4. Deploy &amp; Users Tab:</strong> Deploy as Web app (<em>Execute as: Me</em>, <em>Who has access: Anyone</em>). Keep{' '}
                <span className="font-mono text-[11px] text-slate-800">Name, Phone Number, Password, Role</span> in <span className="font-mono text-[11px] text-slate-800">Users</span>; passwords are stored only as hashes in Firestore and Sheet rows cannot grant Admin access.
              </li>
            </ol>
          </div>

          {/* Script Selector Tabs + Copy Code */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="bg-slate-100 px-3 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('code_gs')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    activeTab === 'code_gs'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  1. Code.gs (Auto-Tabs + Drive Photos)
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('map_html')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    activeTab === 'map_html'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  2. MapDialog.html (Backend Sheet Map)
                </button>
              </div>

              <button
                type="button"
                onClick={() => handleCopy(activeTab)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedFile === activeTab ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy {activeTab === 'code_gs' ? 'Code.gs' : 'MapDialog.html'}
                  </>
                )}
              </button>
            </div>

            <pre className="p-4 bg-slate-950 text-slate-100 text-[11px] font-mono leading-relaxed overflow-x-auto max-h-64">
              {activeTab === 'code_gs'
                ? GOOGLE_APPS_SCRIPT_CODE_GS
                : GOOGLE_SHEET_MAP_DIALOG_HTML}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
