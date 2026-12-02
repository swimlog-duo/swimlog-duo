import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Calendar,
  ChevronRight,
  ClipboardList,
  MessageSquare,
  Plus,
  Trophy,
  Zap,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useSwimData } from '../../hooks/useSwimData';
import { getRecordSyncState } from '../../lib/outboxOverlay';
import {
  formatIsoToJstDate,
  formatYmdWithWeekdayJst,
  getCompetitionScheduleStatus,
  getTodayJst,
  shiftDateDays,
} from '../../utils/dateJst';
import {
  calculateMenuMetrics,
  deriveMenuStatus,
  formatDistanceM,
  formatMenuStatusLabel,
  formatTimeMs,
} from '../../utils/swimCalculations';
import {
  computeTodayPracticeProgress,
  formatCompetitionGoalNote,
  getLatestAthleteComment,
} from '../../utils/homeInsights';
import { ProgressRing } from '../common/ProgressRing';
import { SyncStatusBadge } from '../sync/SyncStatusBadge';

export const HomePage: React.FC = () => {
  const { session } = useAuth();
  const { dataset, outbox, competitions } = useSwimData();
  const isCoach = session?.role === 'coach';
  const todayJst = getTodayJst();

  const latestVersionByMenu = useMemo(() => {
    const map = new Map<string, (typeof dataset.menu_versions)[number]>();
    for (const v of dataset.menu_versions) {
      const prev = map.get(v.menu_id);
      if (!prev || v.version_no > prev.version_no) {
        map.set(v.menu_id, v);
      }
    }
    return map;
  }, [dataset.menu_versions]);

  const versionById = useMemo(() => {
    const map = new Map<string, (typeof dataset.menu_versions)[number]>();
    for (const v of dataset.menu_versions) {
      map.set(v.id, v);
    }
    return map;
  }, [dataset.menu_versions]);

  const activeDays = useMemo(
    () =>
      dataset.practice_days
        .filter((d) => !d.is_deleted)
        .sort((a, b) => b.practice_date.localeCompare(a.practice_date)),
    [dataset.practice_days]
  );

  const activeEntries = useMemo(
    () => dataset.practice_entries.filter((e) => !e.is_deleted),
    [dataset.practice_entries]
  );

  const commentedEntryIdSet = useMemo(
    () => new Set(dataset.coach_comments.map((c) => c.entry_id)),
    [dataset.coach_comments]
  );

  const uncommentedEntryCount = useMemo(
    () => activeEntries.filter((e) => !commentedEntryIdSet.has(e.id)).length,
    [activeEntries, commentedEntryIdSet]
  );

  const weeklyStats = useMemo(() => {
    const weekAgo = shiftDateDays(todayJst, -6);

    const recentDayIds = new Set(
      activeDays.filter((d) => d.practice_date >= weekAgo).map((d) => d.id)
    );
    let weekDistance = 0;
    let weekSessions = 0;

    for (const entry of activeEntries) {
      if (!recentDayIds.has(entry.day_id)) continue;
      weekSessions += 1;
      const ver = versionById.get(entry.menu_version_id);
      if (ver) {
        weekDistance += calculateMenuMetrics(ver.content?.rows ?? []).totalDistanceM;
      }
    }
    const todayDay = activeDays.find((d) => d.practice_date === todayJst) ?? null;
    return { weekDistance, weekSessions, recentDayCount: recentDayIds.size, todayDay };
  }, [activeDays, activeEntries, versionById, todayJst]);

  const todayProgress = useMemo(
    () => computeTodayPracticeProgress(dataset, todayJst),
    [dataset, todayJst]
  );

  const sharedMenus = useMemo(
    () => dataset.menus.filter((m) => m.is_shared && !m.is_archived),
    [dataset.menus]
  );

  const nextCompetition = useMemo(() => {
    const activeComps = competitions
      .filter((c) => (c.end_date || c.event_date) >= todayJst)
      .sort((a, b) => a.event_date.localeCompare(b.event_date));
    if (activeComps.length === 0) return null;
    const target = activeComps[0];
    const schedule = getCompetitionScheduleStatus(target.event_date, target.end_date, todayJst);
    return { ...target, schedule };
  }, [competitions, todayJst]);

  const nextCompetitionNote = useMemo(
    () => formatCompetitionGoalNote(nextCompetition?.note),
    [nextCompetition?.note]
  );

  const latestAthleteComment = useMemo(
    () => (isCoach ? getLatestAthleteComment(dataset) : null),
    [isCoach, dataset]
  );

  const recentComments = useMemo(
    () =>
      !isCoach
        ? [...dataset.coach_comments]
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .slice(0, 3)
        : [],
    [isCoach, dataset.coach_comments]
  );

  return (
    <div className="space-y-6">
      {/* AQUVIA Deep Flow Hero Banner (Mockup 3 Competition & Role Stage) */}
      <section className="aquvia-hero-banner rounded-3xl p-5 sm:p-7">
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5">
          <div className="min-w-0 space-y-2.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-1 text-xs font-bold text-[var(--accent)]">
              <Zap className="h-3.5 w-3.5 shrink-0 fill-current" />
              <span className="break-words [overflow-wrap:anywhere]">
                {isCoach ? 'コーチダッシュボード' : '選手ダッシュボード'} ·{' '}
                {session?.displayName || '表示名未設定'}
              </span>
            </div>

            {nextCompetition ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--text-primary)] leading-snug break-words [overflow-wrap:anywhere]">
                    {nextCompetition.name}
                  </h1>
                  {nextCompetition.syncState && nextCompetition.syncState !== 'synced' && (
                    <SyncStatusBadge state={nextCompetition.syncState} compact />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm font-mono-num text-[var(--text-secondary)]">
                  <span>{nextCompetition.schedule.dateRangeLabel}</span>
                  <span aria-hidden="true">·</span>
                  {nextCompetition.schedule.status === 'ongoing' ? (
                    <span className="font-sans font-bold text-[var(--status-success-text)]">
                      開催中
                    </span>
                  ) : (
                    <span className="font-bold text-[var(--accent)]">
                      次の大会まで あと{nextCompetition.schedule.daysUntilStart}日
                    </span>
                  )}
                </div>
                {nextCompetitionNote && (
                  <p className="text-xs text-[var(--text-secondary)] max-w-xl leading-relaxed whitespace-pre-line break-words [overflow-wrap:anywhere]">
                    {nextCompetitionNote}
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <h1 className="text-xl sm:text-3xl font-extrabold tracking-tight text-[var(--text-primary)] leading-tight">
                  {isCoach ? 'チームの練習メニュー管理と進捗指導' : '日々のトレーニングと自己ベスト更新'}
                </h1>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-xl leading-relaxed">
                  {isCoach
                    ? '作成したメニューの配信状態管理や、選手ごとのタイム・感想に対するコーチングフィードバックを素早く行えます。'
                    : weeklyStats.todayDay
                    ? `本日（${formatYmdWithWeekdayJst(todayJst)}）の練習記録が登録されています。引き続きタイムや感想を詳しく残しましょう。`
                    : '共有されたトレーニングメニューを確認し、日々の泳距離やラップタイム、コンディションを正確に記録しましょう。'}
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-3 shrink-0">
            {isCoach ? (
              <Link
                to="/menus/new"
                className="aquvia-btn-pill inline-flex items-center justify-center gap-2 px-6 py-3 text-sm shadow-sm active:scale-[0.98] whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                <span>新しいメニューを作成</span>
              </Link>
            ) : (
              <Link
                to="/logs/new"
                className="aquvia-btn-pill inline-flex items-center justify-center gap-2 px-6 py-3 text-sm shadow-sm active:scale-[0.98] whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                <span>練習を記録する</span>
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* Today's Practice Progress Card (Mockup 3 Ring Card — 100% Real Data) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-[var(--text-primary)]">
            今日の練習
          </h2>
          <span className="font-mono-num text-xs text-[var(--text-muted)]">
            {formatYmdWithWeekdayJst(todayJst)}
          </span>
        </div>

        <div className="aquvia-surface aquvia-flow-surface rounded-3xl p-5 sm:p-6">
          <div className="relative z-10 flex items-center justify-between gap-5">
            <div className="min-w-0 space-y-2">
              {todayProgress.hasLoggedToday ? (
                <>
                  <p className="text-xs font-semibold text-[var(--text-muted)]">
                    {todayProgress.remainingDistanceM > 0
                      ? '目標達成まであと'
                      : '本日の目標を達成'}
                  </p>
                  <div className="font-mono-num text-3xl sm:text-4xl font-extrabold tracking-tight text-[var(--text-primary)] leading-none">
                    {todayProgress.remainingDistanceM > 0
                      ? formatDistanceM(todayProgress.remainingDistanceM)
                      : formatDistanceM(todayProgress.actualDistanceM)}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs font-mono-num text-[var(--text-secondary)]">
                    <span>
                      現在{' '}
                      <strong className="text-[var(--text-primary)]">
                        {todayProgress.actualDistanceM.toLocaleString()} m
                      </strong>
                    </span>
                    <span className="text-[var(--border-strong)]" aria-hidden="true">
                      |
                    </span>
                    <span>
                      目標{' '}
                      <strong className="text-[var(--text-primary)]">
                        {todayProgress.plannedDistanceM.toLocaleString()} m
                      </strong>
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-xs font-semibold text-[var(--text-muted)]">
                    本日の記録状況
                  </p>
                  <div className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
                    本日の練習記録はまだありません
                  </div>
                  <p className="font-mono-num text-xs text-[var(--text-muted)]">
                    現在 0 m · {todayProgress.todayEntryCount}メニュー実施
                  </p>
                </>
              )}
            </div>

            <ProgressRing
              percent={todayProgress.completionPercent}
              size={96}
              strokeWidth={9}
              label={`今日の練習達成率 ${todayProgress.completionPercent}%`}
            />
          </div>
        </div>
      </section>

      {/* Metrics Grid */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="aquvia-surface rounded-2xl p-4 sm:p-5 transition hover:border-[var(--accent-border)] space-y-1.5 min-w-0">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold tracking-wide text-[var(--text-muted)]">
            <span className="truncate">直近7日の総距離</span>
            <Activity className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          </div>
          <div className="font-mono-num text-xl sm:text-3xl font-extrabold text-[var(--text-primary)] tracking-tight">
            {formatDistanceM(weeklyStats.weekDistance)}
          </div>
          <p className="text-[11px] text-[var(--text-muted)] leading-snug">
            過去7日間のトレーニング総量
          </p>
        </div>

        <div className="aquvia-surface rounded-2xl p-4 sm:p-5 transition hover:border-[var(--accent-border)] space-y-1.5 min-w-0">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold tracking-wide text-[var(--text-muted)]">
            <span className="truncate">直近7日の練習</span>
            <Calendar className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          </div>
          <div className="font-mono-num text-xl sm:text-3xl font-extrabold text-[var(--text-primary)] tracking-tight">
            {weeklyStats.recentDayCount}日 / {weeklyStats.weekSessions}回
          </div>
          <p className="text-[11px] text-[var(--text-muted)] leading-snug">
            継続したトレーニング回数
          </p>
        </div>

        <div className="aquvia-surface rounded-2xl p-4 sm:p-5 transition hover:border-[var(--accent-border)] space-y-1.5 min-w-0">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold tracking-wide text-[var(--text-muted)]">
            <span className="truncate">{isCoach ? '共有中 / 未コメント' : '共有中メニュー'}</span>
            <ClipboardList className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          </div>
          <div className="font-mono-num text-xl sm:text-3xl font-extrabold text-[var(--text-primary)] tracking-tight">
            {sharedMenus.length}件
          </div>
          <p className="text-[11px] text-[var(--text-muted)] leading-snug">
            {isCoach
              ? `未コメントの練習記録: ${uncommentedEntryCount}件`
              : '配信中の練習メニュー'}
          </p>
        </div>

        <Link
          to="/settings"
          className="aquvia-surface min-w-0 rounded-2xl p-4 sm:p-5 transition hover:border-[var(--accent)] space-y-1.5 block min-h-[44px]"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold tracking-wide text-[var(--text-muted)]">
            <span className="truncate">次の大会まで</span>
            <Trophy className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          </div>
          {nextCompetition ? (
            <>
              {nextCompetition.schedule.status === 'ongoing' ? (
                <div className="text-xl sm:text-3xl font-extrabold text-[var(--status-success-text)]">
                  開催中
                </div>
              ) : (
                <div className="font-mono-num text-xl sm:text-3xl font-extrabold text-[var(--accent)] tracking-tight">
                  あと{nextCompetition.schedule.daysUntilStart}日
                </div>
              )}
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                    {nextCompetition.name}
                  </p>
                  {nextCompetition.syncState && nextCompetition.syncState !== 'synced' && (
                    <SyncStatusBadge state={nextCompetition.syncState} compact />
                  )}
                </div>
                <p className="font-mono-num text-[11px] text-[var(--text-muted)]">
                  {nextCompetition.schedule.dateRangeLabel}
                </p>
                {nextCompetitionNote && (
                  <p className="pt-0.5 text-[11px] leading-snug text-[var(--text-secondary)] whitespace-pre-line break-words [overflow-wrap:anywhere]">
                    {nextCompetitionNote}
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="text-xl font-bold text-[var(--text-secondary)]">
                未登録
              </div>
              <p className="text-[11px] text-[var(--accent)] font-semibold">
                設定から大会を登録
              </p>
            </>
          )}
        </Link>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Shared / Recent Menus */}
        <section className="aquvia-surface rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
                <ClipboardList className="h-5 w-5" />
              </div>
              <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] truncate">
                {isCoach ? '最近の練習メニュー' : '共有中の練習メニュー'}
              </h2>
            </div>
            <Link
              to="/menus"
              className="inline-flex min-h-[44px] shrink-0 items-center px-2.5 text-xs font-semibold text-[var(--accent)] hover:underline whitespace-nowrap"
            >
              すべて見る
            </Link>
          </div>

          {(isCoach ? dataset.menus.filter((m) => !m.is_archived) : sharedMenus).length === 0 ? (
            <div className="aquvia-surface-elevated rounded-2xl py-8 px-4 text-center text-sm text-[var(--text-muted)]">
              {isCoach
                ? 'まだメニューがありません。「新しいメニューを作成」から登録できます。'
                : '現在共有中の練習メニューはありません。'}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {(isCoach ? dataset.menus.filter((m) => !m.is_archived) : sharedMenus)
                .slice(0, 5)
                .map((menu) => {
                  const ver = latestVersionByMenu.get(menu.id);
                  const metrics = calculateMenuMetrics(ver?.content?.rows ?? []);
                  const statusLabel = formatMenuStatusLabel(
                    deriveMenuStatus(menu, dataset.menu_status_history)
                  );
                  const syncStatus = getRecordSyncState(
                    outbox,
                    ver ? [menu.id, ver.id] : [menu.id]
                  );
                  return (
                    <Link
                      key={menu.id}
                      to={`/menus/${menu.id}`}
                      className="flex min-h-[64px] items-center justify-between gap-3 py-3.5 transition hover:bg-[var(--bg-elevated)] rounded-xl px-3 -mx-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-bold text-[var(--text-primary)]">
                            {ver?.title ?? '名称未設定メニュー'}
                          </span>
                          {syncStatus.state !== 'synced' && (
                            <SyncStatusBadge state={syncStatus.state} compact />
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)] font-mono-num">
                          <span className="font-semibold text-[var(--accent)]">
                            {formatDistanceM(metrics.totalDistanceM)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{statusLabel}</span>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                    </Link>
                  );
                })}
            </div>
          )}
        </section>

        {/* Recent Practice Days */}
        <section className="aquvia-surface rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
                <Activity className="h-5 w-5" />
              </div>
              <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] truncate">
                最近の練習記録
              </h2>
            </div>
            <Link
              to="/logs"
              className="inline-flex min-h-[44px] shrink-0 items-center px-2.5 text-xs font-semibold text-[var(--accent)] hover:underline whitespace-nowrap"
            >
              すべて見る
            </Link>
          </div>

          {activeDays.length === 0 ? (
            <div className="aquvia-surface-elevated rounded-2xl py-8 px-4 text-center text-sm text-[var(--text-muted)]">
              {isCoach
                ? 'まだ選手の練習記録がありません。メニューを共有すると選手から記録が届きます。'
                : 'まだ練習記録がありません。「練習を記録する」から記録を追加しましょう。'}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {activeDays.slice(0, 5).map((day) => {
                const entries = activeEntries.filter((e) => e.day_id === day.id);
                const dayDist = entries.reduce((sum, e) => {
                  const ver = versionById.get(e.menu_version_id);
                  return (
                    sum +
                    (ver ? calculateMenuMetrics(ver.content?.rows ?? []).totalDistanceM : 0)
                  );
                }, 0);
                const totalMs = entries.reduce((sum, e) => sum + (e.total_time_ms ?? 0), 0);
                const hasUncommented = entries.some((e) => !commentedEntryIdSet.has(e.id));
                const daySync = getRecordSyncState(outbox, [day.id, ...entries.map((e) => e.id)]);

                return (
                  <Link
                    key={day.id}
                    to={`/logs/day/${day.id}`}
                    className="flex min-h-[64px] items-center justify-between gap-3 py-3.5 transition hover:bg-[var(--bg-elevated)] rounded-xl px-3 -mx-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-[var(--text-primary)] font-mono-num">
                        <Calendar className="h-4 w-4 text-[var(--accent)] shrink-0" />
                        <span>{formatYmdWithWeekdayJst(day.practice_date)}</span>
                        {isCoach && entries.length > 0 && (
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-sans font-semibold ${
                              hasUncommented
                                ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-text)]'
                                : 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-text)]'
                            }`}
                          >
                            {hasUncommented ? '未コメント' : 'コメント済'}
                          </span>
                        )}
                        {daySync.state !== 'synced' && (
                          <SyncStatusBadge state={daySync.state} compact />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)] font-mono-num">
                        <span>{entries.length}メニュー</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[var(--accent)]">
                          {formatDistanceM(dayDist)}
                        </span>
                        {totalMs > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{formatTimeMs(totalMs)}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Latest Comment Section (Role-specific) */}
      {isCoach ? (
        <section className="aquvia-surface rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
              <MessageSquare className="h-5 w-5" />
            </div>
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
              選手の最新コメント
            </h2>
          </div>
          {latestAthleteComment ? (
            <Link
              to={`/logs/day/${latestAthleteComment.dayId}`}
              className="aquvia-surface-elevated block min-h-[44px] rounded-2xl p-4 transition hover:border-[var(--accent-border)] space-y-1.5"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
                <span className="font-mono-num font-semibold text-[var(--accent)]">
                  {formatYmdWithWeekdayJst(latestAthleteComment.practiceDate)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-[var(--text-secondary)] break-words [overflow-wrap:anywhere]">
                  {latestAthleteComment.menuTitle}
                </span>
              </div>
              <p className="text-sm font-medium text-[var(--text-primary)] whitespace-pre-line break-words [overflow-wrap:anywhere]">
                {latestAthleteComment.body}
              </p>
            </Link>
          ) : (
            <div className="aquvia-surface-elevated rounded-2xl py-4 px-4 text-sm text-[var(--text-muted)]">
              選手コメントはまだありません
            </div>
          )}
        </section>
      ) : (
        recentComments.length > 0 && (
          <section className="aquvia-surface rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
                <MessageSquare className="h-5 w-5" />
              </div>
              <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
                最新のコーチコメント
              </h2>
            </div>
            <div className="divide-y divide-[var(--border-subtle)]">
              {recentComments.map((c) => {
                const entry = activeEntries.find((e) => e.id === c.entry_id);
                const ver = entry ? versionById.get(entry.menu_version_id) : undefined;
                return (
                  <div key={c.id} className="py-3 text-sm space-y-1">
                    <div className="text-xs text-[var(--text-muted)] font-mono-num">
                      {ver?.title ?? '練習記録'} · {formatIsoToJstDate(c.created_at)}
                    </div>
                    <p className="text-[var(--text-primary)] font-medium break-words [overflow-wrap:anywhere]">
                      {c.body}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
        )
      )}
    </div>
  );
};
