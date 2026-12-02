import { describe, expect, it } from 'vitest';
import {
  computeTodayPracticeProgress,
  formatCompetitionGoalNote,
  getLatestAthleteComment,
} from '../utils/homeInsights';
import type { AppDatasetSnapshot } from '../types/domain';
import type {
  MenuVersionRowRecord,
  PracticeDayRow,
  PracticeEntryRow,
  SetResultRow,
} from '../types/database';

function makeVersion(overrides: Partial<MenuVersionRowRecord>): MenuVersionRowRecord {
  return {
    id: 'ver-1',
    menu_id: 'menu-1',
    version_no: 1,
    title: 'スプリント強化メニュー',
    content: { rows: [] },
    created_by: 'coach-1',
    created_at: '2026-11-20T09:00:00.000Z',
    ...overrides,
  };
}

function makeDay(overrides: Partial<PracticeDayRow>): PracticeDayRow {
  return {
    id: 'day-1',
    athlete_id: 'athlete-1',
    practice_date: '2026-11-20',
    note: '',
    is_deleted: false,
    revision: 1,
    expected_revision: 1,
    created_by: 'athlete-1',
    created_at: '2026-11-20T10:00:00.000Z',
    updated_by: null,
    updated_at: '2026-11-20T10:00:00.000Z',
    ...overrides,
  };
}

function makeEntry(overrides: Partial<PracticeEntryRow>): PracticeEntryRow {
  return {
    id: 'entry-1',
    day_id: 'day-1',
    menu_version_id: 'ver-1',
    sort_order: 0,
    total_time_ms: null,
    rating: 4,
    impression: '',
    is_deleted: false,
    revision: 1,
    expected_revision: 1,
    created_by: 'athlete-1',
    created_at: '2026-11-20T10:00:00.000Z',
    updated_by: null,
    updated_at: '2026-11-20T10:00:00.000Z',
    ...overrides,
  };
}

function makeSetResult(overrides: Partial<SetResultRow>): SetResultRow {
  return {
    id: 'sr-1',
    entry_id: 'entry-1',
    row_id: 'row-1',
    time_ms: 30200,
    splits: [],
    rating: 4,
    impression: '',
    is_deleted: false,
    revision: 1,
    expected_revision: 1,
    created_by: 'athlete-1',
    created_at: '2026-11-20T10:00:00.000Z',
    updated_by: null,
    updated_at: '2026-11-20T10:00:00.000Z',
    ...overrides,
  };
}

describe('homeInsights helpers', () => {
  it('trims competition goal notes and returns empty string for blank values', () => {
    expect(formatCompetitionGoalNote(undefined)).toBe('');
    expect(formatCompetitionGoalNote(null)).toBe('');
    expect(formatCompetitionGoalNote('   \n  ')).toBe('');
    expect(formatCompetitionGoalNote('  100m Fr 52秒台を目標にする  ')).toBe(
      '100m Fr 52秒台を目標にする'
    );
  });

  it('returns null when there are no athlete comments (even if coach_comments or day.note exist)', () => {
    const dataset: Pick<
      AppDatasetSnapshot,
      'practice_days' | 'practice_entries' | 'set_results' | 'menu_versions'
    > = {
      practice_days: [makeDay({ note: '日次メモ（コーチ/共通欄）' })],
      practice_entries: [makeEntry({ impression: '   ' })],
      set_results: [makeSetResult({ impression: '' })],
      menu_versions: [makeVersion({})],
    };

    expect(getLatestAthleteComment(dataset)).toBeNull();
  });

  it('picks the latest single athlete impression by timestamp and ignores deleted records', () => {
    const dataset: Pick<
      AppDatasetSnapshot,
      'practice_days' | 'practice_entries' | 'set_results' | 'menu_versions'
    > = {
      menu_versions: [
        makeVersion({ id: 'ver-1', title: '持久力ベースメニュー' }),
        makeVersion({ id: 'ver-2', title: 'スプリント強化 v2' }),
        makeVersion({ id: 'ver-3', title: '削除済み記録のメニュー' }),
      ],
      practice_days: [
        makeDay({ id: 'day-old', practice_date: '2026-11-21' }),
        makeDay({ id: 'day-new', practice_date: '2026-11-25' }),
        makeDay({ id: 'day-del', practice_date: '2026-11-28', is_deleted: true }),
      ],
      practice_entries: [
        makeEntry({
          id: 'entry-old',
          day_id: 'day-old',
          menu_version_id: 'ver-1',
          impression: '前半は余裕を持って泳げた',
          created_at: '2026-11-21T10:00:00.000Z',
          updated_at: '2026-11-21T10:00:00.000Z',
        }),
        makeEntry({
          id: 'entry-new',
          day_id: 'day-new',
          menu_version_id: 'ver-2',
          impression: '後半のキックが力強く維持できた！',
          created_at: '2026-11-25T10:00:00.000Z',
          updated_at: '2026-11-25T11:30:00.000Z',
        }),
        makeEntry({
          id: 'entry-deleted-day',
          day_id: 'day-del',
          menu_version_id: 'ver-3',
          impression: '削除日の感想は表示されない',
          created_at: '2026-11-28T12:00:00.000Z',
          updated_at: '2026-11-28T12:00:00.000Z',
        }),
      ],
      set_results: [],
    };

    expect(getLatestAthleteComment(dataset)).toEqual({
      dayId: 'day-new',
      entryId: 'entry-new',
      practiceDate: '2026-11-25',
      menuTitle: 'スプリント強化 v2',
      body: '後半のキックが力強く維持できた！',
      recordedAt: '2026-11-25T11:30:00.000Z',
    });
  });

  it('falls back to set_result impression or splits[].set_impression when entry.impression is empty', () => {
    const dataset: Pick<
      AppDatasetSnapshot,
      'practice_days' | 'practice_entries' | 'set_results' | 'menu_versions'
    > = {
      menu_versions: [makeVersion({ id: 'ver-1', title: 'セット別メニュー' })],
      practice_days: [makeDay({ id: 'day-1', practice_date: '2026-11-26' })],
      practice_entries: [
        makeEntry({
          id: 'entry-1',
          day_id: 'day-1',
          menu_version_id: 'ver-1',
          impression: '',
          created_at: '2026-11-26T09:00:00.000Z',
          updated_at: '2026-11-26T09:00:00.000Z',
        }),
      ],
      set_results: [
        makeSetResult({
          id: 'sr-1',
          entry_id: 'entry-1',
          impression: '',
          splits: [
            { set: 1, rep: 1, time_ms: 30100, set_impression: '1セット目フォーム安定' },
          ],
          created_at: '2026-11-26T09:05:00.000Z',
          updated_at: '2026-11-26T09:05:00.000Z',
        }),
      ],
    };

    expect(getLatestAthleteComment(dataset)).toEqual({
      dayId: 'day-1',
      entryId: 'entry-1',
      practiceDate: '2026-11-26',
      menuTitle: 'セット別メニュー',
      body: '1セット目フォーム安定',
      recordedAt: '2026-11-26T09:05:00.000Z',
    });
  });

  it('prioritizes entry.impression over set_results.impression and splits[].set_impression in the same entry even when set_results timestamps are milliseconds or seconds newer', () => {
    const dataset: Pick<
      AppDatasetSnapshot,
      'practice_days' | 'practice_entries' | 'set_results' | 'menu_versions' | 'record_history'
    > = {
      menu_versions: [makeVersion({ id: 'ver-1', title: '総合メニュー' })],
      practice_days: [makeDay({ id: 'day-1', practice_date: '2026-11-27' })],
      practice_entries: [
        makeEntry({
          id: 'entry-1',
          day_id: 'day-1',
          menu_version_id: 'ver-1',
          impression: '全体の泳ぎが安定していた',
          created_at: '2026-11-27T10:00:00.100Z',
          updated_at: '2026-11-27T10:00:00.100Z',
        }),
      ],
      set_results: [
        makeSetResult({
          id: 'sr-1',
          entry_id: 'entry-1',
          impression: '1セット目のセットメモ',
          splits: [
            { set: 1, rep: 1, time_ms: 29800, set_impression: 'ラップメモ' },
          ],
          created_at: '2026-11-27T10:00:00.145Z',
          updated_at: '2026-11-27T10:00:01.500Z',
        }),
      ],
      record_history: [],
    };

    expect(getLatestAthleteComment(dataset)).toEqual({
      dayId: 'day-1',
      entryId: 'entry-1',
      practiceDate: '2026-11-27',
      menuTitle: '総合メニュー',
      body: '全体の泳ぎが安定していた',
      recordedAt: '2026-11-27T10:00:00.100Z',
    });
  });

  it('does not promote an older comment when only non-comment fields (rating/total_time_ms) are edited later', () => {
    const oldEntryCreated = '2026-11-20T10:00:00.000Z';
    const oldEntryRatingEdited = '2026-11-28T15:00:00.000Z';
    const newerEntryCreated = '2026-11-25T10:00:00.000Z';

    const oldEntryInitial = makeEntry({
      id: 'entry-old',
      day_id: 'day-old',
      menu_version_id: 'ver-1',
      rating: 3,
      total_time_ms: 2400000,
      impression: '11/20の感想（未変更）',
      revision: 1,
      created_at: oldEntryCreated,
      updated_at: oldEntryCreated,
    });

    const dataset: Pick<
      AppDatasetSnapshot,
      'practice_days' | 'practice_entries' | 'set_results' | 'menu_versions' | 'record_history'
    > = {
      menu_versions: [
        makeVersion({ id: 'ver-1', title: '旧日のメニュー' }),
        makeVersion({ id: 'ver-2', title: '新しい日のメニュー' }),
      ],
      practice_days: [
        makeDay({ id: 'day-old', practice_date: '2026-11-20' }),
        makeDay({ id: 'day-new', practice_date: '2026-11-25' }),
      ],
      practice_entries: [
        {
          ...oldEntryInitial,
          rating: 5,
          total_time_ms: 2350000,
          revision: 2,
          updated_at: oldEntryRatingEdited,
        },
        makeEntry({
          id: 'entry-new',
          day_id: 'day-new',
          menu_version_id: 'ver-2',
          impression: '11/25の最新感想',
          created_at: newerEntryCreated,
          updated_at: newerEntryCreated,
        }),
      ],
      set_results: [],
      record_history: [
        {
          id: 'hist-1',
          table_name: 'practice_entries',
          record_id: 'entry-old',
          revision: 2,
          old_data: oldEntryInitial as unknown as Record<string, unknown>,
          changed_by: 'athlete-1',
          changed_at: oldEntryRatingEdited,
        },
      ],
    };

    expect(getLatestAthleteComment(dataset)).toEqual({
      dayId: 'day-new',
      entryId: 'entry-new',
      practiceDate: '2026-11-25',
      menuTitle: '新しい日のメニュー',
      body: '11/25の最新感想',
      recordedAt: newerEntryCreated,
    });
  });

  it('tracks when an entry comment was actually rewritten and ignores subsequent non-comment edits on both entry and set_results', () => {
    const rev1Time = '2026-11-20T10:00:00.000Z';
    const rev2CommentTime = '2026-11-26T12:00:00.000Z';
    const rev3RatingOnlyTime = '2026-11-28T09:00:00.000Z';
    const setRev1Time = '2026-11-24T10:00:00.000Z';
    const setRev2TimeOnlyTime = '2026-11-28T11:00:00.000Z';

    const entryRev1 = makeEntry({
      id: 'entry-1',
      day_id: 'day-1',
      menu_version_id: 'ver-1',
      impression: '',
      rating: 3,
      revision: 1,
      created_at: rev1Time,
      updated_at: rev1Time,
    });
    const entryRev2 = {
      ...entryRev1,
      impression: '11/26に追記した感想',
      revision: 2,
      updated_at: rev2CommentTime,
    };

    const srRev1 = makeSetResult({
      id: 'sr-2',
      entry_id: 'entry-2',
      time_ms: 30500,
      splits: [{ set: 1, rep: 1, time_ms: 30500, set_impression: '11/24のセット感想' }],
      revision: 1,
      created_at: setRev1Time,
      updated_at: setRev1Time,
    });

    const dataset: Pick<
      AppDatasetSnapshot,
      'practice_days' | 'practice_entries' | 'set_results' | 'menu_versions' | 'record_history'
    > = {
      menu_versions: [
        makeVersion({ id: 'ver-1', title: '追記ありメニュー' }),
        makeVersion({ id: 'ver-2', title: 'タイム修正のみメニュー' }),
      ],
      practice_days: [
        makeDay({ id: 'day-1', practice_date: '2026-11-20' }),
        makeDay({ id: 'day-2', practice_date: '2026-11-24' }),
      ],
      practice_entries: [
        {
          ...entryRev2,
          rating: 5,
          revision: 3,
          updated_at: rev3RatingOnlyTime,
        },
        makeEntry({
          id: 'entry-2',
          day_id: 'day-2',
          menu_version_id: 'ver-2',
          impression: '',
          created_at: setRev1Time,
          updated_at: setRev1Time,
        }),
      ],
      set_results: [
        {
          ...srRev1,
          time_ms: 29900,
          splits: [{ set: 1, rep: 1, time_ms: 29900, set_impression: '11/24のセット感想' }],
          revision: 2,
          updated_at: setRev2TimeOnlyTime,
        },
      ],
      record_history: [
        {
          id: 'h-e-2',
          table_name: 'practice_entries',
          record_id: 'entry-1',
          revision: 2,
          old_data: entryRev1 as unknown as Record<string, unknown>,
          changed_by: 'athlete-1',
          changed_at: rev2CommentTime,
        },
        {
          id: 'h-e-3',
          table_name: 'practice_entries',
          record_id: 'entry-1',
          revision: 3,
          old_data: entryRev2 as unknown as Record<string, unknown>,
          changed_by: 'athlete-1',
          changed_at: rev3RatingOnlyTime,
        },
        {
          id: 'h-s-2',
          table_name: 'set_results',
          record_id: 'sr-2',
          revision: 2,
          old_data: srRev1 as unknown as Record<string, unknown>,
          changed_by: 'athlete-1',
          changed_at: setRev2TimeOnlyTime,
        },
      ],
    };

    expect(getLatestAthleteComment(dataset)).toEqual({
      dayId: 'day-1',
      entryId: 'entry-1',
      practiceDate: '2026-11-20',
      menuTitle: '追記ありメニュー',
      body: '11/26に追記した感想',
      recordedAt: rev2CommentTime,
    });
  });
});

describe('computeTodayPracticeProgress', () => {
  it('returns honest zero state when today has no logged entries', () => {
    const progress = computeTodayPracticeProgress(
      {
        practice_days: [makeDay({ practice_date: '2026-11-19' })],
        practice_entries: [makeEntry({ day_id: 'day-1' })],
        set_results: [],
        menu_versions: [makeVersion({})],
      },
      '2026-11-20'
    );

    expect(progress).toEqual({
      date: '2026-11-20',
      hasLoggedToday: false,
      todayEntryCount: 0,
      plannedDistanceM: 0,
      actualDistanceM: 0,
      remainingDistanceM: 0,
      completionPercent: 0,
      hasStructuredActuals: false,
    });
  });

  it('computes non-contradictory remaining distance and completion percentage from partial structured set results', () => {
    const progress = computeTodayPracticeProgress(
      {
        menu_versions: [
          makeVersion({
            id: 'ver-1',
            content: {
              rows: [
                {
                  id: 'row-1',
                  block_type: 'SWIM',
                  stroke: 'Fr',
                  intensity: 'EN1',
                  distance_m: 100,
                  reps: 5,
                  sets: 2, // planned 1000m
                  circle: '1:30',
                  hr: null,
                  instruction: '',
                  free_text: '',
                },
              ],
            },
          }),
        ],
        practice_days: [makeDay({ id: 'day-today', practice_date: '2026-11-20' })],
        practice_entries: [
          makeEntry({ id: 'entry-today', day_id: 'day-today', menu_version_id: 'ver-1' }),
        ],
        set_results: [
          makeSetResult({
            id: 'sr-today',
            entry_id: 'entry-today',
            row_id: 'row-1',
            splits: [
              // 800m actual out of 1000m planned -> 80% / 200m remaining
              { set: 1, rep: 1, time_ms: 65000, actual_dist_m: 100 },
              { set: 1, rep: 2, time_ms: 65000, actual_dist_m: 100 },
              { set: 1, rep: 3, time_ms: 65000, actual_dist_m: 100 },
              { set: 1, rep: 4, time_ms: 65000, actual_dist_m: 100 },
              { set: 2, rep: 1, time_ms: 66000, actual_dist_m: 100 },
              { set: 2, rep: 2, time_ms: 66000, actual_dist_m: 100 },
              { set: 2, rep: 3, time_ms: 66000, actual_dist_m: 100 },
              { set: 2, rep: 4, time_ms: 66000, actual_dist_m: 100 },
            ],
          }),
        ],
      },
      '2026-11-20'
    );

    expect(progress).toEqual({
      date: '2026-11-20',
      hasLoggedToday: true,
      todayEntryCount: 1,
      plannedDistanceM: 1000,
      actualDistanceM: 800,
      remainingDistanceM: 200,
      completionPercent: 80,
      hasStructuredActuals: true,
    });
  });

  it('caps completionPercent at 100 and clamps remainingDistanceM at 0 when actual distance exceeds planned', () => {
    const progress = computeTodayPracticeProgress(
      {
        menu_versions: [
          makeVersion({
            id: 'ver-1',
            content: {
              rows: [
                {
                  id: 'row-1',
                  block_type: 'SWIM',
                  stroke: 'Fr',
                  intensity: 'A1',
                  distance_m: 100,
                  reps: 2,
                  sets: 1, // planned 200m
                  circle: '',
                  hr: null,
                  instruction: '',
                  free_text: '',
                },
              ],
            },
          }),
        ],
        practice_days: [makeDay({ id: 'day-today', practice_date: '2026-11-20' })],
        practice_entries: [
          makeEntry({ id: 'entry-today', day_id: 'day-today', menu_version_id: 'ver-1' }),
        ],
        set_results: [
          makeSetResult({
            id: 'sr-today',
            entry_id: 'entry-today',
            row_id: 'row-1',
            splits: [
              { set: 1, rep: 1, time_ms: null, actual_dist_m: 150 },
              { set: 1, rep: 2, time_ms: null, actual_dist_m: 150 },
            ],
          }),
        ],
      },
      '2026-11-20'
    );

    expect(progress.actualDistanceM).toBe(300);
    expect(progress.plannedDistanceM).toBe(200);
    expect(progress.remainingDistanceM).toBe(0);
    expect(progress.completionPercent).toBe(100);
  });
});
