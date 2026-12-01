import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, ChevronRight, Plus } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useSwimData } from '../../hooks/useSwimData';
import { getRecordSyncState } from '../../lib/outboxOverlay';
import { formatYmdWithWeekdayJst } from '../../utils/dateJst';
import {
  calculateMenuMetrics,
  formatDistanceM,
  formatTimeMs,
} from '../../utils/swimCalculations';
import { SyncStatusBadge } from '../sync/SyncStatusBadge';

export const PracticeLogListPage: React.FC = () => {
  const { session } = useAuth();
  const { dataset, outbox } = useSwimData();
  const isAthlete = session?.role === 'athlete';

  const versionById = useMemo(() => {
    const map = new Map<string, (typeof dataset.menu_versions)[number]>();
    for (const v of dataset.menu_versions) {
      map.set(v.id, v);
    }
    return map;
  }, [dataset.menu_versions]);

  const days = useMemo(
    () =>
      dataset.practice_days
        .filter((d) => !d.is_deleted)
        .sort((a, b) => b.practice_date.localeCompare(a.practice_date)),
    [dataset.practice_days]
  );

  const entriesByDay = useMemo(() => {
    const map = new Map<string, typeof dataset.practice_entries>();
    for (const entry of dataset.practice_entries) {
      if (entry.is_deleted) continue;
      const list = map.get(entry.day_id) ?? [];
      list.push(entry);
      map.set(entry.day_id, list);
    }
    for (const [key, list] of map.entries()) {
      map.set(
        key,
        [...list].sort((a, b) => a.sort_order - b.sort_order)
      );
    }
    return map;
  }, [dataset.practice_entries]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
            練習記録一覧
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            {isAthlete
              ? '練習日ごとの実施メニューとタイムを確認・記録できます'
              : '選手の練習記録の確認とアドバイスができます'}
          </p>
        </div>

        {isAthlete && (
          <Link
            to="/logs/new"
            className="aquvia-btn-primary inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>練習を記録する</span>
          </Link>
        )}
      </div>

      {days.length === 0 ? (
        <div className="aquvia-surface rounded-2xl p-8 text-center text-sm text-[var(--text-muted)]">
          {isAthlete
            ? 'まだ練習記録がありません。「練習を記録する」から最初の記録を作成してください。'
            : '選手から登録された練習記録はまだありません。'}
        </div>
      ) : (
        <div className="space-y-3">
          {days.map((day) => {
            const entries = entriesByDay.get(day.id) ?? [];
            const setIds = dataset.set_results
              .filter((s) => entries.some((e) => e.id === s.entry_id))
              .map((s) => s.id);
            const daySyncInfo = getRecordSyncState(outbox, [
              day.id,
              ...entries.map((e) => e.id),
              ...setIds,
            ]);
            const totalDistance = entries.reduce((sum, e) => {
              const ver = versionById.get(e.menu_version_id);
              return (
                sum +
                (ver ? calculateMenuMetrics(ver.content?.rows ?? []).totalDistanceM : 0)
              );
            }, 0);

            return (
              <Link
                key={day.id}
                to={`/logs/day/${day.id}`}
                className="aquvia-surface block min-h-[44px] rounded-2xl p-4 sm:p-5 transition hover:border-[var(--accent)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 font-mono-num text-base font-bold text-[var(--text-primary)]">
                    <Calendar className="h-4 w-4 text-[var(--accent)] shrink-0" />
                    <span>{formatYmdWithWeekdayJst(day.practice_date)}</span>
                    {daySyncInfo.state !== 'synced' && (
                      <SyncStatusBadge state={daySyncInfo.state} compact className="font-sans" />
                    )}
                  </div>
                  <div className="flex items-center gap-2 font-mono-num text-sm font-bold text-[var(--accent)]">
                    <span>{formatDistanceM(totalDistance)}</span>
                    <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
                  </div>
                </div>

                {day.note && (
                  <p className="mt-1.5 text-xs text-[var(--text-secondary)] line-clamp-2 break-words [overflow-wrap:anywhere]">
                    {day.note}
                  </p>
                )}

                {entries.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                    {entries.map((entry) => {
                      const ver = versionById.get(entry.menu_version_id);
                      const detailParts: string[] = [];
                      if (entry.total_time_ms != null) {
                        detailParts.push(formatTimeMs(entry.total_time_ms));
                      }
                      if (entry.rating != null) {
                        detailParts.push(`評価 ${entry.rating}/5`);
                      }
                      return (
                        <div
                          key={entry.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]"
                        >
                          <span className="font-semibold text-[var(--text-primary)] break-words [overflow-wrap:anywhere]">
                            {ver?.title ?? 'メニュー'} (v{ver?.version_no ?? '?'})
                          </span>
                          {detailParts.length > 0 && (
                            <span className="font-mono-num text-[var(--text-muted)]">
                              {detailParts.join(' · ')}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
};
