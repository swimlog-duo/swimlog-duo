import { describe, expect, it } from 'vitest';
import type { MenuItemRow, MenuRowRecord, MenuVersionRowRecord } from '../types/database';
import {
  cloneMenuItemForReuse,
  collectPastMenuItems,
  filterPastMenuItems,
} from '../utils/menuReference';

function makeRow(overrides: Partial<MenuItemRow> = {}): MenuItemRow {
  return {
    id: 'row-1',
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
    ...overrides,
  };
}

function makeMenu(overrides: Partial<MenuRowRecord> = {}): MenuRowRecord {
  return {
    id: 'menu-1',
    is_shared: true,
    is_archived: false,
    created_by: 'coach-1',
    created_at: '2026-12-01T00:00:00.000Z',
    updated_by: null,
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeVersion(overrides: Partial<MenuVersionRowRecord> = {}): MenuVersionRowRecord {
  return {
    id: 'ver-1',
    menu_id: 'menu-1',
    version_no: 1,
    title: '基本メニュー',
    content: { rows: [] },
    created_by: 'coach-1',
    created_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('menuReference helpers', () => {
  it('collects only executable items from the latest version of each past menu, preserving section headings and excluding current menu', () => {
    const menus: MenuRowRecord[] = [
      makeMenu({ id: 'm-cur', updated_at: '2026-12-10T00:00:00.000Z' }),
      makeMenu({ id: 'm-old', updated_at: '2026-12-05T00:00:00.000Z' }),
      makeMenu({ id: 'm-arch', is_archived: true, updated_at: '2026-12-12T00:00:00.000Z' }),
    ];
    const versions: MenuVersionRowRecord[] = [
      makeVersion({
        id: 'v-cur',
        menu_id: 'm-cur',
        title: '編集中メニュー',
        content: { rows: [makeRow({ id: 'cur-1', intensity: 'EN2' })] },
      }),
      makeVersion({
        id: 'v-old-1',
        menu_id: 'm-old',
        version_no: 1,
        title: '古い版',
        content: { rows: [makeRow({ id: 'old-v1', intensity: 'EN1' })] },
      }),
      makeVersion({
        id: 'v-old-2',
        menu_id: 'm-old',
        version_no: 2,
        title: '過去メイン練',
        content: {
          rows: [
            makeRow({ id: 'hdr-1', is_group_header: true, instruction: 'Main Set' }),
            makeRow({
              id: 'en2-a',
              intensity: 'EN2',
              distance_m: 50,
              reps: 8,
              sets: 1,
              circle: '2:30',
              instruction: '後半耐える',
            }),
            makeRow({ id: 'a1-a', intensity: 'A1', distance_m: 100, reps: 2, sets: 1 }),
          ],
        },
      }),
      makeVersion({
        id: 'v-arch',
        menu_id: 'm-arch',
        title: 'アーカイブEN2',
        content: { rows: [makeRow({ id: 'en2-arch', intensity: 'EN2', distance_m: 200, reps: 3, sets: 1 })] },
      }),
    ];

    const collected = collectPastMenuItems(menus, versions, 'm-cur');
    expect(collected.map((c) => c.row.id)).toEqual(['en2-a', 'a1-a', 'en2-arch']);
    expect(collected[0].sectionHeading).toBe('Main Set');
    expect(collected[0].distanceM).toBe(400);
    expect(collected[2].isArchived).toBe(true);
  });

  it('filters past items accurately by intensity (e.g. EN2) and keyword query', () => {
    const menus = [makeMenu({ id: 'm1' })];
    const versions = [
      makeVersion({
        id: 'v1',
        menu_id: 'm1',
        title: '火曜持久練',
        content: {
          rows: [
            makeRow({ id: 'r1', intensity: 'A1', distance_m: 100, reps: 4, circle: '1:50' }),
            makeRow({
              id: 'r2',
              intensity: 'EN2',
              distance_m: 50,
              reps: 8,
              circle: '2:30',
              instruction: 'キャッチ意識',
            }),
            makeRow({
              id: 'r3',
              intensity: 'EN2',
              distance_m: 100,
              reps: 4,
              circle: '1:45',
              stroke: 'Ba',
            }),
          ],
        },
      }),
    ];

    const all = collectPastMenuItems(menus, versions);
    const en2Only = filterPastMenuItems(all, { intensity: 'EN2' });
    expect(en2Only.map((i) => i.row.id)).toEqual(['r2', 'r3']);

    const en2WithKeyword = filterPastMenuItems(all, { intensity: 'EN2', search: '2:30' });
    expect(en2WithKeyword.map((i) => i.row.id)).toEqual(['r2']);

    const byStroke = filterPastMenuItems(all, { intensity: 'ALL', search: 'Ba' });
    expect(byStroke.map((i) => i.row.id)).toEqual(['r3']);
  });

  it('clones individual items with a fresh ID and never mutates the original source row', () => {
    const original = makeRow({
      id: 'orig-en2',
      intensity: 'EN2',
      distance_m: 50,
      reps: 8,
      sets: 1,
      circle: '2:30',
      instruction: 'フォーム維持',
    });

    const cloned = cloneMenuItemForReuse(original);
    expect(cloned.id).not.toBe(original.id);
    expect(cloned.distance_m).toBe(50);
    expect(cloned.reps).toBe(8);
    expect(cloned.circle).toBe('2:30');
    expect(cloned.intensity).toBe('EN2');

    cloned.reps = 6;
    cloned.instruction = '調整済み';
    expect(original.reps).toBe(8);
    expect(original.instruction).toBe('フォーム維持');
  });
});
