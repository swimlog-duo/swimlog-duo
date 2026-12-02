import { describe, expect, it } from 'vitest';
import {
  computeAnalyticsPeriodBuckets,
  computeAnalyticsSummary,
} from '../utils/analyticsCalculations';
import type { PracticeDayRow, PracticeEntryRow, SetResultRow } from '../types/database';

describe('analyticsCalculations', () => {
  it('aggregates total distance, stroke breakdown, and time trends accurately while excluding null/unmeasured times', () => {
    const days: PracticeDayRow[] = [
      {
        id: 'd1',
        athlete_id: 'u1',
        practice_date: '2026-11-25',
        note: '',
        is_deleted: false,
        revision: 1,
        expected_revision: null,
        created_by: 'u1',
        created_at: '2026-11-25T00:00:00Z',
        updated_by: null,
        updated_at: '2026-11-25T00:00:00Z',
      },
      {
        id: 'd2',
        athlete_id: 'u1',
        practice_date: '2026-11-26',
        note: '',
        is_deleted: false,
        revision: 1,
        expected_revision: null,
        created_by: 'u1',
        created_at: '2026-11-26T00:00:00Z',
        updated_by: null,
        updated_at: '2026-11-26T00:00:00Z',
      },
    ];

    const entries: PracticeEntryRow[] = [
      {
        id: 'e1',
        day_id: 'd1',
        menu_version_id: 'v1',
        sort_order: 1,
        total_time_ms: 3600000,
        rating: 5,
        impression: '',
        is_deleted: false,
        revision: 1,
        expected_revision: null,
        created_by: 'u1',
        created_at: '2026-11-25T00:00:00Z',
        updated_by: null,
        updated_at: '2026-11-25T00:00:00Z',
      },
    ];

    const setResults: SetResultRow[] = [
      {
        id: 'sr1',
        entry_id: 'e1',
        row_id: 'r1',
        time_ms: 31450, // 31.45s
        splits: [],
        rating: 5,
        impression: '',
        is_deleted: false,
        revision: 1,
        expected_revision: null,
        created_by: 'u1',
        created_at: '2026-11-25T00:00:00Z',
        updated_by: null,
        updated_at: '2026-11-25T00:00:00Z',
      },
      {
        id: 'sr2',
        entry_id: 'e1',
        row_id: 'r2',
        time_ms: null, // null time excluded from time trends / personal bests
        splits: [],
        rating: null,
        impression: '',
        is_deleted: false,
        revision: 1,
        expected_revision: null,
        created_by: 'u1',
        created_at: '2026-11-25T00:00:00Z',
        updated_by: null,
        updated_at: '2026-11-25T00:00:00Z',
      },
    ];

    const menuVersionsMap = new Map([
      [
        'v1',
        {
          content: {
            rows: [
              {
                id: 'r1',
                block_type: 'SWIM',
                stroke: 'Fr',
                intensity: 'A1',
                distance_m: 50,
                reps: 4,
                sets: 2, // 50 * 4 * 2 = 400m Fr
                circle: '1:00',
                hr: 140,
                instruction: '',
                free_text: '',
                is_group_header: false,
                parent_row_id: null,
              },
              {
                id: 'r2',
                block_type: 'SWIM',
                stroke: 'Ba',
                intensity: 'EN1',
                distance_m: 100,
                reps: 2,
                sets: 1, // 100 * 2 * 1 = 200m Ba
                circle: '2:00',
                hr: 150,
                instruction: '',
                free_text: '',
                is_group_header: false,
                parent_row_id: null,
              },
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
    expect(summary.timeTrends).toHaveLength(1);
    expect(summary.timeTrends[0].timeMs).toBe(31450);
    expect(summary.personalBests).toHaveLength(1);
    expect(summary.personalBests[0].bestTimeMs).toBe(31450);
    expect(summary.currentStreakDays).toBe(2);
  });

  it('computes accurate week (7 daily), month (10 3-day), and year (12 monthly) buckets from real dataset entries', () => {
    const days: PracticeDayRow[] = [
      {
        id: 'd1',
        athlete_id: 'u1',
        practice_date: '2026-11-25',
        note: '',
        is_deleted: false,
        revision: 1,
        expected_revision: null,
        created_by: 'u1',
        created_at: '2026-11-25T00:00:00Z',
        updated_by: null,
        updated_at: '2026-11-25T00:00:00Z',
      },
      {
        id: 'd2',
        athlete_id: 'u1',
        practice_date: '2026-10-05',
        note: '',
        is_deleted: false,
        revision: 1,
        expected_revision: null,
        created_by: 'u1',
        created_at: '2026-10-05T00:00:00Z',
        updated_by: null,
        updated_at: '2026-10-05T00:00:00Z',
      },
    ];

    const entries: PracticeEntryRow[] = [
      {
        id: 'e1',
        day_id: 'd1',
        menu_version_id: 'v1',
        sort_order: 1,
        total_time_ms: null,
        rating: 4,
        impression: '',
        is_deleted: false,
        revision: 1,
        expected_revision: null,
        created_by: 'u1',
        created_at: '2026-11-25T00:00:00Z',
        updated_by: null,
        updated_at: '2026-11-25T00:00:00Z',
      },
      {
        id: 'e2',
        day_id: 'd2',
        menu_version_id: 'v1',
        sort_order: 1,
        total_time_ms: null,
        rating: 4,
        impression: '',
        is_deleted: false,
        revision: 1,
        expected_revision: null,
        created_by: 'u1',
        created_at: '2026-10-05T00:00:00Z',
        updated_by: null,
        updated_at: '2026-10-05T00:00:00Z',
      },
    ];

    const menuVersionsMap = new Map([
      [
        'v1',
        {
          content: {
            rows: [
              {
                id: 'r1',
                block_type: 'SWIM',
                stroke: 'Fr',
                intensity: 'A1',
                distance_m: 100,
                reps: 6,
                sets: 1,
                circle: '1:30',
                hr: 140,
                instruction: '',
                free_text: '',
                is_group_header: false,
                parent_row_id: null,
              },
            ],
          },
        },
      ],
    ]);

    const weekBuckets = computeAnalyticsPeriodBuckets(days, entries, menuVersionsMap, 'week', '2026-11-26');
    expect(weekBuckets).toHaveLength(7);
    expect(weekBuckets.find((b) => b.key === '2026-11-25')?.distanceM).toBe(600);
    expect(weekBuckets.find((b) => b.key === '2026-11-26')?.distanceM).toBe(0);

    const monthBuckets = computeAnalyticsPeriodBuckets(days, entries, menuVersionsMap, 'month', '2026-11-26');
    expect(monthBuckets).toHaveLength(10);
    expect(monthBuckets.reduce((s, b) => s + b.distanceM, 0)).toBe(600);

    const yearBuckets = computeAnalyticsPeriodBuckets(days, entries, menuVersionsMap, 'year', '2026-11-26');
    expect(yearBuckets).toHaveLength(12);
    expect(yearBuckets.find((b) => b.key === '2026-10')?.distanceM).toBe(600);
    expect(yearBuckets.find((b) => b.key === '2026-11')?.distanceM).toBe(600);
  });
});
