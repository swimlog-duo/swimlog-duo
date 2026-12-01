import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, WifiOff } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { useSwimData } from '../../hooks/useSwimData';
import type { OutboxItem } from '../../types/domain';
import { ConflictResolverModal } from '../sync/ConflictResolverModal';

export const OfflineSyncBanner: React.FC = () => {
  const { session } = useAuth();
  const isOnline = useOnlineStatus();
  const {
    pendingCount,
    conflictItems,
    errorItems,
    isSyncing,
    lastSyncMessage,
    lastSyncKind,
    syncNow,
    retryErroredItem,
    retryAllErroredItems,
  } = useSwimData();
  const [activeConflict, setActiveConflict] = useState<OutboxItem | null>(null);

  const showBanner =
    !isOnline ||
    session?.offlineFallback ||
    pendingCount > 0 ||
    conflictItems.length > 0 ||
    errorItems.length > 0 ||
    (lastSyncMessage !== null && lastSyncKind === 'error');

  if (!showBanner) return null;

  return (
    <>
      <div className="no-print mb-4 space-y-2.5">
        {!isOnline && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3 text-sm text-[var(--status-warning-text)]">
            <div className="flex items-center gap-2.5 min-w-0">
              <WifiOff className="h-4 w-4 shrink-0" />
              <span className="leading-relaxed">
                オフラインモード — 変更はこの端末に保存され、通信回復後に自動同期されます。
              </span>
            </div>
            {pendingCount > 0 && (
              <span className="font-mono-num text-xs font-bold shrink-0">
                未送信 {pendingCount}件
              </span>
            )}
          </div>
        )}

        {isOnline && pendingCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-3 text-sm text-[var(--text-primary)]">
            <div className="flex items-center gap-2.5 min-w-0">
              <RefreshCw
                className={`h-4 w-4 shrink-0 text-[var(--accent)] ${
                  isSyncing ? 'animate-spin' : ''
                }`}
              />
              <span>
                未送信のデータが <strong className="font-mono-num">{pendingCount}</strong> 件あります（端末に保存済み）。
              </span>
            </div>
            <button
              type="button"
              onClick={() => void syncNow()}
              disabled={isSyncing}
              className="aquvia-btn-primary inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 py-2 text-xs disabled:opacity-50 whitespace-nowrap"
            >
              {isSyncing ? '同期中...' : '今すぐ同期'}
            </button>
          </div>
        )}

        {conflictItems.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-sm text-[var(--status-danger-text)]">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  同じ記録への変更が重なりました（{conflictItems.length}件）
                </p>
                <p className="text-xs opacity-90 mt-0.5">
                  双方の内容を保持しています。どちらを残すか確認してください。
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveConflict(conflictItems[0])}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-700 whitespace-nowrap"
            >
              競合を確認・解決
            </button>
          </div>
        )}

        {errorItems.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3 text-sm text-[var(--status-warning-text)]">
            <div className="space-y-0.5 min-w-0 flex-1">
              <p className="font-semibold">
                送信に失敗したデータがあります（{errorItems.length}件 · 端末に保存済み）
              </p>
              <p className="text-xs break-words opacity-90">{errorItems[0].last_error}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {errorItems.length > 1 ? (
                <button
                  type="button"
                  disabled={isSyncing || !isOnline}
                  onClick={() => void retryAllErroredItems()}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--status-warning-border)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--status-warning-text)] transition hover:bg-[var(--bg-elevated)] disabled:opacity-50 whitespace-nowrap"
                >
                  すべて再試行
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSyncing || !isOnline}
                  onClick={() => void retryErroredItem(errorItems[0])}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--status-warning-border)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--status-warning-text)] transition hover:bg-[var(--bg-elevated)] disabled:opacity-50 whitespace-nowrap"
                >
                  再試行
                </button>
              )}
            </div>
          </div>
        )}

        {lastSyncMessage &&
          isOnline &&
          pendingCount === 0 &&
          conflictItems.length === 0 &&
          errorItems.length === 0 &&
          (session?.offlineFallback || lastSyncKind === 'error') && (
            <div className="aquvia-surface flex items-center gap-2.5 rounded-2xl px-4 py-2.5 text-xs text-[var(--text-secondary)]">
              <CheckCircle2 className="h-4 w-4 text-[var(--accent)] shrink-0" />
              <span>{lastSyncMessage}</span>
            </div>
          )}
      </div>

      {activeConflict && (
        <ConflictResolverModal
          item={activeConflict}
          onClose={() => setActiveConflict(null)}
        />
      )}
    </>
  );
};
