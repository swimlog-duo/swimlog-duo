import { describe, expect, it } from 'vitest';
import type { MenuItemRow, MenuRowRecord, MenuStatusHistoryRow, SetResultRow } from '../types/database';
import {
  applyStructuredSetMetaToSplits,
  buildStructuredSplits,
  calculateMenuMetrics,
  canonicalSplitsEqual,
  computeActualEntryDistanceM,
  computeMenuCircleInterval,
  deriveMenuStatus,
  deriveTopLevelSetMeta,
  extractStructuredSetMetaEdits,
  formatCircleDurationLabel,
  formatCircleInput,
  formatTimeMs,
  MAX_MENU_CONTENT_BYTES,
  parseSetResultBreakdown,
  parseTimeInputToMs,
  validateMenuVersionInput,
} from '../utils/swimCalculations';


function makeRow(overrides: Partial<MenuItemRow> = {}): MenuItemRow {
  return {
    id: 'row_1',
    block_type: 'SWIM',
    stroke: 'Fr',
    intensity: 'EN2',
    distance_m: 50,
    reps: 4,
    sets: 2,
    circle: '1:30',
    hr: 160,
    instruction: '',
    free_text: '',
    is_group_header: false,
    parent_row_id: null,
    ...overrides,
  };
}

describe('swimCalculations', () => {
  it('computes distance * reps * sets and skips group headers to prevent double counting', () => {
    const rows: MenuItemRow[] = [
      makeRow({ id: 'hdr_1', is_group_header: true, distance_m: 999, reps: 9, sets: 9 }),
      makeRow({ id: 'r1', distance_m: 50, reps: 4, sets: 2, intensity: 'EN2' }), // 400m
      makeRow({ id: 'r2', distance_m: 100, reps: 4, sets: 1, intensity: 'A1' }), // 400m
    ];

    const metrics = calculateMenuMetrics(rows);
    expect(metrics.totalDistanceM).toBe(800);
    expect(metrics.executableRowCount).toBe(2);
    expect(metrics.byIntensity).toEqual([
      { intensity: 'A1', distance_m: 400, percentage: 50 },
      { intensity: 'EN2', distance_m: 400, percentage: 50 },
    ]);
  });

  it('calculates pyramid sets accurately across separate rows', () => {
    const rows: MenuItemRow[] = [
      makeRow({ id: 'p1', distance_m: 50, reps: 1, sets: 1, intensity: 'EN1' }),
      makeRow({ id: 'p2', distance_m: 100, reps: 1, sets: 1, intensity: 'EN1' }),
      makeRow({ id: 'p3', distance_m: 150, reps: 1, sets: 1, intensity: 'EN2' }),
      makeRow({ id: 'p4', distance_m: 100, reps: 1, sets: 1, intensity: 'EN1' }),
      makeRow({ id: 'p5', distance_m: 50, reps: 1, sets: 1, intensity: 'EN1' }),
    ];

    const metrics = calculateMenuMetrics(rows);
    expect(metrics.totalDistanceM).toBe(450);
  });

  it('validates title length, unique row IDs, max 200 rows, string HR values, and byte limit', () => {
    expect(validateMenuVersionInput('', [makeRow()]).valid).toBe(false);
    expect(validateMenuVersionInput('a'.repeat(201), [makeRow()]).valid).toBe(false);

    const dupRows = [makeRow({ id: 'dup' }), makeRow({ id: 'dup' })];
    expect(validateMenuVersionInput('Valid', dupRows).valid).toBe(false);

    const tooMany = Array.from({ length: 201 }, (_, i) => makeRow({ id: `row_${i}` }));
    expect(validateMenuVersionInput('Too many', tooMany).valid).toBe(false);

    const huge = [makeRow({ id: 'big', free_text: 'x'.repeat(MAX_MENU_CONTENT_BYTES) })];
    expect(validateMenuVersionInput('Too big', huge).valid).toBe(false);

    const stringHrRows: MenuItemRow[] = [
      makeRow({ id: 'hr_range', hr: '22〜25' }),
      makeRow({ id: 'hr_tilde', hr: '~20' }),
      makeRow({ id: 'hr_max', hr: 'MAX' }),
      makeRow({ id: 'hr_null', hr: null }),
    ];
    expect(validateMenuVersionInput('Morning Swim', stringHrRows).valid).toBe(true);
  });

  it('derives all 4 menu states from menus + menu_status_history without extra columns', () => {
    const base: MenuRowRecord = {
      id: 'm1',
      is_shared: false,
      is_archived: false,
      created_by: 'u1',
      created_at: '2026-11-23T00:00:00Z',
      updated_by: null,
      updated_at: '2026-11-23T00:00:00Z',
    };

    expect(deriveMenuStatus(base, [])).toBe('unshared');
    expect(deriveMenuStatus({ ...base, is_shared: true }, [])).toBe('shared');

    const history: MenuStatusHistoryRow[] = [
      {
        id: 'h1',
        menu_id: 'm1',
        old_is_shared: false,
        old_is_archived: false,
        new_is_shared: true,
        new_is_archived: false,
        changed_by: 'u1',
        changed_at: '2026-11-23T01:00:00Z',
      },
    ];
    expect(deriveMenuStatus(base, history)).toBe('unlisted');
    expect(deriveMenuStatus({ ...base, is_archived: true }, history)).toBe('archived');
  });

  it('parses and formats swim times cleanly', () => {
    expect(parseTimeInputToMs('31.45')).toBe(31450);
    expect(parseTimeInputToMs('1:23.45')).toBe(83450);
    expect(formatTimeMs(83450)).toBe('1:23.45');
    expect(formatTimeMs(31450)).toBe('31.45');
  });

  it('auto-formats circle strings (30, 45, 90, 100, 130, 145, 200, 230, 700, rollover, colon) safely', () => {
    expect(formatCircleInput('')).toBe('');
    expect(formatCircleInput('   ')).toBe('');
    expect(formatCircleInput('30')).toBe('0:30');
    expect(formatCircleInput('45')).toBe('0:45');
    expect(formatCircleInput('5')).toBe('0:05');
    expect(formatCircleInput('60')).toBe('1:00');
    expect(formatCircleInput('90')).toBe('1:30');
    expect(formatCircleInput('100')).toBe('1:00');
    expect(formatCircleInput('130')).toBe('1:30');
    expect(formatCircleInput('145')).toBe('1:45');
    expect(formatCircleInput('200')).toBe('2:00');
    expect(formatCircleInput('230')).toBe('2:30');
    expect(formatCircleInput('700')).toBe('7:00');
    expect(formatCircleInput('800')).toBe('8:00');
    expect(formatCircleInput('1000')).toBe('10:00');
    expect(formatCircleInput('175')).toBe('2:15');
    expect(formatCircleInput('1:75')).toBe('2:15');
    expect(formatCircleInput('0:90')).toBe('1:30');
    expect(formatCircleInput('８００')).toBe('8:00');
    expect(formatCircleInput('１：３０')).toBe('1:30');
    expect(formatCircleInput('1:30')).toBe('1:30');
    expect(formatCircleInput('0:45')).toBe('0:45');
    expect(formatCircleInput(' 1:05 ')).toBe('1:05');
    expect(formatCircleInput('REST 30s')).toBe('REST 30s');
    expect(formatCircleInput('-30')).toBe('-30');
    expect(formatCircleInput('abc')).toBe('abc');
    expect(formatCircleInput('1234567')).toBe('1234567');
    expect(formatCircleInput('1:30 / 1:45')).toBe('1:30 / 1:45');
  });

  it('preserves multiline newlines in menu row instruction and free_text validation', () => {
    const multilineRow = makeRow({
      id: 'multiline_1',
      instruction: '1本目リラックス\n2本目ビルドアップ\n3本目マックス',
      free_text: 'フィン着用可\n休憩30秒',
    });
    const res = validateMenuVersionInput('改行保持メニュー', [multilineRow]);
    expect(res.valid).toBe(true);
    expect(multilineRow.instruction.split('\n')).toHaveLength(3);
    expect(multilineRow.free_text.split('\n')).toHaveLength(2);
  });

  it('computes circle interval accurately and formats duration labels without 75s/100m fallback', () => {
    const rows: MenuItemRow[] = [
      makeRow({ id: 'r1', distance_m: 25, reps: 4, sets: 1, circle: '0:30' }), // 4 * 30s = 120s = 2:00
      makeRow({ id: 'r2', distance_m: 50, reps: 4, sets: 2, circle: '1:00' }), // 4 * 2 * 60s = 480s = 8:00
      makeRow({ id: 'r3', distance_m: 100, reps: 2, sets: 1, circle: '1:30' }), // 2 * 90s = 180s = 3:00
      makeRow({ id: 'r4', distance_m: 200, reps: 1, sets: 1, circle: '' }), // no circle
      makeRow({ id: 'hdr', is_group_header: true, distance_m: 400, reps: 1, sets: 1, circle: '5:00' }), // group header ignored
    ];

    const result = computeMenuCircleInterval(rows);
    expect(result.hasCircleForAll).toBe(false);
    // Total ms = 120000 + 480000 + 180000 = 780000 ms (13 minutes)
    expect(result.totalIntervalMs).toBe(780000);
    expect(result.summaryText).toContain('13:00.00');
    expect(formatCircleDurationLabel(result.totalIntervalMs)).toBe('13分00秒');
    expect(formatCircleDurationLabel(3665000)).toBe('1時間01分05秒');

    const noCircleResult = computeMenuCircleInterval([
      makeRow({ id: 'r_none', distance_m: 50, reps: 4, sets: 1, circle: '' }),
    ]);
    expect(noCircleResult.totalIntervalMs).toBeNull();
    expect(noCircleResult.summaryText).toContain('算出できません');
    expect(formatCircleDurationLabel(noCircleResult.totalIntervalMs)).toBe('算出できません');
  });

  it('stores per-set ratings/memos canonically only on the first rep of each set and preserves unmeasured vs non-conducted', () => {
    const plannedRow = makeRow({ id: 'row_multi', distance_m: 25, reps: 4, sets: 3 });

    const splits = buildStructuredSplits([
      {
        setNumber: 1,
        conducted: true,
        actualDistM: 25,
        actualReps: 3, // day-of adjustment: 3 reps instead of 4; rep #2 unmeasured
        repTimesMs: [15800, null, 16100],
        rating: 5,
        impression: 'Set 1 集中できた',
      },
      {
        setNumber: 2,
        conducted: false, // non-conducted set -> no elements emitted
        actualDistM: 25,
        actualReps: 4,
        repTimesMs: [15000, 15000, 15000, 15000],
        rating: 1,
        impression: 'should not be saved',
      },
      {
        setNumber: 3,
        conducted: true,
        actualDistM: 50, // day-of adjustment: 50m instead of 25m
        actualReps: 2,
        repTimesMs: [null, null], // conducted-but-unmeasured -> time_ms: null
        rating: 3,
        impression: 'Set 3 距離延長',
      },
    ]);

    // Only Set 1 (3 reps) + Set 3 (2 reps) = 5 elements; Set 2 omitted completely
    expect(splits).toHaveLength(5);
    expect(splits.filter((s) => s.set === 2)).toHaveLength(0);

    // Canonical rule: set_rating & set_impression exist ONLY on rep === 1 of each set
    const set1Splits = splits.filter((s) => s.set === 1);
    expect(set1Splits[0]).toEqual({
      set: 1,
      rep: 1,
      time_ms: 15800,
      actual_dist_m: 25,
      set_rating: 5,
      set_impression: 'Set 1 集中できた',
    });
    expect(set1Splits[1]).toEqual({
      set: 1,
      rep: 2,
      time_ms: null, // conducted-unmeasured preserved as null
      actual_dist_m: 25,
    });
    expect('set_rating' in set1Splits[1]).toBe(false);
    expect('set_impression' in set1Splits[1]).toBe(false);

    const set3Splits = splits.filter((s) => s.set === 3);
    expect(set3Splits[0]).toEqual({
      set: 3,
      rep: 1,
      time_ms: null,
      actual_dist_m: 50,
      set_rating: 3,
      set_impression: 'Set 3 距離延長',
    });
    expect(set3Splits[1]).toEqual({
      set: 3,
      rep: 2,
      time_ms: null,
      actual_dist_m: 50,
    });

    const topMeta = deriveTopLevelSetMeta([
      {
        setNumber: 1,
        conducted: true,
        actualDistM: 25,
        actualReps: 3,
        repTimesMs: [15800, null, 16100],
        rating: 5,
        impression: 'Set 1 集中できた',
      },
      {
        setNumber: 3,
        conducted: true,
        actualDistM: 50,
        actualReps: 2,
        repTimesMs: [null, null],
        rating: 3,
        impression: 'Set 3 距離延長',
      },
    ]);
    expect(topMeta).toEqual({ rating: 5, impression: 'Set 1 集中できた' });

    // Round-trip parse
    const breakdown = parseSetResultBreakdown(
      { splits, rating: topMeta.rating, impression: topMeta.impression },
      plannedRow
    );
    expect(breakdown.isLegacy).toBe(false);
    expect(breakdown.actualSetsCount).toBe(2);
    expect(breakdown.actualRepsCount).toBe(5);
    expect(breakdown.actualTotalDistanceM).toBe(25 * 3 + 50 * 2); // 175m
    expect(breakdown.sets[0].rating).toBe(5);
    expect(breakdown.sets[0].impression).toBe('Set 1 集中できた');
    expect(breakdown.sets[1].setNumber).toBe(3);
    expect(breakdown.sets[1].rating).toBe(3);
    expect(breakdown.sets[1].impression).toBe('Set 3 距離延長');
    expect(breakdown.sets[1].reps.every((r) => r.time_ms === null)).toBe(true);

    // Modifying Set 1 rating/memo preserves Set 3 unchanged
    const updatedSplits = buildStructuredSplits([
      {
        setNumber: 1,
        conducted: true,
        actualDistM: 25,
        actualReps: 3,
        repTimesMs: [15800, null, 16100],
        rating: 4,
        impression: 'Set 1 編集後',
      },
      {
        setNumber: 3,
        conducted: true,
        actualDistM: 50,
        actualReps: 2,
        repTimesMs: [null, null],
        rating: 3,
        impression: 'Set 3 距離延長',
      },
    ]);
    expect(canonicalSplitsEqual(splits, updatedSplits)).toBe(false);
    const updatedBreakdown = parseSetResultBreakdown(
      { splits: updatedSplits, rating: 4, impression: 'Set 1 編集後' },
      plannedRow
    );
    expect(updatedBreakdown.sets[0].rating).toBe(4);
    expect(updatedBreakdown.sets[0].impression).toBe('Set 1 編集後');
    expect(updatedBreakdown.sets[1].rating).toBe(3);
    expect(updatedBreakdown.sets[1].impression).toBe('Set 3 距離延長');
  });

  it('maintains backward compatibility for legacy flat splits and computes entry actual distance', () => {
    const row1 = makeRow({ id: 'r_struct', distance_m: 50, reps: 4, sets: 2 }); // planned 400m
    const row2 = makeRow({ id: 'r_legacy', distance_m: 100, reps: 2, sets: 1 }); // planned 200m

    const legacySr: SetResultRow = {
      id: 'sr_legacy',
      entry_id: 'e1',
      row_id: 'r_legacy',
      time_ms: 61450,
      splits: [{ rep: 1, time_ms: 61450 }],
      rating: 4,
      impression: '従来形式メモ',
      is_deleted: false,
      revision: 1,
      expected_revision: null,
      created_by: 'u1',
      created_at: '2026-11-24T00:00:00Z',
      updated_by: null,
      updated_at: '2026-11-24T00:00:00Z',
    };

    const legacyBreakdown = parseSetResultBreakdown(legacySr, row2);
    expect(legacyBreakdown.isLegacy).toBe(true);
    expect(legacyBreakdown.sets[0].rating).toBe(4);
    expect(legacyBreakdown.sets[0].impression).toBe('従来形式メモ');

    const structSplits = buildStructuredSplits([
      {
        setNumber: 1,
        conducted: true,
        actualDistM: 50,
        actualReps: 3,
        repTimesMs: [31200, 31500, null],
        rating: 4,
        impression: '1セット目',
      },
    ]);
    const structSr: SetResultRow = {
      ...legacySr,
      id: 'sr_struct',
      row_id: 'r_struct',
      time_ms: null, // explicitly not entered -> must remain null!
      splits: structSplits,
    };

    const entryActual = computeActualEntryDistanceM([row1, row2], [structSr, legacySr]);
    expect(entryActual.hasStructuredActuals).toBe(true);
    // 150m actual (struct) + 200m planned fallback (legacy) = 350m
    expect(entryActual.totalActualDistanceM).toBe(350);
  });

  it('merges per-set rating/memo edits on structured splits while keeping rep===1 canonical rule and other sets intact', () => {
    const plannedRow = makeRow({ id: 'r_merge', distance_m: 25, reps: 2, sets: 2 });
    const rawSplits = [
      {
        set: 1,
        rep: 1,
        time_ms: 15800,
        actual_dist_m: 25,
        set_rating: 5,
        set_impression: 'S1初期',
      },
      {
        set: 1,
        rep: 2,
        time_ms: 16050,
        actual_dist_m: 25,
        // simulate stale duplicate meta on rep 2 that should be stripped on merge
        set_rating: 1,
        set_impression: 'stale',
      },
      {
        set: 2,
        rep: 1,
        time_ms: 16500,
        actual_dist_m: 50,
        set_rating: 3,
        set_impression: 'S2保持',
      },
      {
        set: 2,
        rep: 2,
        time_ms: null,
        actual_dist_m: 50,
      },
    ];

    const extracted = extractStructuredSetMetaEdits(rawSplits);
    expect(extracted).toEqual([
      {
        setNumber: 1,
        repCount: 2,
        repSummary: '15.80/16.05',
        rating: '5',
        impression: 'S1初期',
      },
      {
        setNumber: 2,
        repCount: 2,
        repSummary: '16.50/未測定',
        rating: '3',
        impression: 'S2保持',
      },
    ]);

    // Edit Set 1 only; Set 2 must remain completely intact
    const merged = applyStructuredSetMetaToSplits(rawSplits, [
      { setNumber: 1, rating: '2', impression: '  S1競合解決後  ' },
      { setNumber: 2, rating: extracted[1].rating, impression: extracted[1].impression },
    ]);

    expect(merged.rating).toBe(2);
    expect(merged.impression).toBe('S1競合解決後');
    expect(merged.splits).toEqual([
      {
        set: 1,
        rep: 1,
        time_ms: 15800,
        actual_dist_m: 25,
        set_rating: 2,
        set_impression: 'S1競合解決後',
      },
      {
        set: 1,
        rep: 2,
        time_ms: 16050,
        actual_dist_m: 25,
      },
      {
        set: 2,
        rep: 1,
        time_ms: 16500,
        actual_dist_m: 50,
        set_rating: 3,
        set_impression: 'S2保持',
      },
      {
        set: 2,
        rep: 2,
        time_ms: null,
        actual_dist_m: 50,
      },
    ]);

    const breakdown = parseSetResultBreakdown(
      { splits: merged.splits, rating: merged.rating, impression: merged.impression },
      plannedRow
    );
    expect(breakdown.sets[0].rating).toBe(2);
    expect(breakdown.sets[0].impression).toBe('S1競合解決後');
    expect(breakdown.sets[1].rating).toBe(3);
    expect(breakdown.sets[1].impression).toBe('S2保持');
  });
});

