import type { CompetitionRowRecord, UserRole } from '../types/database';
import type {
  CompetitionMigrationMap,
  LocalCompetitionGoal,
  OutboxItem,
} from '../types/domain';
import { createUuid } from '../utils/swimCalculations';

export interface ReconcileCompetitionMigrationResult {
  nextMigrationMap: CompetitionMigrationMap;
  migrationMapChanged: boolean;
  outboxToEnqueue: OutboxItem[];
  newlyConfirmedCount: number;
}

/**
 * Reconciles pre-existing local competitions (`local_meta` `${userId}:competitions`)
 * with an active coach-athlete pair:
 * - Never deletes or overwrites local competitions prior to confirmed server persistence.
 * - Never deduplicates or merges entries by name/date (preserves both coach & athlete data).
 * - Confirms migration only after matching server row exists AND its outbox item cleared.
 * - Safely re-queues interrupted items using the persisted `targetId` for idempotency.
 */
export function reconcileLocalCompetitionsWithPair(params: {
  userId: string;
  role: UserRole;
  activePairId: string;
  localCompetitions: LocalCompetitionGoal[];
  serverSyncedCompetitions: CompetitionRowRecord[];
  outbox: OutboxItem[];
  migrationMap: CompetitionMigrationMap;
  nowIso?: string;
}): ReconcileCompetitionMigrationResult {
  const {
    userId,
    role,
    activePairId,
    localCompetitions,
    serverSyncedCompetitions,
    outbox,
    migrationMap,
  } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();

  if (!activePairId || localCompetitions.length === 0) {
    return {
      nextMigrationMap: migrationMap,
      migrationMapChanged: false,
      outboxToEnqueue: [],
      newlyConfirmedCount: 0,
    };
  }

  const prevPairMap = migrationMap[activePairId] ?? {};
  const nextPairMap: Record<string, { targetId: string; confirmedAt: string | null }> = {
    ...prevPairMap,
  };
  let migrationMapChanged = false;
  let newlyConfirmedCount = 0;
  const outboxToEnqueue: OutboxItem[] = [];

  for (const comp of localCompetitions) {
    if (!comp || !comp.id || !comp.name?.trim() || !comp.event_date) {
      continue;
    }

    const existingEntry = nextPairMap[comp.id];
    if (existingEntry?.confirmedAt) {
      continue;
    }

    if (existingEntry) {
      const hasInFlightOutbox = outbox.some(
        (item) =>
          item.table_name === 'competitions' &&
          item.client_temp_id === existingEntry.targetId
      );
      if (hasInFlightOutbox) {
        // Still waiting on outbox sync or user conflict/error resolution
        continue;
      }

      const expectedEnd = comp.end_date || null;
      const expectedName = comp.name.trim();
      const expectedNote = (comp.note ?? '').trim();
      const matchedServer = serverSyncedCompetitions.find(
        (srv) =>
          srv.id === existingEntry.targetId &&
          srv.pair_id === activePairId &&
          srv.name.trim() === expectedName &&
          srv.event_date === comp.event_date &&
          (srv.end_date || null) === expectedEnd &&
          (srv.note ?? '').trim() === expectedNote
      );

      if (matchedServer) {
        nextPairMap[comp.id] = {
          targetId: existingEntry.targetId,
          confirmedAt: nowIso,
        };
        migrationMapChanged = true;
        newlyConfirmedCount += 1;
        continue;
      }
      // Interrupted before outbox persisted (or never arrived): re-enqueue with the SAME targetId
    }

    const targetId = existingEntry?.targetId ?? createUuid();
    if (!existingEntry) {
      nextPairMap[comp.id] = { targetId, confirmedAt: null };
      migrationMapChanged = true;
    }

    outboxToEnqueue.push({
      queue_id: createUuid(),
      owner_user_id: userId,
      owner_role: role,
      table_name: 'competitions',
      client_temp_id: targetId,
      operation: 'insert',
      expected_revision: null,
      payload: {
        pair_id: activePairId,
        name: comp.name.trim(),
        event_date: comp.event_date,
        end_date: comp.end_date || null,
        note: (comp.note ?? '').trim(),
        is_deleted: false,
      },
      status: 'pending',
      retry_count: 0,
      last_error: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  return {
    nextMigrationMap: migrationMapChanged
      ? { ...migrationMap, [activePairId]: nextPairMap }
      : migrationMap,
    migrationMapChanged,
    outboxToEnqueue,
    newlyConfirmedCount,
  };
}
