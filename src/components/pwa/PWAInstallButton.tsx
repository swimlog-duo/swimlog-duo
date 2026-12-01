import React, { useState } from 'react';
import { Download, Share, PlusSquare, X } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="aquvia-btn-primary inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm active:scale-[0.98] whitespace-nowrap shrink-0"
      >
        <Download className="h-4 w-4" />
        <span>{compact ? 'アプリ化' : 'ホーム画面に追加'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="aquvia-btn-secondary inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-sm whitespace-nowrap shrink-0"
        >
          <Share className="h-4 w-4 text-[var(--accent)]" />
          <span>{compact ? 'iPhoneに追加' : 'iPhoneホーム画面に追加'}</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-pwa-guide-title"
          >
            <div className="aquvia-surface aquvia-flow-surface w-full max-w-sm rounded-2xl p-6 shadow-[var(--shadow-elevated)]">
              <div className="relative z-10">
                <div className="flex items-center justify-between gap-4">
                  <h3
                    id="ios-pwa-guide-title"
                    className="text-lg font-bold text-[var(--text-primary)]"
                  >
                    iPhoneホーム画面に追加
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowIOSGuide(false)}
                    aria-label="閉じる"
                    className="tap-target flex items-center justify-center rounded-xl text-[var(--text-muted)] transition hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
                <p className="mt-2 text-sm text-[var(--text-secondary)]">
                  Safari からホーム画面に追加すると、オフライン時でもアプリのように起動できます。
                </p>
                <ol className="mt-4 space-y-3 text-sm text-[var(--text-primary)]">
                  <li className="flex items-start gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] font-mono-num text-xs font-bold text-[var(--accent)]">
                      1
                    </span>
                    <span>
                      画面下部（または上部）の <strong>共有</strong>{' '}
                      <Share className="inline h-4 w-4 text-[var(--accent)]" /> ボタンをタップします。
                    </span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] font-mono-num text-xs font-bold text-[var(--accent)]">
                      2
                    </span>
                    <span>
                      メニューから <strong>ホーム画面に追加</strong>{' '}
                      <PlusSquare className="inline h-4 w-4 text-[var(--accent)]" /> を選び、右上の「追加」をタップします。
                    </span>
                  </li>
                </ol>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="aquvia-btn-primary mt-6 w-full min-h-[44px] rounded-xl py-2.5 text-sm"
                >
                  わかりました
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
