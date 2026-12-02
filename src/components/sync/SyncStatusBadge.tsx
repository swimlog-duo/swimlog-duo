import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, XCircle } from 'lucide-react';
import type { RecordSyncState } from '../../lib/outboxOverlay';

interface SyncStatusBadgeProps {
  state: RecordSyncState;
  compact?: boolean;
  className?: string;
}

export const SyncStatusBadge: React.FC<SyncStatusBadgeProps> = ({
  state,
  compact = false,
  className = '',
}) => {
  switch (state) {
    case 'synced':
      return (
        <span
          className={`inline-flex items-center gap-1 rounded-full border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-success-text)] whitespace-nowrap ${className}`}
        >
          <CheckCircle2 className="h-3 w-3 shrink-0" />
          <span>同期済み</span>
        </span>
      );
    case 'syncing':
      return (
        <span
          className={`inline-flex items-center gap-1 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] whitespace-nowrap ${className}`}
        >
          <RefreshCw className="h-3 w-3 shrink-0 animate-spin" />
          <span>送信中...</span>
        </span>
      );
    case 'pending':
      return (
        <span
          className={`inline-flex items-center gap-1 rounded-full border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-warning-text)] whitespace-nowrap ${className}`}
        >
          <Clock className="h-3 w-3 shrink-0" />
          <span>{compact ? '同期待ち' : '同期待ち（端末保存済み）'}</span>
        </span>
      );
    case 'error':
      return (
        <span
          className={`inline-flex items-center gap-1 rounded-full border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-danger-text)] whitespace-nowrap ${className}`}
        >
          <XCircle className="h-3 w-3 shrink-0" />
          <span>{compact ? '送信失敗' : '送信失敗（端末保存済み）'}</span>
        </span>
      );
    case 'conflict':
      return (
        <span
          className={`inline-flex items-center gap-1 rounded-full border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--status-danger-text)] whitespace-nowrap ${className}`}
        >
          <AlertTriangle className="h-3 w-3 shrink-0" />
          <span>{compact ? '競合あり' : '競合あり（要確認）'}</span>
        </span>
      );
  }
};
