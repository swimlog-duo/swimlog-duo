import type { RecordHistoryRow } from '../types/database';
import type { AppDatasetSnapshot } from '../types/domain';
import { getTodayJst } from './dateJst';
import {
  calculateMenuMetrics,
  computeActualEntryDistanceM,
} from './swimCalculations';

export interface LatestAthleteComment {
  dayId: string;
  entryId: string;
  practiceDate: string;
  menuTitle: string;
  body: string;
  recordedAt: string;
}

function toSortableEpoch(iso: string | null | undefined): number {
  if (!iso) return Number.NEGATIVE_INFINITY;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

function asIsoString(value: unknown): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : '';
}

function extractEntryComment(obj: Record<string, unknown>): string {
  return typeof obj.impression === 'string' ? obj.impression.trim() : '';
}

function extractSetResultComment(obj: Record<string, unknown>): string {
  const rowImp = typeof obj.impression === 'string' ? obj.impression.trim() : '';
  if (rowImp) return rowImp;
  if (!Array.isArray(obj.splits)) return '';
  return obj.splits
    .map((sp) =>
      sp &&
      typeof sp === 'object' &&
      typeof (sp as { set_impression?: unknown }).set_impression === 'string'
        ? (sp as { set_impression: string }).set_impression.trim()
        : ''
    )
    .filter((txt) => txt.length > 0)
    .join(' / ');
}

/**
 * Resolves the timestamp when the current comment text on a record was actually written or last modified,
 * using `record_history` snapshots so subsequent edits to non-comment fields (e.g. rating, times)
 * do not artificially bump an older comment to the top.
 */
function resolveCommentRecordedAt(
  record: Record<string, unknown>,
  histories: RecordHistoryRow[],
  extractComment: (obj: Record<string, unknown>) => string
): string {
  const fallbackUpdated = asIsoString(record.updated_at);
  const fallbackCreated = asIsoString(record.created_at);

  if (histories.length === 0) {
    return fallbackUpdated || fallbackCreated;
  }

  const sorted = [...histories].sort((a, b) => {
    if (a.revision !== b.revision) return a.revision - b.revision;
    return toSortableEpoch(a.changed_at) - toSortableEpoch(b.changed_at);
  });

  const firstOld =
    sorted[0].old_data && typeof sorted[0].old_data === 'object'
      ? sorted[0].old_data
      : null;
  const initialText = firstOld ? extractComment(firstOld) : '';
  const initialTime =
    (firstOld
      ? asIsoString(firstOld.updated_at) || asIsoString(firstOld.created_at)
      : '') || fallbackCreated;

  let prevText = initialText;
  let lastChangedAt = initialText ? initialTime : '';

  for (let i = 0; i < sorted.length; i += 1) {
    const h = sorted[i];
    const nextObj =
      i + 1 < sorted.length
        ? sorted[i + 1].old_data && typeof sorted[i + 1].old_data === 'object'
          ? sorted[i + 1].old_data
          : null
        : record;
    const nextText = nextObj ? extractComment(nextObj) : '';
    const transitionTime =
      asIsoString(h.changed_at) ||
      (nextObj ? asIsoString(nextObj.updated_at) : '') ||
      fallbackUpdated ||
      fallbackCreated;

    if (nextText !== prevText) {
      lastChangedAt = nextText ? transitionTime : '';
    }
    prevText = nextText;
  }

  return lastChangedAt || fallbackCreated || fallbackUpdated;
}

/**
 * Selects the single latest athlete impression/comment for the coach home screen.
 * - Reads only athlete practice log impressions (`practice_entries.impression`, or fallback
 *   `set_results.impression` / `splits[].set_impression`) and never treats `coach_comments`
 *   as athlete comments.
 * - Uses `record_history` so editing non-comment fields (times, ratings, etc.) does not
 *   re-promote an unchanged older comment.
 * - Evaluates one representative comment per practice entry (`entry.impression` always takes
 *   priority over `set_results` within the same entry, immune to millisecond save differences).
 */
export function getLatestAthleteComment(
  dataset: Pick<
    AppDatasetSnapshot,
    'practice_days' | 'practice_entries' | 'set_results' | 'menu_versions'
  > & {
    record_history?: AppDatasetSnapshot['record_history'];
  }
): LatestAthleteComment | null {
  const activeDayById = new Map(
    dataset.practice_days
      .filter((d) => !d.is_deleted)
      .map((d) => [d.id, d] as const)
  );
  const versionById = new Map(
    dataset.menu_versions.map((v) => [v.id, v] as const)
  );
  const setResultsByEntryId = new Map<string, typeof dataset.set_results>();
  for (const sr of dataset.set_results) {
    if (sr.is_deleted) continue;
    const list = setResultsByEntryId.get(sr.entry_id) ?? [];
    list.push(sr);
    setResultsByEntryId.set(sr.entry_id, list);
  }

  const historyByRecordKey = new Map<string, RecordHistoryRow[]>();
  for (const h of dataset.record_history ?? []) {
    if (h.table_name !== 'practice_entries' && h.table_name !== 'set_results') {
      continue;
    }
    const key = `${h.table_name}:${h.record_id}`;
    const list = historyByRecordKey.get(key) ?? [];
    list.push(h);
    historyByRecordKey.set(key, list);
  }

  interface Candidate extends LatestAthleteComment {
    epoch: number;
    sortOrder: number;
  }

  const candidates: Candidate[] = [];

  for (const entry of dataset.practice_entries) {
    if (entry.is_deleted) continue;
    const day = activeDayById.get(entry.day_id);
    if (!day) continue;

    const menuTitle =
      versionById.get(entry.menu_version_id)?.title?.trim() || '練習記録';

    const entryRecord = entry as unknown as Record<string, unknown>;
    const entryImp = extractEntryComment(entryRecord);

    if (entryImp) {
      const recordedAt = resolveCommentRecordedAt(
        entryRecord,
        historyByRecordKey.get(`practice_entries:${entry.id}`) ?? [],
        extractEntryComment
      );
      candidates.push({
        dayId: day.id,
        entryId: entry.id,
        practiceDate: day.practice_date,
        menuTitle,
        body: entryImp,
        recordedAt,
        epoch: toSortableEpoch(recordedAt),
        sortOrder: entry.sort_order ?? 0,
      });
      continue;
    }

    const setResults = setResultsByEntryId.get(entry.id) ?? [];
    interface SetCandidate {
      body: string;
      recordedAt: string;
      epoch: number;
      hasRowImpression: number;
      id: string;
    }
    const setCandidates: SetCandidate[] = [];

    for (const sr of setResults) {
      const srRecord = sr as unknown as Record<string, unknown>;
      const srImp = extractSetResultComment(srRecord);
      if (!srImp) continue;

      const recordedAt =
        resolveCommentRecordedAt(
          srRecord,
          historyByRecordKey.get(`set_results:${sr.id}`) ?? [],
          extractSetResultComment
        ) ||
        asIsoString(entry.updated_at) ||
        asIsoString(entry.created_at);

      setCandidates.push({
        body: srImp,
        recordedAt,
        epoch: toSortableEpoch(recordedAt),
        hasRowImpression: sr.impression?.trim() ? 1 : 0,
        id: sr.id,
      });
    }

    if (setCandidates.length > 0) {
      setCandidates.sort((a, b) => {
        if (b.epoch !== a.epoch) return b.epoch - a.epoch;
        if (b.hasRowImpression !== a.hasRowImpression) {
          return b.hasRowImpression - a.hasRowImpression;
        }
        return b.id.localeCompare(a.id);
      });
      const bestSet = setCandidates[0];
      candidates.push({
        dayId: day.id,
        entryId: entry.id,
        practiceDate: day.practice_date,
        menuTitle,
        body: bestSet.body,
        recordedAt: bestSet.recordedAt,
        epoch: bestSet.epoch,
        sortOrder: entry.sort_order ?? 0,
      });
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (b.epoch !== a.epoch) return b.epoch - a.epoch;
    const dateCmp = b.practiceDate.localeCompare(a.practiceDate);
    if (dateCmp !== 0) return dateCmp;
    if (b.sortOrder !== a.sortOrder) return b.sortOrder - a.sortOrder;
    return b.entryId.localeCompare(a.entryId);
  });

  const top = candidates[0];
  return {
    dayId: top.dayId,
    entryId: top.entryId,
    practiceDate: top.practiceDate,
    menuTitle: top.menuTitle,
    body: top.body,
    recordedAt: top.recordedAt,
  };
}

export function formatCompetitionGoalNote(note: string | null | undefined): string {
  return (note ?? '').trim();
}

export interface TodayPracticeProgress {
  date: string;
  hasLoggedToday: boolean;
  todayEntryCount: number;
  plannedDistanceM: number;
  actualDistanceM: number;
  remainingDistanceM: number;
  completionPercent: number;
  hasStructuredActuals: boolean;
}

export function computeTodayPracticeProgress(
  dataset: Pick<
    AppDatasetSnapshot,
    'practice_days' | 'practice_entries' | 'set_results' | 'menu_versions'
  >,
  referenceDate?: string
): TodayPracticeProgress {
  const date = referenceDate || getTodayJst();
  const todayDayIds = new Set(
    dataset.practice_days
      .filter((d) => !d.is_deleted && d.practice_date === date)
      .map((d) => d.id)
  );

  const todayEntries = dataset.practice_entries.filter(
    (e) => !e.is_deleted && todayDayIds.has(e.day_id)
  );

  if (todayEntries.length === 0) {
    return {
      date,
      hasLoggedToday: false,
      todayEntryCount: 0,
      plannedDistanceM: 0,
      actualDistanceM: 0,
      remainingDistanceM: 0,
      completionPercent: 0,
      hasStructuredActuals: false,
    };
  }

  const versionById = new Map(dataset.menu_versions.map((v) => [v.id, v]));
  const setResultsByEntryId = new Map<string, typeof dataset.set_results>();
  for (const sr of dataset.set_results) {
    if (sr.is_deleted) continue;
    const list = setResultsByEntryId.get(sr.entry_id) ?? [];
    list.push(sr);
    setResultsByEntryId.set(sr.entry_id, list);
  }

  let plannedDistanceM = 0;
  let actualDistanceM = 0;
  let hasStructuredActuals = false;

  for (const entry of todayEntries) {
    const ver = versionById.get(entry.menu_version_id);
    const rows = ver?.content?.rows ?? [];
    const executableRows = rows.filter((r) => !r.is_group_header);
    const entryPlanned = calculateMenuMetrics(rows).totalDistanceM;
    plannedDistanceM += entryPlanned;

    const entrySetResults = setResultsByEntryId.get(entry.id) ?? [];
    if (entrySetResults.length > 0) {
      const actualInfo = computeActualEntryDistanceM(executableRows, entrySetResults);
      if (actualInfo.hasStructuredActuals) {
        hasStructuredActuals = true;
      }
      actualDistanceM += actualInfo.totalActualDistanceM;
    } else {
      actualDistanceM += entryPlanned;
    }
  }

  const remainingDistanceM = Math.max(0, plannedDistanceM - actualDistanceM);
  const completionPercent =
    plannedDistanceM > 0
      ? Math.min(100, Math.max(0, Math.round((actualDistanceM / plannedDistanceM) * 100)))
      : actualDistanceM > 0
      ? 100
      : 0;

  return {
    date,
    hasLoggedToday: true,
    todayEntryCount: todayEntries.length,
    plannedDistanceM,
    actualDistanceM,
    remainingDistanceM,
    completionPercent,
    hasStructuredActuals,
  };
}
