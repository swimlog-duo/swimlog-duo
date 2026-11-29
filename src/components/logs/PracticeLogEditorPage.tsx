import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckSquare, Plus, RotateCcw, Save, Square } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useSwimData } from '../../hooks/useSwimData';
import { deleteDraft, loadDraft, saveDraft } from '../../lib/offlineDb';
import type { MenuItemRow, SetResultRow, SplitRecord } from '../../types/database';
import { getTodayJst } from '../../utils/dateJst';
import {
  buildStructuredSplits,
  calculateMenuMetrics,
  canonicalSplitsEqual,
  computeActualEntryDistanceM,
  computeRowDistance,
  deriveTopLevelSetMeta,
  formatDistanceM,
  formatTimeMs,
  parseSetResultBreakdown,
  parseTimeInputToMs,
  type SetInputSpec,
} from '../../utils/swimCalculations';

interface SetLogInput {
  setNumber: number;
  conducted: boolean;
  actualDistM: string;
  actualReps: string;
  times: string[];
  rating: string;
  impression: string;
}

interface RowLogInput {
  row_id: string;
  rep_time_text: string;
  explicitly_conducted?: boolean;
  sets: SetLogInput[];
}

interface PracticeLogDraft {
  practiceDate: string;
  dayNote: string;
  dayNoteTouched?: boolean;
  selectedVersionId: string;
  totalTimeText: string;
  entryRating: string;
  entryImpression: string;
  expandedRowIds: string[];
  rowInputs: Record<string, RowLogInput>;
}

function createDefaultSetsForRow(row: MenuItemRow): SetLogInput[] {
  const numSets = Math.max(1, Math.floor(row.sets || 1));
  const numReps = Math.max(1, Math.floor(row.reps || 1));
  const distStr = String(Math.max(1, Math.floor(row.distance_m || 25)));
  return Array.from({ length: numSets }, (_, idx) => ({
    setNumber: idx + 1,
    conducted: true,
    actualDistM: distStr,
    actualReps: String(numReps),
    times: Array<string>(numReps).fill(''),
    rating: '',
    impression: '',
  }));
}

function createDefaultRowInput(row: MenuItemRow): RowLogInput {
  return {
    row_id: row.id,
    rep_time_text: '',
    explicitly_conducted: false,
    sets: createDefaultSetsForRow(row),
  };
}

function rowInputFromSetResult(sr: SetResultRow, row: MenuItemRow): RowLogInput {
  const breakdown = parseSetResultBreakdown(sr, row);
  const plannedSets = Math.max(1, Math.floor(row.sets || 1));
  const plannedReps = Math.max(1, Math.floor(row.reps || 1));
  const maxSetInData = breakdown.sets.reduce((m, s) => Math.max(m, s.setNumber), 0);
  const totalSets = Math.max(plannedSets, maxSetInData);
  const bySetNum = new Map(breakdown.sets.map((s) => [s.setNumber, s]));

  const sets: SetLogInput[] = [];
  for (let s = 1; s <= totalSets; s += 1) {
    const found = bySetNum.get(s);
    if (found && (!breakdown.isLegacy || s === 1)) {
      const repCount = Math.max(1, found.reps.length || plannedReps);
      const times = Array<string>(repCount).fill('');
      for (const r of found.reps) {
        const idx = r.rep - 1;
        if (idx >= 0 && idx < repCount) {
          times[idx] = r.time_ms != null ? formatTimeMs(r.time_ms) : '';
        }
      }
      sets.push({
        setNumber: s,
        conducted: true,
        actualDistM: String(Math.max(1, found.actualDistM || row.distance_m || 25)),
        actualReps: String(repCount),
        times,
        rating: found.rating != null ? String(found.rating) : '',
        impression: found.impression ?? '',
      });
    } else {
      sets.push({
        setNumber: s,
        conducted: false,
        actualDistM: String(Math.max(1, row.distance_m || 25)),
        actualReps: String(plannedReps),
        times: Array<string>(plannedReps).fill(''),
        rating: '',
        impression: '',
      });
    }
  }

  return {
    row_id: row.id,
    rep_time_text: sr.time_ms != null ? formatTimeMs(sr.time_ms) : '',
    explicitly_conducted: true,
    sets,
  };
}

function isRowInputActive(input: RowLogInput | undefined, row: MenuItemRow): boolean {
  if (!input) return false;
  if (input.explicitly_conducted) return true;
  if (input.rep_time_text.trim() !== '') return true;
  const plannedSets = Math.max(1, Math.floor(row.sets || 1));
  const plannedReps = Math.max(1, Math.floor(row.reps || 1));
  const plannedDist = Math.max(1, Math.floor(row.distance_m || 25));

  if (input.sets.length !== plannedSets) return true;
  for (const s of input.sets) {
    if (!s.conducted) return true;
    if (Number(s.actualDistM) !== plannedDist) return true;
    if (Number(s.actualReps) !== plannedReps) return true;
    if (s.rating !== '') return true;
    if (s.impression.trim() !== '') return true;
    if (s.times.some((t) => t.trim() !== '')) return true;
  }
  return false;
}

function computeSetConductedMetrics(
  input: RowLogInput | undefined,
  row: MenuItemRow
): { actualDistanceM: number; conductedSets: number; conductedReps: number } {
  if (!input) {
    return { actualDistanceM: 0, conductedSets: 0, conductedReps: 0 };
  }
  let actualDistanceM = 0;
  let conductedSets = 0;
  let conductedReps = 0;
  for (const s of input.sets) {
    if (!s.conducted) continue;
    const reps = Math.max(0, Math.floor(Number(s.actualReps) || 0));
    if (reps <= 0) continue;
    const dist = Math.max(0, Math.floor(Number(s.actualDistM) || row.distance_m || 0));
    conductedSets += 1;
    conductedReps += reps;
    actualDistanceM += dist * reps;
  }
  return { actualDistanceM, conductedSets, conductedReps };
}

export const PracticeLogEditorPage: React.FC = () => {
  const { entryId: routeEntryId, dayId: routeDayId } = useParams<{
    entryId?: string;
    dayId?: string;
  }>();
  const [searchParams] = useSearchParams();
  const presetVersionId = searchParams.get('versionId') ?? '';
  const presetDayId = searchParams.get('dayId') ?? '';
  const navigate = useNavigate();

  const { session } = useAuth();
  const { dataset, savePracticeLogBatch, updatePracticeLogBatch } = useSwimData();

  const userId = session?.userId ?? '';
  const isAthlete = session?.role === 'athlete';
  const isEditMode = Boolean(routeEntryId || routeDayId);

  const routeDay = useMemo(() => {
    if (!routeDayId) return null;
    return dataset.practice_days.find((d) => d.id === routeDayId && !d.is_deleted) ?? null;
  }, [routeDayId, dataset.practice_days]);

  const routeDayEntries = useMemo(() => {
    if (!routeDayId) return [];
    return dataset.practice_entries
      .filter((e) => e.day_id === routeDayId && !e.is_deleted)
      .sort((a, b) => a.sort_order - b.sort_order);
  }, [routeDayId, dataset.practice_entries]);

  const targetEntry = useMemo(() => {
    if (!isEditMode) return null;
    if (routeEntryId) {
      return (
        dataset.practice_entries.find((e) => e.id === routeEntryId && !e.is_deleted) ?? null
      );
    }
    if (routeDayId) {
      return routeDayEntries.length === 1 ? routeDayEntries[0] : null;
    }
    return null;
  }, [isEditMode, routeEntryId, routeDayId, routeDayEntries, dataset.practice_entries]);

  const targetDay = useMemo(() => {
    if (!targetEntry) return null;
    return dataset.practice_days.find((d) => d.id === targetEntry.day_id && !d.is_deleted) ?? null;
  }, [targetEntry, dataset.practice_days]);

  const targetExistingSets = useMemo(() => {
    if (!targetEntry) return [];
    return dataset.set_results.filter((s) => s.entry_id === targetEntry.id && !s.is_deleted);
  }, [targetEntry, dataset.set_results]);

  const existingSetByRowId = useMemo(
    () => new Map(targetExistingSets.map((s) => [s.row_id, s])),
    [targetExistingSets]
  );

  const sharedVersions = useMemo(() => {
    const sharedMenuIds = new Set(
      dataset.menus.filter((m) => m.is_shared && !m.is_archived).map((m) => m.id)
    );
    const latestByMenu = new Map<string, (typeof dataset.menu_versions)[number]>();
    for (const v of dataset.menu_versions) {
      if (!sharedMenuIds.has(v.menu_id)) continue;
      const prev = latestByMenu.get(v.menu_id);
      if (!prev || v.version_no > prev.version_no) {
        latestByMenu.set(v.menu_id, v);
      }
    }
    return Array.from(latestByMenu.values());
  }, [dataset.menus, dataset.menu_versions]);

  const activeDays = useMemo(
    () =>
      dataset.practice_days
        .filter((d) => !d.is_deleted)
        .sort((a, b) => b.practice_date.localeCompare(a.practice_date)),
    [dataset.practice_days]
  );

  const presetDay = useMemo(
    () => (presetDayId ? activeDays.find((d) => d.id === presetDayId) ?? null : null),
    [presetDayId, activeDays]
  );

  const initialNewDate = presetDay?.practice_date ?? getTodayJst();
  const initialSameDateDay = useMemo(
    () =>
      presetDay ??
      activeDays.find((d) => d.practice_date === initialNewDate) ??
      null,
    [presetDay, activeDays, initialNewDate]
  );

  const [practiceDate, setPracticeDate] = useState<string>(initialNewDate);
  const [dayNote, setDayNote] = useState<string>(() => initialSameDateDay?.note ?? '');
  const [selectedVersionId, setSelectedVersionId] = useState<string>(() => {
    if (presetVersionId) return presetVersionId;
    return sharedVersions[0]?.id ?? '';
  });
  const [totalTimeText, setTotalTimeText] = useState('');
  const [entryRating, setEntryRating] = useState('');
  const [entryImpression, setEntryImpression] = useState('');
  const [expandedRowIds, setExpandedRowIds] = useState<string[]>([]);
  const [rowInputs, setRowInputs] = useState<Record<string, RowLogInput>>({});
  const [draftRestored, setDraftRestored] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const submittedRef = useRef(false);
  const isDirtyRef = useRef(false);
  const dayNoteTouchedRef = useRef(false);
  const loadedDraftScopeRef = useRef<string | null>(null);
  const prevScopeRef = useRef<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const draftKey = isEditMode
    ? `practice_log_edit_${targetEntry?.id ?? routeEntryId ?? routeDayId ?? 'entry'}`
    : `practice_log_new_${presetDayId || 'day'}`;

  const latestDraftRef = useRef<{
    userId: string;
    draftKey: string;
    payload: PracticeLogDraft;
  } | null>(null);

  useEffect(() => {
    if (!isEditMode && !selectedVersionId && sharedVersions.length > 0) {
      setSelectedVersionId(sharedVersions[0].id);
    }
  }, [isEditMode, selectedVersionId, sharedVersions]);

  const matchedDayForNewDate = useMemo(() => {
    if (isEditMode) return null;
    return activeDays.find((d) => d.practice_date === practiceDate) ?? null;
  }, [isEditMode, activeDays, practiceDate]);

  // Inherit presetDay date/note and keep untouched dayNote synced with existing same-date practice_days
  useEffect(() => {
    if (!isEditMode && presetDay && !isDirtyRef.current && !draftRestored) {
      setPracticeDate(presetDay.practice_date);
    }
  }, [isEditMode, presetDay, draftRestored]);

  useEffect(() => {
    if (!isEditMode && !dayNoteTouchedRef.current) {
      setDayNote(matchedDayForNewDate?.note ?? '');
    }
  }, [isEditMode, matchedDayForNewDate]);

  const activeVersion = useMemo(() => {
    if (isEditMode && targetEntry) {
      return dataset.menu_versions.find((v) => v.id === targetEntry.menu_version_id) ?? null;
    }
    return (
      dataset.menu_versions.find((v) => v.id === selectedVersionId) ??
      sharedVersions[0] ??
      null
    );
  }, [isEditMode, targetEntry, dataset.menu_versions, selectedVersionId, sharedVersions]);

  // Keep latestDraftRef synchronized for immediate flush on pagehide/unmount
  useEffect(() => {
    if (!userId || !isAthlete) {
      latestDraftRef.current = null;
      return;
    }
    latestDraftRef.current = {
      userId,
      draftKey,
      payload: {
        practiceDate,
        dayNote,
        dayNoteTouched: dayNoteTouchedRef.current,
        selectedVersionId: activeVersion?.id ?? selectedVersionId,
        totalTimeText,
        entryRating,
        entryImpression,
        expandedRowIds,
        rowInputs,
      },
    };
  }, [
    userId,
    isAthlete,
    draftKey,
    practiceDate,
    dayNote,
    activeVersion?.id,
    selectedVersionId,
    totalTimeText,
    entryRating,
    entryImpression,
    expandedRowIds,
    rowInputs,
  ]);

  // StrictMode-safe & account-switch-safe hydration (DB baseline for edit + IndexedDB draft overlay)
  useEffect(() => {
    if (!userId || !isAthlete) {
      loadedDraftScopeRef.current = null;
      prevScopeRef.current = null;
      return;
    }
    if (isEditMode && (!targetEntry || !targetDay || !activeVersion)) {
      return;
    }

    const scope = isEditMode
      ? `${userId}:edit:${targetEntry!.id}:${targetDay!.revision}:${targetEntry!.revision}`
      : `${userId}:new:${draftKey}:${presetDayId}:${presetVersionId}`;

    if (prevScopeRef.current !== null && prevScopeRef.current !== scope) {
      if (isEditMode && targetEntry && targetDay && activeVersion) {
        const initRowInputs: Record<string, RowLogInput> = {};
        const initExpanded: string[] = [];
        for (const r of activeVersion.content?.rows ?? []) {
          if (r.is_group_header) continue;
          const sr = existingSetByRowId.get(r.id);
          if (sr) {
            initRowInputs[r.id] = rowInputFromSetResult(sr, r);
            initExpanded.push(r.id);
          }
        }
        setPracticeDate(targetDay.practice_date);
        setDayNote(targetDay.note ?? '');
        setSelectedVersionId(targetEntry.menu_version_id);
        setTotalTimeText(
          targetEntry.total_time_ms != null ? formatTimeMs(targetEntry.total_time_ms) : ''
        );
        setEntryRating(targetEntry.rating != null ? String(targetEntry.rating) : '');
        setEntryImpression(targetEntry.impression ?? '');
        setRowInputs(initRowInputs);
        setExpandedRowIds(initExpanded);
      } else {
        const nextDate = presetDay?.practice_date ?? getTodayJst();
        const existingForDate =
          presetDay ?? activeDays.find((d) => d.practice_date === nextDate) ?? null;
        setPracticeDate(nextDate);
        setDayNote(existingForDate?.note ?? '');
        setSelectedVersionId(presetVersionId || sharedVersions[0]?.id || '');
        setTotalTimeText('');
        setEntryRating('');
        setEntryImpression('');
        setRowInputs({});
        setExpandedRowIds([]);
      }
      setDraftRestored(false);
      isDirtyRef.current = false;
      dayNoteTouchedRef.current = false;
      submittedRef.current = false;
    }
    prevScopeRef.current = scope;

    if (loadedDraftScopeRef.current === scope) {
      return;
    }
    loadedDraftScopeRef.current = scope;
    isDirtyRef.current = false;
    dayNoteTouchedRef.current = false;
    submittedRef.current = false;

    if (isEditMode && targetEntry && targetDay && activeVersion) {
      const initRowInputs: Record<string, RowLogInput> = {};
      const initExpanded: string[] = [];
      for (const r of activeVersion.content?.rows ?? []) {
        if (r.is_group_header) continue;
        const sr = existingSetByRowId.get(r.id);
        if (sr) {
          initRowInputs[r.id] = rowInputFromSetResult(sr, r);
          initExpanded.push(r.id);
        }
      }
      setPracticeDate(targetDay.practice_date);
      setDayNote(targetDay.note ?? '');
      setSelectedVersionId(targetEntry.menu_version_id);
      setTotalTimeText(
        targetEntry.total_time_ms != null ? formatTimeMs(targetEntry.total_time_ms) : ''
      );
      setEntryRating(targetEntry.rating != null ? String(targetEntry.rating) : '');
      setEntryImpression(targetEntry.impression ?? '');
      setRowInputs(initRowInputs);
      setExpandedRowIds(initExpanded);
    }

    let cancelled = false;
    let finished = false;

    void loadDraft<PracticeLogDraft>(userId, draftKey)
      .then((d) => {
        finished = true;
        if (cancelled || isDirtyRef.current || !d) return;
        let restoredAny = false;
        const draftDate = !presetDayId && d.practiceDate ? d.practiceDate : presetDay?.practice_date ?? getTodayJst();
        if (!presetDayId && d.practiceDate) {
          setPracticeDate(d.practiceDate);
          if (!isEditMode || d.practiceDate !== (targetDay?.practice_date ?? '')) {
            restoredAny = true;
          }
        }
        if (
          d.dayNote !== undefined &&
          (Boolean(d.dayNoteTouched) || isEditMode || d.dayNote !== '')
        ) {
          setDayNote(d.dayNote);
          if (isEditMode) {
            dayNoteTouchedRef.current =
              Boolean(d.dayNoteTouched) || d.dayNote !== (targetDay?.note ?? '');
            if (d.dayNote !== (targetDay?.note ?? '')) {
              restoredAny = true;
            }
          } else {
            const matchedDraftDay = activeDays.find((day) => day.practice_date === draftDate);
            const baselineNewNote = matchedDraftDay?.note ?? '';
            dayNoteTouchedRef.current = Boolean(d.dayNoteTouched) || d.dayNote !== '';
            if (
              (dayNoteTouchedRef.current && d.dayNote !== baselineNewNote) ||
              (!matchedDraftDay && d.dayNote !== '')
            ) {
              restoredAny = true;
            }
          }
        }
        if (!isEditMode && !presetVersionId && d.selectedVersionId) {
          setSelectedVersionId(d.selectedVersionId);
          restoredAny = true;
        }
        if (d.totalTimeText !== undefined && (isEditMode || d.totalTimeText !== '')) {
          setTotalTimeText(d.totalTimeText);
          const baselineTime =
            targetEntry?.total_time_ms != null ? formatTimeMs(targetEntry.total_time_ms) : '';
          if (!isEditMode || d.totalTimeText !== baselineTime) {
            restoredAny = true;
          }
        }
        if (d.entryRating !== undefined && (isEditMode || d.entryRating !== '')) {
          setEntryRating(d.entryRating);
          const baselineRating = targetEntry?.rating != null ? String(targetEntry.rating) : '';
          if (!isEditMode || d.entryRating !== baselineRating) {
            restoredAny = true;
          }
        }
        if (d.entryImpression !== undefined && (isEditMode || d.entryImpression !== '')) {
          setEntryImpression(d.entryImpression);
          const baselineImp = targetEntry?.impression ?? '';
          if (!isEditMode || d.entryImpression !== baselineImp) {
            restoredAny = true;
          }
        }
        if (Array.isArray(d.expandedRowIds)) {
          setExpandedRowIds(d.expandedRowIds);
          if (d.expandedRowIds.length > 0) restoredAny = true;
        }
        if (d.rowInputs && Object.keys(d.rowInputs).length > 0) {
          setRowInputs(d.rowInputs);
          restoredAny = true;
        }
        if (restoredAny) {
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
  }, [
    userId,
    isAthlete,
    isEditMode,
    draftKey,
    presetDayId,
    presetVersionId,
    presetDay,
    sharedVersions,
    targetEntry,
    targetDay,
    activeVersion,
    existingSetByRowId,
  ]);

  // Debounced auto-save when dirty
  useEffect(() => {
    if (!userId || !isAthlete || !isDirtyRef.current || submittedRef.current) {
      return;
    }
    const payload: PracticeLogDraft = {
      practiceDate,
      dayNote,
      dayNoteTouched: dayNoteTouchedRef.current,
      selectedVersionId: activeVersion?.id ?? selectedVersionId,
      totalTimeText,
      entryRating,
      entryImpression,
      expandedRowIds,
      rowInputs,
    };
    const timer = window.setTimeout(() => {
      if (isDirtyRef.current && !submittedRef.current) {
        void saveDraft(userId, draftKey, payload).catch(() => {});
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    userId,
    isAthlete,
    draftKey,
    practiceDate,
    dayNote,
    activeVersion?.id,
    selectedVersionId,
    totalTimeText,
    entryRating,
    entryImpression,
    expandedRowIds,
    rowInputs,
  ]);

  // Flush dirty draft immediately on pagehide / visibilitychange / unmount
  useEffect(() => {
    const flushNow = () => {
      if (!isDirtyRef.current || submittedRef.current) return;
      const latest = latestDraftRef.current;
      if (!latest) return;
      void saveDraft(latest.userId, latest.draftKey, latest.payload).catch(() => {});
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushNow();
      }
    };

    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      flushNow();
    };
  }, []);

  // Warn before closing tab if unsaved log inputs remain
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current && !submittedRef.current && !submittingRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  const executableRows = useMemo(
    () => (activeVersion?.content?.rows ?? []).filter((r) => !r.is_group_header),
    [activeVersion]
  );
  const metrics = useMemo(
    () => calculateMenuMetrics(activeVersion?.content?.rows ?? []),
    [activeVersion]
  );

  if (!isAthlete) {
    const backTo = routeDayId
      ? `/logs/day/${routeDayId}`
      : targetDay
      ? `/logs/day/${targetDay.id}`
      : '/logs';
    return (
      <div className="rounded-2xl border border-rose-300 bg-rose-50 p-6 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200 space-y-3">
        <p>
          {isEditMode
            ? '練習記録の編集は選手アカウントのみ操作できます。コーチは記録の確認・その日のメモ編集・コメントが可能です。'
            : '練習記録の入力は選手アカウントのみ操作できます。コーチは記録の確認・その日のメモ編集・コメントが可能です。'}
        </p>
        <Link
          to={backTo}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-4 text-xs font-semibold text-rose-900 hover:bg-rose-100 dark:border-rose-700 dark:bg-[#0e1b2e] dark:text-rose-200"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{routeDayId || targetDay ? '詳細へ戻る' : '練習記録一覧へ戻る'}</span>
        </Link>
      </div>
    );
  }

  if (isEditMode && routeDayId && !routeEntryId && routeDayEntries.length > 1 && routeDay) {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold text-[#0b1f3a] dark:text-slate-50">
              編集する練習メニューを選択
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {routeDay.practice_date} には {routeDayEntries.length} 件の練習記録があります。編集したいメニューを選んでください。
            </p>
          </div>
          <Link
            to={`/logs/day/${routeDay.id}`}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>詳細へ戻る</span>
          </Link>
        </div>

        <div className="space-y-3">
          {routeDayEntries.map((entry, idx) => {
            const ver = dataset.menu_versions.find((v) => v.id === entry.menu_version_id);
            const rows = ver?.content?.rows ?? [];
            const planned = calculateMenuMetrics(rows);
            const setsForEntry = dataset.set_results.filter(
              (s) => s.entry_id === entry.id && !s.is_deleted
            );
            const actual = computeActualEntryDistanceM(
              rows.filter((r) => !r.is_group_header),
              setsForEntry
            );
            return (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e]"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-sm font-bold text-[#0b1f3a] dark:text-slate-50">
                    <span className="font-mono-num mr-1.5 text-xs text-[#0077b6] dark:text-[#38bdf8]">
                      #{idx + 1}
                    </span>
                    {ver?.title ?? '実施メニュー'}{' '}
                    <span className="font-mono-num text-xs text-slate-500">
                      (v{ver?.version_no ?? '?'})
                    </span>
                  </div>
                  <div className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                    予定 {formatDistanceM(planned.totalDistanceM)}
                    {actual.hasStructuredActuals
                      ? ` · 実施 ${formatDistanceM(actual.totalActualDistanceM)}`
                      : ''}
                    {entry.total_time_ms != null
                      ? ` · 合計 ${formatTimeMs(entry.total_time_ms)}`
                      : ''}
                    {entry.rating != null ? ` · 評価 ${entry.rating}/5` : ''}
                  </div>
                </div>

                <Link
                  to={`/logs/entry/${entry.id}/edit`}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#0077b6] px-4 text-xs font-semibold text-white hover:bg-[#005f92] dark:bg-[#38bdf8] dark:text-[#0b1f3a] whitespace-nowrap"
                >
                  この記録を編集
                </Link>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (isEditMode && (!targetEntry || !targetDay || !activeVersion)) {
    return (
      <div className="rounded-2xl border border-slate-200/80 bg-white p-8 text-center text-sm text-slate-600 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e] dark:text-slate-300 space-y-4">
        <p>編集対象の練習記録が見つかりません。</p>
        <Link
          to="/logs"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>練習記録一覧へ戻る</span>
        </Link>
      </div>
    );
  }

  const toggleRowExpanded = (rowId: string) => {
    isDirtyRef.current = true;
    setExpandedRowIds((prev) =>
      prev.includes(rowId) ? prev.filter((id) => id !== rowId) : [...prev, rowId]
    );
  };

  const mutateRowInput = (
    row: MenuItemRow,
    updater: (prev: RowLogInput) => RowLogInput
  ) => {
    isDirtyRef.current = true;
    setRowInputs((prev) => {
      const current = prev[row.id] ?? createDefaultRowInput(row);
      return {
        ...prev,
        [row.id]: updater(current),
      };
    });
  };

  const updateSetField = (
    row: MenuItemRow,
    setNumber: number,
    updater: (prevSet: SetLogInput) => SetLogInput
  ) => {
    mutateRowInput(row, (current) => ({
      ...current,
      explicitly_conducted: true,
      sets: current.sets.map((s) => (s.setNumber === setNumber ? updater(s) : s)),
    }));
  };

  const handleRepsCountChange = (row: MenuItemRow, setNumber: number, rawVal: string) => {
    const parsed = Number(rawVal);
    const clampedReps =
      rawVal.trim() === ''
        ? 0
        : Number.isFinite(parsed)
        ? Math.max(0, Math.min(100, Math.floor(parsed)))
        : 0;
    updateSetField(row, setNumber, (prevSet) => {
      const nextTimes = Array.from({ length: clampedReps }, (_, i) => prevSet.times[i] ?? '');
      return {
        ...prevSet,
        actualReps: rawVal,
        times: nextTimes,
      };
    });
  };

  const handleAddSetToRow = (row: MenuItemRow) => {
    mutateRowInput(row, (current) => {
      const nextNum = current.sets.reduce((m, s) => Math.max(m, s.setNumber), 0) + 1;
      const numReps = Math.max(1, Math.floor(row.reps || 1));
      return {
        ...current,
        explicitly_conducted: true,
        sets: [
          ...current.sets,
          {
            setNumber: nextNum,
            conducted: true,
            actualDistM: String(Math.max(1, Math.floor(row.distance_m || 25))),
            actualReps: String(numReps),
            times: Array<string>(numReps).fill(''),
            rating: '',
            impression: '',
          },
        ],
      };
    });
  };

  const handleClearRowInput = (rowId: string) => {
    isDirtyRef.current = true;
    setRowInputs((prev) => {
      const copy = { ...prev };
      delete copy[rowId];
      return copy;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setErrorMsg(null);
    if (!isAthlete) {
      setErrorMsg(
        isEditMode
          ? '練習記録の編集は選手アカウントのみ操作できます。'
          : '練習記録の新規作成は選手アカウントのみ操作できます。'
      );
      return;
    }
    if (!activeVersion) {
      setErrorMsg('共有中のメニューを選択してください。');
      return;
    }

    let parsedTotalTimeMs: number | null = null;
    if (totalTimeText.trim()) {
      parsedTotalTimeMs = parseTimeInputToMs(totalTimeText);
      if (parsedTotalTimeMs === null) {
        setErrorMsg('合計時間の形式が正しくありません（例: 45:00 または 1:12.50）。');
        return;
      }
    }

    const preparedSets: Array<{
      row_id: string;
      time_ms: number | null;
      splits: SplitRecord[];
      rating: number | null;
      impression: string;
    }> = [];

    for (const row of executableRows) {
      const input = rowInputs[row.id];
      const existingSr = isEditMode ? existingSetByRowId.get(row.id) : undefined;
      const active = Boolean(existingSr) || isRowInputActive(input, row);
      if (!active || !input) {
        continue;
      }

      // Representative time is ONLY saved when explicitly entered; blank -> null (never auto-calculated)
      let rowTimeMs: number | null = null;
      if (input.rep_time_text.trim()) {
        rowTimeMs = parseTimeInputToMs(input.rep_time_text);
        if (rowTimeMs === null) {
          setErrorMsg(
            `「${row.distance_m}m ${row.stroke}」の代表タイム形式が正しくありません（例: 31.45 または 1:05.20）。`
          );
          return;
        }
      }

      const setSpecs: SetInputSpec[] = [];
      for (const s of input.sets) {
        if (!s.conducted) {
          setSpecs.push({
            setNumber: s.setNumber,
            conducted: false,
            actualDistM: row.distance_m,
            actualReps: 0,
            repTimesMs: [],
            rating: null,
            impression: '',
          });
          continue;
        }

        const repsCount = Math.max(0, Math.floor(Number(s.actualReps) || 0));
        if (repsCount <= 0) {
          setSpecs.push({
            setNumber: s.setNumber,
            conducted: false,
            actualDistM: row.distance_m,
            actualReps: 0,
            repTimesMs: [],
            rating: null,
            impression: '',
          });
          continue;
        }

        const distVal = Number(s.actualDistM);
        if (!Number.isFinite(distVal) || distVal <= 0) {
          setErrorMsg(
            `「${row.distance_m}m ${row.stroke}」Set ${s.setNumber} の距離は1m以上で入力してください。`
          );
          return;
        }

        const repTimesMs: Array<number | null> = [];
        for (let rIdx = 0; rIdx < repsCount; rIdx += 1) {
          const rawTime = (s.times[rIdx] ?? '').trim();
          if (!rawTime) {
            // Conducted rep with no measured time -> keep time_ms: null
            repTimesMs.push(null);
          } else {
            const parsedMs = parseTimeInputToMs(rawTime);
            if (parsedMs === null) {
              setErrorMsg(
                `「${row.distance_m}m ${row.stroke}」Set ${s.setNumber} #${rIdx + 1} のタイム（${rawTime}）形式が正しくありません（例: 15.80 または 1:05.20）。`
              );
              return;
            }
            repTimesMs.push(parsedMs);
          }
        }

        setSpecs.push({
          setNumber: s.setNumber,
          conducted: true,
          actualDistM: Math.floor(distVal),
          actualReps: repsCount,
          repTimesMs,
          rating: s.rating ? Number(s.rating) : null,
          impression: s.impression.trim(),
        });
      }

      const splits = buildStructuredSplits(setSpecs);
      const topMeta = deriveTopLevelSetMeta(setSpecs);

      preparedSets.push({
        row_id: row.id,
        time_ms: rowTimeMs,
        splits,
        rating: topMeta.rating,
        impression: topMeta.impression,
      });
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const parsedEntryRating = entryRating ? Number(entryRating) : null;

      if (isEditMode && targetDay && targetEntry) {
        const dayChanged =
          practiceDate !== targetDay.practice_date || dayNote !== (targetDay.note ?? '');
        const entryChanged =
          parsedTotalTimeMs !== targetEntry.total_time_ms ||
          parsedEntryRating !== targetEntry.rating ||
          entryImpression !== (targetEntry.impression ?? '');

        const setUpdates: Array<{
          id: string;
          expectedRevision: number;
          time_ms: number | null;
          splits: SplitRecord[];
          rating: number | null;
          impression: string;
        }> = [];
        const setInserts: Array<{
          row_id: string;
          time_ms: number | null;
          splits: SplitRecord[];
          rating: number | null;
          impression: string;
        }> = [];

        for (const prep of preparedSets) {
          const existingSr = existingSetByRowId.get(prep.row_id);
          if (existingSr) {
            const changed =
              prep.time_ms !== existingSr.time_ms ||
              prep.rating !== existingSr.rating ||
              prep.impression !== (existingSr.impression ?? '') ||
              !canonicalSplitsEqual(prep.splits, existingSr.splits ?? []);
            if (changed) {
              setUpdates.push({
                id: existingSr.id,
                expectedRevision: existingSr.revision,
                time_ms: prep.time_ms,
                splits: prep.splits,
                rating: prep.rating,
                impression: prep.impression,
              });
            }
          } else if (isAthlete) {
            setInserts.push(prep);
          }
        }

        await updatePracticeLogBatch({
          dayId: targetDay.id,
          dayPatch: dayChanged
            ? {
                expectedRevision: targetDay.revision,
                practice_date: practiceDate,
                note: dayNote,
              }
            : undefined,
          entryId: targetEntry.id,
          entryPatch: entryChanged
            ? {
                expectedRevision: targetEntry.revision,
                total_time_ms: parsedTotalTimeMs,
                rating: parsedEntryRating,
                impression: entryImpression,
              }
            : undefined,
          setUpdates,
          setInserts,
        });

        submittedRef.current = true;
        isDirtyRef.current = false;
        if (userId) {
          await deleteDraft(userId, draftKey);
        }
        navigate(`/logs/day/${targetDay.id}`, {
          state: { saveNotice: '練習記録を更新しました。' },
        });
        return;
      }

      const existingSameDate = activeDays.find((d) => d.practice_date === practiceDate) ?? null;
      const existingDayId = existingSameDate?.id ?? null;
      const resolvedDayNote =
        existingSameDate && !dayNoteTouchedRef.current
          ? (existingSameDate.note ?? '')
          : dayNote;
      const existingDayNoteChanged =
        Boolean(existingSameDate) &&
        dayNoteTouchedRef.current &&
        resolvedDayNote !== (existingSameDate?.note ?? '');

      const existingEntriesForDay = existingDayId
        ? dataset.practice_entries.filter((en) => en.day_id === existingDayId && !en.is_deleted)
        : [];
      const nextSortOrder =
        existingEntriesForDay.reduce((m, en) => Math.max(m, en.sort_order), 0) + 1;

      const dayId = await savePracticeLogBatch({
        existingDayId,
        existingDayRevision: existingSameDate?.revision,
        existingDayNoteChanged,
        practice_date: practiceDate,
        day_note: resolvedDayNote,
        menu_version_id: activeVersion.id,
        sort_order: nextSortOrder,
        total_time_ms: parsedTotalTimeMs,
        rating: parsedEntryRating,
        impression: entryImpression,
        set_results: preparedSets,
      });

      submittedRef.current = true;
      isDirtyRef.current = false;
      if (userId) {
        await deleteDraft(userId, draftKey);
      }
      navigate(`/logs/day/${dayId}`, {
        state: { saveNotice: '練習記録を保存しました。' },
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '記録の保存に失敗しました。');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-[#0b1f3a] dark:text-slate-50">
            {isEditMode ? '練習記録の編集' : '練習日の登録'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isEditMode
              ? 'このメニューの全セットをまとめて編集・保存できます（コーチのメニュー原本は変更されません）。'
              : '入力内容は自動で端末に下書き保存され、オフラインでも記録できます。'}
          </p>
        </div>

        {isEditMode && targetDay && (
          <Link
            to={`/logs/day/${targetDay.id}`}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>詳細へ戻る</span>
          </Link>
        )}
      </div>

      {draftRestored && (
        <div className="rounded-2xl border border-[#0077b6]/25 bg-[#0077b6]/5 px-4 py-2.5 text-xs font-medium text-[#0b1f3a] dark:border-[#38bdf8]/30 dark:bg-[#0e1b2e] dark:text-sky-200">
          入力途中の下書きを復元しました。
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Single Date Input, Day Note, & Menu Version */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e] space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="log-practice-date"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              練習日（必須）
            </label>
            <input
              id="log-practice-date"
              type="date"
              required
              value={practiceDate}
              onChange={(e) => {
                isDirtyRef.current = true;
                setPracticeDate(e.target.value);
              }}
              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-base sm:text-sm dark:border-slate-700 dark:bg-[#07111e]"
            />
            {!isEditMode &&
              activeDays.some((d) => d.practice_date === practiceDate) && (
                <p className="mt-1 text-[11px] text-[#0077b6] dark:text-[#38bdf8]">
                  この日付には既存の練習記録があるため、同日の記録へ追加されます。
                </p>
              )}
          </div>

          <div>
            <label
              htmlFor="log-day-note"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              その日のメモ・体調
            </label>
            <input
              id="log-day-note"
              type="text"
              value={dayNote}
              onChange={(e) => {
                dayNoteTouchedRef.current = true;
                isDirtyRef.current = true;
                setDayNote(e.target.value);
              }}
              placeholder="例: 朝練 25mプール 体調良好"
              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base sm:text-sm dark:border-slate-700 dark:bg-[#07111e]"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="log-menu-version-select"
            className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            使った練習メニュー{isEditMode ? '' : '（必須）'}
          </label>
          {isEditMode ? (
            <div className="mt-1 flex min-h-[44px] items-center rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-[#0b1f3a] dark:border-slate-700 dark:bg-[#07111e]/70 dark:text-slate-100">
              {activeVersion?.title ?? '実施メニュー'} (v{activeVersion?.version_no ?? '?'})
            </div>
          ) : (
            <select
              id="log-menu-version-select"
              value={activeVersion?.id ?? ''}
              onChange={(e) => {
                isDirtyRef.current = true;
                setSelectedVersionId(e.target.value);
              }}
              required
              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base sm:text-sm dark:border-slate-700 dark:bg-[#07111e]"
            >
              {sharedVersions.length === 0 ? (
                <option value="">共有中のメニューがありません</option>
              ) : (
                sharedVersions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title} (v{v.version_no})
                  </option>
                ))
              )}
            </select>
          )}
          {activeVersion && (
            <p className="mt-1 font-mono-num text-xs text-slate-500 dark:text-slate-400">
              予定総距離 {formatDistanceM(metrics.totalDistanceM)} · {executableRows.length}項目
            </p>
          )}
        </div>
      </section>

      {/* Set-by-Set Logging with Accordion Checkboxes */}
      {activeVersion && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0b1f3a] dark:text-slate-100">
              セットごとのタイム・評価・メモ
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              チェックで入力欄を開閉できます（閉じても入力内容は消えません）
            </p>
          </div>

          {(activeVersion.content?.rows ?? []).map((row) => {
            if (row.is_group_header) {
              return (
                <div
                  key={row.id}
                  className="rounded-xl bg-[#0b1f3a]/8 px-3.5 py-2 text-xs font-bold text-[#0b1f3a] dark:bg-[#16345b]/60 dark:text-slate-100"
                >
                  {row.instruction || row.free_text || 'セクション'}
                </div>
              );
            }

            const existingSr = isEditMode ? existingSetByRowId.get(row.id) : undefined;
            const storedInput = rowInputs[row.id];
            const val = storedInput ?? createDefaultRowInput(row);
            const isExpanded = expandedRowIds.includes(row.id);
            const isRowActive = Boolean(existingSr) || isRowInputActive(storedInput, row);
            const dist = computeRowDistance(row);
            const rowBase = `log-row-${row.id}`;
            const actualSummary = computeSetConductedMetrics(storedInput, row);

            return (
              <div
                key={row.id}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e] space-y-3"
              >
                {/* Accordion Header */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <label
                    htmlFor={`${rowBase}-toggle`}
                    className="flex min-h-[44px] flex-1 cursor-pointer items-start gap-2.5 select-none"
                  >
                    <input
                      id={`${rowBase}-toggle`}
                      type="checkbox"
                      checked={isExpanded}
                      onChange={() => toggleRowExpanded(row.id)}
                      className="sr-only"
                    />
                    <span className="mt-0.5 shrink-0 text-[#0077b6] dark:text-[#38bdf8]">
                      {isExpanded ? (
                        <CheckSquare className="h-5 w-5" />
                      ) : (
                        <Square className="h-5 w-5 text-slate-400" />
                      )}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-bold text-[#0b1f3a] dark:text-slate-50">
                        <span className="text-[#0077b6] dark:text-[#38bdf8] mr-1.5">
                          [{row.block_type}]
                        </span>
                        <span className="font-mono-num">
                          {row.distance_m}m × {row.reps}t × {row.sets}s
                        </span>{' '}
                        <span>{row.stroke}</span>{' '}
                        <span className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                          ({row.intensity} · {formatDistanceM(dist)})
                        </span>
                      </div>
                      {(row.circle || row.hr) && (
                        <div className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                          {row.circle ? `サークル ${row.circle}` : ''}
                          {row.hr ? ` · HR ${row.hr}` : ''}
                        </div>
                      )}
                      {!isExpanded && isRowActive && (
                        <div className="font-mono-num text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                          入力済み（折りたたみ中 · 当日実施 {formatDistanceM(actualSummary.actualDistanceM)} / {actualSummary.conductedSets}セット · {actualSummary.conductedReps}本）
                        </div>
                      )}
                    </div>
                  </label>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span
                      className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
                        isRowActive
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                          : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400'
                      }`}
                    >
                      {isRowActive ? '入力済み' : '未入力'}
                    </span>
                  </div>
                </div>

                {isExpanded && (
                  <div className="space-y-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                    {(row.instruction || row.free_text) && (
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        指示: {[row.instruction, row.free_text].filter(Boolean).join(' / ')}
                      </p>
                    )}

                    <>
                        {/* Explicit Representative Time & Quick Actions */}
                        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                          <div className="flex-1 max-w-xs">
                            <label
                              htmlFor={`${rowBase}-time`}
                              className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400"
                            >
                              代表タイム（任意・例 31.45 / 1:05.20）
                            </label>
                            <input
                              id={`${rowBase}-time`}
                              type="text"
                              value={val.rep_time_text}
                              onChange={(e) =>
                                mutateRowInput(row, (cur) => ({
                                  ...cur,
                                  rep_time_text: e.target.value,
                                }))
                              }
                              placeholder="31.45"
                              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-base sm:text-sm dark:border-slate-700 dark:bg-[#07111e]"
                            />
                            <p className="mt-1 text-[10px] text-slate-400">
                              ※ 未入力時は空のまま保存されます（自動計算は行いません）
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {!isRowActive && (
                              <button
                                type="button"
                                onClick={() =>
                                  mutateRowInput(row, (cur) => ({
                                    ...cur,
                                    explicitly_conducted: true,
                                  }))
                                }
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#0077b6]/35 bg-[#0077b6]/10 px-3 text-xs font-semibold text-[#0b1f3a] hover:bg-[#0077b6]/15 dark:border-[#38bdf8]/40 dark:bg-[#38bdf8]/15 dark:text-sky-200 whitespace-nowrap"
                              >
                                <span>タイム未測定で実施済みにする</span>
                              </button>
                            )}
                            {isRowActive && !existingSr && (
                              <button
                                type="button"
                                onClick={() => handleClearRowInput(row.id)}
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>この行の入力をクリア</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Per-Set Cards */}
                        <div className="space-y-3">
                          {val.sets.map((s) => {
                            const setBase = `${rowBase}-set-${s.setNumber}`;
                            const repsCount = Math.max(0, Math.floor(Number(s.actualReps) || 0));
                            const setDistTotal =
                              s.conducted && repsCount > 0
                                ? Math.max(0, Math.floor(Number(s.actualDistM) || 0)) * repsCount
                                : 0;

                            return (
                              <div
                                key={s.setNumber}
                                className={`rounded-xl border p-3.5 space-y-3 ${
                                  s.conducted
                                    ? 'border-slate-200 bg-slate-50/70 dark:border-slate-700/80 dark:bg-[#07111e]/60'
                                    : 'border-dashed border-slate-300 bg-slate-50/40 dark:border-slate-700 dark:bg-[#07111e]/30'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label
                                    htmlFor={`${setBase}-conducted`}
                                    className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-xs font-bold text-[#0b1f3a] dark:text-slate-100 select-none"
                                  >
                                    <input
                                      id={`${setBase}-conducted`}
                                      type="checkbox"
                                      checked={s.conducted}
                                      onChange={(e) =>
                                        updateSetField(row, s.setNumber, (prevSet) => ({
                                          ...prevSet,
                                          conducted: e.target.checked,
                                        }))
                                      }
                                      className="h-4 w-4 rounded border-slate-300 text-[#0077b6] focus:ring-[#0077b6]"
                                    />
                                    <span>Set {s.setNumber} を実施</span>
                                    <span className="font-mono-num font-normal text-slate-500 dark:text-slate-400">
                                      {s.conducted
                                        ? `(${formatDistanceM(setDistTotal)})`
                                        : '(未実施)'}
                                    </span>
                                  </label>

                                  {!s.conducted && (
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                      未実施セット（保存されません）
                                    </span>
                                  )}
                                </div>

                                {s.conducted && (
                                  <>
                                    {/* Day-of adjustment for this set */}
                                    <div className="grid grid-cols-2 gap-2.5">
                                      <div>
                                        <label
                                          htmlFor={`${setBase}-dist`}
                                          className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400"
                                        >
                                          当日実施距離 (m)
                                        </label>
                                        <input
                                          id={`${setBase}-dist`}
                                          type="number"
                                          inputMode="numeric"
                                          min={1}
                                          max={10000}
                                          value={s.actualDistM}
                                          onChange={(e) =>
                                            updateSetField(row, s.setNumber, (prevSet) => ({
                                              ...prevSet,
                                              actualDistM: e.target.value,
                                            }))
                                          }
                                          className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-base sm:text-sm dark:border-slate-700 dark:bg-[#0e1b2e]"
                                        />
                                      </div>

                                      <div>
                                        <label
                                          htmlFor={`${setBase}-reps`}
                                          className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400"
                                        >
                                          当日実施本数 (本)
                                        </label>
                                        <input
                                          id={`${setBase}-reps`}
                                          type="number"
                                          inputMode="numeric"
                                          min={0}
                                          max={100}
                                          value={s.actualReps}
                                          onChange={(e) =>
                                            handleRepsCountChange(
                                              row,
                                              s.setNumber,
                                              e.target.value
                                            )
                                          }
                                          className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-base sm:text-sm dark:border-slate-700 dark:bg-[#0e1b2e]"
                                        />
                                      </div>
                                    </div>

                                    {/* Per-rep individual time grid */}
                                    {repsCount > 0 ? (
                                      <div className="space-y-1.5">
                                        <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                          各本のタイム（空欄＝タイム未測定で実施）
                                        </div>
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                          {Array.from({ length: repsCount }, (_, rIdx) => (
                                            <div key={rIdx} className="space-y-1">
                                              <label
                                                htmlFor={`${setBase}-rep-${rIdx + 1}`}
                                                className="block font-mono-num text-[11px] font-semibold text-slate-500 dark:text-slate-400"
                                              >
                                                #{rIdx + 1}
                                              </label>
                                              <input
                                                id={`${setBase}-rep-${rIdx + 1}`}
                                                type="text"
                                                value={s.times[rIdx] ?? ''}
                                                onChange={(e) => {
                                                  const nextVal = e.target.value;
                                                  updateSetField(row, s.setNumber, (prevSet) => {
                                                    const copy = [...prevSet.times];
                                                    copy[rIdx] = nextVal;
                                                    return { ...prevSet, times: copy };
                                                  });
                                                }}
                                                placeholder="未測定"
                                                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-2.5 font-mono-num text-base sm:text-sm dark:border-slate-700 dark:bg-[#0e1b2e]"
                                              />
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    ) : (
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                        実施本数が0本のため、このセットは未実施として記録されません。
                                      </p>
                                    )}

                                    {/* Set-specific Rating & Memo */}
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                      <div>
                                        <label
                                          htmlFor={`${setBase}-rating`}
                                          className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400"
                                        >
                                          Set {s.setNumber} 評価 (1〜5)
                                        </label>
                                        <select
                                          id={`${setBase}-rating`}
                                          value={s.rating}
                                          onChange={(e) =>
                                            updateSetField(row, s.setNumber, (prevSet) => ({
                                              ...prevSet,
                                              rating: e.target.value,
                                            }))
                                          }
                                          className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base sm:text-sm dark:border-slate-700 dark:bg-[#0e1b2e]"
                                        >
                                          <option value="">未選択</option>
                                          {[1, 2, 3, 4, 5].map((n) => (
                                            <option key={n} value={n}>
                                              {n}
                                            </option>
                                          ))}
                                        </select>
                                      </div>

                                      <div className="sm:col-span-2">
                                        <label
                                          htmlFor={`${setBase}-memo`}
                                          className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400"
                                        >
                                          Set {s.setNumber} メモ
                                        </label>
                                        <input
                                          id={`${setBase}-memo`}
                                          type="text"
                                          value={s.impression}
                                          onChange={(e) =>
                                            updateSetField(row, s.setNumber, (prevSet) => ({
                                              ...prevSet,
                                              impression: e.target.value,
                                            }))
                                          }
                                          placeholder={`Set ${s.setNumber} の感覚・メモ`}
                                          className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base sm:text-sm dark:border-slate-700 dark:bg-[#0e1b2e]"
                                        />
                                      </div>
                                    </div>
                                  </>
                                )}
                              </div>
                            );
                          })}

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => handleAddSetToRow(row)}
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>セットを追加</span>
                            </button>

                            {isRowActive && (
                              <span className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                                当日実施計: {formatDistanceM(actualSummary.actualDistanceM)} (
                                {actualSummary.conductedSets}セット · {actualSummary.conductedReps}本)
                              </span>
                            )}
                          </div>
                        </div>
                      </>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* Overall Entry Summary */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e] space-y-4">
        <h2 className="text-sm font-bold text-[#0b1f3a] dark:text-slate-100">
          メニュー全体の振り返り
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="log-total-time"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              合計時間（例 45:00 または 1:12.50）
            </label>
            <input
              id="log-total-time"
              type="text"
              value={totalTimeText}
              onChange={(e) => {
                isDirtyRef.current = true;
                setTotalTimeText(e.target.value);
              }}
              placeholder="45:00"
              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-base sm:text-sm dark:border-slate-700 dark:bg-[#07111e]"
            />
          </div>

          <div>
            <label
              htmlFor="log-entry-rating"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              全体評価 (1〜5)
            </label>
            <select
              id="log-entry-rating"
              value={entryRating}
              onChange={(e) => {
                isDirtyRef.current = true;
                setEntryRating(e.target.value);
              }}
              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base sm:text-sm dark:border-slate-700 dark:bg-[#07111e]"
            >
              <option value="">未選択</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label
            htmlFor="log-entry-impression"
            className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            感想・メモ
          </label>
          <textarea
            id="log-entry-impression"
            rows={3}
            value={entryImpression}
            onChange={(e) => {
              isDirtyRef.current = true;
              setEntryImpression(e.target.value);
            }}
            placeholder="泳ぎの感触、課題、良かった点など"
            className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-[#07111e]"
          />
        </div>

        <button
          type="submit"
          disabled={submitting || !activeVersion}
          className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0077b6] px-6 text-sm font-semibold text-white hover:bg-[#005f92] disabled:opacity-50 dark:bg-[#38bdf8] dark:text-[#0b1f3a] dark:hover:bg-[#7dd3fc]"
        >
          <Save className="h-4 w-4" />
          <span>
            {submitting
              ? '保存中...'
              : isEditMode
              ? '変更を保存する'
              : '練習記録を保存する'}
          </span>
        </button>
      </section>
    </form>
  );
};
