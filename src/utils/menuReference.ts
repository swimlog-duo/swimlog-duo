import type { MenuItemRow, MenuRowRecord, MenuVersionRowRecord } from '../types/database';
import { computeRowDistance, createRowId } from './swimCalculations';

export interface PastMenuItemCandidate {
  key: string;
  menuId: string;
  menuTitle: string;
  updatedAt: string;
  isArchived: boolean;
  sectionHeading: string | null;
  rowIndex: number;
  row: MenuItemRow;
  distanceM: number;
}

export function collectPastMenuItems(
  menus: MenuRowRecord[],
  menuVersions: MenuVersionRowRecord[],
  excludeMenuId?: string
): PastMenuItemCandidate[] {
  const latestByMenu = new Map<string, MenuVersionRowRecord>();
  for (const v of menuVersions) {
    const prev = latestByMenu.get(v.menu_id);
    if (!prev || v.version_no > prev.version_no) {
      latestByMenu.set(v.menu_id, v);
    }
  }

  const orderedMenus = menus
    .filter((m) => m.id !== excludeMenuId && latestByMenu.has(m.id))
    .sort((a, b) => {
      if (a.is_archived !== b.is_archived) {
        return a.is_archived ? 1 : -1;
      }
      const aDate = a.updated_at || latestByMenu.get(a.id)?.created_at || '';
      const bDate = b.updated_at || latestByMenu.get(b.id)?.created_at || '';
      return bDate.localeCompare(aDate);
    });

  const candidates: PastMenuItemCandidate[] = [];
  for (const menu of orderedMenus) {
    const ver = latestByMenu.get(menu.id);
    if (!ver) continue;
    const rows = ver.content?.rows ?? [];
    let currentHeading: string | null = null;
    rows.forEach((row, idx) => {
      if (row.is_group_header) {
        const heading = (row.instruction || row.free_text || '').trim();
        currentHeading = heading || null;
        return;
      }
      candidates.push({
        key: `${menu.id}:${ver.id}:${row.id}:${idx}`,
        menuId: menu.id,
        menuTitle: ver.title,
        updatedAt: menu.updated_at || ver.created_at,
        isArchived: menu.is_archived,
        sectionHeading: currentHeading,
        rowIndex: idx,
        row,
        distanceM: computeRowDistance(row),
      });
    });
  }

  return candidates;
}

export function filterPastMenuItems(
  items: PastMenuItemCandidate[],
  options: { intensity?: string; search?: string }
): PastMenuItemCandidate[] {
  const intensityFilter = (options.intensity || 'ALL').trim();
  const query = (options.search || '').trim().toLowerCase();

  return items.filter((item) => {
    if (intensityFilter !== 'ALL' && item.row.intensity !== intensityFilter) {
      return false;
    }
    if (!query) return true;
    const haystack = [
      item.menuTitle,
      item.sectionHeading ?? '',
      item.row.block_type,
      item.row.stroke,
      item.row.intensity,
      `${item.row.distance_m}m`,
      `${item.row.reps}本`,
      item.row.circle,
      item.row.hr != null ? String(item.row.hr) : '',
      item.row.instruction,
      item.row.free_text,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
}

export function cloneMenuItemForReuse(sourceRow: MenuItemRow): MenuItemRow {
  return {
    ...sourceRow,
    id: createRowId(),
    is_group_header: false,
    parent_row_id: null,
  };
}
