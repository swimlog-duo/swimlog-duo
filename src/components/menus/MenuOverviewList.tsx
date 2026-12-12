import React from 'react';
import type { MenuItemRow } from '../../types/database';
import {
  calculateMenuMetrics,
  computeMenuCircleInterval,
  computeRowDistance,
  formatCircleDurationLabel,
  formatCircleInput,
  formatDistanceM,
} from '../../utils/swimCalculations';

interface MenuOverviewListProps {
  title?: string;
  rows: MenuItemRow[];
  onSelectRow?: (rowIndex: number, row: MenuItemRow) => void;
  onAddRow?: (row: MenuItemRow) => void;
  addDisabled?: boolean;
  emptyMessage?: string;
  compactHeader?: boolean;
}

export const MenuOverviewList: React.FC<MenuOverviewListProps> = ({
  title,
  rows,
  onSelectRow,
  onAddRow,
  addDisabled = false,
  emptyMessage = 'メニュー項目がありません。',
  compactHeader = false,
}) => {
  const normalizedRows = rows.map((r) => ({
    ...r,
    circle: formatCircleInput(r.circle),
  }));
  const metrics = calculateMenuMetrics(normalizedRows);
  const circleInterval = computeMenuCircleInterval(normalizedRows);

  const totalRepsCount = normalizedRows.reduce((sum, r) => {
    if (r.is_group_header) return sum;
    const reps = Number.isFinite(r.reps) ? Math.max(0, r.reps) : 0;
    const sets = Number.isFinite(r.sets) ? Math.max(0, r.sets) : 0;
    return sum + reps * sets;
  }, 0);

  if (rows.length === 0) {
    return (
      <div className="aquvia-surface-elevated rounded-2xl p-6 text-center text-sm text-[var(--text-muted)]">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Overview Summary Header */}
      <div
        className={`aquvia-surface-elevated rounded-2xl ${
          compactHeader ? 'p-3.5' : 'p-4'
        } space-y-2.5`}
      >
        {title && (
          <div className="text-sm sm:text-base font-bold text-[var(--text-primary)] break-words [overflow-wrap:anywhere]">
            {title || '名称未設定メニュー'}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm">
          <div className="font-mono-num">
            <span className="text-[var(--text-muted)] mr-1">総距離</span>
            <strong className="text-base sm:text-lg font-extrabold text-[var(--accent)]">
              {formatDistanceM(metrics.totalDistanceM)}
            </strong>
          </div>
          <div className="font-mono-num">
            <span className="text-[var(--text-muted)] mr-1">種目・項目</span>
            <strong className="font-bold text-[var(--text-primary)]">
              {metrics.executableRowCount}ブロック
            </strong>
            <span className="text-[var(--text-muted)] ml-1">（全{rows.length}行）</span>
          </div>
          <div className="font-mono-num">
            <span className="text-[var(--text-muted)] mr-1">総本数</span>
            <strong className="font-bold text-[var(--text-primary)]">{totalRepsCount}本</strong>
          </div>
          {circleInterval.totalIntervalMs != null && (
            <div className="font-mono-num">
              <span className="text-[var(--text-muted)] mr-1">予定時間</span>
              <strong className="font-bold text-[var(--text-primary)]">
                {formatCircleDurationLabel(circleInterval.totalIntervalMs)}
              </strong>
            </div>
          )}
        </div>

        {metrics.byIntensity.length > 0 && (
          <div className="flex flex-wrap gap-1.5 text-xs font-mono-num text-[var(--text-secondary)]">
            {metrics.byIntensity.map((b) => (
              <span
                key={b.intensity}
                className="aquvia-surface rounded-md px-2 py-0.5 text-[11px] sm:text-xs"
              >
                <strong className="text-[var(--text-primary)]">{b.intensity}</strong>{' '}
                {formatDistanceM(b.distance_m)} ({b.percentage}%)
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Ordered Row-by-Row Overview */}
      <ol className="space-y-2">
        {normalizedRows.map((row, idx) => {
          const itemNum = idx + 1;

          if (row.is_group_header) {
            const headingText = row.instruction || row.free_text || 'セクション見出し';
            const inner = (
              <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                <span className="font-mono-num shrink-0 text-[var(--accent)]">#{itemNum}</span>
                <span className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] min-w-0 flex-1">
                  {headingText}
                </span>
              </div>
            );

            if (onSelectRow) {
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => onSelectRow(idx, row)}
                    className="w-full min-h-[44px] text-left rounded-2xl transition hover:opacity-90"
                  >
                    {inner}
                  </button>
                </li>
              );
            }
            return <li key={row.id}>{inner}</li>;
          }

          const rowDist = computeRowDistance(row);
          const memoCombined = [row.instruction, row.free_text].filter(Boolean).join('\n');

          const content = (
            <div className="aquvia-surface rounded-2xl px-3.5 py-3 space-y-1.5 transition hover:border-[var(--accent-border)]">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 min-w-0">
                  <span className="font-mono-num text-xs font-bold text-[var(--text-muted)]">
                    #{itemNum}
                  </span>
                  <span className="text-xs font-bold text-[var(--accent)]">
                    {row.block_type}
                  </span>
                  <span className="font-mono-num text-sm sm:text-base font-bold text-[var(--text-primary)]">
                    {row.distance_m}m × {row.reps}t × {row.sets}s
                  </span>
                  <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
                    {row.stroke}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0 font-mono-num text-xs sm:text-sm">
                  <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-bold text-[var(--text-primary)]">
                    {row.intensity}
                  </span>
                  <span className="font-bold text-[var(--accent)]">
                    {formatDistanceM(rowDist)}
                  </span>
                </div>
              </div>

              {(row.circle || row.hr != null) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-mono-num text-[var(--text-secondary)]">
                  {row.circle && <span>サークル {row.circle}</span>}
                  {row.hr != null && String(row.hr).trim() !== '' && (
                    <span>HR {String(row.hr)}</span>
                  )}
                </div>
              )}

              {memoCombined && (
                <p className="text-xs leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap break-words [overflow-wrap:anywhere] border-t border-[var(--border-subtle)] pt-1.5">
                  {memoCombined}
                </p>
              )}

              {onAddRow && !onSelectRow && (
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    disabled={addDisabled}
                    onClick={() => onAddRow(row)}
                    className="aquvia-btn-secondary inline-flex min-h-[44px] items-center gap-1 rounded-full px-3.5 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                  >
                    <span>+ この項目を追加</span>
                  </button>
                </div>
              )}
            </div>
          );

          if (onSelectRow) {
            return (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => onSelectRow(idx, row)}
                  className="w-full min-h-[44px] text-left rounded-2xl"
                >
                  {content}
                </button>
              </li>
            );
          }

          return <li key={row.id}>{content}</li>;
        })}
      </ol>
    </div>
  );
};
