import { describe, expect, it } from 'vitest';
import {
  computeAnalyticsEntryActualMetrics,
  computeAnalyticsPeriodBuckets,
  computeAnalyticsSummary,
} from '../utils/analyticsCalculations';
import type {
  MenuItemRow,
  PracticeDayRow,
  PracticeEntryRow,
  SetResultRow,
  SplitRecord,
} from '../types/database';

function makeDay(id: string, practiceDate: string, overrides: Partial<PracticeDayRow> = {}): PracticeDayRow {
  return {
    id,
    athlete_id: 'u1',
    practice_date: practiceDate,
    note: '',
    is_deleted: false,
    revision: 1,
    expected_revision: null,
    created_by: 'u1',
    created_at: `${practiceDate}T00:00:00Z`,
    updated_by: null,
    updated_at: `${practiceDate}T00:00:00Z`,
    ...overrides,
  };
}

function makeEntry(
  id: string,
  dayId: string,
  menuVersionId: string,
  overrides: Partial<PracticeEntryRow> = {}
): PracticeEntryRow {
  return {
    id,
    day_id: dayId,
    menu_version_id: menuVersionId,
    sort_order: 1,
    total_time_ms: null,
    rating: 4,
    impression: '',
    is_deleted: false,
    revision: 1,
    expected_revision: null,
    created_by: 'u1',
    created_at: '2026-12-01T00:00:00Z',
    updated_by: null,
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeSetResult(
  id: string,
  entryId: string,
  rowId: string,
  splits: SplitRecord[],
  overrides: Partial<SetResultRow> = {}
): SetResultRow {
  return {
    id,
    entry_id: entryId,
    row_id: rowId,
    time_ms: null,
    splits,
    rating: null,
    impression: '',
    is_deleted: false,
    revision: 1,
    expected_revision: null,
    created_by: 'u1',
    created_at: '2026-12-01T00:00:00Z',
    updated_by: null,
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeRow(id: string, overrides: Partial<MenuItemRow> = {}): MenuItemRow {
  return {
    id,
    block_type: 'SWIM',
    stroke: 'Fr',
    intensity: 'EN1',
    distance_m: 50,
    reps: 8,
    sets: 1,
    circle: '1:00',
    hr: null,
    instruction: '',
    free_text: '',
    is_group_header: false,
    parent_row_id: null,
    ...overrides,
  };
}

describe('analyticsCalculations', () => {
  it('aggregates total distance, stroke breakdown, and time trends accurately while excluding null/unmeasured times', () => {
    const days: PracticeDayRow[] = [
      makeDay('d1', '2026-11-25'),
      makeDay('d2', '2026-11-26'),
    ];

    const entries: PracticeEntryRow[] = [
      makeEntry('e1', 'd1', 'v1', { total_time_ms: 3600000, rating: 5 }),
    ];

    const setResults: SetResultRow[] = [
      makeSetResult(
        'sr1',
        'e1',
        'r1',
        [
          { set: 1, rep: 1, time_ms: 31450, actual_dist_m: 50 },
          { set: 1, rep: 2, time_ms: 31500, actual_dist_m: 50 },
          { set: 1, rep: 3, time_ms: 31600, actual_dist_m: 50 },
          { set: 1, rep: 4, time_ms: 31700, actual_dist_m: 50 },
          { set: 2, rep: 1, time_ms: 31800, actual_dist_m: 50 },
          { set: 2, rep: 2, time_ms: 31900, actual_dist_m: 50 },
          { set: 2, rep: 3, time_ms: 32000, actual_dist_m: 50 },
          { set: 2, rep: 4, time_ms: 32100, actual_dist_m: 50 },
        ],
        { time_ms: 31450, rating: 5 }
      ),
      makeSetResult(
        'sr2',
        'e1',
        'r2',
        [
          { set: 1, rep: 1, time_ms: null, actual_dist_m: 100 },
          { set: 1, rep: 2, time_ms: null, actual_dist_m: 100 },
        ],
        { time_ms: null, rating: null }
      ),
    ];

    const menuVersionsMap = new Map([
      [
        'v1',
        {
          content: {
            rows: [
              makeRow('r1', {
                stroke: 'Fr',
                intensity: 'A1',
                distance_m: 50,
                reps: 4,
                sets: 2,
                hr: 140,
              }),
              makeRow('r2', {
                stroke: 'Ba',
                intensity: 'EN1',
                distance_m: 100,
                reps: 2,
                sets: 1,
                circle: '2:00',
                hr: 150,
              }),
            ],
          },
        },
      ],
    ]);

    const summary = computeAnalyticsSummary(days, entries, setResults, menuVersionsMap, {
      range: 'all',
      referenceDate: '2026-11-26',
    });

    expect(summary.totalDistanceM).toBe(600); // 400 + 200
    expect(summary.activeDaysCount).toBe(2);
    expect(summary.totalEntriesCount).toBe(1);
    expect(summary.totalDurationMs).toBe(3600000);
    expect(summary.strokeBreakdown).toHaveLength(2);
    expect(summary.intensityBreakdown).toEqual([
      { intensity: 'A1', distanceM: 400, pct: 66.7 },
      { intensity: 'EN1', distanceM: 200, pct: 33.3 },
    ]);
    expect(summary.timeTrends).toHaveLength(1);
    expect(summary.timeTrends[0].timeMs).toBe(31450);
    expect(summary.personalBests).toHaveLength(1);
    expect(summary.personalBests[0].bestTimeMs).toBe(31450);
    expect(summary.currentStreakDays).toBe(2);
  });

  it('computes accurate week (7 daily), month (10 3-day), and year (12 monthly) buckets from actual conducted set_results', () => {
    const days: PracticeDayRow[] = [
      makeDay('d1', '2026-11-25'),
      makeDay('d2', '2026-10-05'),
    ];

    const entries: PracticeEntryRow[] = [
      makeEntry('e1', 'd1', 'v1'),
      makeEntry('e2', 'd2', 'v1'),
    ];

    const sixSplits: SplitRecord[] = Array.from({ length: 6 }, (_, idx) => ({
      set: 1,
      rep: idx + 1,
      time_ms: 65000,
      actual_dist_m: 100,
    }));

    const setResults: SetResultRow[] = [
      makeSetResult('sr1', 'e1', 'r1', sixSplits),
      makeSetResult('sr2', 'e2', 'r1', sixSplits),
    ];

    const menuVersionsMap = new Map([
      [
        'v1',
        {
          content: {
            rows: [
              makeRow('r1', {
                stroke: 'Fr',
                intensity: 'A1',
                distance_m: 100,
                reps: 6,
                sets: 1,
                circle: '1:30',
                hr: 140,
              }),
            ],
          },
        },
      ],
    ]);

    const weekBuckets = computeAnalyticsPeriodBuckets(
      days,
      entries,
      setResults,
      menuVersionsMap,
      'week',
      '2026-11-26'
    );
    expect(weekBuckets).toHaveLength(7);
    expect(weekBuckets.find((b) => b.key === '2026-11-25')?.distanceM).toBe(600);
    expect(weekBuckets.find((b) => b.key === '2026-11-26')?.distanceM).toBe(0);

    const monthBuckets = computeAnalyticsPeriodBuckets(
      days,
      entries,
      setResults,
      menuVersionsMap,
      'month',
      '2026-11-26'
    );
    expect(monthBuckets).toHaveLength(10);
    expect(monthBuckets.reduce((s, b) => s + b.distanceM, 0)).toBe(600);

    const yearBuckets = computeAnalyticsPeriodBuckets(
      days,
      entries,
      setResults,
      menuVersionsMap,
      'year',
      '2026-11-26'
    );
    expect(yearBuckets).toHaveLength(12);
    expect(yearBuckets.find((b) => b.key === '2026-10')?.distanceM).toBe(600);
    expect(yearBuckets.find((b) => b.key === '2026-11')?.distanceM).toBe(600);
  });

  it('1. aggregates only conducted reps when fewer reps than planned are performed (planned 8, conducted 5 -> 250m)', () => {
    const days = [makeDay('d1', '2026-12-01')];
    const entries = [makeEntry('e1', 'd1', 'v1')];
    const menuVersionsMap = new Map([
      ['v1', { content: { rows: [makeRow('r1', { distance_m: 50, reps: 8, sets: 1 })] } }],
    ]);
    const setResults = [
      makeSetResult(
        'sr1',
        'e1',
        'r1',
        Array.from({ length: 5 }, (_, i) => ({
          set: 1,
          rep: i + 1,
          time_ms: 31000,
          actual_dist_m: 50,
        }))
      ),
    ];

    const summary = computeAnalyticsSummary(days, entries, setResults, menuVersionsMap, {
      range: 'week',
      referenceDate: '2026-12-01',
    });
    expect(summary.totalDistanceM).toBe(250);
    expect(summary.strokeBreakdown[0]).toMatchObject({ stroke: 'Fr', distanceM: 250, repsCount: 5, setsCount: 1 });
    expect(summary.intensityBreakdown[0]).toMatchObject({ intensity: 'EN1', distanceM: 250, pct: 100 });
  });

  it('2. aggregates all conducted reps when more reps than planned are performed (planned 8, conducted 10 -> 500m)', () => {
    const days = [makeDay('d1', '2026-12-01')];
    const entries = [makeEntry('e1', 'd1', 'v1')];
    const menuVersionsMap = new Map([
      ['v1', { content: { rows: [makeRow('r1', { distance_m: 50, reps: 8, sets: 1 })] } }],
    ]);
    const setResults = [
      makeSetResult(
        'sr1',
        'e1',
        'r1',
        Array.from({ length: 10 }, (_, i) => ({
          set: 1,
          rep: i + 1,
          time_ms: 30500,
          actual_dist_m: 50,
        }))
      ),
    ];

    const summary = computeAnalyticsSummary(days, entries, setResults, menuVersionsMap, {
      range: 'week',
      referenceDate: '2026-12-01',
    });
    expect(summary.totalDistanceM).toBe(500);
    expect(summary.strokeBreakdown[0]).toMatchObject({ stroke: 'Fr', distanceM: 500, repsCount: 10, setsCount: 1 });
  });

  it('3. treats unconducted sets (empty splits or missing set record) as 0m', () => {
    const days = [makeDay('d1', '2026-12-01')];
    const entries = [makeEntry('e1', 'd1', 'v1')];
    const menuVersionsMap = new Map([
      ['v1', { content: { rows: [makeRow('r1', { distance_m: 50, reps: 8, sets: 2 })] } }],
    ]);
    // SetResult exists with splits: [] (user unchecked all sets)
    const setResultsEmptySplits = [makeSetResult('sr1', 'e1', 'r1', [])];

    const summary = computeAnalyticsSummary(days, entries, setResultsEmptySplits, menuVersionsMap, {
      range: 'all',
    });
    expect(summary.totalDistanceM).toBe(0);
    expect(summary.strokeBreakdown).toHaveLength(0);
    expect(summary.intensityBreakdown).toHaveLength(0);
  });

  it('4. includes additional sets beyond planned sets and additional set_results rows not present in menu', () => {
    const days = [makeDay('d1', '2026-12-01')];
    const entries = [makeEntry('e1', 'd1', 'v1')];
    const menuVersionsMap = new Map([
      ['v1', { content: { rows: [makeRow('r1', { stroke: 'Fr', intensity: 'EN2', distance_m: 50, reps: 2, sets: 1 })] } }],
    ]);
    const setResults = [
      // Planned Set 1 (100m) + Extra Set 2 (100m) on menu row r1 -> 200m
      makeSetResult('sr1', 'e1', 'r1', [
        { set: 1, rep: 1, time_ms: 30000, actual_dist_m: 50 },
        { set: 1, rep: 2, time_ms: 30500, actual_dist_m: 50 },
        { set: 2, rep: 1, time_ms: 31000, actual_dist_m: 50 },
        { set: 2, rep: 2, time_ms: 31500, actual_dist_m: 50 },
      ]),
      // Extra set_result row not present in menu version -> 150m
      makeSetResult('sr-extra', 'e1', 'row-not-in-menu', [
        { set: 1, rep: 1, time_ms: null, actual_dist_m: 150 },
      ]),
    ];

    const summary = computeAnalyticsSummary(days, entries, setResults, menuVersionsMap, {
      range: 'all',
    });
    expect(summary.totalDistanceM).toBe(350);
    expect(summary.strokeBreakdown[0]).toMatchObject({ stroke: 'Fr', distanceM: 350, repsCount: 5, setsCount: 3 });
  });

  it('5. aggregates distance even when all times are unmeasured (time_ms: null), while excluding from timeTrends/PBs', () => {
    const days = [makeDay('d1', '2026-12-01')];
    const entries = [makeEntry('e1', 'd1', 'v1')];
    const menuVersionsMap = new Map([
      ['v1', { content: { rows: [makeRow('r1', { stroke: 'Br', distance_m: 50, reps: 8, sets: 1 })] } }],
    ]);
    const setResults = [
      makeSetResult(
        'sr1',
        'e1',
        'r1',
        [
          { set: 1, rep: 1, time_ms: null, actual_dist_m: 50 },
          { set: 1, rep: 2, time_ms: null, actual_dist_m: 50 },
          { set: 1, rep: 3, time_ms: null, actual_dist_m: 50 },
        ],
        { time_ms: null }
      ),
    ];

    const summary = computeAnalyticsSummary(days, entries, setResults, menuVersionsMap, {
      range: 'all',
    });
    expect(summary.totalDistanceM).toBe(150);
    expect(summary.strokeBreakdown[0]).toMatchObject({ stroke: 'Br', distanceM: 150, repsCount: 3, setsCount: 1 });
    expect(summary.timeTrends).toHaveLength(0);
    expect(summary.personalBests).toHaveLength(0);
  });

  it('6. falls back to planned distance ONLY per recorded split unit when actual_dist_m is unset, never auto-filling unrecorded reps', () => {
    const row = makeRow('r1', { stroke: 'Fly', intensity: 'AN1', distance_m: 50, reps: 8, sets: 1 });
    // Structured splits where `actual_dist_m` is omitted, and only 3 out of 8 reps were recorded
    const sr = makeSetResult('sr1', 'e1', 'r1', [
      { set: 1, rep: 1, time_ms: 32000 },
      { set: 1, rep: 2, time_ms: null },
      { set: 1, rep: 3, time_ms: 33000 },
    ]);

    const actual = computeAnalyticsEntryActualMetrics([row], [sr]);
    expect(actual.totalActualDistanceM).toBe(150); // 3 * 50m (NOT 8 * 50m = 400m)
    expect(actual.byStroke.get('Fly')).toEqual({ distanceM: 150, repsCount: 3, setsCount: 1 });
    expect(actual.byIntensity.get('AN1')).toBe(150);
  });

  it('7. aggregates only conducted sets when only part of a multi-row or multi-set menu is performed', () => {
    const days = [makeDay('d1', '2026-12-01')];
    const entries = [makeEntry('e1', 'd1', 'v1')];
    const menuVersionsMap = new Map([
      [
        'v1',
        {
          content: {
            rows: [
              makeRow('r1', { stroke: 'Fr', intensity: 'A1', distance_m: 50, reps: 4, sets: 2 }), // planned 400m
              makeRow('r2', { stroke: 'Ba', intensity: 'EN3', distance_m: 100, reps: 4, sets: 1 }), // planned 400m (unconducted)
            ],
          },
        },
      ],
    ]);
    // Only Set 1 of r1 (4 reps * 50m = 200m) was conducted; Set 2 of r1 and all of r2 skipped
    const setResults = [
      makeSetResult('sr1', 'e1', 'r1', [
        { set: 1, rep: 1, time_ms: 30000, actual_dist_m: 50 },
        { set: 1, rep: 2, time_ms: 30100, actual_dist_m: 50 },
        { set: 1, rep: 3, time_ms: 30200, actual_dist_m: 50 },
        { set: 1, rep: 4, time_ms: 30300, actual_dist_m: 50 },
      ]),
    ];

    const summary = computeAnalyticsSummary(days, entries, setResults, menuVersionsMap, {
      range: 'all',
    });
    expect(summary.totalDistanceM).toBe(200);
    expect(summary.strokeBreakdown).toEqual([
      { stroke: 'Fr', distanceM: 200, repsCount: 4, setsCount: 1 },
    ]);
    expect(summary.intensityBreakdown).toEqual([
      { intensity: 'A1', distanceM: 200, pct: 100 },
    ]);
  });

  it('8. returns 0m for practice entries that have no set_results while preserving entry/day counts', () => {
    const days = [makeDay('d1', '2026-12-01')];
    const entries = [makeEntry('e1', 'd1', 'v1', { total_time_ms: 1800000 })];
    const menuVersionsMap = new Map([
      ['v1', { content: { rows: [makeRow('r1', { distance_m: 100, reps: 10, sets: 2 })] } }],
    ]);

    const summary = computeAnalyticsSummary(days, entries, [], menuVersionsMap, {
      range: 'month',
      referenceDate: '2026-12-01',
    });
    expect(summary.totalDistanceM).toBe(0);
    expect(summary.activeDaysCount).toBe(1);
    expect(summary.totalEntriesCount).toBe(1);
    expect(summary.totalDurationMs).toBe(1800000);
    expect(summary.strokeBreakdown).toHaveLength(0);
    expect(summary.intensityBreakdown).toHaveLength(0);
  });

  it('9. returns 0m when menus exist in menuVersionsMap without any practice logs', () => {
    const menuVersionsMap = new Map([
      ['v1', { content: { rows: [makeRow('r1', { distance_m: 200, reps: 5, sets: 2 })] } }],
    ]);

    const summary = computeAnalyticsSummary([], [], [], menuVersionsMap, {
      range: 'all',
      referenceDate: '2026-12-01',
    });
    const buckets = computeAnalyticsPeriodBuckets([], [], [], menuVersionsMap, 'week', '2026-12-01');

    expect(summary.totalDistanceM).toBe(0);
    expect(summary.activeDaysCount).toBe(0);
    expect(summary.totalEntriesCount).toBe(0);
    expect(buckets.reduce((s, b) => s + b.distanceM, 0)).toBe(0);
  });

  it('10. aggregates legacy format records strictly by recorded laps (never planned distance fallback)', () => {
    const days = [makeDay('d1', '2026-12-01')];
    const entries = [makeEntry('e1', 'd1', 'v1')];
    const menuVersionsMap = new Map([
      [
        'v1',
        {
          content: {
            rows: [
              makeRow('r1', { stroke: 'IMO', intensity: 'EN2', distance_m: 100, reps: 4, sets: 2 }), // planned 800m
              makeRow('r2', { stroke: 'Fr', intensity: 'A1', distance_m: 50, reps: 4, sets: 1 }), // planned 200m
            ],
          },
        },
      ],
    ]);
    const setResults = [
      // Legacy splits with 2 recorded laps (1 measured, 1 null) -> 2 * 100m = 200m (NOT 800m)
      makeSetResult(
        'sr-legacy-1',
        'e1',
        'r1',
        [
          { rep: 1, time_ms: 68500 },
          { rep: 2, time_ms: null },
        ],
        { time_ms: 68500, rating: 4, impression: '旧形式メモ' }
      ),
      // Legacy set_result with empty splits [] -> 0 recorded laps -> 0m (NOT 200m)
      makeSetResult('sr-legacy-empty', 'e1', 'r2', [], { time_ms: 30000 }),
    ];

    const summary = computeAnalyticsSummary(days, entries, setResults, menuVersionsMap, {
      range: 'all',
    });
    expect(summary.totalDistanceM).toBe(200);
    expect(summary.strokeBreakdown).toEqual([
      { stroke: 'IMO', distanceM: 200, repsCount: 2, setsCount: 1 },
    ]);
    expect(summary.intensityBreakdown).toEqual([
      { intensity: 'EN2', distanceM: 200, pct: 100 },
    ]);
  });

  it('11. maintains strict numeric consistency between computeAnalyticsSummary and computeAnalyticsPeriodBuckets across week, month, and year', () => {
    const days = [
      makeDay('d1', '2026-12-01'),
      makeDay('d2', '2026-11-28'),
      makeDay('d3', '2026-11-15'),
      makeDay('d4', '2026-08-10'),
    ];
    const entries = [
      makeEntry('e1', 'd1', 'v1'),
      makeEntry('e2', 'd2', 'v1'),
      makeEntry('e3', 'd3', 'v1'),
      makeEntry('e4', 'd4', 'v1'),
    ];
    const menuVersionsMap = new Map([
      [
        'v1',
        {
          content: {
            rows: [
              makeRow('r1', { stroke: 'Fr', intensity: 'EN1', distance_m: 50, reps: 8, sets: 1 }), // planned 400m
              makeRow('r2', { stroke: 'Ba', intensity: 'A2', distance_m: 100, reps: 4, sets: 1 }), // planned 400m
            ],
          },
        },
      ],
    ]);
    const setResults = [
      // d1: 5 * 50m = 250m
      makeSetResult(
        'sr1',
        'e1',
        'r1',
        Array.from({ length: 5 }, (_, i) => ({ set: 1, rep: i + 1, time_ms: 31000, actual_dist_m: 50 }))
      ),
      // d2: 2 * 100m (unmeasured) = 200m
      makeSetResult('sr2', 'e2', 'r2', [
        { set: 1, rep: 1, time_ms: null, actual_dist_m: 100 },
        { set: 1, rep: 2, time_ms: null, actual_dist_m: 100 },
      ]),
      // d3: legacy 3 laps * 50m = 150m
      makeSetResult('sr3', 'e3', 'r1', [
        { rep: 1, time_ms: 32000 },
        { rep: 2, time_ms: 32500 },
        { rep: 3, time_ms: null },
      ]),
      // d4: 10 * 50m = 500m
      makeSetResult(
        'sr4',
        'e4',
        'r1',
        Array.from({ length: 10 }, (_, i) => ({ set: 1, rep: i + 1, time_ms: 30000, actual_dist_m: 50 }))
      ),
    ];

    const refDate = '2026-12-01';
    for (const range of ['week', 'month', 'year'] as const) {
      const summary = computeAnalyticsSummary(days, entries, setResults, menuVersionsMap, {
        range,
        referenceDate: refDate,
      });
      const buckets = computeAnalyticsPeriodBuckets(days, entries, setResults, menuVersionsMap, range, refDate);
      const bucketSum = buckets.reduce((acc, b) => acc + b.distanceM, 0);
      const strokeSum = summary.strokeBreakdown.reduce((acc, s) => acc + s.distanceM, 0);
      const intensitySum = summary.intensityBreakdown.reduce((acc, i) => acc + i.distanceM, 0);

      expect(bucketSum).toBe(summary.totalDistanceM);
      expect(strokeSum).toBe(summary.totalDistanceM);
      expect(intensitySum).toBe(summary.totalDistanceM);
    }
  });
});
