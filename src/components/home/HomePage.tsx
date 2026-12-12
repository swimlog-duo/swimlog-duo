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
  formatCompetitionGoalNote,
  getLatestAthleteComment,
} from '../../utils/homeInsights';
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

  const weeklyDistanceM = useMemo(() => {
    const weekAgo = shiftDateDays(todayJst, -6);
    const recentDayIds = new Set(
      activeDays.filter((d) => d.practice_date >= weekAgo).map((d) => d.id)
    );
    let weekDistance = 0;

    for (const entry of activeEntries) {
      if (!recentDayIds.has(entry.day_id)) continue;
      const ver = versionById.get(entry.menu_version_id);
      if (ver) {
        weekDistance += calculateMenuMetrics(ver.content?.rows ?? []).totalDistanceM;
      }
    }
    return weekDistance;
  }, [activeDays, activeEntries, versionById, todayJst]);

  const hasLoggedToday = useMemo(
    () => activeDays.some((d) => d.practice_date === todayJst),
    [activeDays, todayJst]
  );

  const sharedMenus = useMemo(
    () =>
      dataset.menus
        .filter((m) => m.is_shared && !m.is_archived)
        .sort((a, b) =>
          (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || '')
        ),
    [dataset.menus]
  );

  const displayedMenus = useMemo(() => {
    const base = isCoach
      ? dataset.menus
          .filter((m) => !m.is_archived)
          .sort((a, b) =>
            (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || '')
          )
      : sharedMenus;
    return base.slice(0, 5);
  }, [isCoach, dataset.menus, sharedMenus]);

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
                    : hasLoggedToday
                    ? `本日（${formatYmdWithWeekdayJst(todayJst)}）の練習記録が登録されています。引き続きタイムや感想を詳しく残しましょう。`
                    : '共有されたトレーニングメニューを確認し、日々の泳距離やラップタイム、コンディションを正確に記録しましょう。'}
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2.5 shrink-0">
            {isCoach ? (
              <>
                <Link
                  to="/menus/new"
                  className="aquvia-btn-pill inline-flex min-h-[44px] items-center justify-center gap-2 px-6 py-3 text-sm shadow-sm active:scale-[0.98] whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  <span>新しいメニューを作成</span>
                </Link>
                <Link
                  to="/menus"
                  className="aquvia-btn-secondary inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-5 text-sm whitespace-nowrap"
                >
                  <span>メニュー管理</span>
                </Link>
              </>
            ) : (
              <>
                <Link
                  to="/logs/new"
                  className="aquvia-btn-pill inline-flex min-h-[44px] items-center justify-center gap-2 px-6 py-3 text-sm shadow-sm active:scale-[0.98] whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  <span>練習を記録する</span>
                </Link>
                <Link
                  to="/menus"
                  className="aquvia-btn-secondary inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-5 text-sm whitespace-nowrap"
                >
                  <span>共有メニュー</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Metrics Grid (Focused Summary: Weekly Volume, Shared/Comments, Next Competition) */}
      <section className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <Link
          to="/analytics"
          className="aquvia-surface min-w-0 rounded-2xl p-4 sm:p-5 transition hover:border-[var(--accent)] space-y-1.5 block min-h-[44px]"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold tracking-wide text-[var(--text-muted)]">
            <span className="truncate">直近7日の総距離</span>
            <Activity className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          </div>
          <div className="font-mono-num text-xl sm:text-3xl font-extrabold text-[var(--text-primary)] tracking-tight">
            {formatDistanceM(weeklyDistanceM)}
          </div>
          <p className="text-[11px] text-[var(--text-muted)] leading-snug">
            過去7日間のトレーニング総量
          </p>
        </Link>

        <Link
          to={isCoach ? '/logs' : '/menus'}
          className="aquvia-surface min-w-0 rounded-2xl p-4 sm:p-5 transition hover:border-[var(--accent)] space-y-1.5 block min-h-[44px]"
        >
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
        </Link>

        <Link
          to="/settings"
          className="aquvia-surface col-span-2 sm:col-span-1 min-w-0 rounded-2xl p-4 sm:p-5 transition hover:border-[var(--accent)] space-y-1.5 block min-h-[44px]"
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

          {displayedMenus.length === 0 ? (
            <div className="aquvia-surface-elevated rounded-2xl py-8 px-4 text-center text-sm text-[var(--text-muted)]">
              {isCoach
                ? 'まだメニューがありません。「新しいメニューを作成」から登録できます。'
                : '現在共有中の練習メニューはありません。'}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {displayedMenus.map((menu) => {
                const ver = latestVersionByMenu.get(menu.id);
                const metrics = calculateMenuMetrics(ver?.content?.rows ?? []);
                const statusLabel = formatMenuStatusLabel(
                  deriveMenuStatus(menu, dataset.menu_status_history)
                );
                const syncStatus = getRecordSyncState(
                  outbox,
                  ver ? [menu.id, ver.id] : [menu.id]
                );

                if (!isCoach && ver) {
                  return (
                    <div
                      key={menu.id}
                      className="flex min-h-[64px] items-center justify-between gap-2 py-2.5"
                    >
                      <Link
                        to={`/menus/${menu.id}`}
                        className="flex min-h-[44px] flex-1 min-w-0 items-center justify-between gap-2 rounded-xl px-2 -ml-2 transition hover:bg-[var(--bg-elevated)]"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-bold text-[var(--text-primary)]">
                              {ver.title ?? '名称未設定メニュー'}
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
                            <span>{metrics.executableRowCount}項目</span>
                          </div>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                      </Link>
                      <Link
                        to={`/logs/new?versionId=${ver.id}`}
                        className="aquvia-btn-secondary inline-flex min-h-[44px] shrink-0 items-center rounded-full px-3.5 text-xs font-semibold whitespace-nowrap"
                      >
                        記録する
                      </Link>
                    </div>
                  );
                }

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
                        <span>{metrics.executableRowCount}項目</span>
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
              <div className="min-w-0 flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] truncate">
                  最近の練習記録
                </h2>
                {isCoach && uncommentedEntryCount > 0 && (
                  <span className="rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-warning-text)] whitespace-nowrap">
                    未コメント {uncommentedEntryCount}件
                  </span>
                )}
              </div>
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
                const inner = (
                  <>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs text-[var(--text-muted)] font-mono-num">
                        {ver?.title ?? '練習記録'} · {formatIsoToJstDate(c.created_at)}
                      </div>
                      <p className="text-[var(--text-primary)] font-medium whitespace-pre-line break-words [overflow-wrap:anywhere]">
                        {c.body}
                      </p>
                    </div>
                    {entry && <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />}
                  </>
                );
                if (entry) {
                  return (
                    <Link
                      key={c.id}
                      to={`/logs/day/${entry.day_id}`}
                      className="flex min-h-[52px] items-center justify-between gap-3 py-3 text-sm rounded-xl px-3 -mx-3 transition hover:bg-[var(--bg-elevated)]"
                    >
                      {inner}
                    </Link>
                  );
                }
                return (
                  <div key={c.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                    {inner}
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
