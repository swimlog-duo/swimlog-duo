import {
  INTENSITY_LEVELS,
  type MenuContentJson,
  type MenuItemRow,
  type MenuRowRecord,
  type MenuStatusHistoryRow,
  type SetResultRow,
  type SplitRecord,
} from '../types/database';
import type { MenuDerivedStatus, MenuIntensityBreakdown, MenuMetrics } from '../types/domain';

export const MAX_MENU_TITLE_LENGTH = 200;
export const MAX_MENU_ROWS = 200;
export const MAX_MENU_ROW_ID_LENGTH = 100;
export const MAX_MENU_CONTENT_BYTES = 262144;

export function createRowId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `row_${crypto.randomUUID()}`;
  }
  return `row_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const s4 = () => Math.floor((1 + Math.random()) * 0x10000).toString(16).slice(1);
  return `${s4()}${s4()}-${s4()}-4${s4().slice(1)}-a${s4().slice(1)}-${s4()}${s4()}${s4()}`;
}

export function computeRowDistance(row: MenuItemRow): number {
  if (row.is_group_header) {
    return 0;
  }
  const dist = Number.isFinite(row.distance_m) ? Math.max(0, row.distance_m) : 0;
  const reps = Number.isFinite(row.reps) ? Math.max(0, row.reps) : 0;
  const sets = Number.isFinite(row.sets) ? Math.max(0, row.sets) : 0;
  return Math.round(dist * reps * sets);
}

/**
 * Client-side computation of total distance and intensity breakdown.
 * Skips `is_group_header` parent rows so nested sets are never double-counted.
 */
export function calculateMenuMetrics(rows: MenuItemRow[]): MenuMetrics {
  const intensityMap = new Map<string, number>();
  let totalDistanceM = 0;
  let executableRowCount = 0;

  for (const row of rows) {
    if (row.is_group_header) continue;
    executableRowCount += 1;
    const rowDist = computeRowDistance(row);
    totalDistanceM += rowDist;
    if (rowDist > 0) {
      const key = (row.intensity || 'A1').trim() || 'A1';
      intensityMap.set(key, (intensityMap.get(key) ?? 0) + rowDist);
    }
  }

  const orderedKeys: string[] = [...INTENSITY_LEVELS];
  for (const k of intensityMap.keys()) {
    if (!orderedKeys.includes(k)) {
      orderedKeys.push(k);
    }
  }

  const byIntensity: MenuIntensityBreakdown[] = [];
  for (const key of orderedKeys) {
    const dist = intensityMap.get(key) ?? 0;
    if (dist > 0) {
      byIntensity.push({
        intensity: key,
        distance_m: dist,
        percentage: totalDistanceM > 0 ? Math.round((dist / totalDistanceM) * 1000) / 10 : 0,
      });
    }
  }

  return {
    totalDistanceM,
    executableRowCount,
    byIntensity,
  };
}

export function getMenuContentByteLength(content: MenuContentJson): number {
  const json = JSON.stringify(content);
  return new TextEncoder().encode(json).length;
}

export interface MenuValidationResult {
  valid: boolean;
  errors: string[];
  byteLength: number;
}

/**
 * Validates against existing DB trigger constraints (`stamp_version_insert`, `check_set_result_row`):
 * - title: 1..200 chars
 * - content: strictly `{ rows: [...] }`
 * - rows: 1..200 items
 * - rows[].id: 1..100 chars, unique
 * - content total bytes: <= 262144 bytes
 */
export function validateMenuVersionInput(
  title: string,
  rows: MenuItemRow[]
): MenuValidationResult {
  const errors: string[] = [];
  const trimmedTitle = title.trim();

  if (trimmedTitle.length < 1 || trimmedTitle.length > MAX_MENU_TITLE_LENGTH) {
    errors.push(`メニュー名は1〜${MAX_MENU_TITLE_LENGTH}文字で入力してください。`);
  }

  if (!Array.isArray(rows)) {
    errors.push('メニュー明細行が配列ではありません。');
    return { valid: false, errors, byteLength: 0 };
  }

  if (rows.length === 0) {
    errors.push('メニュー明細を1行以上追加してください。');
  }

  if (rows.length > MAX_MENU_ROWS) {
    errors.push(`メニュー明細は最大${MAX_MENU_ROWS}行までです（現在 ${rows.length} 行）。`);
  }

  const seenIds = new Set<string>();
  rows.forEach((row, index) => {
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    if (id.length < 1 || id.length > MAX_MENU_ROW_ID_LENGTH) {
      errors.push(`${index + 1}行目の行IDは1〜${MAX_MENU_ROW_ID_LENGTH}文字である必要があります。`);
    } else if (seenIds.has(id)) {
      errors.push(`${index + 1}行目の行ID「${id}」が重複しています。`);
    } else {
      seenIds.add(id);
    }
  });

  const payload: MenuContentJson = { rows };
  const byteLength = getMenuContentByteLength(payload);
  if (byteLength > MAX_MENU_CONTENT_BYTES) {
    errors.push('メニューの内容量が上限を超えています。行やメモを減らしてください。');
  }

  return {
    valid: errors.length === 0,
    errors,
    byteLength,
  };
}

export function deriveMenuStatus(
  menu: MenuRowRecord,
  statusHistory: MenuStatusHistoryRow[]
): MenuDerivedStatus {
  if (menu.is_archived) return 'archived';
  if (menu.is_shared) return 'shared';
  const wasEverShared = statusHistory.some(
    (h) => h.menu_id === menu.id && h.new_is_shared === true
  );
  return wasEverShared ? 'unlisted' : 'unshared';
}

export function formatMenuStatusLabel(status: MenuDerivedStatus): string {
  switch (status) {
    case 'unshared':
      return '下書き';
    case 'shared':
      return '共有中';
    case 'unlisted':
      return '非共有';
    case 'archived':
      return 'アーカイブ';
  }
}

export function formatTimeMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '--:--.--';
  const totalCentis = Math.round(ms / 10);
  const centis = totalCentis % 100;
  const totalSeconds = Math.floor(totalCentis / 100);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);

  if (minutes > 0) {
    return `${minutes}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
  }
  return `${seconds}.${String(centis).padStart(2, '0')}`;
}

/**
 * Parses formats like "1:23.45", "32.4", "32.40", "1:05" into milliseconds.
 */
export function parseTimeInputToMs(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (trimmed.includes(':')) {
    const parts = trimmed.split(':');
    if (parts.length !== 2) return null;
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    if (!Number.isFinite(mins) || !Number.isFinite(secs) || mins < 0 || secs < 0 || secs >= 60) {
      return null;
    }
    return Math.round((mins * 60 + secs) * 1000);
  }

  const secs = Number(trimmed);
  if (!Number.isFinite(secs) || secs < 0) return null;
  return Math.round(secs * 1000);
}

export function formatDistanceM(distanceM: number): string {
  return `${distanceM.toLocaleString()}m`;
}

export function formatCircleInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';

  const normalized = trimmed
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/：/g, ':');

  if (normalized.includes(':')) {
    const colonMatch = normalized.match(/^(\d{1,4}):(\d{1,2})$/);
    if (!colonMatch) return trimmed;
    const rawMins = Number(colonMatch[1]);
    const rawSecs = Number(colonMatch[2]);
    if (!Number.isSafeInteger(rawMins) || !Number.isSafeInteger(rawSecs)) {
      return trimmed;
    }
    const totalMins = rawMins + Math.floor(rawSecs / 60);
    const remSecs = rawSecs % 60;
    return `${totalMins}:${String(remSecs).padStart(2, '0')}`;
  }

  if (!/^\d+$/.test(normalized) || normalized.length > 6) {
    return trimmed;
  }

  if (normalized.length >= 3) {
    const rawMins = Number(normalized.slice(0, -2));
    const rawSecs = Number(normalized.slice(-2));
    const totalMins = rawMins + Math.floor(rawSecs / 60);
    const remSecs = rawSecs % 60;
    return `${totalMins}:${String(remSecs).padStart(2, '0')}`;
  }

  const totalSecs = Number(normalized);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function parseCircleToSeconds(circleStr: string): number | null {
  const trimmed = circleStr.trim();
  if (!trimmed) return null;
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':');
    if (parts.length !== 2) return null;
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    if (!Number.isFinite(mins) || !Number.isFinite(secs) || mins < 0 || secs < 0 || secs >= 60) {
      return null;
    }
    return mins * 60 + secs;
  }
  const secs = Number(trimmed);
  if (!Number.isFinite(secs) || secs < 0) return null;
  return secs;
}

export function formatCircleDurationLabel(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return '算出できません';
  const totalSec = Math.round(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}時間${String(mins).padStart(2, '0')}分${String(secs).padStart(2, '0')}秒`;
  }
  return `${mins}分${String(secs).padStart(2, '0')}秒`;
}

export interface CircleIntervalResult {
  totalIntervalMs: number | null;
  hasCircleForAll: boolean;
  summaryText: string;
}

export function computeMenuCircleInterval(rows: MenuItemRow[]): CircleIntervalResult {
  let totalMs = 0;
  let executableCount = 0;
  let rowsWithCircleCount = 0;

  for (const row of rows) {
    if (row.is_group_header) continue;
    const dist = Number.isFinite(row.distance_m) ? Math.max(0, row.distance_m) : 0;
    const reps = Number.isFinite(row.reps) ? Math.max(0, row.reps) : 0;
    const sets = Number.isFinite(row.sets) ? Math.max(0, row.sets) : 0;
    const totalM = dist * reps * sets;
    if (totalM <= 0) continue;

    executableCount += 1;
    const sec = parseCircleToSeconds(row.circle);
    if (sec != null && sec > 0) {
      rowsWithCircleCount += 1;
      totalMs += reps * sets * sec * 1000;
    }
  }

  if (executableCount === 0) {
    return { totalIntervalMs: null, hasCircleForAll: false, summaryText: '算出対象なし' };
  }

  if (rowsWithCircleCount === 0) {
    return { totalIntervalMs: null, hasCircleForAll: false, summaryText: '算出できません（サークル未設定）' };
  }

  const hasCircleForAll = rowsWithCircleCount === executableCount;
  const prefix = hasCircleForAll ? '' : 'サークル基準目安（一部未設定）: ';
  return {
    totalIntervalMs: totalMs,
    hasCircleForAll,
    summaryText: `${prefix}${formatTimeMs(totalMs)}`,
  };
}

export interface SetInputSpec {
  setNumber: number;
  conducted: boolean;
  actualDistM: number;
  actualReps: number;
  repTimesMs: Array<number | null>;
  rating: number | null;
  impression: string;
}

export interface NormalizedSetSummary {
  setNumber: number;
  actualDistM: number;
  conductedReps: number;
  reps: Array<{
    rep: number;
    time_ms: number | null;
    actual_dist_m: number;
  }>;
  rating: number | null;
  impression: string;
}

export interface SetResultBreakdown {
  isLegacy: boolean;
  sets: NormalizedSetSummary[];
  actualTotalDistanceM: number;
  actualSetsCount: number;
  actualRepsCount: number;
}

/**
 * Serializes per-set conducted reps into `set_results.splits`.
 * - Conducted reps with no measured time keep `time_ms: null`.
 * - Non-conducted sets or skipped reps omit elements completely.
 * - Per-set `set_rating` and `set_impression` are stored canonically ONLY on the first
 *   element of each conducted set so conflicting values within the same set cannot occur.
 */
export function buildStructuredSplits(sets: SetInputSpec[]): SplitRecord[] {
  const out: SplitRecord[] = [];
  const sorted = [...sets].sort((a, b) => a.setNumber - b.setNumber);

  for (const s of sorted) {
    if (!s.conducted || s.actualReps <= 0) continue;
    const dist = Number.isFinite(s.actualDistM) && s.actualDistM > 0 ? Math.floor(s.actualDistM) : 0;
    const reps = Math.max(0, Math.floor(s.actualReps));
    const trimmedImp = s.impression.trim();
    const ratingVal = s.rating != null && Number.isFinite(s.rating) ? s.rating : null;

    for (let i = 0; i < reps; i += 1) {
      const record: SplitRecord = {
        set: s.setNumber,
        rep: i + 1,
        time_ms: s.repTimesMs[i] ?? null,
        actual_dist_m: dist,
      };
      if (i === 0) {
        if (ratingVal !== null) {
          record.set_rating = ratingVal;
        }
        if (trimmedImp) {
          record.set_impression = trimmedImp;
        }
      }
      out.push(record);
    }
  }

  return out;
}

export function deriveTopLevelSetMeta(sets: SetInputSpec[]): {
  rating: number | null;
  impression: string;
} {
  const conducted = sets.filter((s) => s.conducted && s.actualReps > 0);
  const set1 = conducted.find((s) => s.setNumber === 1) ?? conducted[0];
  const rating = set1?.rating ?? null;
  if (set1?.impression.trim()) {
    return { rating, impression: set1.impression.trim() };
  }
  const summaryParts = conducted
    .filter((s) => s.impression.trim())
    .map((s) => `Set ${s.setNumber}: ${s.impression.trim()}`);
  return {
    rating,
    impression: summaryParts.join(' / '),
  };
}

export function parseSetResultBreakdown(
  sr: Pick<SetResultRow, 'splits' | 'rating' | 'impression'>,
  plannedRow: Pick<MenuItemRow, 'distance_m' | 'reps' | 'sets'>
): SetResultBreakdown {
  const splits = Array.isArray(sr.splits) ? sr.splits : [];
  const isStructured = splits.some(
    (sp) =>
      sp.set != null ||
      sp.actual_dist_m != null ||
      sp.set_rating !== undefined ||
      sp.set_impression !== undefined
  );

  if (!isStructured) {
    const reps = [...splits]
      .sort((a, b) => a.rep - b.rep)
      .map((sp) => ({
        rep: sp.rep,
        time_ms: typeof sp.time_ms === 'number' ? sp.time_ms : null,
        actual_dist_m: plannedRow.distance_m,
      }));
    const legacyDist =
      reps.length > 0
        ? reps.length * Math.max(0, plannedRow.distance_m)
        : 0;
    return {
      isLegacy: true,
      sets: [
        {
          setNumber: 1,
          actualDistM: plannedRow.distance_m,
          conductedReps: reps.length,
          reps,
          rating: sr.rating ?? null,
          impression: sr.impression ?? '',
        },
      ],
      actualTotalDistanceM: legacyDist,
      actualSetsCount: reps.length > 0 ? 1 : 0,
      actualRepsCount: reps.length,
    };
  }

  const bySet = new Map<number, SplitRecord[]>();
  for (const sp of splits) {
    const setNum = typeof sp.set === 'number' && sp.set >= 1 ? Math.floor(sp.set) : 1;
    const list = bySet.get(setNum) ?? [];
    list.push(sp);
    bySet.set(setNum, list);
  }

  const sortedSetNums = Array.from(bySet.keys()).sort((a, b) => a - b);
  const sets: NormalizedSetSummary[] = [];
  let actualTotalDistanceM = 0;
  let actualRepsCount = 0;

  for (const setNum of sortedSetNums) {
    const group = [...(bySet.get(setNum) ?? [])].sort((a, b) => a.rep - b.rep);
    let foundRating: number | null = null;
    let foundImpression = '';
    for (const sp of group) {
      if (foundRating === null && typeof sp.set_rating === 'number') {
        foundRating = sp.set_rating;
      }
      if (!foundImpression && typeof sp.set_impression === 'string' && sp.set_impression.trim()) {
        foundImpression = sp.set_impression.trim();
      }
    }
    const reps = group.map((sp) => {
      const dist =
        typeof sp.actual_dist_m === 'number' && Number.isFinite(sp.actual_dist_m)
          ? Math.max(0, sp.actual_dist_m)
          : Math.max(0, plannedRow.distance_m);
      actualTotalDistanceM += dist;
      actualRepsCount += 1;
      return {
        rep: sp.rep,
        time_ms: typeof sp.time_ms === 'number' ? sp.time_ms : null,
        actual_dist_m: dist,
      };
    });
    const actualDistM = reps[0]?.actual_dist_m ?? plannedRow.distance_m;
    sets.push({
      setNumber: setNum,
      actualDistM,
      conductedReps: reps.length,
      reps,
      rating: foundRating,
      impression: foundImpression,
    });
  }

  return {
    isLegacy: false,
    sets,
    actualTotalDistanceM,
    actualSetsCount: sets.length,
    actualRepsCount,
  };
}

export function computeActualEntryDistanceM(
  executableRows: MenuItemRow[],
  setResults: SetResultRow[]
): { hasStructuredActuals: boolean; totalActualDistanceM: number } {
  const byRowId = new Map(setResults.map((s) => [s.row_id, s]));
  let hasStructuredActuals = false;
  let totalActualDistanceM = 0;

  for (const row of executableRows) {
    const sr = byRowId.get(row.id);
    if (!sr) continue;
    const breakdown = parseSetResultBreakdown(sr, row);
    if (!breakdown.isLegacy) {
      hasStructuredActuals = true;
      totalActualDistanceM += breakdown.actualTotalDistanceM;
    } else {
      totalActualDistanceM += computeRowDistance(row);
    }
  }

  return { hasStructuredActuals, totalActualDistanceM };
}

export function canonicalSplitsEqual(a: SplitRecord[], b: SplitRecord[]): boolean {
  const norm = (list: SplitRecord[]) =>
    list.map((sp) => ({
      set: sp.set ?? 1,
      rep: sp.rep,
      time_ms: sp.time_ms ?? null,
      actual_dist_m: sp.actual_dist_m ?? null,
      set_rating: sp.set_rating ?? null,
      set_impression: (sp.set_impression ?? '').trim(),
    }));
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

export interface StructuredSetMetaEdit {
  setNumber: number;
  repCount: number;
  repSummary: string;
  rating: string;
  impression: string;
}

export function isStructuredSplitsArray(raw: unknown): raw is SplitRecord[] {
  return (
    Array.isArray(raw) &&
    raw.some(
      (sp) =>
        sp &&
        typeof sp === 'object' &&
        ('set' in sp || 'actual_dist_m' in sp || 'set_rating' in sp || 'set_impression' in sp)
    )
  );
}

export function extractStructuredSetMetaEdits(raw: unknown): StructuredSetMetaEdit[] {
  if (!isStructuredSplitsArray(raw)) return [];
  const bySet = new Map<number, SplitRecord[]>();
  for (const sp of raw) {
    if (!sp || typeof sp !== 'object') continue;
    const setNum = typeof sp.set === 'number' && sp.set >= 1 ? Math.floor(sp.set) : 1;
    const list = bySet.get(setNum) ?? [];
    list.push(sp);
    bySet.set(setNum, list);
  }

  return Array.from(bySet.keys())
    .sort((a, b) => a - b)
    .map((setNum) => {
      const group = [...(bySet.get(setNum) ?? [])].sort((a, b) => a.rep - b.rep);
      let foundRating: number | null = null;
      let foundImpression = '';
      for (const sp of group) {
        if (foundRating === null && typeof sp.set_rating === 'number') {
          foundRating = sp.set_rating;
        }
        if (!foundImpression && typeof sp.set_impression === 'string' && sp.set_impression.trim()) {
          foundImpression = sp.set_impression.trim();
        }
      }
      const repSummary = group
        .map((sp) => (typeof sp.time_ms === 'number' ? formatTimeMs(sp.time_ms) : '未測定'))
        .join('/');
      return {
        setNumber: setNum,
        repCount: group.length,
        repSummary,
        rating: foundRating != null ? String(foundRating) : '',
        impression: foundImpression,
      };
    });
}

export function applyStructuredSetMetaToSplits(
  rawSplits: SplitRecord[],
  edits: Array<{ setNumber: number; rating: string; impression: string }>
): {
  splits: SplitRecord[];
  rating: number | null;
  impression: string;
} {
  const editMap = new Map(edits.map((e) => [e.setNumber, e]));
  const bySet = new Map<number, SplitRecord[]>();
  for (const sp of rawSplits) {
    if (!sp || typeof sp !== 'object') continue;
    const setNum = typeof sp.set === 'number' && sp.set >= 1 ? Math.floor(sp.set) : 1;
    const list = bySet.get(setNum) ?? [];
    list.push(sp);
    bySet.set(setNum, list);
  }

  const nextSplits: SplitRecord[] = [];
  const setSpecsForMeta: SetInputSpec[] = [];

  for (const setNum of Array.from(bySet.keys()).sort((a, b) => a - b)) {
    const group = [...(bySet.get(setNum) ?? [])].sort((a, b) => a.rep - b.rep);
    const edit = editMap.get(setNum);
    let existingRating: number | null = null;
    let existingImp = '';
    for (const sp of group) {
      if (existingRating === null && typeof sp.set_rating === 'number') {
        existingRating = sp.set_rating;
      }
      if (!existingImp && typeof sp.set_impression === 'string' && sp.set_impression.trim()) {
        existingImp = sp.set_impression.trim();
      }
    }

    const resolvedRatingNum = edit
      ? edit.rating
        ? Number(edit.rating)
        : null
      : existingRating;
    const resolvedRating =
      resolvedRatingNum != null && Number.isFinite(resolvedRatingNum) ? resolvedRatingNum : null;
    const resolvedImp = (edit ? edit.impression : existingImp).trim();

    group.forEach((sp, idx) => {
      const clean: SplitRecord = {
        set: setNum,
        rep: sp.rep,
        time_ms: typeof sp.time_ms === 'number' ? sp.time_ms : null,
      };
      if (typeof sp.actual_dist_m === 'number') {
        clean.actual_dist_m = sp.actual_dist_m;
      }
      if (idx === 0) {
        if (resolvedRating !== null) {
          clean.set_rating = resolvedRating;
        }
        if (resolvedImp) {
          clean.set_impression = resolvedImp;
        }
      }
      nextSplits.push(clean);
    });

    setSpecsForMeta.push({
      setNumber: setNum,
      conducted: group.length > 0,
      actualDistM: typeof group[0]?.actual_dist_m === 'number' ? group[0].actual_dist_m : 0,
      actualReps: group.length,
      repTimesMs: group.map((sp) => (typeof sp.time_ms === 'number' ? sp.time_ms : null)),
      rating: resolvedRating,
      impression: resolvedImp,
    });
  }

  const topMeta = deriveTopLevelSetMeta(setSpecsForMeta);
  return {
    splits: nextSplits,
    rating: topMeta.rating,
    impression: topMeta.impression,
  };
}
