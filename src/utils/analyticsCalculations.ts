import type { PracticeDayRow, PracticeEntryRow, MenuItemRow, SetResultRow } from '../types/database';
import { STROKE_TYPES } from '../types/database';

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
  timeTrends: TimeTrendPoint[];
  personalBests: PersonalBestRecord[];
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
  const dayById = new Map(activeDays.map((d) => [d.id, d]));
  const entryById = new Map(activeEntries.map((e) => [e.id, e]));

  // Reference date in ms
  const refDateStr = filter.referenceDate || new Date().toISOString().slice(0, 10);
  const refTime = parseDateToTime(refDateStr);
  const dayMs = 86400000;

  const filteredDays = activeDays.filter((d) => {
    if (filter.range === 'all') return true;
    const dTime = parseDateToTime(d.practice_date);
    const diffDays = (refTime - dTime) / dayMs;
    if (filter.range === 'week') return diffDays >= 0 && diffDays <= 7;
    if (filter.range === 'month') return diffDays >= 0 && diffDays <= 30;
    if (filter.range === 'year') return diffDays >= 0 && diffDays <= 365;
    return true;
  });

  const filteredDayIds = new Set(filteredDays.map((d) => d.id));
  const filteredEntries = activeEntries.filter((e) => filteredDayIds.has(e.day_id));

  let totalDistanceM = 0;
  let totalDurationMs = 0;
  const strokeMap = new Map<string, { distanceM: number; repsCount: number; setsCount: number }>();
  for (const st of STROKE_TYPES) {
    strokeMap.set(st, { distanceM: 0, repsCount: 0, setsCount: 0 });
  }

  for (const entry of filteredEntries) {
    totalDurationMs += entry.total_time_ms ?? 0;
    const ver = menuVersionsMap.get(entry.menu_version_id);
    const rows = ver?.content?.rows ?? [];
    for (const r of rows) {
      if (r.is_group_header) continue;
      const dist = Math.max(0, r.distance_m || 0);
      const reps = Math.max(0, r.reps || 0);
      const sets = Math.max(0, r.sets || 0);
      const rowDist = dist * reps * sets;
      totalDistanceM += rowDist;

      const stroke = STROKE_TYPES.includes(r.stroke as any) ? r.stroke : 'Fr';
      const cur = strokeMap.get(stroke) ?? { distanceM: 0, repsCount: 0, setsCount: 0 };
      cur.distanceM += rowDist;
      cur.repsCount += reps * sets;
      cur.setsCount += sets;
      strokeMap.set(stroke, cur);
    }
  }

  const strokeBreakdown = STROKE_TYPES.map((st) => ({
    stroke: st,
    ...(strokeMap.get(st) ?? { distanceM: 0, repsCount: 0, setsCount: 0 }),
  })).filter((x) => x.distanceM > 0);

  // Time trends & personal bests (excluding null/unmeasured times)
  const timeTrends: TimeTrendPoint[] = [];
  const pbMap = new Map<string, PersonalBestRecord>();

  for (const sr of setResults) {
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
  const sortedActiveDays = [...activeDays]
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
    timeTrends,
    personalBests,
  };
}
