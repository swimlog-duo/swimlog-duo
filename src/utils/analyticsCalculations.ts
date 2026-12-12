import type { PracticeDayRow, PracticeEntryRow, MenuItemRow, SetResultRow } from '../types/database';
import { INTENSITY_LEVELS, STROKE_TYPES } from '../types/database';
import { parseSetResultBreakdown } from './swimCalculations';

export interface AnalyticsFilterRange {
  range: 'week' | 'month' | 'year' | 'all';
  referenceDate?: string; // YYYY-MM-DD
}

export interface StrokeAggregateSummary {
  stroke: string;
  distanceM: number;
  repsCount: number;
  setsCount: number;
}

export interface IntensityAggregateSummary {
  intensity: string;
  distanceM: number;
  pct: number;
}

export interface TimeTrendPoint {
  date: string;
  timeMs: number;
  distanceM: number;
  stroke: string;
  label: string;
}

export interface PersonalBestRecord {
  key: string; // e.g., "50m Fr"
  stroke: string;
  distanceM: number;
  bestTimeMs: number;
  date: string;
}

export interface AnalyticsSummaryResult {
  totalDistanceM: number;
  activeDaysCount: number;
  totalEntriesCount: number;
  totalDurationMs: number;
  currentStreakDays: number;
  maxStreakDays: number;
  strokeBreakdown: StrokeAggregateSummary[];
  intensityBreakdown: IntensityAggregateSummary[];
  timeTrends: TimeTrendPoint[];
  personalBests: PersonalBestRecord[];
}

export interface AnalyticsEntryActualBreakdown {
  totalActualDistanceM: number;
  byStroke: Map<string, { distanceM: number; repsCount: number; setsCount: number }>;
  byIntensity: Map<string, number>;
}

/**
 * Safely computes actual conducted distance, stroke breakdown, and intensity breakdown
 * for a single practice entry from its recorded `set_results`.
 *
 * - Never auto-fills unrecorded planned reps or sets.
 * - Counts unmeasured conducted reps (`time_ms: null`).
 * - Includes extra reps/sets and additional `set_results` rows not listed in the menu.
 * - For legacy records (`isLegacy`) or unset `actual_dist_m`, uses `plannedRow.distance_m`
 *   strictly for the explicitly recorded split units.
 */
export function computeAnalyticsEntryActualMetrics(
  rows: MenuItemRow[],
  entrySetResults: SetResultRow[]
): AnalyticsEntryActualBreakdown {
  const executableRows = rows.filter((r) => !r.is_group_header);
  const rowById = new Map(executableRows.map((r) => [r.id, r]));

  const byStroke = new Map<string, { distanceM: number; repsCount: number; setsCount: number }>();
  const byIntensity = new Map<string, number>();
  let totalActualDistanceM = 0;

  for (const sr of entrySetResults) {
    if (sr.is_deleted) continue;
    const row = rowById.get(sr.row_id);
    const plannedRow = row ?? { distance_m: 0, reps: 0, sets: 0 };
    const breakdown = parseSetResultBreakdown(sr, plannedRow);

    const rowDist = breakdown.actualTotalDistanceM;
    const rowReps = breakdown.actualRepsCount;
    const rowSets = breakdown.actualSetsCount;

    if (rowDist <= 0 && rowReps <= 0 && rowSets <= 0) {
      continue;
    }

    totalActualDistanceM += rowDist;

    const stroke =
      row && STROKE_TYPES.includes(row.stroke as (typeof STROKE_TYPES)[number])
        ? row.stroke
        : 'Fr';
    const curStroke = byStroke.get(stroke) ?? { distanceM: 0, repsCount: 0, setsCount: 0 };
    curStroke.distanceM += rowDist;
    curStroke.repsCount += rowReps;
    curStroke.setsCount += rowSets;
    byStroke.set(stroke, curStroke);

    if (rowDist > 0 && row) {
      const intensityKey = (row.intensity || 'A1').trim() || 'A1';
      byIntensity.set(intensityKey, (byIntensity.get(intensityKey) ?? 0) + rowDist);
    }
  }

  return {
    totalActualDistanceM,
    byStroke,
    byIntensity,
  };
}

function parseDateToTime(dateStr: string): number {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return 0;
  return Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

export function computeAnalyticsSummary(
  activeDays: PracticeDayRow[],
  activeEntries: PracticeEntryRow[],
  setResults: SetResultRow[],
  menuVersionsMap: Map<string, { content?: { rows?: MenuItemRow[] } }>,
  filter: AnalyticsFilterRange
): AnalyticsSummaryResult {
  const validDays = activeDays.filter((d) => !d.is_deleted);
  const validEntries = activeEntries.filter((e) => !e.is_deleted);
  const validSetResults = setResults.filter((sr) => !sr.is_deleted);

  const dayById = new Map(validDays.map((d) => [d.id, d]));
  const entryById = new Map(validEntries.map((e) => [e.id, e]));
  const setsByEntryId = new Map<string, SetResultRow[]>();
  for (const sr of validSetResults) {
    const list = setsByEntryId.get(sr.entry_id) ?? [];
    list.push(sr);
    setsByEntryId.set(sr.entry_id, list);
  }

  // Reference date in ms
  const refDateStr = filter.referenceDate || new Date().toISOString().slice(0, 10);
  const refTime = parseDateToTime(refDateStr);
  const dayMs = 86400000;

  const filteredDays = validDays.filter((d) => {
    if (filter.range === 'all') return true;
    const dTime = parseDateToTime(d.practice_date);
    const diffDays = (refTime - dTime) / dayMs;
    if (filter.range === 'week') return diffDays >= 0 && diffDays <= 7;
    if (filter.range === 'month') return diffDays >= 0 && diffDays <= 30;
    if (filter.range === 'year') return diffDays >= 0 && diffDays <= 365;
    return true;
  });

  const filteredDayIds = new Set(filteredDays.map((d) => d.id));
  const filteredEntries = validEntries.filter((e) => filteredDayIds.has(e.day_id));

  let totalDistanceM = 0;
  let totalDurationMs = 0;
  const strokeMap = new Map<string, { distanceM: number; repsCount: number; setsCount: number }>();
  for (const st of STROKE_TYPES) {
    strokeMap.set(st, { distanceM: 0, repsCount: 0, setsCount: 0 });
  }
  const intensityMap = new Map<string, number>();

  for (const entry of filteredEntries) {
    totalDurationMs += entry.total_time_ms ?? 0;
    const ver = menuVersionsMap.get(entry.menu_version_id);
    const rows = ver?.content?.rows ?? [];
    const entrySets = setsByEntryId.get(entry.id) ?? [];
    const actual = computeAnalyticsEntryActualMetrics(rows, entrySets);

    totalDistanceM += actual.totalActualDistanceM;

    for (const [stroke, val] of actual.byStroke.entries()) {
      const cur = strokeMap.get(stroke) ?? { distanceM: 0, repsCount: 0, setsCount: 0 };
      cur.distanceM += val.distanceM;
      cur.repsCount += val.repsCount;
      cur.setsCount += val.setsCount;
      strokeMap.set(stroke, cur);
    }

    for (const [intensity, dist] of actual.byIntensity.entries()) {
      intensityMap.set(intensity, (intensityMap.get(intensity) ?? 0) + dist);
    }
  }

  const strokeBreakdown = STROKE_TYPES.map((st) => ({
    stroke: st,
    ...(strokeMap.get(st) ?? { distanceM: 0, repsCount: 0, setsCount: 0 }),
  })).filter((x) => x.distanceM > 0);

  const orderedIntensityKeys: string[] = [...INTENSITY_LEVELS];
  for (const k of intensityMap.keys()) {
    if (!orderedIntensityKeys.includes(k)) {
      orderedIntensityKeys.push(k);
    }
  }
  const intensityBreakdown: IntensityAggregateSummary[] = orderedIntensityKeys
    .map((intensity) => {
      const distanceM = intensityMap.get(intensity) ?? 0;
      return {
        intensity,
        distanceM,
        pct: totalDistanceM > 0 ? Math.round((distanceM / totalDistanceM) * 1000) / 10 : 0,
      };
    })
    .filter((x) => x.distanceM > 0);

  // Time trends & personal bests (excluding null/unmeasured times)
  const timeTrends: TimeTrendPoint[] = [];
  const pbMap = new Map<string, PersonalBestRecord>();

  for (const sr of validSetResults) {
    if (sr.is_deleted || sr.time_ms == null || sr.time_ms <= 0) continue;
    const entry = entryById.get(sr.entry_id);
    if (!entry || !filteredDayIds.has(entry.day_id)) continue;
    const day = dayById.get(entry.day_id);
    const ver = menuVersionsMap.get(entry.menu_version_id);
    const row = ver?.content?.rows?.find((r) => r.id === sr.row_id);
    if (!day || !row) continue;

    const stroke = STROKE_TYPES.includes(row.stroke as any) ? row.stroke : 'Fr';
    const dist = row.distance_m || 0;
    const point: TimeTrendPoint = {
      date: day.practice_date,
      timeMs: sr.time_ms,
      distanceM: dist,
      stroke,
      label: `${dist}m ${stroke}`,
    };
    timeTrends.push(point);

    const pbKey = `${dist}m ${stroke}`;
    const existing = pbMap.get(pbKey);
    if (!existing || sr.time_ms < existing.bestTimeMs) {
      pbMap.set(pbKey, {
        key: pbKey,
        stroke,
        distanceM: dist,
        bestTimeMs: sr.time_ms,
        date: day.practice_date,
      });
    }
  }

  timeTrends.sort((a, b) => a.date.localeCompare(b.date));
  const personalBests = Array.from(pbMap.values()).sort((a, b) => a.distanceM - b.distanceM);

  // Continuity streak calculation
  const sortedActiveDays = [...validDays]
    .map((d) => d.practice_date)
    .sort()
    .reverse(); // desc
  let currentStreakDays = 0;
  let maxStreakDays = 0;

  if (sortedActiveDays.length > 0) {
    const todayStr = filter.referenceDate || new Date().toISOString().slice(0, 10);
    const uniqueDates = Array.from(new Set(sortedActiveDays));
    
    let expectedTime = parseDateToTime(uniqueDates[0]);
    const todayTime = parseDateToTime(todayStr);
    
    // If latest practice is today or yesterday, count streak
    const diffLatest = (todayTime - expectedTime) / dayMs;
    if (diffLatest >= 0 && diffLatest <= 1.5) {
      let streak = 0;
      let prevTime = -1;
      for (const dStr of uniqueDates) {
        const t = parseDateToTime(dStr);
        if (prevTime === -1) {
          streak = 1;
        } else {
          const gap = (prevTime - t) / dayMs;
          if (gap === 1) {
            streak += 1;
          } else {
            break;
          }
        }
        prevTime = t;
      }
      currentStreakDays = streak;
    }

    // Max streak
    let tempMax = 1;
    let tempCurr = 1;
    for (let i = 0; i < uniqueDates.length - 1; i += 1) {
      const t1 = parseDateToTime(uniqueDates[i]);
      const t2 = parseDateToTime(uniqueDates[i + 1]);
      const gap = (t1 - t2) / dayMs;
      if (gap === 1) {
        tempCurr += 1;
      } else {
        tempMax = Math.max(tempMax, tempCurr);
        tempCurr = 1;
      }
    }
    maxStreakDays = Math.max(tempMax, tempCurr, currentStreakDays);
  }

  return {
    totalDistanceM,
    activeDaysCount: filteredDays.length,
    totalEntriesCount: filteredEntries.length,
    totalDurationMs,
    currentStreakDays,
    maxStreakDays,
    strokeBreakdown,
    intensityBreakdown,
    timeTrends,
    personalBests,
  };
}

export interface AnalyticsPeriodBucket {
  key: string;
  label: string;
  distanceM: number;
}

function shiftYmd(dateStr: string, deltaDays: number): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return dateStr;
  }
  const utc = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function formatShortMonthDay(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || !Number.isFinite(parts[1]) || !Number.isFinite(parts[2])) {
    return dateStr;
  }
  return `${parts[1]}/${parts[2]}`;
}

export function computeAnalyticsPeriodBuckets(
  activeDays: PracticeDayRow[],
  activeEntries: PracticeEntryRow[],
  setResults: SetResultRow[],
  menuVersionsMap: Map<string, { content?: { rows?: MenuItemRow[] } }>,
  range: 'week' | 'month' | 'year',
  referenceDate?: string
): AnalyticsPeriodBucket[] {
  const refDate = referenceDate || new Date().toISOString().slice(0, 10);
  const validDays = activeDays.filter((d) => !d.is_deleted);
  const validEntries = activeEntries.filter((e) => !e.is_deleted);
  const validSetResults = setResults.filter((sr) => !sr.is_deleted);

  const setsByEntryId = new Map<string, SetResultRow[]>();
  for (const sr of validSetResults) {
    const list = setsByEntryId.get(sr.entry_id) ?? [];
    list.push(sr);
    setsByEntryId.set(sr.entry_id, list);
  }

  const dayDateById = new Map(validDays.map((d) => [d.id, d.practice_date]));
  const distanceByDate = new Map<string, number>();

  for (const entry of validEntries) {
    const dateStr = dayDateById.get(entry.day_id);
    if (!dateStr) continue;
    const ver = menuVersionsMap.get(entry.menu_version_id);
    const rows = ver?.content?.rows ?? [];
    const entrySets = setsByEntryId.get(entry.id) ?? [];
    const actual = computeAnalyticsEntryActualMetrics(rows, entrySets);
    distanceByDate.set(dateStr, (distanceByDate.get(dateStr) ?? 0) + actual.totalActualDistanceM);
  }

  if (range === 'week') {
    const buckets: AnalyticsPeriodBucket[] = [];
    for (let offset = -6; offset <= 0; offset += 1) {
      const dateStr = shiftYmd(refDate, offset);
      buckets.push({
        key: dateStr,
        label: formatShortMonthDay(dateStr),
        distanceM: distanceByDate.get(dateStr) ?? 0,
      });
    }
    return buckets;
  }

  if (range === 'month') {
    const buckets: AnalyticsPeriodBucket[] = [];
    // 10 buckets x 3 days covering the last 30 days (-29 .. 0)
    for (let b = 0; b < 10; b += 1) {
      const startOffset = -29 + b * 3;
      const startDate = shiftYmd(refDate, startOffset);
      let bucketDist = 0;
      for (let d = 0; d < 3; d += 1) {
        const ymd = shiftYmd(refDate, startOffset + d);
        bucketDist += distanceByDate.get(ymd) ?? 0;
      }
      buckets.push({
        key: startDate,
        label: formatShortMonthDay(startDate),
        distanceM: bucketDist,
      });
    }
    return buckets;
  }

  // 'year': 12 monthly buckets ending at referenceDate's year-month
  const [refY, refM] = refDate.split('-').map(Number);
  const baseYear = Number.isFinite(refY) ? refY : new Date().getUTCFullYear();
  const baseMonth = Number.isFinite(refM) ? refM : new Date().getUTCMonth() + 1;

  const distanceByYm = new Map<string, number>();
  for (const [dateStr, dist] of distanceByDate.entries()) {
    const ym = dateStr.slice(0, 7);
    distanceByYm.set(ym, (distanceByYm.get(ym) ?? 0) + dist);
  }

  const buckets: AnalyticsPeriodBucket[] = [];
  for (let offset = -11; offset <= 0; offset += 1) {
    const dt = new Date(Date.UTC(baseYear, baseMonth - 1 + offset, 1));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const ym = `${yy}-${mm}`;
    buckets.push({
      key: ym,
      label: `${dt.getUTCMonth() + 1}月`,
      distanceM: distanceByYm.get(ym) ?? 0,
    });
  }
  return buckets;
}
