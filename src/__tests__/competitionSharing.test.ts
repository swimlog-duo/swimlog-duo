import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { reconcileLocalCompetitionsWithPair } from '../lib/competitionMigration';
import {
  createEmptyDataset,
  enqueueOutboxBatch,
  enqueueOutboxItem,
  exportBackupBundle,
  importBackupBundle,
  listOutboxForOwner,
  loadCachedDataset,
  loadCompetitionMigrationMap,
  loadCompetitions,
  previewBackupImport,
  resetOfflineDbConnectionForTest,
  saveCachedDataset,
  saveCompetitionMigrationMap,
  saveCompetitions,
} from '../lib/offlineDb';
import { applyOutboxOverlayToDataset } from '../lib/outboxOverlay';
import {
  cancelPairInvitationOnServer,
  createPairInvitationOnServer,
  dissolvePairOnServer,
  fetchActiveInvitationFromServer,
  redeemPairInvitationOnServer,
} from '../lib/supabaseRepository';
import {
  refreshConflictServerRecord,
  resolveConflictUseServer,
  resolveConflictWithMergedPayload,
  runSyncForAccount,
  verifyPersistedInsertMatches,
} from '../lib/syncEngine';
import type { CompetitionRowRecord } from '../types/database';
import type {
  AppDatasetSnapshot,
  LocalCompetitionGoal,
  OutboxItem,
  SwimlogBackupBundle,
} from '../types/domain';

function makeCompOutbox(overrides: Partial<OutboxItem>): OutboxItem {
  const now = new Date().toISOString();
  return {
    queue_id: `q_${Math.random().toString(36).slice(2)}`,
    owner_user_id: 'athlete-uid',
    owner_role: 'athlete',
    table_name: 'competitions',
    client_temp_id: 'comp-uuid-1',
    operation: 'insert',
    expected_revision: null,
    payload: {
      pair_id: 'pair-1',
      name: '夏季選手権',
      event_date: '2027-07-10',
      end_date: '2027-07-12',
      note: '200m Fr',
      is_deleted: false,
    },
    status: 'pending',
    retry_count: 0,
    last_error: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

describe('Coach-Athlete Competition Sharing & Pairing', () => {
  beforeEach(() => {
    resetOfflineDbConnectionForTest();
  });

  it('validates invite codes, filters revoked_at, and maps structured/RATE_LIMITED RPC responses', async () => {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const isFilters: Array<[string, unknown]> = [];
    let nextRpcResult: { data: unknown; error: unknown } = {
      data: { id: 'inv-1', code: 'ABCD2345', expires_at: '2026-12-01T00:00:00Z' },
      error: null,
    };

    const queryChain: Record<string, unknown> = {
      select: () => queryChain,
      eq: () => queryChain,
      is: (col: string, val: unknown) => {
        isFilters.push([col, val]);
        return queryChain;
      },
      gt: () => queryChain,
      order: () => queryChain,
      limit: () => queryChain,
      maybeSingle: async () => ({
        data: {
          id: 'inv-1',
          coach_id: 'coach-1',
          expires_at: '2026-12-01T00:00:00Z',
          used_at: null,
          revoked_at: null,
          athlete_id: null,
          created_at: '2026-11-30T00:00:00Z',
        },
        error: null,
      }),
    };

    const fakeClient = {
      from: () => queryChain,
      rpc: async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return nextRpcResult;
      },
    } as unknown as SupabaseClient;

    const activeInv = await fetchActiveInvitationFromServer(fakeClient, 'coach-1');
    expect(activeInv?.id).toBe('inv-1');
    expect(isFilters).toContainEqual(['used_at', null]);
    expect(isFilters).toContainEqual(['revoked_at', null]);

    const created = await createPairInvitationOnServer(fakeClient, 24);
    expect(created).toEqual({
      id: 'inv-1',
      code: 'ABCD2345',
      expires_at: '2026-12-01T00:00:00Z',
    });
    expect(rpcCalls[0]).toEqual({ fn: 'create_pair_invitation', args: { p_expires_hours: 24 } });

    nextRpcResult = { data: null, error: { message: 'ALREADY_PAIRED: already' } };
    await expect(createPairInvitationOnServer(fakeClient)).rejects.toThrow(/既にペアリング済み/);

    nextRpcResult = { data: true, error: null };
    expect(await cancelPairInvitationOnServer(fakeClient, 'inv-1')).toBe(true);
    expect(await dissolvePairOnServer(fakeClient, 'pair-1')).toBe(true);

    // Client-side format validation rejects too-short codes before RPC
    await expect(redeemPairInvitationOnServer(fakeClient, 'AB12')).rejects.toThrow(
      /6〜8桁の英数字/
    );

    // Normalizes lowercase and hyphens and parses structured { ok: true, pair }
    nextRpcResult = {
      data: {
        ok: true,
        pair: {
          id: 'pair-1',
          coach_id: 'coach-1',
          athlete_id: 'athlete-1',
          created_at: '2026-11-30T00:00:00Z',
          dissolved_at: null,
        },
      },
      error: null,
    };
    const pair = await redeemPairInvitationOnServer(fakeClient, 'abcd-2345');
    expect(pair.id).toBe('pair-1');
    expect(rpcCalls[rpcCalls.length - 1]).toEqual({
      fn: 'redeem_pair_invitation',
      args: { p_code: 'ABCD2345' },
    });

    // Structured JSONB { ok: false, error_code } rejection
    nextRpcResult = {
      data: { ok: false, error_code: 'INVALID_OR_EXPIRED_CODE' },
      error: null,
    };
    await expect(redeemPairInvitationOnServer(fakeClient, 'ZZZZ9999')).rejects.toThrow(
      /招待コードが無効か、有効期限が切れています/
    );

    nextRpcResult = {
      data: { ok: false, error_code: 'RATE_LIMITED', locked_until: '2026-11-30T00:15:00Z' },
      error: null,
    };
    await expect(redeemPairInvitationOnServer(fakeClient, 'ZZZZ9999')).rejects.toThrow(
      /入力失敗が続いたため一時的に制限しています/
    );

    nextRpcResult = { data: null, error: { message: 'ATHLETE_ONLY: only athlete' } };
    await expect(redeemPairInvitationOnServer(fakeClient, 'ZZZZ9999')).rejects.toThrow(
      /選手アカウントのみ操作できます/
    );
  });

  it('migrates pre-existing coach & athlete local competitions without deduplication and confirms only after server persistence', () => {
    const sharedLocalCompCoach: LocalCompetitionGoal = {
      id: 'local-c1',
      name: '冬季チャンピオンシップ',
      event_date: '2027-01-15',
      // legacy entry without end_date
      note: 'ベスト更新',
    };
    const sharedLocalCompAthlete: LocalCompetitionGoal = {
      id: 'local-a1',
      name: '冬季チャンピオンシップ',
      event_date: '2027-01-15',
      note: 'ベスト更新',
    };

    // 1. Coach reconciles -> creates new targetId, confirmedAt remains null until synced
    const coachPlan1 = reconcileLocalCompetitionsWithPair({
      userId: 'coach-uid',
      role: 'coach',
      activePairId: 'pair-1',
      localCompetitions: [sharedLocalCompCoach],
      serverSyncedCompetitions: [],
      outbox: [],
      migrationMap: {},
      nowIso: '2026-11-30T01:00:00.000Z',
    });
    expect(coachPlan1.migrationMapChanged).toBe(true);
    expect(coachPlan1.outboxToEnqueue).toHaveLength(1);
    const coachTargetId = coachPlan1.nextMigrationMap['pair-1']['local-c1'].targetId;
    expect(coachPlan1.nextMigrationMap['pair-1']['local-c1'].confirmedAt).toBeNull();
    expect(coachPlan1.outboxToEnqueue[0].payload).toEqual({
      pair_id: 'pair-1',
      name: '冬季チャンピオンシップ',
      event_date: '2027-01-15',
      end_date: null,
      note: 'ベスト更新',
      is_deleted: false,
    });

    const coachServerRow: CompetitionRowRecord = {
      id: coachTargetId,
      pair_id: 'pair-1',
      name: '冬季チャンピオンシップ',
      event_date: '2027-01-15',
      end_date: null,
      note: 'ベスト更新',
      is_deleted: false,
      revision: 1,
      expected_revision: null,
      created_by: 'coach-uid',
      created_at: '2026-11-30T01:00:01.000Z',
      updated_by: 'coach-uid',
      updated_at: '2026-11-30T01:00:01.000Z',
    };

    // 2. Even if coach's identical-name/date competition is already on server,
    //    athlete's local competition MUST STILL migrate separately (never deduplicated!).
    const athletePlan = reconcileLocalCompetitionsWithPair({
      userId: 'athlete-uid',
      role: 'athlete',
      activePairId: 'pair-1',
      localCompetitions: [sharedLocalCompAthlete],
      serverSyncedCompetitions: [coachServerRow],
      outbox: [],
      migrationMap: {},
      nowIso: '2026-11-30T01:01:00.000Z',
    });
    expect(athletePlan.outboxToEnqueue).toHaveLength(1);
    expect(athletePlan.outboxToEnqueue[0].client_temp_id).not.toBe(coachTargetId);

    // 3. While outbox is still in-flight for coach, confirmedAt stays null
    const coachWhileInFlight = reconcileLocalCompetitionsWithPair({
      userId: 'coach-uid',
      role: 'coach',
      activePairId: 'pair-1',
      localCompetitions: [sharedLocalCompCoach],
      serverSyncedCompetitions: [],
      outbox: coachPlan1.outboxToEnqueue,
      migrationMap: coachPlan1.nextMigrationMap,
      nowIso: '2026-11-30T01:02:00.000Z',
    });
    expect(coachWhileInFlight.outboxToEnqueue).toHaveLength(0);
    expect(coachWhileInFlight.migrationMapChanged).toBe(false);

    // 4. If interrupted before outbox saved (outbox=[], server=[]), re-enqueues with SAME targetId
    const coachInterrupted = reconcileLocalCompetitionsWithPair({
      userId: 'coach-uid',
      role: 'coach',
      activePairId: 'pair-1',
      localCompetitions: [sharedLocalCompCoach],
      serverSyncedCompetitions: [],
      outbox: [],
      migrationMap: coachPlan1.nextMigrationMap,
      nowIso: '2026-11-30T01:03:00.000Z',
    });
    expect(coachInterrupted.outboxToEnqueue).toHaveLength(1);
    expect(coachInterrupted.outboxToEnqueue[0].client_temp_id).toBe(coachTargetId);

    // 5. Once server row confirmed and outbox cleared, sets confirmedAt and stops re-migrating
    const coachConfirmed = reconcileLocalCompetitionsWithPair({
      userId: 'coach-uid',
      role: 'coach',
      activePairId: 'pair-1',
      localCompetitions: [sharedLocalCompCoach],
      serverSyncedCompetitions: [coachServerRow],
      outbox: [],
      migrationMap: coachPlan1.nextMigrationMap,
      nowIso: '2026-11-30T01:04:00.000Z',
    });
    expect(coachConfirmed.outboxToEnqueue).toHaveLength(0);
    expect(coachConfirmed.newlyConfirmedCount).toBe(1);
    expect(coachConfirmed.nextMigrationMap['pair-1']['local-c1'].confirmedAt).toBe(
      '2026-11-30T01:04:00.000Z'
    );

    // Even if deleted later on server, confirmed migration is never re-enqueued
    const afterDelete = reconcileLocalCompetitionsWithPair({
      userId: 'coach-uid',
      role: 'coach',
      activePairId: 'pair-1',
      localCompetitions: [sharedLocalCompCoach],
      serverSyncedCompetitions: [],
      outbox: [],
      migrationMap: coachConfirmed.nextMigrationMap,
      nowIso: '2026-11-30T01:05:00.000Z',
    });
    expect(afterDelete.outboxToEnqueue).toHaveLength(0);
  });

  it('overlays pending competition inserts, edits, and soft deletes in dataset snapshot', () => {
    const base = createEmptyDataset();
    const outbox: OutboxItem[] = [
      makeCompOutbox({
        queue_id: 'q1',
        client_temp_id: 'c-new',
        operation: 'insert',
        payload: {
          pair_id: 'pair-1',
          name: '春季記録会',
          event_date: '2027-04-10',
          end_date: '2027-04-11',
          note: '100m Ba',
          is_deleted: false,
        },
      }),
      makeCompOutbox({
        queue_id: 'q2',
        client_temp_id: 'c-existing',
        operation: 'update',
        expected_revision: 1,
        payload: {
          name: '秋季大会（修正）',
          end_date: '2027-10-05',
        },
      }),
      makeCompOutbox({
        queue_id: 'q3',
        client_temp_id: 'c-del',
        operation: 'update',
        expected_revision: 2,
        payload: {
          is_deleted: true,
        },
      }),
    ];
    base.competitions = [
      {
        id: 'c-existing',
        pair_id: 'pair-1',
        name: '秋季大会',
        event_date: '2027-10-03',
        end_date: '2027-10-04',
        note: '',
        is_deleted: false,
        revision: 1,
        expected_revision: null,
        created_by: 'coach-1',
        created_at: '2026-11-30T00:00:00Z',
        updated_by: 'coach-1',
        updated_at: '2026-11-30T00:00:00Z',
      },
      {
        id: 'c-del',
        pair_id: 'pair-1',
        name: '削除予定',
        event_date: '2027-11-01',
        end_date: null,
        note: '',
        is_deleted: false,
        revision: 2,
        expected_revision: null,
        created_by: 'athlete-uid',
        created_at: '2026-11-30T00:00:00Z',
        updated_by: 'athlete-uid',
        updated_at: '2026-11-30T00:00:00Z',
      },
    ];

    const overlaid = applyOutboxOverlayToDataset(base, outbox);
    expect(overlaid.competitions).toHaveLength(3);
    expect(overlaid.competitions?.find((c) => c.id === 'c-new')?.name).toBe('春季記録会');
    expect(overlaid.competitions?.find((c) => c.id === 'c-existing')?.name).toBe('秋季大会（修正）');
    expect(overlaid.competitions?.find((c) => c.id === 'c-del')?.is_deleted).toBe(true);
  });

  it('syncs competitions end-to-end, blocks dissolved/wrong pair pushes, and resolves PT409 conflicts', async () => {
    const ownerCoach = 'coach-uid-comp';
    let serverActivePair: {
      id: string;
      coach_id: string;
      athlete_id: string;
      created_at: string;
      dissolved_at: string | null;
    } | null = {
      id: 'pair-active-1',
      coach_id: ownerCoach,
      athlete_id: 'athlete-uid-comp',
      created_at: '2026-11-30T00:00:00Z',
      dissolved_at: null,
    };

    const serverComps: CompetitionRowRecord[] = [
      {
        id: 'comp-srv-1',
        pair_id: 'pair-active-1',
        name: '県選手権（選手更新済み）',
        event_date: '2027-06-10',
        end_date: '2027-06-11',
        note: '50m Fr',
        is_deleted: false,
        revision: 2,
        expected_revision: null,
        created_by: 'athlete-uid-comp',
        created_at: '2026-11-30T00:00:00Z',
        updated_by: 'athlete-uid-comp',
        updated_at: '2026-11-30T00:05:00Z',
      },
    ];

    const buildQuery = (table: string) => {
      const filters: Array<{ col: string; val: unknown }> = [];
      const chain: Record<string, unknown> = {
        select: () => chain,
        order: () => chain,
        limit: () => chain,
        is: (col: string, val: unknown) => {
          filters.push({ col, val });
          return chain;
        },
        eq: (col: string, val: unknown) => {
          filters.push({ col, val });
          return chain;
        },
        maybeSingle: async () => {
          if (table === 'coach_athlete_pairs') {
            return { data: serverActivePair, error: null };
          }
          if (table === 'competitions') {
            const idFilter = filters.find((f) => f.col === 'id')?.val;
            const found = serverComps.find((c) => c.id === idFilter) ?? null;
            return { data: found, error: null };
          }
          return { data: null, error: null };
        },
        insert: (body: Record<string, unknown>) => ({
          select: () => ({
            single: async () => {
              if (table === 'competitions') {
                const row: CompetitionRowRecord = {
                  id: String(body.id),
                  pair_id: String(body.pair_id),
                  name: String(body.name).trim(),
                  event_date: String(body.event_date),
                  end_date: typeof body.end_date === 'string' ? body.end_date : null,
                  note: String(body.note ?? '').trim(),
                  is_deleted: Boolean(body.is_deleted ?? false),
                  revision: 1,
                  expected_revision: null,
                  created_by: ownerCoach,
                  created_at: '2026-11-30T01:00:00Z',
                  updated_by: ownerCoach,
                  updated_at: '2026-11-30T01:00:00Z',
                };
                serverComps.push(row);
                return { data: row, error: null };
              }
              return { data: null, error: { message: 'unsupported insert' } };
            },
          }),
        }),
        update: (patch: Record<string, unknown>) => ({
          eq: (_col: string, targetId: string) => ({
            select: () => ({
              single: async () => {
                if (table === 'competitions') {
                  const row = serverComps.find((c) => c.id === targetId);
                  if (!row) return { data: null, error: { message: 'not found' } };
                  if (patch.expected_revision !== row.revision) {
                    return {
                      data: null,
                      error: {
                        code: 'PT409',
                        message: 'REVISION_CONFLICT',
                        details: JSON.stringify({
                          table: 'competitions',
                          id: row.id,
                          server_revision: row.revision,
                        }),
                      },
                    };
                  }
                  if (typeof patch.name === 'string') row.name = patch.name.trim();
                  if (typeof patch.event_date === 'string') row.event_date = patch.event_date;
                  if (patch.end_date !== undefined) {
                    row.end_date = typeof patch.end_date === 'string' ? patch.end_date : null;
                  }
                  if (typeof patch.note === 'string') row.note = patch.note.trim();
                  if (typeof patch.is_deleted === 'boolean') row.is_deleted = patch.is_deleted;
                  row.revision += 1;
                  row.updated_by = ownerCoach;
                  row.updated_at = '2026-11-30T01:10:00Z';
                  return { data: { ...row }, error: null };
                }
                return { data: null, error: { message: 'unsupported update' } };
              },
            }),
          }),
        }),
        then: (resolve: (res: { data: unknown[]; error: null }) => void) => {
          if (table === 'competitions') {
            resolve({
              data: serverActivePair ? [...serverComps] : [],
              error: null,
            });
            return;
          }
          resolve({ data: [], error: null });
        },
      };
      return chain;
    };

    const fakeClient = {
      from: (table: string) => buildQuery(table),
    } as unknown as SupabaseClient;

    // Seed an offline-created+deleted competition (coalesced insert with is_deleted: true)
    // AND an outdated update to comp-srv-1 (expected_revision=1 vs server revision=2)
    await enqueueOutboxBatch([
      {
        mode: 'coalesce',
        item: makeCompOutbox({
          queue_id: 'q-comp-ins',
          owner_user_id: ownerCoach,
          owner_role: 'coach',
          client_temp_id: 'comp-ins-1',
          operation: 'insert',
          payload: {
            pair_id: 'pair-active-1',
            name: '追加即削除大会',
            event_date: '2027-08-01',
            end_date: '2027-08-02',
            note: '',
            is_deleted: false,
          },
          created_at: '2026-11-30T00:01:00Z',
        }),
      },
      {
        mode: 'coalesce',
        item: makeCompOutbox({
          queue_id: 'q-comp-ins-del',
          owner_user_id: ownerCoach,
          owner_role: 'coach',
          client_temp_id: 'comp-ins-1',
          operation: 'update',
          expected_revision: null,
          payload: { is_deleted: true },
          created_at: '2026-11-30T00:02:00Z',
        }),
      },
      {
        mode: 'raw',
        item: makeCompOutbox({
          queue_id: 'q-comp-conflict',
          owner_user_id: ownerCoach,
          owner_role: 'coach',
          client_temp_id: 'comp-srv-1',
          operation: 'update',
          expected_revision: 1,
          payload: {
            name: '県選手権（コーチ編集）',
            event_date: '2027-06-10',
            end_date: '2027-06-12',
            note: '100m Fr',
          },
          created_at: '2026-11-30T00:03:00Z',
        }),
      },
    ]);

    const res1 = await runSyncForAccount({
      client: fakeClient,
      slot: 'coach',
      userId: ownerCoach,
      role: 'coach',
      isOnline: true,
      skipOwnershipCheck: true,
    });
    expect(res1.syncedCount).toBe(1);
    expect(res1.conflictCount).toBe(1);
    expect(serverComps.find((c) => c.id === 'comp-ins-1')?.is_deleted).toBe(true);

    // Refresh conflict server record & resolve with merged payload
    let remaining = await listOutboxForOwner(ownerCoach);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].status).toBe('conflict');
    expect(remaining[0].conflict_detail?.table).toBe('competitions');
    expect(remaining[0].conflict_detail?.server_revision).toBe(2);

    const refreshed = await refreshConflictServerRecord({
      client: fakeClient,
      slot: 'coach',
      userId: ownerCoach,
      role: 'coach',
      item: remaining[0],
      skipOwnershipCheck: true,
    });
    expect(refreshed.conflict_detail?.server_revision).toBe(2);

    await resolveConflictWithMergedPayload(
      refreshed,
      {
        name: '県選手権（統合版）',
        event_date: '2027-06-10',
        end_date: '2027-06-12',
        note: '50m/100m Fr',
        is_deleted: false,
      },
      2
    );

    const res2 = await runSyncForAccount({
      client: fakeClient,
      slot: 'coach',
      userId: ownerCoach,
      role: 'coach',
      isOnline: true,
      skipOwnershipCheck: true,
    });
    expect(res2.syncedCount).toBe(1);
    expect(res2.conflictCount).toBe(0);
    expect(serverComps.find((c) => c.id === 'comp-srv-1')?.name).toBe('県選手権（統合版）');
    expect(serverComps.find((c) => c.id === 'comp-srv-1')?.revision).toBe(3);

    // Verify dissolved pair blocks subsequent offline competition update safely (keeps item in outbox)
    await enqueueOutboxItem(
      makeCompOutbox({
        queue_id: 'q-after-dissolve',
        owner_user_id: ownerCoach,
        owner_role: 'coach',
        client_temp_id: 'comp-srv-1',
        operation: 'update',
        expected_revision: 3,
        payload: { _pair_id: 'pair-active-1', note: '解除後更新' },
      })
    );
    serverActivePair = null; // Pair dissolved on server

    const res3 = await runSyncForAccount({
      client: fakeClient,
      slot: 'coach',
      userId: ownerCoach,
      role: 'coach',
      isOnline: true,
      skipOwnershipCheck: true,
    });
    expect(res3.errorCount).toBe(1);
    remaining = await listOutboxForOwner(ownerCoach);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].status).toBe('error');
    expect(remaining[0].last_error).toMatch(/別ペアまたは解除済みペア/);

    // Discarding / useServer removes it cleanly
    await resolveConflictUseServer(remaining[0]);
    expect(await listOutboxForOwner(ownerCoach)).toHaveLength(0);
  });

  it('verifies verifyPersistedInsertMatches for competitions including trimmed strings and is_deleted', () => {
    const item = makeCompOutbox({
      owner_user_id: 'u1',
      payload: {
        pair_id: 'p1',
        name: '  全中  ',
        event_date: '2027-08-17',
        end_date: '2027-08-19',
        note: '  決勝進出  ',
        is_deleted: false,
      },
    });
    expect(
      verifyPersistedInsertMatches(
        item,
        {
          id: item.client_temp_id,
          created_by: 'u1',
          pair_id: 'p1',
          name: '全中',
          event_date: '2027-08-17',
          end_date: '2027-08-19',
          note: '決勝進出',
          is_deleted: false,
        },
        'u1',
        item.payload
      )
    ).toBe(true);
    expect(
      verifyPersistedInsertMatches(
        item,
        {
          id: item.client_temp_id,
          created_by: 'u1',
          pair_id: 'p-wrong',
          name: '全中',
          event_date: '2027-08-17',
          end_date: '2027-08-19',
          note: '決勝進出',
          is_deleted: false,
        },
        'u1',
        item.payload
      )
    ).toBe(false);
  });

  it('preserves compatibility with legacy and new JSON backups alongside paired competitions', async () => {
    const uid = 'athlete-backup-test';
    const ds: AppDatasetSnapshot = {
      ...createEmptyDataset(),
      active_pair: {
        id: 'pair-b1',
        coach_id: 'coach-b1',
        athlete_id: uid,
        created_at: '2026-11-30T00:00:00Z',
        dissolved_at: null,
      },
      competitions: [
        {
          id: 'srv-comp-b1',
          pair_id: 'pair-b1',
          name: 'サーバー共有大会',
          event_date: '2027-05-01',
          end_date: '2027-05-02',
          note: '共有',
          is_deleted: false,
          revision: 1,
          expected_revision: null,
          created_by: 'coach-b1',
          created_at: '2026-11-30T00:00:00Z',
          updated_by: 'coach-b1',
          updated_at: '2026-11-30T00:00:00Z',
        },
      ],
    };
    await saveCachedDataset(uid, ds);
    await saveCompetitions(uid, [
      {
        id: 'local-b1',
        name: 'ローカル大会',
        event_date: '2027-06-01',
        end_date: '2027-06-02',
        note: '',
      },
    ]);
    await saveCompetitionMigrationMap(uid, {
      'pair-b1': { 'local-b1': { targetId: 'srv-comp-b1', confirmedAt: '2026-11-30T00:00:00Z' } },
    });

    const exported = await exportBackupBundle(uid, 'athlete');
    expect(exported.dataset.competitions).toHaveLength(1);
    expect(exported.competitions).toHaveLength(1);

    // Import legacy pre-multi-day backup (no end_date, no dataset.competitions)
    const legacyBundle: SwimlogBackupBundle = {
      app: 'swimlog-duo',
      version: 1,
      exported_at: '2026-11-28T00:00:00Z',
      owner_user_id: uid,
      owner_role: 'athlete',
      dataset: createEmptyDataset(),
      outbox: [],
      competitions: [
        {
          id: 'legacy-1',
          name: '旧バックアップ大会',
          event_date: '2027-09-10',
          note: '旧形式',
        },
      ],
      template_meta: [],
    };
    // Simulate older exported JSON before competitions array existed on dataset
    delete (legacyBundle.dataset as unknown as Record<string, unknown>).competitions;
    delete (legacyBundle.dataset as unknown as Record<string, unknown>).active_pair;

    const preview = await previewBackupImport(legacyBundle, uid, 'athlete');
    expect(preview.preview.backupCounts.competitions).toBe(1);
    await importBackupBundle(preview.bundle, uid, 'athlete');

    const restoredLocalComps = await loadCompetitions(uid);
    expect(restoredLocalComps).toHaveLength(2);
    expect(restoredLocalComps.map((c) => c.name)).toEqual(['旧バックアップ大会', 'ローカル大会']);
    const cachedAfter = await loadCachedDataset(uid);
    expect(cachedAfter.competitions).toHaveLength(1);
    expect(cachedAfter.competitions[0].id).toBe('srv-comp-b1');
    const migMap = await loadCompetitionMigrationMap(uid);
    expect(migMap['pair-b1']).toBeDefined();

    // Also verify importing a legacy backup into a clean account succeeds with empty competitions/active_pair defaults
    const cleanUid = 'user-backup-clean';
    const cleanLegacyBundle: SwimlogBackupBundle = {
      ...legacyBundle,
      owner_user_id: cleanUid,
    };
    const cleanPreview = await previewBackupImport(cleanLegacyBundle, cleanUid, 'athlete');
    expect(cleanPreview.preview.backupCounts.competitions).toBe(1);
    await importBackupBundle(cleanPreview.bundle, cleanUid, 'athlete');
    const cleanComps = await loadCompetitions(cleanUid);
    expect(cleanComps).toHaveLength(1);
    expect(cleanComps[0].name).toBe('旧バックアップ大会');
    const cleanCache = await loadCachedDataset(cleanUid);
    expect(cleanCache.competitions).toEqual([]);
    expect(cleanCache.active_pair).toBeNull();
  });
});
