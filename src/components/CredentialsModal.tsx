import {useState} from 'react';
import {Check, Copy, KeyRound, X} from 'lucide-react';
import type {GeneratedCredential} from '../types/fieldForce';

interface CredentialsModalProps {
  credentials: GeneratedCredential[];
  title?: string;
  onClose: () => void;
}

export function CredentialsModal({
  credentials,
  title = 'Temporary Passwords Generated',
  onClose,
}: CredentialsModalProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (credentials.length === 0) return null;

  const copyText = async (text: string, key: string) => {
    let copied = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (!copied) {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleCopyAll = () => {
    const summary = credentials
      .map(
        (c) =>
          `${c.name} (${c.role})\nLogin: ${c.loginId}\nPassword: ${c.temporaryPassword}`
      )
      .join('\n\n');
    void copyText(summary, 'ALL');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 truncate">
                {title}
              </h3>
              <p className="text-xs text-slate-500">
                Save or share now — passwords are only shown once.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          <p className="text-xs text-slate-600 leading-relaxed">
            Passwords are stored securely as hashes on the server. Copy these
            temporary credentials now to share with your field executives. You
            can generate new ones anytime from the <strong>Team</strong> tab.
          </p>

          <div className="space-y-2.5">
            {credentials.map((cred) => (
              <div
                key={cred.userId}
                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/80 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {cred.name}
                    </div>
                    <div className="text-[11px] text-slate-500">{cred.role}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        `Name: ${cred.name}\nLogin: ${cred.loginId}\nPassword: ${cred.temporaryPassword}`,
                        cred.userId
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    {copiedKey === cred.userId ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs">
                  <div className="bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
                    <span className="text-slate-500 block text-[10px]">
                      Login ID
                    </span>
                    <span className="font-mono font-medium text-slate-900">
                      {cred.loginId}
                    </span>
                  </div>
                  <div className="bg-white border border-emerald-200 rounded-md px-2.5 py-1.5">
                    <span className="text-emerald-700 block text-[10px]">
                      Temporary Password
                    </span>
                    <span className="font-mono font-bold text-emerald-900 select-all">
                      {cred.temporaryPassword}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 flex items-center justify-between gap-3 bg-slate-50/50">
          {credentials.length > 1 ? (
            <button
              type="button"
              onClick={handleCopyAll}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer"
            >
              {copiedKey === 'ALL' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Copied All</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy All</span>
                </>
              )}
            </button>
          ) : (
            <div />
          )}

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 min-h-[40px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
