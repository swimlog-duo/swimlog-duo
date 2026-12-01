import React, { useMemo, useState } from 'react';
import { Award, BarChart3, Calendar, Flame, TrendingUp } from 'lucide-react';
import { useSwimData } from '../../hooks/useSwimData';
import { INTENSITY_LEVELS, STROKE_TYPES } from '../../types/database';
import {
  getCompetitionScheduleStatus,
  getTodayJst,
} from '../../utils/dateJst';
import {
  calculateMenuMetrics,
  formatDistanceM,
  formatTimeMs,
} from '../../utils/swimCalculations';
import { computeAnalyticsSummary } from '../../utils/analyticsCalculations';
import { SyncStatusBadge } from '../sync/SyncStatusBadge';

export const AnalyticsPage: React.FC = () => {
  const { dataset, competitions } = useSwimData();
  const [timeRange, setTimeRange] = useState<'week' | 'month' | 'year' | 'all'>('month');
  const [strokeFilter, setStrokeFilter] = useState<string>('Fr');

  const versionById = useMemo(
    () => new Map(dataset.menu_versions.map((v) => [v.id, v])),
    [dataset.menu_versions]
  );

  const activeDays = useMemo(
    () =>
      dataset.practice_days
        .filter((d) => !d.is_deleted)
        .sort((a, b) => b.practice_date.localeCompare(a.practice_date)),
    [dataset.practice_days]
  );

  const dayById = useMemo(() => new Map(activeDays.map((d) => [d.id, d])), [activeDays]);

  const activeEntries = useMemo(
    () => dataset.practice_entries.filter((e) => !e.is_deleted && dayById.has(e.day_id)),
    [dataset.practice_entries, dayById]
  );

  const today = getTodayJst();

  const summary = useMemo(
    () =>
      computeAnalyticsSummary(
        activeDays,
        activeEntries,
        dataset.set_results,
        versionById,
        { range: timeRange, referenceDate: today }
      ),
    [activeDays, activeEntries, dataset.set_results, versionById, timeRange, today]
  );

  const intensityList = useMemo(() => {
    let totalDist = 0;
    const intensityTotals = new Map<string, number>();

    const filteredDayIds = new Set(
      activeDays
        .filter((d) => {
          if (timeRange === 'all') return true;
          const refTime = new Date(today).getTime();
          const dTime = new Date(d.practice_date).getTime();
          const diffDays = (refTime - dTime) / 86400000;
          if (timeRange === 'week') return diffDays >= 0 && diffDays <= 7;
          if (timeRange === 'month') return diffDays >= 0 && diffDays <= 30;
          if (timeRange === 'year') return diffDays >= 0 && diffDays <= 365;
          return true;
        })
        .map((d) => d.id)
    );

    for (const entry of activeEntries) {
      if (!filteredDayIds.has(entry.day_id)) continue;
      const ver = versionById.get(entry.menu_version_id);
      if (!ver) continue;
      const m = calculateMenuMetrics(ver.content?.rows ?? []);
      totalDist += m.totalDistanceM;
      for (const b of m.byIntensity) {
        intensityTotals.set(
          b.intensity,
          (intensityTotals.get(b.intensity) ?? 0) + b.distance_m
        );
      }
    }

    return INTENSITY_LEVELS.map((lvl) => {
      const dist = intensityTotals.get(lvl) ?? 0;
      return {
        intensity: lvl,
        distance_m: dist,
        pct: totalDist > 0 ? Math.round((dist / totalDist) * 1000) / 10 : 0,
      };
    }).filter((x) => x.distance_m > 0);
  }, [activeDays, activeEntries, versionById, timeRange, today]);

  const strokeTimeTrend = useMemo(() => {
    const entryById = new Map(activeEntries.map((e) => [e.id, e]));
    const points: Array<{
      date: string;
      time_ms: number;
      distance_m: number;
      label: string;
    }> = [];

    for (const sr of dataset.set_results) {
      if (sr.is_deleted || sr.time_ms == null || sr.time_ms <= 0) continue;
      const entry = entryById.get(sr.entry_id);
      if (!entry) continue;
      const day = dayById.get(entry.day_id);
      const ver = versionById.get(entry.menu_version_id);
      const row = ver?.content?.rows?.find((r) => r.id === sr.row_id);
      if (!day || !row || row.stroke !== strokeFilter) continue;

      points.push({
        date: day.practice_date,
        time_ms: sr.time_ms,
        distance_m: row.distance_m,
        label: `${row.distance_m}m ${row.stroke}`,
      });
    }

    return points.sort((a, b) => a.date.localeCompare(b.date)).slice(-12);
  }, [dataset.set_results, activeEntries, dayById, versionById, strokeFilter]);

  const maxTimeMs = useMemo(
    () => strokeTimeTrend.reduce((m, p) => Math.max(m, p.time_ms), 1),
    [strokeTimeTrend]
  );

  const upcomingComps = useMemo(
    () =>
      competitions
        .filter((c) => (c.end_date || c.event_date) >= today)
        .sort((a, b) => a.event_date.localeCompare(b.event_date)),
    [competitions, today]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
            <BarChart3 className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
            練習データの分析
          </h1>
        </div>

        {/* Time Range Toggle */}
        <div
          className="aquvia-surface-elevated inline-flex flex-wrap rounded-xl p-1"
          role="group"
          aria-label="期間切替"
        >
          {(['week', 'month', 'year', 'all'] as const).map((r) => {
            const labels = { week: '週', month: '月', year: '年', all: '全期間' };
            const active = timeRange === r;
            return (
              <button
                key={r}
                type="button"
                onClick={() => setTimeRange(r)}
                className={`min-h-[44px] min-w-[44px] px-3 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center whitespace-nowrap ${
                  active
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {labels[r]}
              </button>
            );
          })}
        </div>
      </div>

      {/* Summary Cards */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="aquvia-surface rounded-2xl p-4 space-y-1 min-w-0">
          <div className="text-xs text-[var(--text-muted)]">総距離</div>
          <div className="font-mono-num text-lg sm:text-xl font-bold text-[var(--text-primary)]">
            {formatDistanceM(summary.totalDistanceM)}
          </div>
        </div>

        <div className="aquvia-surface rounded-2xl p-4 space-y-1 min-w-0">
          <div className="text-xs text-[var(--text-muted)]">継続日数・Streak</div>
          <div className="inline-flex items-center gap-1 font-mono-num text-lg sm:text-xl font-bold text-[var(--status-warning-text)]">
            <Flame className="h-5 w-5 shrink-0" />
            <span>{summary.currentStreakDays}日連続</span>
          </div>
          <div className="text-[10px] text-[var(--text-muted)] font-mono-num">
            最大 {summary.maxStreakDays}日 · 実働 {summary.activeDaysCount}日
          </div>
        </div>

        <div className="aquvia-surface rounded-2xl p-4 space-y-1 min-w-0">
          <div className="text-xs text-[var(--text-muted)]">実施回数</div>
          <div className="font-mono-num text-lg sm:text-xl font-bold text-[var(--text-primary)]">
            {summary.activeDaysCount}日 / {summary.totalEntriesCount}回
          </div>
        </div>

        <div className="aquvia-surface rounded-2xl p-4 space-y-1 min-w-0">
          <div className="text-xs text-[var(--text-muted)]">合計時間</div>
          <div className="font-mono-num text-lg sm:text-xl font-bold text-[var(--text-primary)]">
            {summary.totalDurationMs > 0 ? formatTimeMs(summary.totalDurationMs) : '—'}
          </div>
        </div>
      </section>

      {/* Stroke Breakdown (Fr, Ba, Br, Fly, IM) */}
      <section className="aquvia-surface rounded-2xl p-4 sm:p-5 space-y-4">
        <h2 className="text-base font-bold text-[var(--text-primary)]">
          種目別の距離・本数・セット数
        </h2>
        {summary.strokeBreakdown.length === 0 ? (
          <div className="aquvia-surface-elevated rounded-xl py-4 px-4 text-sm text-[var(--text-muted)]">
            選択期間の練習記録がありません。
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
            {summary.strokeBreakdown.map((item) => (
              <div
                key={item.stroke}
                className="aquvia-surface-elevated rounded-xl p-3.5 space-y-1 min-w-0"
              >
                <div className="text-xs font-bold text-[var(--accent)]">
                  {item.stroke}
                </div>
                <div className="font-mono-num text-sm font-bold text-[var(--text-primary)]">
                  {formatDistanceM(item.distanceM)}
                </div>
                <div className="font-mono-num text-[11px] text-[var(--text-muted)]">
                  {item.setsCount}セット · {item.repsCount}本
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Personal Bests */}
      <section className="aquvia-surface rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Award className="h-5 w-5 text-[var(--status-warning-text)]" />
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            自己ベスト (Personal Bests)
          </h2>
        </div>
        {summary.personalBests.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)]">
            測定されたタイム記録がまだありません。
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {summary.personalBests.map((pb) => (
              <div
                key={pb.key}
                className="rounded-xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--text-primary)] break-words [overflow-wrap:anywhere]">
                    {pb.key}
                  </div>
                  <div className="font-mono-num text-[11px] text-[var(--text-muted)]">
                    {pb.date} 達成
                  </div>
                </div>
                <div className="font-mono-num text-base font-bold text-[var(--accent)] shrink-0">
                  {formatTimeMs(pb.bestTimeMs)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Intensity Breakdown */}
      <section className="aquvia-surface rounded-2xl p-5 space-y-4">
        <h2 className="text-base font-bold text-[var(--text-primary)]">
          強度別の距離と割合
        </h2>
        {intensityList.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)]">
            強度データがありません。
          </p>
        ) : (
          <div className="space-y-3">
            {intensityList.map((row) => (
              <div key={row.intensity} className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num">
                  <span className="font-bold text-[var(--text-primary)]">
                    {row.intensity}
                  </span>
                  <span className="text-[var(--text-secondary)]">
                    {formatDistanceM(row.distance_m)} ({row.pct}%)
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)]"
                    style={{ width: `${Math.min(100, row.pct)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Time Trend per Stroke & Distance */}
      <section className="aquvia-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-[var(--accent)]" />
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              種目・距離別のタイム推移
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <label
              htmlFor="analytics-stroke-filter"
              className="text-xs font-semibold text-[var(--text-secondary)]"
            >
              種目
            </label>
            <select
              id="analytics-stroke-filter"
              value={strokeFilter}
              onChange={(e) => setStrokeFilter(e.target.value)}
              className="aquvia-input rounded-xl px-3 text-xs font-semibold"
            >
              {STROKE_TYPES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        {strokeTimeTrend.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)]">
            {strokeFilter} のタイム記録がまだありません（未入力タイムやnullは除外されます）。
          </p>
        ) : (
          <div className="space-y-2.5">
            {strokeTimeTrend.map((pt, i) => {
              const widthPct = Math.max(15, Math.round((pt.time_ms / maxTimeMs) * 100));
              return (
                <div key={`${pt.date}-${i}`} className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num">
                    <span className="text-[var(--text-secondary)] min-w-0 break-words [overflow-wrap:anywhere]">
                      {pt.date} · {pt.label}
                    </span>
                    <span className="font-bold text-[var(--text-primary)] shrink-0">
                      {formatTimeMs(pt.time_ms)}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)]"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Competition Countdown */}
      {upcomingComps.length > 0 && (
        <section className="aquvia-surface rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Calendar className="h-5 w-5 text-[var(--accent)]" />
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              大会カウントダウン
            </h2>
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            {upcomingComps.map((c) => {
              const status = getCompetitionScheduleStatus(c.event_date, c.end_date, today);
              return (
                <div key={c.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[var(--text-primary)] break-words [overflow-wrap:anywhere]">
                        {c.name}
                      </span>
                      {c.syncState && c.syncState !== 'synced' && (
                        <SyncStatusBadge state={c.syncState} compact />
                      )}
                    </div>
                    <div className="font-mono-num text-xs text-[var(--text-muted)] break-words [overflow-wrap:anywhere]">
                      {status.dateRangeLabel} {c.note ? `· ${c.note}` : ''}
                    </div>
                  </div>
                  {status.status === 'ongoing' ? (
                    <div className="font-bold text-base text-[var(--status-success-text)] shrink-0">
                      開催中
                    </div>
                  ) : (
                    <div className="font-mono-num text-lg font-bold text-[var(--accent)] shrink-0">
                      あと {status.daysUntilStart}日
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
