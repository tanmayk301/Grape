import {useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Check, Copy, Download, Share2, Smartphone, X} from 'lucide-react';
import {usePWAInstall} from '../utils/usePWAInstall';

function getShareAppUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return '';
}

function copyTextFallback(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function PWAInstallButton() {
  const {isInstallable, isInstalled, install} = usePWAInstall();
  const [modalOpen, setModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  const shareUrl = getShareAppUrl();

  const handleCopyLink = async () => {
    let success = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        success = true;
      } catch {
        success = copyTextFallback(shareUrl);
      }
    } else {
      success = copyTextFallback(shareUrl);
    }

    if (!success && urlInputRef.current) {
      urlInputRef.current.focus();
      urlInputRef.current.select();
      try {
        document.execCommand('copy');
        success = true;
      } catch {
        // Still leave selected so user can press Ctrl+C
      }
    }

    if (urlInputRef.current) {
      urlInputRef.current.focus();
      urlInputRef.current.select();
    }

    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'VitiForce · Grape Export Field Force App',
          text: 'Open VitiForce on your phone to log Start/End Day odometer KM, farmer plots, visits, and expenses:',
          url: shareUrl,
        });
        return;
      } catch {
        // Fall back to copy
      }
    }
    await handleCopyLink();
  };

  const modalContent =
    modalOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs overflow-y-auto flex items-start sm:items-center justify-center p-4 sm:p-6"
            onClick={() => setModalOpen(false)}
          >
            <div
              className="w-full max-w-lg my-auto rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-emerald-950 text-emerald-300 flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-slate-900 truncate">
                      Open on Phone &amp; Share with Testers
                    </h3>
                    <p className="text-xs text-slate-500 truncate">
                      Copy the link below to open on Android or iPhone
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer shrink-0"
                  aria-label="Close modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
                {/* Shareable Tester Link Box */}
                <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="share-app-url-input"
                      className="block text-xs font-bold uppercase tracking-wider text-emerald-950"
                    >
                      Shareable Mobile Web App URL
                    </label>
                    {copied && (
                      <span className="text-xs font-semibold text-emerald-700">
                        Copied to clipboard!
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="share-app-url-input"
                      ref={urlInputRef}
                      type="text"
                      readOnly
                      value={shareUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      onClick={(e) => e.currentTarget.select()}
                      className="flex-1 min-h-[42px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-emerald-600 select-all"
                    />
                    <button
                      type="button"
                      onClick={handleCopyLink}
                      className="min-h-[42px] px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copied ? (
                        <>
                          <Check className="w-4 h-4" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4" />
                          <span>Copy Link</span>
                        </>
                      )}
                    </button>
                    {typeof navigator !== 'undefined' && 'share' in navigator && (
                      <button
                        type="button"
                        onClick={handleNativeShare}
                        className="min-h-[42px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>Share</span>
                      </button>
                    )}
                  </div>

                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Tip: Click <strong>Copy Link</strong> (or click the link box and press{' '}
                    <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded text-[10px] font-mono">
                      Ctrl+C
                    </kbd>
                    ). Also make sure the app is shared via the top-right{' '}
                    <strong className="text-slate-800">Share</strong> button in AI Studio so
                    external testers can open it on their phones.
                  </p>
                </div>

                {/* Direct Install Button when supported */}
                {isInstallable && !isInstalled && (
                  <button
                    type="button"
                    onClick={install}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Install VitiForce App on This Device Now</span>
                  </button>
                )}

                {/* Phone Installation Instructions */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      Android Phone (Chrome)
                    </div>
                    <ol className="text-slate-600 space-y-1 list-decimal list-inside">
                      <li>Open the link above in Chrome on your phone.</li>
                      <li>
                        Tap the <strong>⋮ menu</strong> (top-right) and select{' '}
                        <strong>Add to Home screen / Install app</strong>.
                      </li>
                      <li>
                        Launch <strong>VitiForce</strong> from your phone home screen like a
                        native app.
                      </li>
                    </ol>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      iPhone / iPad (Safari)
                    </div>
                    <ol className="text-slate-600 space-y-1 list-decimal list-inside">
                      <li>Open the link above in Safari on your iPhone.</li>
                      <li>
                        Tap the <strong>Share</strong> icon at the bottom of Safari.
                      </li>
                      <li>
                        Scroll down and tap <strong>Add to Home Screen</strong>.
                      </li>
                    </ol>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
      >
        <Smartphone className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
        <span className="hidden sm:inline">Phone App &amp; Share</span>
        <span className="sm:hidden">Share</span>
      </button>

      {modalContent}
    </>
  );
}
