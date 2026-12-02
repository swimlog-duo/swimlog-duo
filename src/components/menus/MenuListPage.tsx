import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bookmark, ChevronRight, Copy, Plus, Search } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useSwimData } from '../../hooks/useSwimData';
import { getRecordSyncState } from '../../lib/outboxOverlay';
import type { MenuDerivedStatus } from '../../types/domain';
import {
  calculateMenuMetrics,
  computeMenuCircleInterval,
  deriveMenuStatus,
  formatCircleDurationLabel,
  formatDistanceM,
  formatMenuStatusLabel,
} from '../../utils/swimCalculations';
import { SyncStatusBadge } from '../sync/SyncStatusBadge';

type FilterTab = 'all' | MenuDerivedStatus | 'templates';

export const MenuListPage: React.FC = () => {
  const { session } = useAuth();
  const { dataset, outbox, templateMeta, toggleTemplateFlag } = useSwimData();
  const navigate = useNavigate();
  const isCoach = session?.role === 'coach';

  const [filter, setFilter] = useState<FilterTab>(isCoach ? 'all' : 'shared');
  const [query, setQuery] = useState('');

  const symbolSrc = `${import.meta.env.BASE_URL}aquvia-symbol.png`;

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

  const templateIdSet = useMemo(
    () => new Set(templateMeta.filter((t) => t.is_template).map((t) => t.menu_id)),
    [templateMeta]
  );

  const filteredMenus = useMemo(() => {
    return dataset.menus.filter((menu) => {
      const status = deriveMenuStatus(menu, dataset.menu_status_history);
      if (!isCoach && status !== 'shared') return false;

      if (filter === 'templates') {
        if (!templateIdSet.has(menu.id)) return false;
      } else if (filter !== 'all' && status !== filter) {
        return false;
      }

      const ver = latestVersionByMenu.get(menu.id);
      const q = query.trim().toLowerCase();
      if (q) {
        const title = (ver?.title ?? '').toLowerCase();
        const rowsText = (ver?.content?.rows ?? [])
          .map((r) => `${r.stroke} ${r.intensity} ${r.instruction} ${r.free_text}`)
          .join(' ')
          .toLowerCase();
        return title.includes(q) || rowsText.includes(q);
      }
      return true;
    });
  }, [
    dataset.menus,
    dataset.menu_status_history,
    isCoach,
    filter,
    query,
    latestVersionByMenu,
    templateIdSet,
  ]);

  const coachTabs: Array<{ id: FilterTab; label: string }> = [
    { id: 'all', label: 'すべて' },
    { id: 'shared', label: '共有中' },
    { id: 'unshared', label: '下書き' },
    { id: 'unlisted', label: '非共有' },
    { id: 'archived', label: 'アーカイブ' },
    { id: 'templates', label: 'テンプレート' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
            練習メニュー一覧
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            {isCoach
              ? 'メニューの作成・編集・共有切替ができます'
              : 'コーチから共有された練習メニューを確認し、記録できます'}
          </p>
        </div>

        {isCoach && (
          <Link
            to="/menus/new"
            className="aquvia-btn-pill inline-flex min-h-[44px] items-center gap-2 px-5 py-2 text-xs sm:text-sm whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>新規作成</span>
          </Link>
        )}
      </div>

      {/* Search + Capsule Filter Controls (Mockup 4) */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <label htmlFor="menu-search-input" className="sr-only">
            メニュー検索
          </label>
          <input
            id="menu-search-input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="メニュー名・種目・強度・指示で検索"
            className="aquvia-input w-full rounded-full pl-11 pr-4 text-sm"
          />
        </div>

        {isCoach && (
          <div className="aquvia-capsule-track flex gap-1 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {coachTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`min-h-[44px] rounded-full px-2.5 sm:px-4 py-1.5 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                  filter === tab.id
                    ? 'aquvia-capsule-active'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Menu Cards (Mockup 4) */}
      {filteredMenus.length === 0 ? (
        <div className="aquvia-surface rounded-3xl p-8 text-center text-sm text-[var(--text-muted)]">
          該当するメニューがありません。
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredMenus.map((menu) => {
            const ver = latestVersionByMenu.get(menu.id);
            const rows = ver?.content?.rows ?? [];
            const metrics = calculateMenuMetrics(rows);
            const circleInterval = computeMenuCircleInterval(rows);
            const status = deriveMenuStatus(menu, dataset.menu_status_history);
            const isTemplate = templateIdSet.has(menu.id);
            const syncStatus = getRecordSyncState(
              outbox,
              ver ? [menu.id, ver.id] : [menu.id]
            );

            return (
              <div
                key={menu.id}
                className="aquvia-surface flex flex-col justify-between rounded-3xl p-4 sm:p-5 transition hover:border-[var(--accent-border)] space-y-3.5 min-w-0"
              >
                <div className="min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                      <Link
                        to={`/menus/${menu.id}`}
                        aria-hidden="true"
                        tabIndex={-1}
                        className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-brand-stage)] p-2 shadow-sm"
                      >
                        <img
                          src={symbolSrc}
                          alt=""
                          className="h-full w-full object-contain"
                        />
                      </Link>

                      <div className="min-w-0 flex-1">
                        <Link
                          to={`/menus/${menu.id}`}
                          className="inline-flex min-h-[44px] min-w-0 items-center text-base font-bold text-[var(--text-primary)] hover:text-[var(--accent)] break-words [overflow-wrap:anywhere]"
                        >
                          {ver?.title ?? '名称未設定メニュー'}
                        </Link>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)] font-mono-num">
                          <span className="font-semibold text-[var(--accent)]">
                            {formatDistanceM(metrics.totalDistanceM)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-sans font-medium text-[var(--text-secondary)]">
                            {formatMenuStatusLabel(status)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{rows.length}行</span>
                          {circleInterval.totalIntervalMs != null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                サークル基準 {formatCircleDurationLabel(circleInterval.totalIntervalMs)}
                              </span>
                            </>
                          )}
                          {syncStatus.state !== 'synced' && (
                            <SyncStatusBadge state={syncStatus.state} compact className="font-sans" />
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void toggleTemplateFlag(menu.id, !isTemplate)}
                        aria-label={isTemplate ? 'テンプレート解除' : 'テンプレート登録'}
                        className="tap-target flex items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] shrink-0"
                      >
                        <Bookmark
                          className={`h-4 w-4 ${
                            isTemplate ? 'fill-[var(--accent)] text-[var(--accent)]' : ''
                          }`}
                        />
                      </button>
                      <Link
                        to={`/menus/${menu.id}`}
                        aria-label={`${ver?.title ?? 'メニュー'}の詳細`}
                        className="tap-target hidden sm:flex items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Link>
                    </div>
                  </div>

                  {metrics.byIntensity.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5 text-xs font-mono-num">
                      {metrics.byIntensity.map((item) => (
                        <span
                          key={item.intensity}
                          className="aquvia-surface-elevated rounded-lg px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                        >
                          {item.intensity}: {formatDistanceM(item.distance_m)} ({item.percentage}%)
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                  <Link
                    to={`/menus/${menu.id}`}
                    className="aquvia-btn-secondary inline-flex min-h-[44px] items-center rounded-full px-4 text-xs whitespace-nowrap"
                  >
                    詳細・印刷
                  </Link>

                  <div className="flex flex-wrap items-center gap-2">
                    {isCoach && (
                      <button
                        type="button"
                        onClick={() => navigate(`/menus/new?copyFrom=${menu.id}`)}
                        className="aquvia-btn-secondary inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3.5 text-xs whitespace-nowrap"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        <span>複製作成</span>
                      </button>
                    )}
                    {!isCoach && ver && (
                      <Link
                        to={`/logs/new?versionId=${ver.id}`}
                        className="inline-flex min-h-[44px] items-center rounded-full bg-[var(--cta-contrast-bg)] hover:bg-[var(--cta-contrast-hover)] text-[var(--cta-contrast-ink)] font-bold px-4 text-xs whitespace-nowrap transition"
                      >
                        このメニューで記録
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
