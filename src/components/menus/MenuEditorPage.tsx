import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronDown,
  CopyPlus,
  Edit3,
  ListChecks,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useSwimData } from '../../hooks/useSwimData';
import { deleteDraft, loadDraft, saveDraft } from '../../lib/offlineDb';
import { formatIsoToJstDate } from '../../utils/dateJst';
import {
  BLOCK_TYPES,
  INTENSITY_LEVELS,
  STROKE_TYPES,
  type MenuItemRow,
} from '../../types/database';
import {
  calculateMenuMetrics,
  computeMenuCircleInterval,
  computeRowDistance,
  createRowId,
  formatCircleDurationLabel,
  formatCircleInput,
  formatDistanceM,
  MAX_MENU_ROWS,
  validateMenuVersionInput,
} from '../../utils/swimCalculations';
import {
  cloneMenuItemForReuse,
  collectPastMenuItems,
  filterPastMenuItems,
} from '../../utils/menuReference';
import { MenuOverviewList } from './MenuOverviewList';

const DISTANCE_PRESETS = [25, 50, 75, 100, 150, 200, 300, 400, 500, 800, 1000, 1500];
const REPS_PRESETS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20];
const SETS_PRESETS = [1, 2, 3, 4, 5, 6, 8, 10];

interface AutoResizeTextareaProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

const AutoResizeTextarea: React.FC<AutoResizeTextareaProps> = ({
  id,
  value,
  onChange,
  placeholder,
}) => {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(76, el.scrollHeight)}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      id={id}
      rows={3}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="aquvia-input mt-1 w-full rounded-2xl px-3 py-2.5 text-base sm:text-sm leading-relaxed whitespace-pre-wrap break-words resize-y min-h-[76px]"
    />
  );
};

interface PresetOrNumericFieldProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  presets: number[];
  onChange: (next: number) => void;
}

const PresetOrNumericField: React.FC<PresetOrNumericFieldProps> = ({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  presets,
  onChange,
}) => {
  const [draft, setDraft] = useState<string>(String(value));
  const [isFocused, setIsFocused] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxId = `${id}-listbox`;

  useEffect(() => {
    if (!isFocused) {
      setDraft(String(value));
    }
  }, [value, isFocused]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="relative">
      <label
        htmlFor={id}
        className="block text-[11px] font-semibold text-[var(--text-muted)]"
      >
        {label}
      </label>
      <div className="aquvia-input mt-1 flex min-h-[44px] items-center rounded-2xl focus-within:border-[var(--accent)]">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={step}
          value={draft}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          onFocus={() => setIsFocused(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              setIsOpen(true);
            } else if (e.key === 'Escape') {
              setIsOpen(false);
            }
          }}
          onChange={(e) => {
            const raw = e.target.value;
            setDraft(raw);
            if (raw.trim() === '') return;
            const parsed = Number(raw);
            if (Number.isFinite(parsed) && parsed >= min) {
              onChange(Math.min(max, Math.floor(parsed)));
            }
          }}
          onBlur={() => {
            setIsFocused(false);
            const parsed = Number(draft);
            const clamped =
              Number.isFinite(parsed) && draft.trim() !== ''
                ? Math.max(min, Math.min(max, Math.floor(parsed)))
                : value;
            setDraft(String(clamped));
            if (clamped !== value) {
              onChange(clamped);
            }
          }}
          className="w-full min-w-0 bg-transparent pl-2.5 pr-1 py-2 font-mono-num text-base sm:text-sm text-[var(--text-primary)] focus:outline-none"
        />
        <span className="shrink-0 pr-1.5 font-mono-num text-xs text-[var(--text-muted)] select-none">
          {unit}
        </span>
        <button
          type="button"
          aria-label={`${label}の候補を選択`}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          onClick={() => setIsOpen((prev) => !prev)}
          className="tap-target flex shrink-0 items-center justify-center rounded-r-2xl border-l border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <ChevronDown className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={`${label}の候補`}
          className="aquvia-surface absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-2xl p-1 shadow-xl"
        >
          {presets.map((p) => {
            const selected = p === value;
            return (
              <button
                key={p}
                type="button"
                role="option"
                aria-selected={selected}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setDraft(String(p));
                  onChange(p);
                  setIsOpen(false);
                }}
                className={`flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 text-left font-mono-num text-sm transition ${
                  selected
                    ? 'bg-[var(--accent-soft)] font-bold text-[var(--accent)]'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <span>
                  {p}
                  {unit}
                </span>
                {selected && <span className="text-[11px]">選択中</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

function makeEmptyRow(): MenuItemRow {
  return {
    id: createRowId(),
    block_type: 'SWIM',
    stroke: 'Fr',
    intensity: 'A1',
    distance_m: 100,
    reps: 4,
    sets: 1,
    circle: '1:40',
    hr: null,
    instruction: '',
    free_text: '',
    is_group_header: false,
    parent_row_id: null,
  };
}

export const MenuEditorPage: React.FC = () => {
  const { menuId } = useParams<{ menuId: string }>();
  const [searchParams] = useSearchParams();
  const copyFromId = searchParams.get('copyFrom');
  const navigate = useNavigate();

  const { session } = useAuth();
  const { dataset, createMenu, reviseMenu } = useSwimData();
  const isCoach = session?.role === 'coach';
  const userId = session?.userId ?? '';
  const isRevisionMode = Boolean(menuId);

  const sourceMenuId = menuId ?? copyFromId;
  const sourceLatestVersion = useMemo(() => {
    if (!sourceMenuId) return null;
    const versions = dataset.menu_versions
      .filter((v) => v.menu_id === sourceMenuId)
      .sort((a, b) => b.version_no - a.version_no);
    return versions[0] ?? null;
  }, [sourceMenuId, dataset.menu_versions]);

  const draftKey = `menu_editor_${menuId ?? copyFromId ?? 'new'}`;

  const [title, setTitle] = useState<string>(() => {
    if (sourceLatestVersion) {
      return isRevisionMode
        ? sourceLatestVersion.title
        : `${sourceLatestVersion.title}（コピー）`;
    }
    return '';
  });

  const [rows, setRows] = useState<MenuItemRow[]>(() => {
    if (sourceLatestVersion?.content?.rows?.length) {
      return sourceLatestVersion.content.rows.map((r) => ({
        ...r,
        id: isRevisionMode ? r.id : createRowId(),
      }));
    }
    return [makeEmptyRow()];
  });

  const [shareAfter, setShareAfter] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const submittedRef = useRef(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [pendingDeleteRowId, setPendingDeleteRowId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'edit' | 'overview'>('edit');
  const [focusRowId, setFocusRowId] = useState<string | null>(null);
  const [showReferencePanel, setShowReferencePanel] = useState(false);
  const [referenceTab, setReferenceTab] = useState<'items' | 'menus'>('items');
  const [referenceIntensityFilter, setReferenceIntensityFilter] = useState<string>('ALL');
  const [referenceSearch, setReferenceSearch] = useState('');
  const [selectedRefMenuId, setSelectedRefMenuId] = useState<string | null>(null);
  const [selectedRefItemKeys, setSelectedRefItemKeys] = useState<string[]>([]);
  const [inlineRefRowId, setInlineRefRowId] = useState<string | null>(null);
  const [refCopyNotice, setRefCopyNotice] = useState<string | null>(null);
  const isDirtyRef = useRef(false);
  const hydratedVersionIdRef = useRef<string | null>(sourceLatestVersion?.id ?? null);
  const loadedDraftScopeRef = useRef<string | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const referencePanelRef = useRef<HTMLElement | null>(null);
  const draftTimerRef = useRef<number | null>(null);
  const pendingDraftSaveRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!sourceLatestVersion) return;
    if (isDirtyRef.current) return;
    if (hydratedVersionIdRef.current === sourceLatestVersion.id) return;

    hydratedVersionIdRef.current = sourceLatestVersion.id;
    setTitle(
      isRevisionMode
        ? sourceLatestVersion.title
        : `${sourceLatestVersion.title}（コピー）`
    );
    if (sourceLatestVersion.content?.rows?.length) {
      setRows(
        sourceLatestVersion.content.rows.map((r) => ({
          ...r,
          id: isRevisionMode ? r.id : createRowId(),
        }))
      );
    }
  }, [sourceLatestVersion, isRevisionMode]);

  useEffect(() => {
    if (!userId || !isCoach || sourceMenuId) {
      loadedDraftScopeRef.current = null;
      return;
    }
    const scope = `${userId}:${draftKey}`;
    if (loadedDraftScopeRef.current === scope) return;

    loadedDraftScopeRef.current = scope;
    isDirtyRef.current = false;
    submittedRef.current = false;
    let cancelled = false;
    let finished = false;

    void loadDraft<{ title: string; rows: MenuItemRow[] }>(userId, draftKey)
      .then((draft) => {
        finished = true;
        if (cancelled || isDirtyRef.current) return;
        if (draft && (draft.title || draft.rows?.length)) {
          setTitle(draft.title ?? '');
          if (Array.isArray(draft.rows) && draft.rows.length > 0) {
            setRows(draft.rows);
          }
          setDraftRestored(true);
        }
      })
      .catch(() => {
        finished = true;
      });

    return () => {
      cancelled = true;
      if (!finished && loadedDraftScopeRef.current === scope) {
        loadedDraftScopeRef.current = null;
      }
    };
  }, [userId, isCoach, sourceMenuId, draftKey]);

  useEffect(() => {
    if (
      !userId ||
      !isCoach ||
      !isDirtyRef.current ||
      submittedRef.current ||
      submittingRef.current
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      draftTimerRef.current = null;
      if (submittedRef.current || submittingRef.current) return;
      pendingDraftSaveRef.current = saveDraft(userId, draftKey, { title, rows }).catch(() => {});
    }, 300);
    draftTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (draftTimerRef.current === timer) {
        draftTimerRef.current = null;
      }
    };
  }, [userId, isCoach, draftKey, title, rows]);

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if ((isDirtyRef.current || submittingRef.current) && !submittedRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  const normalizedRowsForCalc = useMemo(
    () =>
      rows.map((r) => ({
        ...r,
        circle: formatCircleInput(r.circle),
      })),
    [rows]
  );
  const metrics = useMemo(() => calculateMenuMetrics(rows), [rows]);
  const circleInterval = useMemo(
    () => computeMenuCircleInterval(normalizedRowsForCalc),
    [normalizedRowsForCalc]
  );
  const validation = useMemo(() => validateMenuVersionInput(title, rows), [title, rows]);

  const pastReferenceMenus = useMemo(() => {
    const latestMap = new Map<string, (typeof dataset.menu_versions)[number]>();
    for (const v of dataset.menu_versions) {
      const prev = latestMap.get(v.menu_id);
      if (!prev || v.version_no > prev.version_no) {
        latestMap.set(v.menu_id, v);
      }
    }
    return dataset.menus
      .filter((m) => m.id !== menuId)
      .map((m) => {
        const ver = latestMap.get(m.id);
        if (!ver) return null;
        const verRows = ver.content?.rows ?? [];
        const verMetrics = calculateMenuMetrics(verRows);
        return {
          menu: m,
          version: ver,
          title: ver.title,
          rows: verRows,
          totalDistanceM: verMetrics.totalDistanceM,
          updatedAt: m.updated_at || ver.created_at,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .sort((a, b) => {
        if (a.menu.is_archived !== b.menu.is_archived) {
          return a.menu.is_archived ? 1 : -1;
        }
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [dataset.menus, dataset.menu_versions, menuId]);

  const allPastItems = useMemo(
    () => collectPastMenuItems(dataset.menus, dataset.menu_versions, menuId),
    [dataset.menus, dataset.menu_versions, menuId]
  );

  const pastItemCountByIntensity = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of allPastItems) {
      map.set(item.row.intensity, (map.get(item.row.intensity) ?? 0) + 1);
    }
    return map;
  }, [allPastItems]);

  const filteredRefItems = useMemo(
    () =>
      filterPastMenuItems(allPastItems, {
        intensity: referenceIntensityFilter,
        search: referenceSearch,
      }),
    [allPastItems, referenceIntensityFilter, referenceSearch]
  );

  const filteredRefMenus = useMemo(() => {
    const q = referenceSearch.trim().toLowerCase();
    return pastReferenceMenus.filter((item) => {
      if (
        referenceIntensityFilter !== 'ALL' &&
        !item.rows.some((r) => !r.is_group_header && r.intensity === referenceIntensityFilter)
      ) {
        return false;
      }
      if (!q) return true;
      if (item.title.toLowerCase().includes(q)) return true;
      return item.rows.some(
        (r) =>
          r.stroke.toLowerCase().includes(q) ||
          r.block_type.toLowerCase().includes(q) ||
          r.intensity.toLowerCase().includes(q) ||
          r.instruction.toLowerCase().includes(q) ||
          r.free_text.toLowerCase().includes(q)
      );
    });
  }, [pastReferenceMenus, referenceIntensityFilter, referenceSearch]);

  const activeRefMenu = useMemo(() => {
    if (filteredRefMenus.length === 0) return null;
    if (selectedRefMenuId) {
      const found = filteredRefMenus.find((item) => item.menu.id === selectedRefMenuId);
      if (found) return found;
    }
    return filteredRefMenus[0];
  }, [filteredRefMenus, selectedRefMenuId]);

  useEffect(() => {
    if (viewMode !== 'edit' || !focusRowId) return;
    const el = rowRefs.current[focusRowId];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setFocusRowId(null);
  }, [viewMode, focusRowId]);

  if (!isCoach) {
    return (
      <div className="rounded-3xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-6 text-sm text-[var(--status-danger-text)]">
        メニューの作成・編集はコーチアカウントのみ操作できます。
      </div>
    );
  }

  const toggleRefItemKey = (key: string) => {
    setSelectedRefItemKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const addSingleReferenceItem = (sourceRow: MenuItemRow) => {
    if (rows.length >= MAX_MENU_ROWS) {
      setRefCopyNotice(`最大行数（${MAX_MENU_ROWS}行）に達しているため追加できません。`);
      return;
    }
    const cloned = cloneMenuItemForReuse(sourceRow);
    isDirtyRef.current = true;
    setRows((prev) => [...prev, cloned]);
    setRefCopyNotice(
      `「${sourceRow.distance_m}m × ${sourceRow.reps}t × ${sourceRow.sets}s (${sourceRow.intensity})」を現在のメニューに追加しました（元メニューは変更されません）。`
    );
  };

  const addSelectedReferenceItems = (candidatePool = allPastItems) => {
    const remaining = MAX_MENU_ROWS - rows.length;
    if (remaining <= 0) {
      setRefCopyNotice(`最大行数（${MAX_MENU_ROWS}行）に達しているため追加できません。`);
      return;
    }
    const selectedSet = new Set(selectedRefItemKeys);
    const chosen = candidatePool.filter((item) => selectedSet.has(item.key));
    if (chosen.length === 0) return;

    const cloned = chosen.slice(0, remaining).map((item) => cloneMenuItemForReuse(item.row));
    isDirtyRef.current = true;
    setRows((prev) => [...prev, ...cloned]);
    setSelectedRefItemKeys((prev) => prev.filter((k) => !chosen.some((c) => c.key === k)));
    setRefCopyNotice(
      `選択した${cloned.length}項目を現在のメニューに追加しました（元メニューは変更されません）。`
    );
  };

  const openFullReferenceForIntensity = (intensity: string) => {
    setReferenceIntensityFilter(intensity);
    setReferenceTab('items');
    setShowReferencePanel(true);
    setRefCopyNotice(null);
    window.setTimeout(() => {
      referencePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const updateRow = (idx: number, patch: Partial<MenuItemRow>) => {
    isDirtyRef.current = true;
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const addRow = () => {
    if (rows.length >= MAX_MENU_ROWS) return;
    isDirtyRef.current = true;
    setRows((prev) => [...prev, makeEmptyRow()]);
  };

  const requestRemoveRow = (rowId: string) => {
    if (rows.length <= 1) return;
    setPendingDeleteRowId(rowId);
  };

  const confirmRemoveRow = () => {
    if (!pendingDeleteRowId || rows.length <= 1) {
      setPendingDeleteRowId(null);
      return;
    }
    isDirtyRef.current = true;
    setRows((prev) => prev.filter((r) => r.id !== pendingDeleteRowId));
    setPendingDeleteRowId(null);
  };

  const moveRow = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= rows.length) return;
    isDirtyRef.current = true;
    setRows((prev) => {
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setSubmitError(null);

    const preparedRows: MenuItemRow[] = rows.map((r) => {
      const normalizedCircle = formatCircleInput(r.circle);
      let normalizedHr: string | null = null;
      if (r.hr != null) {
        const hrText = String(r.hr).trim();
        normalizedHr = hrText === '' ? null : hrText;
      }
      return {
        ...r,
        circle: normalizedCircle,
        hr: normalizedHr,
      };
    });
    setRows(preparedRows);

    const check = validateMenuVersionInput(title, preparedRows);
    if (!check.valid) {
      setSubmitError(check.errors.join(' '));
      return;
    }

    submittingRef.current = true;
    submittedRef.current = true;
    isDirtyRef.current = false;
    if (draftTimerRef.current != null) {
      window.clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    setSubmitting(true);
    try {
      await pendingDraftSaveRef.current;
      if (isRevisionMode && menuId) {
        await reviseMenu({
          menuId,
          title,
          rows: preparedRows,
          shareAfter,
        });
        if (userId) await deleteDraft(userId, draftKey);
        navigate(`/menus/${menuId}`, {
          state: { saveNotice: 'メニューの変更を保存しました。' },
        });
      } else {
        const newId = await createMenu({
          title,
          rows: preparedRows,
          shareNow: shareAfter,
        });
        if (userId) await deleteDraft(userId, draftKey);
        navigate(`/menus/${newId}`, {
          state: { saveNotice: '練習メニューを保存しました。' },
        });
      }
    } catch (err) {
      submittedRef.current = false;
      isDirtyRef.current = true;
      setSubmitError(err instanceof Error ? err.message : '保存に失敗しました。');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const pendingDeleteIndex = pendingDeleteRowId
    ? rows.findIndex((r) => r.id === pendingDeleteRowId)
    : -1;
  const pendingDeleteRow = pendingDeleteIndex >= 0 ? rows[pendingDeleteIndex] : null;

  return (
    <form onSubmit={(e) => e.preventDefault()} className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
            {isRevisionMode ? '練習メニューを編集' : '新しい練習メニューを作成'}
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            {isRevisionMode
              ? '変更内容を保存すると最新版として反映されます（過去の練習記録が参照している内容はそのまま残ります）。'
              : '練習ブロックを追加すると、総距離と強度割合が自動で計算されます。'}
          </p>
        </div>
      </div>

      {draftRestored && (
        <div className="rounded-3xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-3 text-xs font-medium text-[var(--text-primary)]">
          入力途中の下書きを復元しました。
        </div>
      )}

      {submitError && (
        <div className="rounded-3xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-sm text-[var(--status-danger-text)]">
          {submitError}
        </div>
      )}

      {/* Title & Live Metrics Summary */}
      <section className="aquvia-surface rounded-3xl p-4 sm:p-5 space-y-4">
        <div>
          <label
            htmlFor="menu-title"
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            メニュー名（必須・1〜200文字）
          </label>
          <input
            id="menu-title"
            type="text"
            maxLength={200}
            required
            value={title}
            onChange={(e) => {
              isDirtyRef.current = true;
              setTitle(e.target.value);
            }}
            placeholder="例: 2026-11-23 朝練 スピード持久"
            className="aquvia-input mt-1.5 w-full rounded-2xl px-3.5 py-2 text-base sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-3">
          <div className="space-y-1">
            <div className="text-xs text-[var(--text-muted)]">総距離</div>
            <div className="font-mono-num text-2xl font-bold text-[var(--accent)]">
              {formatDistanceM(metrics.totalDistanceM)}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 text-xs font-mono-num text-[var(--text-secondary)]">
            {metrics.byIntensity.map((b) => (
              <div key={b.intensity} className="aquvia-surface-elevated rounded-md px-2 py-0.5">
                <span className="font-bold text-[var(--text-primary)]">{b.intensity}</span>:{' '}
                {formatDistanceM(b.distance_m)} ({b.percentage}%)
              </div>
            ))}
          </div>

          <div className="text-xs font-mono-num text-[var(--text-muted)]">
            {rows.length}/{MAX_MENU_ROWS}行
          </div>
        </div>

        <div className="aquvia-surface-elevated rounded-2xl px-3.5 py-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--text-secondary)]">
              サークル基準の予定時間
            </span>
            <span className="font-mono-num text-sm font-bold text-[var(--text-primary)]">
              {circleInterval.totalIntervalMs != null
                ? `${formatCircleDurationLabel(circleInterval.totalIntervalMs)}${
                    circleInterval.hasCircleForAll ? '' : '（一部未設定行を除く）'
                  }`
                : circleInterval.summaryText}
            </span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
            {circleInterval.totalIntervalMs != null
              ? '※ 各行の「サークル時間 × 本数 × セット数」の合計です（実際の泳速や休憩時間の実数値ではありません）。'
              : '※ サークルが未設定のため算出できません（根拠のない推定時間は表示しません）。'}
          </p>
        </div>
      </section>

      {/* Editor View Mode & Past Menu Reference Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label="メニュー表示切替"
          className="inline-flex rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'edit'}
            onClick={() => setViewMode('edit')}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
              viewMode === 'edit'
                ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Edit3 className="h-4 w-4 shrink-0" />
            <span>編集</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'overview'}
            onClick={() => setViewMode('overview')}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
              viewMode === 'overview'
                ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <ListChecks className="h-4 w-4 shrink-0" />
            <span>全体表示</span>
          </button>
        </div>

        <button
          type="button"
          aria-expanded={showReferencePanel}
          onClick={() => {
            setShowReferencePanel((prev) => !prev);
            setRefCopyNotice(null);
          }}
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-4 text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
            showReferencePanel
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'aquvia-btn-secondary'
          }`}
        >
          <BookOpen className="h-4 w-4 shrink-0" />
          <span>過去メニューを参考</span>
          {pastReferenceMenus.length > 0 && (
            <span className="font-mono-num text-[11px] opacity-80">
              ({pastReferenceMenus.length})
            </span>
          )}
        </button>
      </div>

      {/* Past Menu Reference Panel (Read-Only, Intensity Filter & Individual Reuse) */}
      {showReferencePanel && (
        <section
          ref={referencePanelRef}
          className="aquvia-surface rounded-3xl border border-[var(--accent-border)] p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                過去メニューの参照（読み取り専用）
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                過去のメニューや強度ごとの練習項目を確認できます。使いたい項目だけ選んで追加でき、元データは変更されません。
              </p>
            </div>
            <button
              type="button"
              aria-label="過去メニュー参考を閉じる"
              onClick={() => setShowReferencePanel(false)}
              className="aquvia-btn-secondary inline-flex min-h-[44px] items-center gap-1 rounded-full px-3.5 text-xs whitespace-nowrap"
            >
              <X className="h-4 w-4" />
              <span>閉じる</span>
            </button>
          </div>

          {allPastItems.length === 0 && pastReferenceMenus.length === 0 ? (
            <div className="aquvia-surface-elevated rounded-2xl p-5 text-center text-xs sm:text-sm text-[var(--text-muted)]">
              参照できる過去のメニューはまだありません。
            </div>
          ) : (
            <div className="space-y-3">
              {/* Sub-tabs: By Intensity/Item vs By Menu */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="過去メニュー参照方法"
                  className="inline-flex rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 gap-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={referenceTab === 'items'}
                    onClick={() => setReferenceTab('items')}
                    className={`inline-flex min-h-[44px] items-center rounded-xl px-3.5 text-xs font-semibold transition whitespace-nowrap ${
                      referenceTab === 'items'
                        ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    強度・項目から探す（{filteredRefItems.length}件）
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={referenceTab === 'menus'}
                    onClick={() => setReferenceTab('menus')}
                    className={`inline-flex min-h-[44px] items-center rounded-xl px-3.5 text-xs font-semibold transition whitespace-nowrap ${
                      referenceTab === 'menus'
                        ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    メニュー別に見る（{filteredRefMenus.length}件）
                  </button>
                </div>
              </div>

              {/* Intensity Filter Bar */}
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="強度で絞り込み">
                <button
                  type="button"
                  onClick={() => setReferenceIntensityFilter('ALL')}
                  className={`min-h-[44px] min-w-[44px] rounded-xl border px-3 text-xs font-semibold transition whitespace-nowrap ${
                    referenceIntensityFilter === 'ALL'
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent-border)]'
                  }`}
                >
                  すべて ({allPastItems.length})
                </button>
                {INTENSITY_LEVELS.map((lvl) => {
                  const cnt = pastItemCountByIntensity.get(lvl) ?? 0;
                  const active = referenceIntensityFilter === lvl;
                  if (cnt === 0 && !active) return null;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setReferenceIntensityFilter(lvl)}
                      className={`min-h-[44px] min-w-[44px] rounded-xl border px-3 font-mono-num text-xs font-semibold transition whitespace-nowrap ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent-border)]'
                      }`}
                    >
                      {lvl} ({cnt})
                    </button>
                  );
                })}
              </div>

              {/* Keyword Search */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  id="past-menu-ref-search"
                  type="search"
                  value={referenceSearch}
                  onChange={(e) => setReferenceSearch(e.target.value)}
                  placeholder="タイトル・種目・距離・サークル・指示で検索"
                  className="aquvia-input w-full rounded-2xl pl-10 pr-3.5 py-2 text-base sm:text-sm"
                />
              </div>

              {refCopyNotice && (
                <div className="rounded-2xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--status-success-text)]">
                  {refCopyNotice}
                </div>
              )}

              {referenceTab === 'items' ? (
                filteredRefItems.length === 0 ? (
                  <div className="aquvia-surface-elevated rounded-2xl p-4 text-center text-xs text-[var(--text-muted)]">
                    条件に一致する過去の練習項目が見つかりません。
                  </div>
                ) : (
                  <div className="space-y-3">
                    {selectedRefItemKeys.length > 0 && (
                      <div className="aquvia-surface-elevated flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--accent-border)] px-3.5 py-2.5">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          {selectedRefItemKeys.length}項目を選択中
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedRefItemKeys([])}
                            className="aquvia-btn-secondary min-h-[44px] rounded-full px-3.5 text-xs whitespace-nowrap"
                          >
                            選択解除
                          </button>
                          <button
                            type="button"
                            onClick={() => addSelectedReferenceItems(allPastItems)}
                            disabled={rows.length >= MAX_MENU_ROWS}
                            className="aquvia-btn-pill inline-flex min-h-[44px] items-center gap-1.5 px-4 text-xs disabled:opacity-40 whitespace-nowrap"
                          >
                            <CopyPlus className="h-4 w-4 shrink-0" />
                            <span>選択した{selectedRefItemKeys.length}項目を追加</span>
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="max-h-96 overflow-y-auto space-y-2 pr-0.5">
                      {filteredRefItems.map((item) => {
                        const checked = selectedRefItemKeys.includes(item.key);
                        const memoCombined = [item.row.instruction, item.row.free_text]
                          .filter(Boolean)
                          .join('\n');
                        return (
                          <div
                            key={item.key}
                            className={`rounded-2xl border p-3.5 space-y-2 transition ${
                              checked
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]'
                            }`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <label className="flex min-h-[44px] flex-1 min-w-0 cursor-pointer items-start gap-2.5 select-none">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleRefItemKey(item.key)}
                                  className="mt-1 h-4 w-4 shrink-0 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                                />
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                    <span className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 font-mono-num text-xs font-bold text-[var(--accent)]">
                                      {item.row.intensity}
                                    </span>
                                    <span className="text-xs font-semibold text-[var(--text-secondary)]">
                                      {item.row.block_type}
                                    </span>
                                    <span className="font-mono-num text-sm font-bold text-[var(--text-primary)]">
                                      {item.row.distance_m}m × {item.row.reps}t × {item.row.sets}s
                                    </span>
                                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                                      {item.row.stroke}
                                    </span>
                                    <span className="font-mono-num text-xs font-bold text-[var(--accent)]">
                                      ({formatDistanceM(item.distanceM)})
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono-num text-[11px] text-[var(--text-secondary)]">
                                    {item.row.circle && <span>サークル {formatCircleInput(item.row.circle)}</span>}
                                    {item.row.hr != null && String(item.row.hr).trim() !== '' && (
                                      <span>HR {String(item.row.hr)}</span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-[var(--text-muted)] break-words [overflow-wrap:anywhere]">
                                    参照元: {item.menuTitle}
                                    {item.sectionHeading ? ` / ${item.sectionHeading}` : ''} ·{' '}
                                    {formatIsoToJstDate(item.updatedAt)}
                                  </div>
                                </div>
                              </label>

                              <button
                                type="button"
                                onClick={() => addSingleReferenceItem(item.row)}
                                disabled={rows.length >= MAX_MENU_ROWS}
                                className="aquvia-btn-secondary inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-full px-3.5 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                <span>この項目を追加</span>
                              </button>
                            </div>

                            {memoCombined && (
                              <p className="text-xs leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap break-words [overflow-wrap:anywhere] border-t border-[var(--border-subtle)] pt-1.5">
                                {memoCombined}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )
              ) : filteredRefMenus.length === 0 ? (
                <div className="aquvia-surface-elevated rounded-2xl p-4 text-center text-xs text-[var(--text-muted)]">
                  条件に一致する過去メニューが見つかりません。
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
                  <div className="lg:col-span-5 max-h-60 overflow-y-auto space-y-1.5 pr-0.5">
                    {filteredRefMenus.map((item) => {
                      const isSelected = activeRefMenu?.menu.id === item.menu.id;
                      return (
                        <button
                          key={item.menu.id}
                          type="button"
                          onClick={() => {
                            setSelectedRefMenuId(item.menu.id);
                            setRefCopyNotice(null);
                          }}
                          className={`w-full min-h-[44px] rounded-2xl border px-3.5 py-2.5 text-left transition ${
                            isSelected
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--accent-border)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                              {item.title}
                            </span>
                            {item.menu.is_archived && (
                              <span className="shrink-0 rounded-md bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                                アーカイブ
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-num text-[11px] text-[var(--text-muted)]">
                            <span className="font-semibold text-[var(--accent)]">
                              {formatDistanceM(item.totalDistanceM)}
                            </span>
                            <span>·</span>
                            <span>{item.rows.length}行</span>
                            <span>·</span>
                            <span>{formatIsoToJstDate(item.updatedAt)}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {activeRefMenu && (
                    <div className="lg:col-span-7 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--text-secondary)]">
                          参照プレビュー（必要な項目だけ「+ この項目を追加」で取り込めます）
                        </span>
                      </div>

                      <div className="max-h-96 overflow-y-auto pr-0.5">
                        <MenuOverviewList
                          compactHeader
                          title={activeRefMenu.title}
                          rows={activeRefMenu.rows}
                          onAddRow={(sourceRow) => addSingleReferenceItem(sourceRow)}
                          addDisabled={rows.length >= MAX_MENU_ROWS}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Full Overview Mode OR Menu Rows Builder */}
      {viewMode === 'overview' ? (
        <section className="aquvia-surface rounded-3xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                メニュー全体表示（作成中の流れ）
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                項目の追加・変更・並べ替えが即時に反映されます。各行をタップすると編集位置へ移動します。
              </p>
            </div>
            <button
              type="button"
              onClick={() => setViewMode('edit')}
              className="aquvia-btn-secondary inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold whitespace-nowrap"
            >
              <Edit3 className="h-4 w-4" />
              <span>編集に戻る</span>
            </button>
          </div>

          <MenuOverviewList
            title={title || '（タイトル未入力）'}
            rows={rows}
            onSelectRow={(idx) => {
              setFocusRowId(rows[idx]?.id ?? null);
              setViewMode('edit');
            }}
          />
        </section>
      ) : (
        <section className="space-y-3">
          {rows.map((row, index) => {
            const rowDist = computeRowDistance(row);
            const idBase = `menu-row-${row.id}`;
            const formattedCirclePreview = formatCircleInput(row.circle);
            const showCirclePreview =
              row.circle.trim() !== '' && formattedCirclePreview !== row.circle.trim();
            return (
              <div
                key={row.id}
                ref={(el) => {
                  rowRefs.current[row.id] = el;
                }}
                className="aquvia-surface rounded-3xl p-4 sm:p-5 space-y-3"
              >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <span className="font-mono-num text-xs font-bold text-[var(--text-muted)]">
                    #{index + 1}
                  </span>
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] min-h-[44px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(row.is_group_header)}
                      onChange={(e) =>
                        updateRow(index, { is_group_header: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                    />
                    <span>見出し行（距離加算しない）</span>
                  </label>
                </div>

                <div className="flex items-center gap-1">
                  <span className="font-mono-num text-xs font-bold text-[var(--text-primary)] mr-1.5">
                    {row.is_group_header ? '見出し' : formatDistanceM(rowDist)}
                  </span>
                  <button
                    type="button"
                    onClick={() => moveRow(index, -1)}
                    disabled={index === 0}
                    aria-label="上へ移動"
                    className="tap-target flex items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveRow(index, 1)}
                    disabled={index === rows.length - 1}
                    aria-label="下へ移動"
                    className="tap-target flex items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => requestRemoveRow(row.id)}
                    disabled={rows.length <= 1}
                    aria-label="行を削除"
                    className="tap-target flex items-center justify-center rounded-full text-[var(--status-danger-text)] hover:bg-[var(--status-danger-bg)] disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {!row.is_group_header && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
                    <div className="min-w-0">
                      <label
                        htmlFor={`${idBase}-block`}
                        className="block text-[11px] font-semibold text-[var(--text-muted)]"
                      >
                        練習タイプ
                      </label>
                      <select
                        id={`${idBase}-block`}
                        value={row.block_type}
                        onChange={(e) => updateRow(index, { block_type: e.target.value })}
                        className="aquvia-input mt-1 w-full rounded-2xl px-2 text-base sm:text-sm"
                      >
                        {BLOCK_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="min-w-0">
                      <label
                        htmlFor={`${idBase}-stroke`}
                        className="block text-[11px] font-semibold text-[var(--text-muted)]"
                      >
                        種目
                      </label>
                      <select
                        id={`${idBase}-stroke`}
                        value={row.stroke}
                        onChange={(e) => updateRow(index, { stroke: e.target.value })}
                        className="aquvia-input mt-1 w-full rounded-2xl px-2 text-base sm:text-sm"
                      >
                        {STROKE_TYPES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="min-w-0">
                      <label
                        htmlFor={`${idBase}-intensity`}
                        className="block text-[11px] font-semibold text-[var(--text-muted)]"
                      >
                        強度
                      </label>
                      <select
                        id={`${idBase}-intensity`}
                        value={row.intensity}
                        onChange={(e) => {
                          const nextIntensity = e.target.value;
                          updateRow(index, { intensity: nextIntensity });
                          const hasMatchingPast =
                            (pastItemCountByIntensity.get(nextIntensity) ?? 0) > 0;
                          if (hasMatchingPast) {
                            setInlineRefRowId(row.id);
                            setReferenceIntensityFilter(nextIntensity);
                          } else if (inlineRefRowId === row.id) {
                            setInlineRefRowId(null);
                          }
                        }}
                        className="aquvia-input mt-1 w-full rounded-2xl px-2 text-base sm:text-sm"
                      >
                        {INTENSITY_LEVELS.map((lvl) => (
                          <option key={lvl} value={lvl}>
                            {lvl}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Inline Intensity-Matched Past Item Discovery */}
                  {(() => {
                    const matchingPastItems = allPastItems.filter(
                      (item) => item.row.intensity === row.intensity
                    );
                    if (matchingPastItems.length === 0) return null;
                    const isInlineOpen = inlineRefRowId === row.id;
                    const selectedInInline = matchingPastItems.filter((item) =>
                      selectedRefItemKeys.includes(item.key)
                    );
                    return (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            aria-expanded={isInlineOpen}
                            onClick={() =>
                              setInlineRefRowId((prev) => (prev === row.id ? null : row.id))
                            }
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 text-xs font-semibold text-[var(--accent)] transition hover:opacity-90 whitespace-nowrap"
                          >
                            <BookOpen className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              過去の「{row.intensity}」項目を参考（{matchingPastItems.length}件）
                            </span>
                          </button>
                          {isInlineOpen && (
                            <button
                              type="button"
                              onClick={() => openFullReferenceForIntensity(row.intensity)}
                              className="aquvia-btn-secondary inline-flex min-h-[44px] items-center rounded-full px-3 text-xs font-semibold whitespace-nowrap"
                            >
                              全{matchingPastItems.length}件を比較・検索
                            </button>
                          )}
                        </div>

                        {isInlineOpen && (
                          <div className="aquvia-surface-elevated rounded-2xl border border-[var(--accent-border)] p-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[var(--text-primary)]">
                                過去の「{row.intensity}」練習項目（参考・選択追加可）
                              </span>
                              <button
                                type="button"
                                onClick={() => setInlineRefRowId(null)}
                                className="aquvia-btn-secondary inline-flex min-h-[44px] items-center gap-1 rounded-full px-3 text-xs whitespace-nowrap"
                              >
                                <X className="h-3.5 w-3.5" />
                                <span>閉じる</span>
                              </button>
                            </div>

                            {refCopyNotice && (
                              <div className="rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-3 py-2 text-xs font-semibold text-[var(--status-success-text)]">
                                {refCopyNotice}
                              </div>
                            )}

                            {selectedInInline.length > 0 && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg-surface)] px-3 py-2 border border-[var(--border-subtle)]">
                                <span className="text-xs font-semibold text-[var(--text-primary)]">
                                  {selectedInInline.length}項目を選択中
                                </span>
                                <button
                                  type="button"
                                  onClick={() => addSelectedReferenceItems(matchingPastItems)}
                                  disabled={rows.length >= MAX_MENU_ROWS}
                                  className="aquvia-btn-pill inline-flex min-h-[44px] items-center gap-1 px-3.5 text-xs disabled:opacity-40 whitespace-nowrap"
                                >
                                  <CopyPlus className="h-3.5 w-3.5" />
                                  <span>選択した項目を追加</span>
                                </button>
                              </div>
                            )}

                            <div className="max-h-64 overflow-y-auto space-y-1.5 pr-0.5">
                              {matchingPastItems.slice(0, 6).map((item) => {
                                const checked = selectedRefItemKeys.includes(item.key);
                                const memoSummary = [item.row.instruction, item.row.free_text]
                                  .filter(Boolean)
                                  .join(' / ');
                                return (
                                  <div
                                    key={item.key}
                                    className={`rounded-xl border p-2.5 space-y-1.5 ${
                                      checked
                                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                                    }`}
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <label className="flex min-h-[44px] flex-1 min-w-0 cursor-pointer items-center gap-2 select-none">
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() => toggleRefItemKey(item.key)}
                                          className="h-4 w-4 shrink-0 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                                        />
                                        <div className="min-w-0">
                                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-bold text-[var(--text-primary)]">
                                            <span className="font-mono-num">
                                              {item.row.distance_m}m × {item.row.reps}t × {item.row.sets}s
                                            </span>
                                            <span>{item.row.stroke}</span>
                                            {item.row.circle && (
                                              <span className="font-mono-num text-[var(--text-secondary)]">
                                                サークル {formatCircleInput(item.row.circle)}
                                              </span>
                                            )}
                                            <span className="font-mono-num text-[var(--accent)]">
                                              {item.row.intensity}
                                            </span>
                                          </div>
                                          <div className="truncate text-[11px] text-[var(--text-muted)]">
                                            {item.menuTitle}
                                            {memoSummary ? ` · ${memoSummary}` : ''}
                                          </div>
                                        </div>
                                      </label>

                                      <button
                                        type="button"
                                        onClick={() => addSingleReferenceItem(item.row)}
                                        disabled={rows.length >= MAX_MENU_ROWS}
                                        className="aquvia-btn-secondary inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-full px-3 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                                      >
                                        <Plus className="h-3.5 w-3.5" />
                                        <span>この項目を追加</span>
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <PresetOrNumericField
                      id={`${idBase}-distance`}
                      label="距離 (m)"
                      value={row.distance_m}
                      min={0}
                      max={10000}
                      step={1}
                      unit="m"
                      presets={DISTANCE_PRESETS}
                      onChange={(nextVal) => updateRow(index, { distance_m: nextVal })}
                    />

                    <PresetOrNumericField
                      id={`${idBase}-reps`}
                      label="回数 (t)"
                      value={row.reps}
                      min={1}
                      max={200}
                      unit="t"
                      presets={REPS_PRESETS}
                      onChange={(nextVal) => updateRow(index, { reps: nextVal })}
                    />

                    <PresetOrNumericField
                      id={`${idBase}-sets`}
                      label="セット数 (s)"
                      value={row.sets}
                      min={1}
                      max={50}
                      unit="s"
                      presets={SETS_PRESETS}
                      onChange={(nextVal) => updateRow(index, { sets: nextVal })}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-1">
                        <label
                          htmlFor={`${idBase}-circle`}
                          className="block text-[11px] font-semibold text-[var(--text-muted)]"
                        >
                          サークル
                        </label>
                        {showCirclePreview && (
                          <span className="font-mono-num text-[11px] font-bold text-[var(--accent)]">
                            → {formattedCirclePreview}
                          </span>
                        )}
                      </div>
                      <input
                        id={`${idBase}-circle`}
                        type="text"
                        value={row.circle}
                        onChange={(e) => updateRow(index, { circle: e.target.value })}
                        onBlur={(e) => {
                          const formatted = formatCircleInput(e.target.value);
                          if (formatted !== row.circle) {
                            updateRow(index, { circle: formatted });
                          }
                        }}
                        placeholder="例: 1:30 / 130"
                        className="aquvia-input mt-1 w-full rounded-2xl px-2.5 font-mono-num text-base sm:text-sm"
                      />
                    </div>

                    <div className="min-w-0">
                      <label
                        htmlFor={`${idBase}-hr`}
                        className="block text-[11px] font-semibold text-[var(--text-muted)]"
                      >
                        目標心拍 (HR)
                      </label>
                      <input
                        id={`${idBase}-hr`}
                        type="text"
                        value={row.hr == null ? '' : String(row.hr)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          updateRow(index, {
                            hr: raw.trim() === '' ? null : raw,
                          });
                        }}
                        onBlur={(e) => {
                          const trimmed = e.target.value.trim();
                          const nextHr = trimmed === '' ? null : trimmed;
                          if (nextHr !== row.hr) {
                            updateRow(index, { hr: nextHr });
                          }
                        }}
                        placeholder="例: 160 / 22〜25 / MAX"
                        className="aquvia-input mt-1 w-full rounded-2xl px-2.5 font-mono-num text-base sm:text-sm"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="min-w-0">
                  <label
                    htmlFor={`${idBase}-instruction`}
                    className="block text-[11px] font-semibold text-[var(--text-muted)]"
                  >
                    {row.is_group_header ? 'ブロック見出し（改行可）' : '詳細指示（複数行・改行可）'}
                  </label>
                  <AutoResizeTextarea
                    id={`${idBase}-instruction`}
                    value={row.instruction}
                    onChange={(nextVal) => updateRow(index, { instruction: nextVal })}
                    placeholder={
                      row.is_group_header
                        ? '例: Main Set\n（集中してリズム良く）'
                        : '例: 後半ビルドアップ\n・ラスト25mはフォーム意識'
                    }
                  />
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor={`${idBase}-free-text`}
                    className="block text-[11px] font-semibold text-[var(--text-muted)]"
                  >
                    メモ（複数行・改行可）
                  </label>
                  <AutoResizeTextarea
                    id={`${idBase}-free-text`}
                    value={row.free_text}
                    onChange={(nextVal) => updateRow(index, { free_text: nextVal })}
                    placeholder={'補足メモ（任意）\n例: パドル使用可 / 水分補給あり'}
                  />
                </div>
              </div>
            </div>
          );
        })}

        <button
          type="button"
          onClick={addRow}
          disabled={rows.length >= MAX_MENU_ROWS}
          className="aquvia-btn-secondary flex w-full min-h-[48px] items-center justify-center gap-2 rounded-full border-dashed text-sm disabled:opacity-40"
        >
          <Plus className="h-4 w-4" />
          <span>メニュー行を追加</span>
        </button>
      </section>
      )}

      {/* Bottom Save Bar */}
      <section className="aquvia-surface flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 rounded-3xl p-4 sm:p-5">
        <label className="inline-flex items-center gap-2.5 text-sm font-medium text-[var(--text-primary)] min-h-[44px] cursor-pointer">
          <input
            type="checkbox"
            checked={shareAfter}
            onChange={(e) => setShareAfter(e.target.checked)}
            className="h-5 w-5 rounded border-[var(--border-strong)] accent-[var(--accent)]"
          />
          <span>保存後に選手へ共有する</span>
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="aquvia-btn-secondary min-h-[48px] rounded-full px-5 text-sm whitespace-nowrap"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={submitting || !validation.valid}
            className="aquvia-btn-pill inline-flex min-h-[48px] items-center justify-center gap-2 px-6 text-sm disabled:opacity-50 whitespace-nowrap"
          >
            <Save className="h-4 w-4" />
            <span>{submitting ? '保存中...' : isRevisionMode ? '変更を保存' : 'メニューを保存'}</span>
          </button>
        </div>
      </section>

      {pendingDeleteRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-menu-row-title"
          className="fixed inset-0 z-[100] flex items-center sm:items-center justify-center bg-black/65 backdrop-blur-xs p-4"
        >
          <div className="aquvia-surface w-full max-w-md rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2
                id="delete-menu-row-title"
                className="text-base font-bold text-[var(--text-primary)]"
              >
                メニュー行を削除しますか？
              </h2>
              <button
                type="button"
                aria-label="閉じる"
                onClick={() => setPendingDeleteRowId(null)}
                className="tap-target flex items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="aquvia-surface-elevated rounded-2xl p-3 text-xs text-[var(--text-secondary)] space-y-1">
              <div className="font-semibold text-[var(--text-primary)] break-words [overflow-wrap:anywhere]">
                #{pendingDeleteIndex + 1}{' '}
                {pendingDeleteRow.is_group_header
                  ? `見出し: ${pendingDeleteRow.instruction || pendingDeleteRow.free_text || '無題'}`
                  : `${pendingDeleteRow.block_type} ${pendingDeleteRow.distance_m}m × ${pendingDeleteRow.reps}t × ${pendingDeleteRow.sets}s (${pendingDeleteRow.stroke})`}
              </div>
              <p className="text-[var(--text-muted)]">
                削除を実行するとこの行が編集画面から取り除かれます。キャンセルすると入力中の内容はすべて保持されます。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteRowId(null)}
                className="aquvia-btn-secondary min-h-[44px] rounded-full px-4 text-xs"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={confirmRemoveRow}
                className="min-h-[44px] rounded-full bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700"
              >
                削除する
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
};
