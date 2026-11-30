import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createEmptyDataset,
  enqueueOutboxBatch,
  exportBackupBundle,
  importBackupBundle,
  listAllOutboxCountsByOwner,
  listOutboxForOwner,
  loadActiveInvitation,
  loadCachedDataset,
  loadCompetitionMigrationMap,
  loadCompetitions,
  loadTemplateMeta,
  previewBackupImport,
  removeOutboxItemsBatch,
  retryErroredOutboxForOwner,
  saveActiveInvitation,
  saveCompetitionMigrationMap,
  saveCompetitions,
  saveTemplateMeta,
  updateOutboxItem,
  type BackupImportPreview,
} from '../lib/offlineDb';
import { reconcileLocalCompetitionsWithPair } from '../lib/competitionMigration';
import {
  applyOutboxOverlayToDataset,
  getOutboxDependentItems,
  getRecordSyncState,
} from '../lib/outboxOverlay';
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
} from '../lib/syncEngine';
import { executeDisplayNameUpdate } from '../lib/profileService';
import type {
  CoachAthletePairRow,
  MenuContentJson,
  MenuItemRow,
  SplitRecord,
} from '../types/database';
import type {
  ActiveInvitationInfo,
  AppDatasetSnapshot,
  CompetitionMigrationMap,
  CompetitionViewItem,
  LocalCompetitionGoal,
  LocalTemplateMeta,
  OutboxItem,
  SwimlogBackupBundle,
} from '../types/domain';
import { validateDisplayNameInput } from '../utils/displayName';
import { createUuid, validateMenuVersionInput } from '../utils/swimCalculations';
import { useAuth } from './useAuth';
import { getCurrentOnlineStatus, useOnlineStatus } from './useOnlineStatus';

interface SwimDataContextValue {
  dataset: AppDatasetSnapshot;
  outbox: OutboxItem[];
  allOutboxCounts: Record<string, number>;
  competitions: CompetitionViewItem[];
  activePair: CoachAthletePairRow | null;
  activeInvitation: ActiveInvitationInfo | null;
  isPairingBusy: boolean;
  templateMeta: LocalTemplateMeta[];
  isSyncing: boolean;
  isUpdatingProfile: boolean;
  lastSyncMessage: string | null;
  lastSyncKind: 'synced_items' | 'up_to_date' | 'pending' | 'error' | 'conflict' | 'skipped' | null;
  pendingCount: number;
  conflictItems: OutboxItem[];
  errorItems: OutboxItem[];
  syncNow: () => Promise<void>;
  updateMyDisplayName: (rawDisplayName: string) => Promise<string>;
  createInviteCode: () => Promise<ActiveInvitationInfo>;
  cancelInviteCode: () => Promise<void>;
  redeemInviteCode: (code: string) => Promise<CoachAthletePairRow>;
  dissolvePair: () => Promise<void>;
  // Coach menu actions
  createMenu: (params: {
    title: string;
    rows: MenuItemRow[];
    shareNow: boolean;
  }) => Promise<string>;
  reviseMenu: (params: {
    menuId: string;
    title: string;
    rows: MenuItemRow[];
    shareAfter: boolean;
  }) => Promise<void>;
  updateMenuStatus: (
    menuId: string,
    patch: { is_shared?: boolean; is_archived?: boolean }
  ) => Promise<void>;
  addCoachComment: (params: {
    entryId: string;
    setResultId: string | null;
    body: string;
  }) => Promise<void>;
  // Athlete creation actions
  createPracticeDay: (params: {
    practice_date: string;
    note: string;
  }) => Promise<string>;
  createPracticeEntry: (params: {
    day_id: string;
    menu_version_id: string;
    sort_order: number;
    total_time_ms: number | null;
    rating: number | null;
    impression: string;
  }) => Promise<string>;
  createSetResult: (params: {
    entry_id: string;
    row_id: string;
    time_ms: number | null;
    splits: SplitRecord[];
    rating: number | null;
    impression: string;
  }) => Promise<string>;
  savePracticeLogBatch: (params: {
    existingDayId: string | null;
    existingDayRevision?: number;
    existingDayNoteChanged?: boolean;
    practice_date: string;
    day_note: string;
    menu_version_id: string;
    sort_order: number;
    total_time_ms: number | null;
    rating: number | null;
    impression: string;
    set_results: Array<{
      row_id: string;
      time_ms: number | null;
      splits: SplitRecord[];
      rating: number | null;
      impression: string;
    }>;
  }) => Promise<string>;
  updatePracticeLogBatch: (params: {
    dayId: string;
    dayPatch?: {
      expectedRevision: number;
      practice_date?: string;
      note?: string;
    };
    entryId: string;
    entryPatch?: {
      expectedRevision: number;
      total_time_ms?: number | null;
      rating?: number | null;
      impression?: string;
    };
    setUpdates: Array<{
      id: string;
      expectedRevision: number;
      time_ms: number | null;
      splits: SplitRecord[];
      rating: number | null;
      impression: string;
    }>;
    setInserts: Array<{
      row_id: string;
      time_ms: number | null;
      splits: SplitRecord[];
      rating: number | null;
      impression: string;
    }>;
  }) => Promise<void>;
  // Shared update actions (with expected_revision)
  updatePracticeDay: (
    id: string,
    expectedRevision: number,
    patch: { practice_date?: string; note?: string; is_deleted?: boolean }
  ) => Promise<void>;
  updatePracticeEntry: (
    id: string,
    expectedRevision: number,
    patch: {
      sort_order?: number;
      total_time_ms?: number | null;
      rating?: number | null;
      impression?: string;
      is_deleted?: boolean;
    }
  ) => Promise<void>;
  updateSetResult: (
    id: string,
    expectedRevision: number,
    patch: {
      time_ms?: number | null;
      splits?: SplitRecord[];
      rating?: number | null;
      impression?: string;
      is_deleted?: boolean;
    }
  ) => Promise<void>;
  // Conflict & queue actions
  acceptServerOnConflict: (item: OutboxItem) => Promise<void>;
  submitMergedConflict: (
    item: OutboxItem,
    mergedPayload: Record<string, unknown>,
    serverRevision: number
  ) => Promise<void>;
  refreshConflictRecord: (item: OutboxItem) => Promise<OutboxItem>;
  retryErroredItem: (item: OutboxItem) => Promise<void>;
  retryAllErroredItems: () => Promise<void>;
  discardOutboxItem: (queueId: string) => Promise<void>;
  discardOutboxWithDependents: (queueId: string) => Promise<{ removedCount: number }>;
  // Shared / Local competitions
  addCompetition: (params: {
    name: string;
    event_date: string;
    end_date: string;
    note: string;
  }) => Promise<void>;
  updateCompetition: (
    id: string,
    patch: {
      name: string;
      event_date: string;
      end_date: string;
      note: string;
    }
  ) => Promise<void>;
  removeCompetition: (id: string) => Promise<void>;
  // Local-only metadata & backup
  saveCompetitionsList: (items: LocalCompetitionGoal[]) => Promise<void>;
  toggleTemplateFlag: (menuId: string, isTemplate: boolean, plannedDate?: string) => Promise<void>;
  exportJsonBackup: () => Promise<SwimlogBackupBundle>;
  previewJsonBackup: (
    rawBundle: unknown
  ) => Promise<{ bundle: SwimlogBackupBundle; preview: BackupImportPreview }>;
  importJsonBackup: (
    bundle: SwimlogBackupBundle
  ) => Promise<{ importedOutboxCount: number; skippedDuplicateCount: number }>;
}

const SwimDataContext = createContext<SwimDataContextValue | null>(null);

export function shouldResumeSyncAfterBackupImport(params: {
  importSucceeded: boolean;
  hadPendingResync: boolean;
  isVisible: boolean;
  isOnline: boolean;
  isStillImporting: boolean;
  targetSlot: 'coach' | 'athlete';
  targetUserId: string;
  activeSlot: 'coach' | 'athlete' | null;
  activeUserId: string | null;
}): boolean {
  if (params.isStillImporting) return false;
  if (!params.isVisible || !params.isOnline) return false;
  if (
    params.activeSlot !== params.targetSlot ||
    params.activeUserId !== params.targetUserId
  ) {
    return false;
  }
  if (params.importSucceeded) {
    return true;
  }
  return params.hadPendingResync;
}

export async function executeBackupImportWithResync<
  TSession extends { slot: 'coach' | 'athlete'; userId: string; role: 'coach' | 'athlete' },
  TResult,
>(params: {
  targetSession: TSession | null;
  getActiveSession: () => TSession | null;
  syncingKeys: Set<string>;
  profileUpdatingKeys: Set<string>;
  importingBackupKeys: Set<string>;
  pendingResyncKeys: Set<string>;
  isVisible: () => boolean;
  isOnline: () => boolean;
  runImport: (userId: string, role: 'coach' | 'athlete') => Promise<TResult>;
  onImportApplied: () => Promise<void>;
  onResumeSync: () => Promise<void> | void;
}): Promise<TResult> {
  const { targetSession } = params;
  if (!targetSession) throw new Error('ログインが必要です。');
  const lockKey = `${targetSession.slot}:${targetSession.userId}`;
  if (
    params.syncingKeys.has(lockKey) ||
    params.profileUpdatingKeys.has(lockKey) ||
    params.importingBackupKeys.has(lockKey)
  ) {
    throw new Error('同期または表示名更新中のため、完了後に再度復元を実行してください。');
  }

  params.importingBackupKeys.add(lockKey);
  let importSucceeded = false;
  try {
    const res = await params.runImport(targetSession.userId, targetSession.role);
    const stillSameSession =
      params.getActiveSession()?.slot === targetSession.slot &&
      params.getActiveSession()?.userId === targetSession.userId;
    if (stillSameSession) {
      await params.onImportApplied();
    }
    importSucceeded = true;
    return res;
  } finally {
    params.importingBackupKeys.delete(lockKey);
    const hadPendingResync = params.pendingResyncKeys.has(lockKey);
    params.pendingResyncKeys.delete(lockKey);
    const activeNow = params.getActiveSession();
    if (
      shouldResumeSyncAfterBackupImport({
        importSucceeded,
        hadPendingResync,
        isVisible: params.isVisible(),
        isOnline: params.isOnline(),
        isStillImporting: params.importingBackupKeys.has(lockKey),
        targetSlot: targetSession.slot,
        targetUserId: targetSession.userId,
        activeSlot: activeNow?.slot ?? null,
        activeUserId: activeNow?.userId ?? null,
      })
    ) {
      void params.onResumeSync();
    }
  }
}

export const SwimDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { session, refreshSession, updateSessionDisplayName } = useAuth();
  const isOnline = useOnlineStatus();

  const [dataset, setDataset] = useState<AppDatasetSnapshot>(() => createEmptyDataset());
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [allOutboxCounts, setAllOutboxCounts] = useState<Record<string, number>>({});
  const [localCompetitions, setLocalCompetitions] = useState<LocalCompetitionGoal[]>([]);
  const [compMigrationMap, setCompMigrationMap] = useState<CompetitionMigrationMap>({});
  const [activeInvitation, setActiveInvitation] = useState<ActiveInvitationInfo | null>(null);
  const [isPairingBusy, setIsPairingBusy] = useState(false);
  const [loadedLocalOwnerId, setLoadedLocalOwnerId] = useState<string | null>(null);
  const [templateMeta, setTemplateMeta] = useState<LocalTemplateMeta[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);
  const [lastSyncMessage, setLastSyncMessage] = useState<string | null>(null);
  const [lastSyncKind, setLastSyncKind] = useState<
    'synced_items' | 'up_to_date' | 'pending' | 'error' | 'conflict' | 'skipped' | null
  >(null);
  const syncingKeysRef = useRef<Set<string>>(new Set());
  const pendingResyncKeysRef = useRef<Set<string>>(new Set());
  const profileUpdatingKeysRef = useRef<Set<string>>(new Set());
  const importingBackupKeysRef = useRef<Set<string>>(new Set());
  const migratingCompsRef = useRef<boolean>(false);
  const lastSyncCompletedAtRef = useRef(0);
  const lastLoadedSessionKeyRef = useRef<string | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const outboxRef = useRef(outbox);
  outboxRef.current = outbox;
  const prevOnlineForSyncRef = useRef<boolean>(getCurrentOnlineStatus());

  const refreshActiveOperationFlags = useCallback(() => {
    const active = sessionRef.current;
    if (!active) {
      setIsSyncing(false);
      setIsUpdatingProfile(false);
      return;
    }
    const key = `${active.slot}:${active.userId}`;
    setIsSyncing(syncingKeysRef.current.has(key));
    setIsUpdatingProfile(profileUpdatingKeysRef.current.has(key));
  }, []);

  const reloadLocalForSession = useCallback(async () => {
    const activeSession = sessionRef.current;
    if (!activeSession) {
      lastLoadedSessionKeyRef.current = null;
      setLoadedLocalOwnerId(null);
      setDataset(createEmptyDataset());
      setOutbox([]);
      setLocalCompetitions([]);
      setCompMigrationMap({});
      setActiveInvitation(null);
      setTemplateMeta([]);
      setAllOutboxCounts(await listAllOutboxCountsByOwner());
      return;
    }
    const [cached, ownerOutbox, counts, comps, tpls, savedInv, savedMigMap] = await Promise.all([
      loadCachedDataset(activeSession.userId),
      listOutboxForOwner(activeSession.userId),
      listAllOutboxCountsByOwner(),
      loadCompetitions(activeSession.userId),
      loadTemplateMeta(activeSession.userId),
      loadActiveInvitation(activeSession.userId),
      loadCompetitionMigrationMap(activeSession.userId),
    ]);
    if (
      sessionRef.current?.userId !== activeSession.userId ||
      sessionRef.current?.slot !== activeSession.slot
    ) {
      return;
    }
    setDataset(applyOutboxOverlayToDataset(cached, ownerOutbox));
    setOutbox(ownerOutbox);
    setAllOutboxCounts(counts);
    setLocalCompetitions(comps);
    setCompMigrationMap(savedMigMap);
    const validLocalInv =
      savedInv && new Date(savedInv.expires_at).getTime() > Date.now() ? savedInv : null;
    setActiveInvitation(validLocalInv);
    setTemplateMeta(tpls);
    setLoadedLocalOwnerId(activeSession.userId);
  }, []);

  const syncNow = useCallback(async () => {
    const targetSession = sessionRef.current;
    if (!targetSession) return;
    const lockKey = `${targetSession.slot}:${targetSession.userId}`;
    const onlineNow = getCurrentOnlineStatus();
    if (!onlineNow) {
      setLastSyncMessage('オフラインのため、この端末に一時保存しています。');
      setLastSyncKind('pending');
      return;
    }
    if (
      syncingKeysRef.current.has(lockKey) ||
      profileUpdatingKeysRef.current.has(lockKey) ||
      importingBackupKeysRef.current.has(lockKey)
    ) {
      pendingResyncKeysRef.current.add(lockKey);
      return;
    }

    syncingKeysRef.current.add(lockKey);
    refreshActiveOperationFlags();
    try {
      const result = await runSyncForAccount({
        client: targetSession.client,
        slot: targetSession.slot,
        userId: targetSession.userId,
        role: targetSession.role,
        isOnline: onlineNow,
      });
      const stillSameSession =
        sessionRef.current?.userId === targetSession.userId &&
        sessionRef.current?.slot === targetSession.slot;
      if (!stillSameSession) {
        return;
      }

      setDataset(result.dataset);
      const [ownerOutbox, counts] = await Promise.all([
        listOutboxForOwner(targetSession.userId),
        listAllOutboxCountsByOwner(),
      ]);
      if (
        sessionRef.current?.userId !== targetSession.userId ||
        sessionRef.current?.slot !== targetSession.slot
      ) {
        return;
      }
      setOutbox(ownerOutbox);
      setAllOutboxCounts(counts);
      lastSyncCompletedAtRef.current = Date.now();

      if (targetSession.role === 'coach') {
        if (result.dataset.active_pair) {
          await saveActiveInvitation(targetSession.userId, null);
          setActiveInvitation(null);
        } else {
          try {
            const [srvInv, localInv] = await Promise.all([
              fetchActiveInvitationFromServer(targetSession.client, targetSession.userId),
              loadActiveInvitation(targetSession.userId),
            ]);
            if (
              sessionRef.current?.userId === targetSession.userId &&
              sessionRef.current?.slot === targetSession.slot
            ) {
              if (srvInv && new Date(srvInv.expires_at).getTime() > Date.now()) {
                const mergedInv: ActiveInvitationInfo = {
                  id: srvInv.id,
                  expires_at: srvInv.expires_at,
                  code: localInv?.id === srvInv.id ? localInv.code : null,
                };
                await saveActiveInvitation(targetSession.userId, mergedInv);
                setActiveInvitation(mergedInv);
              } else {
                await saveActiveInvitation(targetSession.userId, null);
                setActiveInvitation(null);
              }
            }
          } catch {
            // Keep existing local invitation state on transient fetch issue
          }
        }
      } else {
        setActiveInvitation(null);
      }

      const remainingConflicts = ownerOutbox.filter((i) => i.status === 'conflict').length;
      const remainingErrors = ownerOutbox.filter((i) => i.status === 'error').length;
      const remainingPending = ownerOutbox.filter(
        (i) => i.status === 'pending' || i.status === 'syncing'
      ).length;

      if (result.skippedReason) {
        setLastSyncMessage(result.skippedReason);
        setLastSyncKind('skipped');
      } else if (remainingConflicts > 0) {
        setLastSyncMessage(
          `同じ記録への変更が ${remainingConflicts} 件重なりました。内容を確認してください。`
        );
        setLastSyncKind('conflict');
      } else if (remainingErrors > 0) {
        setLastSyncMessage(
          `送信に失敗した記録が ${remainingErrors} 件あります（「再試行」をお試しください）。`
        );
        setLastSyncKind('error');
      } else if (remainingPending > 0) {
        setLastSyncMessage(
          `まだ送信待ちの記録が ${remainingPending} 件残っています（端末には保存済みです）。`
        );
        setLastSyncKind('pending');
      } else if (result.syncedCount > 0) {
        setLastSyncMessage(`${result.syncedCount} 件をクラウドに保存しました。`);
        setLastSyncKind('synced_items');
      } else {
        setLastSyncMessage('すべて最新の状態です。');
        setLastSyncKind('up_to_date');
      }
    } catch (err) {
      if (
        sessionRef.current?.userId === targetSession.userId &&
        sessionRef.current?.slot === targetSession.slot
      ) {
        setLastSyncMessage(err instanceof Error ? err.message : '同期中にエラーが発生しました。');
        setLastSyncKind('error');
      }
    } finally {
      syncingKeysRef.current.delete(lockKey);
      refreshActiveOperationFlags();
      if (pendingResyncKeysRef.current.has(lockKey)) {
        pendingResyncKeysRef.current.delete(lockKey);
        const isVisible =
          typeof document === 'undefined' || document.visibilityState === 'visible';
        const activeNow = sessionRef.current;
        if (
          isVisible &&
          getCurrentOnlineStatus() &&
          activeNow &&
          activeNow.slot === targetSession.slot &&
          activeNow.userId === targetSession.userId
        ) {
          void syncNow();
        }
      }
    }
  }, [refreshActiveOperationFlags]);

  const updateMyDisplayName = useCallback(
    async (rawDisplayName: string): Promise<string> => {
      const check = validateDisplayNameInput(rawDisplayName);
      if (!check.valid) {
        throw new Error(check.error);
      }

      const targetSession = sessionRef.current;
      if (!targetSession) {
        throw new Error('ログインが必要です。');
      }
      if (!getCurrentOnlineStatus()) {
        throw new Error('オフラインのため表示名を更新できません。インターネット接続を確認してください。');
      }

      const lockKey = `${targetSession.slot}:${targetSession.userId}`;
      if (
        syncingKeysRef.current.has(lockKey) ||
        importingBackupKeysRef.current.has(lockKey)
      ) {
        throw new Error('同期またはバックアップ復元を実行中です。完了後にもう一度お試しください。');
      }
      if (profileUpdatingKeysRef.current.has(lockKey)) {
        throw new Error('表示名を更新中です。完了までお待ちください。');
      }

      profileUpdatingKeysRef.current.add(lockKey);
      refreshActiveOperationFlags();

      try {
        const res = await executeDisplayNameUpdate({
          slot: targetSession.slot,
          userId: targetSession.userId,
          role: targetSession.role,
          client: targetSession.client,
          rawDisplayName: check.normalized,
          isOnline: getCurrentOnlineStatus(),
          updateSessionDisplayName,
          refreshSessionOnCacheFailure: refreshSession,
        });

        const stillSameSession =
          sessionRef.current?.userId === targetSession.userId &&
          sessionRef.current?.slot === targetSession.slot;
        if (stillSameSession) {
          setDataset(res.overlayDataset);
          setOutbox(res.latestOutbox);
        }
        return res.savedName;
      } finally {
        profileUpdatingKeysRef.current.delete(lockKey);
        refreshActiveOperationFlags();
        if (pendingResyncKeysRef.current.has(lockKey)) {
          pendingResyncKeysRef.current.delete(lockKey);
          const isVisible =
            typeof document === 'undefined' || document.visibilityState === 'visible';
          const activeNow = sessionRef.current;
          if (
            isVisible &&
            getCurrentOnlineStatus() &&
            activeNow &&
            activeNow.slot === targetSession.slot &&
            activeNow.userId === targetSession.userId
          ) {
            void syncNow();
          }
        }
      }
    },
    [refreshActiveOperationFlags, refreshSession, syncNow, updateSessionDisplayName]
  );

  useEffect(() => {
    refreshActiveOperationFlags();
    if (!session) {
      void reloadLocalForSession();
      return;
    }
    const sessionKey = `${session.slot}:${session.userId}`;
    const isNewSessionContext = lastLoadedSessionKeyRef.current !== sessionKey;
    lastLoadedSessionKeyRef.current = sessionKey;

    if (!isNewSessionContext) {
      return;
    }

    prevOnlineForSyncRef.current = getCurrentOnlineStatus();
    void reloadLocalForSession().then(() => {
      const isVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible';
      if (getCurrentOnlineStatus() && isVisible) {
        void syncNow();
      }
    });
  }, [session, refreshActiveOperationFlags, reloadLocalForSession, syncNow]);

  useEffect(() => {
    if (!session) return;
    const lockKey = `${session.slot}:${session.userId}`;

    const triggerOnlineRecoverySync = () => {
      if (!getCurrentOnlineStatus()) {
        prevOnlineForSyncRef.current = false;
        return;
      }
      const wasOffline = !prevOnlineForSyncRef.current;
      prevOnlineForSyncRef.current = true;
      const isVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible';
      if (!isVisible) {
        return;
      }
      const hasUnsentPending = outboxRef.current.some(
        (item) => item.status === 'pending' || item.status === 'syncing'
      );
      if (wasOffline) {
        void syncNow();
      } else if (hasUnsentPending && !syncingKeysRef.current.has(lockKey)) {
        void syncNow();
      }
    };

    const triggerVisibilitySync = () => {
      if (!getCurrentOnlineStatus()) return;
      const hasUnsentPending = outboxRef.current.some(
        (item) => item.status === 'pending' || item.status === 'syncing'
      );
      if (!hasUnsentPending && Date.now() - lastSyncCompletedAtRef.current < 3000) {
        return;
      }
      void syncNow();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerVisibilitySync();
      }
    };
    const handleOnline = () => {
      triggerOnlineRecoverySync();
    };
    const handleOffline = () => {
      prevOnlineForSyncRef.current = false;
    };

    if (isOnline && !prevOnlineForSyncRef.current) {
      triggerOnlineRecoverySync();
    } else if (!isOnline) {
      prevOnlineForSyncRef.current = false;
    }

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [session?.slot, session?.userId, isOnline, syncNow]);

  const enqueueAndApply = useCallback(
    async (items: OutboxItem[]) => {
      if (!session) throw new Error('ログインが必要です。');
      for (const item of items) {
        if (item.owner_user_id !== session.userId || item.owner_role !== session.role) {
          throw new Error('アカウント検証に失敗しました。');
        }
      }
      await enqueueOutboxBatch(items.map((item) => ({ item, mode: 'coalesce' as const })));
      await reloadLocalForSession();

      const isVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible';
      if (getCurrentOnlineStatus() && isVisible) {
        void syncNow();
      }
    },
    [session, reloadLocalForSession, syncNow]
  );

  const createMenu = useCallback(
    async ({ title, rows, shareNow }: { title: string; rows: MenuItemRow[]; shareNow: boolean }) => {
      if (!session || session.role !== 'coach') {
        throw new Error('メニュー作成はコーチアカウントのみ実行できます。');
      }
      const strictContent: MenuContentJson = { rows };
      const check = validateMenuVersionInput(title, strictContent.rows);
      if (!check.valid) throw new Error(check.errors.join(' '));

      const menuId = createUuid();
      const versionId = createUuid();
      const now = new Date().toISOString();

      const items: OutboxItem[] = [
        {
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'coach',
          table_name: 'menus',
          client_temp_id: menuId,
          operation: 'insert',
          expected_revision: null,
          payload: { is_shared: false, is_archived: false },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        },
        {
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'coach',
          table_name: 'menu_versions',
          client_temp_id: versionId,
          operation: 'insert',
          expected_revision: null,
          payload: {
            menu_id: menuId,
            version_no: 1,
            title: title.trim(),
            content: strictContent,
          },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: new Date(Date.now() + 1).toISOString(),
          updated_at: now,
        },
      ];

      if (shareNow) {
        items.push({
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'coach',
          table_name: 'menus',
          client_temp_id: menuId,
          operation: 'update',
          expected_revision: null,
          payload: { is_shared: true },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: new Date(Date.now() + 2).toISOString(),
          updated_at: now,
        });
      }

      // Note: Do NOT coalesce insert+update for `menus` because menu_versions insert must run BEFORE is_shared=true!
      // Write menu, menu_versions, and optional initial share inside one atomic IndexedDB transaction:
      await enqueueOutboxBatch([
        { item: items[0], mode: 'coalesce' },
        { item: items[1], mode: 'coalesce' },
        ...(items[2] ? [{ item: items[2], mode: 'raw' as const }] : []),
      ]);

      await reloadLocalForSession();
      if (getCurrentOnlineStatus()) {
        void syncNow();
      }
      return menuId;
    },
    [session, reloadLocalForSession, syncNow]
  );

  const reviseMenu = useCallback(
    async ({
      menuId,
      title,
      rows,
      shareAfter,
    }: {
      menuId: string;
      title: string;
      rows: MenuItemRow[];
      shareAfter: boolean;
    }) => {
      if (!session || session.role !== 'coach') {
        throw new Error('メニュー編集はコーチアカウントのみ実行できます。');
      }
      const strictContent: MenuContentJson = { rows };
      const check = validateMenuVersionInput(title, strictContent.rows);
      if (!check.valid) throw new Error(check.errors.join(' '));

      const existingVersions = dataset.menu_versions.filter((v) => v.menu_id === menuId);
      const maxVer = existingVersions.reduce((acc, v) => Math.max(acc, v.version_no), 0);
      const now = new Date().toISOString();

      await enqueueAndApply([
        {
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'coach',
          table_name: 'menu_versions',
          client_temp_id: createUuid(),
          operation: 'revise_menu_version',
          expected_revision: null,
          payload: {
            menu_id: menuId,
            version_no: maxVer + 1,
            title: title.trim(),
            content: strictContent,
            share_after: shareAfter,
          },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        },
      ]);
    },
    [session, dataset.menu_versions, enqueueAndApply]
  );

  const updateMenuStatus = useCallback(
    async (menuId: string, patch: { is_shared?: boolean; is_archived?: boolean }) => {
      if (!session || session.role !== 'coach') {
        throw new Error('メニュー状態変更はコーチアカウントのみ実行できます。');
      }
      const now = new Date().toISOString();
      await enqueueAndApply([
        {
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'coach',
          table_name: 'menus',
          client_temp_id: menuId,
          operation: 'update',
          expected_revision: null,
          payload: patch,
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        },
      ]);
    },
    [session, enqueueAndApply]
  );

  const addCoachComment = useCallback(
    async ({
      entryId,
      setResultId,
      body,
    }: {
      entryId: string;
      setResultId: string | null;
      body: string;
    }) => {
      if (!session || session.role !== 'coach') {
        throw new Error('コーチコメントの投稿はコーチアカウントのみ実行できます。');
      }
      if (!body.trim()) throw new Error('コメント本文を入力してください。');
      const now = new Date().toISOString();
      await enqueueAndApply([
        {
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'coach',
          table_name: 'coach_comments',
          client_temp_id: createUuid(),
          operation: 'insert',
          expected_revision: null,
          payload: {
            entry_id: entryId,
            set_result_id: setResultId,
            body: body.trim(),
          },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        },
      ]);
    },
    [session, enqueueAndApply]
  );

  const createPracticeDay = useCallback(
    async ({ practice_date, note }: { practice_date: string; note: string }) => {
      if (!session || session.role !== 'athlete') {
        throw new Error('練習日の新規作成は選手アカウントのみ操作できます。');
      }
      const id = createUuid();
      const now = new Date().toISOString();
      await enqueueAndApply([
        {
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'athlete',
          table_name: 'practice_days',
          client_temp_id: id,
          operation: 'insert',
          expected_revision: null,
          payload: { practice_date, note },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        },
      ]);
      return id;
    },
    [session, enqueueAndApply]
  );

  const createPracticeEntry = useCallback(
    async (params: {
      day_id: string;
      menu_version_id: string;
      sort_order: number;
      total_time_ms: number | null;
      rating: number | null;
      impression: string;
    }) => {
      if (!session || session.role !== 'athlete') {
        throw new Error('実施メニュー記録の新規作成は選手アカウントのみ操作できます。');
      }
      const id = createUuid();
      const now = new Date().toISOString();
      await enqueueAndApply([
        {
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'athlete',
          table_name: 'practice_entries',
          client_temp_id: id,
          operation: 'insert',
          expected_revision: null,
          payload: params,
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        },
      ]);
      return id;
    },
    [session, enqueueAndApply]
  );

  const createSetResult = useCallback(
    async (params: {
      entry_id: string;
      row_id: string;
      time_ms: number | null;
      splits: SplitRecord[];
      rating: number | null;
      impression: string;
    }) => {
      if (!session || session.role !== 'athlete') {
        throw new Error('セット結果の新規作成は選手アカウントのみ操作できます。');
      }
      const id = createUuid();
      const now = new Date().toISOString();
      await enqueueAndApply([
        {
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'athlete',
          table_name: 'set_results',
          client_temp_id: id,
          operation: 'insert',
          expected_revision: null,
          payload: params,
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        },
      ]);
      return id;
    },
    [session, enqueueAndApply]
  );

  const savePracticeLogBatch = useCallback(
    async (params: {
      existingDayId: string | null;
      existingDayRevision?: number;
      existingDayNoteChanged?: boolean;
      practice_date: string;
      day_note: string;
      menu_version_id: string;
      sort_order: number;
      total_time_ms: number | null;
      rating: number | null;
      impression: string;
      set_results: Array<{
        row_id: string;
        time_ms: number | null;
        splits: SplitRecord[];
        rating: number | null;
        impression: string;
      }>;
    }) => {
      if (!session || session.role !== 'athlete') {
        throw new Error('練習記録の新規作成は選手アカウントのみ操作できます。');
      }
      const now = new Date().toISOString();
      const batch: OutboxItem[] = [];

      const dayId = params.existingDayId ?? createUuid();
      if (!params.existingDayId) {
        batch.push({
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'athlete',
          table_name: 'practice_days',
          client_temp_id: dayId,
          operation: 'insert',
          expected_revision: null,
          payload: {
            practice_date: params.practice_date,
            note: params.day_note,
          },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        });
      } else if (params.existingDayNoteChanged && params.existingDayRevision != null) {
        batch.push({
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'athlete',
          table_name: 'practice_days',
          client_temp_id: dayId,
          operation: 'update',
          expected_revision: params.existingDayRevision,
          payload: {
            note: params.day_note,
          },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        });
      }

      const entryId = createUuid();
      batch.push({
        queue_id: createUuid(),
        owner_user_id: session.userId,
        owner_role: 'athlete',
        table_name: 'practice_entries',
        client_temp_id: entryId,
        operation: 'insert',
        expected_revision: null,
        payload: {
          day_id: dayId,
          menu_version_id: params.menu_version_id,
          sort_order: params.sort_order,
          total_time_ms: params.total_time_ms,
          rating: params.rating,
          impression: params.impression,
        },
        status: 'pending',
        retry_count: 0,
        last_error: null,
        created_at: now,
        updated_at: now,
      });

      for (const sr of params.set_results) {
        batch.push({
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'athlete',
          table_name: 'set_results',
          client_temp_id: createUuid(),
          operation: 'insert',
          expected_revision: null,
          payload: {
            entry_id: entryId,
            row_id: sr.row_id,
            time_ms: sr.time_ms,
            splits: sr.splits,
            rating: sr.rating,
            impression: sr.impression,
          },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        });
      }

      await enqueueAndApply(batch);
      return dayId;
    },
    [session, enqueueAndApply]
  );

  const updatePracticeLogBatch = useCallback(
    async (params: {
      dayId: string;
      dayPatch?: {
        expectedRevision: number;
        practice_date?: string;
        note?: string;
      };
      entryId: string;
      entryPatch?: {
        expectedRevision: number;
        total_time_ms?: number | null;
        rating?: number | null;
        impression?: string;
      };
      setUpdates: Array<{
        id: string;
        expectedRevision: number;
        time_ms: number | null;
        splits: SplitRecord[];
        rating: number | null;
        impression: string;
      }>;
      setInserts: Array<{
        row_id: string;
        time_ms: number | null;
        splits: SplitRecord[];
        rating: number | null;
        impression: string;
      }>;
    }) => {
      if (!session || session.role !== 'athlete') {
        throw new Error('練習記録の編集は選手アカウントのみ操作できます。');
      }
      const now = new Date().toISOString();
      const batch: OutboxItem[] = [];

      if (params.dayPatch) {
        const payload: Record<string, unknown> = {};
        if (params.dayPatch.practice_date !== undefined) {
          payload.practice_date = params.dayPatch.practice_date;
        }
        if (params.dayPatch.note !== undefined) {
          payload.note = params.dayPatch.note;
        }
        batch.push({
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: session.role,
          table_name: 'practice_days',
          client_temp_id: params.dayId,
          operation: 'update',
          expected_revision: params.dayPatch.expectedRevision,
          payload,
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        });
      }

      if (params.entryPatch) {
        const payload: Record<string, unknown> = {};
        if (params.entryPatch.total_time_ms !== undefined) {
          payload.total_time_ms = params.entryPatch.total_time_ms;
        }
        if (params.entryPatch.rating !== undefined) {
          payload.rating = params.entryPatch.rating;
        }
        if (params.entryPatch.impression !== undefined) {
          payload.impression = params.entryPatch.impression;
        }
        batch.push({
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: session.role,
          table_name: 'practice_entries',
          client_temp_id: params.entryId,
          operation: 'update',
          expected_revision: params.entryPatch.expectedRevision,
          payload,
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        });
      }

      for (const upd of params.setUpdates) {
        batch.push({
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: session.role,
          table_name: 'set_results',
          client_temp_id: upd.id,
          operation: 'update',
          expected_revision: upd.expectedRevision,
          payload: {
            time_ms: upd.time_ms,
            splits: upd.splits,
            rating: upd.rating,
            impression: upd.impression,
          },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        });
      }

      for (const ins of params.setInserts) {
        batch.push({
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: 'athlete',
          table_name: 'set_results',
          client_temp_id: createUuid(),
          operation: 'insert',
          expected_revision: null,
          payload: {
            entry_id: params.entryId,
            row_id: ins.row_id,
            time_ms: ins.time_ms,
            splits: ins.splits,
            rating: ins.rating,
            impression: ins.impression,
          },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        });
      }

      if (batch.length > 0) {
        await enqueueAndApply(batch);
      }
    },
    [session, enqueueAndApply]
  );

  const updatePracticeDay = useCallback(
    async (
      id: string,
      expectedRevision: number,
      patch: { practice_date?: string; note?: string; is_deleted?: boolean }
    ) => {
      if (!session) throw new Error('ログインが必要です。');
      const now = new Date().toISOString();
      await enqueueAndApply([
        {
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: session.role,
          table_name: 'practice_days',
          client_temp_id: id,
          operation: 'update',
          expected_revision: expectedRevision,
          payload: patch,
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        },
      ]);
    },
    [session, enqueueAndApply]
  );

  const updatePracticeEntry = useCallback(
    async (
      id: string,
      expectedRevision: number,
      patch: {
        sort_order?: number;
        total_time_ms?: number | null;
        rating?: number | null;
        impression?: string;
        is_deleted?: boolean;
      }
    ) => {
      if (!session) throw new Error('ログインが必要です。');
      const now = new Date().toISOString();
      await enqueueAndApply([
        {
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: session.role,
          table_name: 'practice_entries',
          client_temp_id: id,
          operation: 'update',
          expected_revision: expectedRevision,
          payload: patch,
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        },
      ]);
    },
    [session, enqueueAndApply]
  );

  const updateSetResult = useCallback(
    async (
      id: string,
      expectedRevision: number,
      patch: {
        time_ms?: number | null;
        splits?: SplitRecord[];
        rating?: number | null;
        impression?: string;
        is_deleted?: boolean;
      }
    ) => {
      if (!session) throw new Error('ログインが必要です。');
      const now = new Date().toISOString();
      await enqueueAndApply([
        {
          queue_id: createUuid(),
          owner_user_id: session.userId,
          owner_role: session.role,
          table_name: 'set_results',
          client_temp_id: id,
          operation: 'update',
          expected_revision: expectedRevision,
          payload: patch,
          status: 'pending',
          retry_count: 0,
          last_error: null,
          created_at: now,
          updated_at: now,
        },
      ]);
    },
    [session, enqueueAndApply]
  );

  const acceptServerOnConflict = useCallback(
    async (item: OutboxItem) => {
      await resolveConflictUseServer(item);
      await reloadLocalForSession();
      if (getCurrentOnlineStatus()) void syncNow();
    },
    [reloadLocalForSession, syncNow]
  );

  const submitMergedConflict = useCallback(
    async (
      item: OutboxItem,
      mergedPayload: Record<string, unknown>,
      serverRevision: number
    ) => {
      await resolveConflictWithMergedPayload(item, mergedPayload, serverRevision);
      await reloadLocalForSession();
      if (getCurrentOnlineStatus()) void syncNow();
    },
    [reloadLocalForSession, syncNow]
  );

  const refreshConflictRecord = useCallback(
    async (item: OutboxItem): Promise<OutboxItem> => {
      if (!session) throw new Error('ログインが必要です。');
      if (!isOnline) {
        throw new Error('オフラインのためサーバー最新データを取得できません。');
      }
      const updated = await refreshConflictServerRecord({
        client: session.client,
        slot: session.slot,
        userId: session.userId,
        role: session.role,
        item,
      });
      await reloadLocalForSession();
      return updated;
    },
    [session, isOnline, reloadLocalForSession]
  );

  const retryErroredItem = useCallback(
    async (item: OutboxItem) => {
      await updateOutboxItem({
        ...item,
        status: 'pending',
        last_error: null,
        sync_context_id: null,
        sync_started_at: null,
      });
      await reloadLocalForSession();
      if (getCurrentOnlineStatus()) void syncNow();
    },
    [reloadLocalForSession, syncNow]
  );

  const retryAllErroredItems = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    await retryErroredOutboxForOwner(active.userId);
    await reloadLocalForSession();
    if (getCurrentOnlineStatus()) void syncNow();
  }, [reloadLocalForSession, syncNow]);

  const discardOutboxWithDependents = useCallback(
    async (queueId: string) => {
      const dependents = getOutboxDependentItems(outboxRef.current, queueId);
      const idsToRemove = [queueId, ...dependents.map((d) => d.queue_id)];
      await removeOutboxItemsBatch(idsToRemove);
      await reloadLocalForSession();
      return { removedCount: idsToRemove.length };
    },
    [reloadLocalForSession]
  );

  const discardOutboxItem = useCallback(
    async (queueId: string) => {
      await discardOutboxWithDependents(queueId);
    },
    [discardOutboxWithDependents]
  );

  const saveCompetitionsList = useCallback(
    async (items: LocalCompetitionGoal[]) => {
      if (!session) return;
      await saveCompetitions(session.userId, items);
      setLocalCompetitions(items);
    },
    [session]
  );

  const createInviteCode = useCallback(async (): Promise<ActiveInvitationInfo> => {
    const targetSession = sessionRef.current;
    if (!targetSession) throw new Error('ログインが必要です。');
    if (targetSession.role !== 'coach') {
      throw new Error('招待コードの発行はコーチアカウントのみ操作できます。');
    }
    if (!getCurrentOnlineStatus()) {
      throw new Error('オフラインのため招待コードを発行できません。通信状況を確認してください。');
    }
    if (dataset.active_pair) {
      throw new Error('既にペアリング済みのため、新しい招待コードを発行できません。');
    }
    setIsPairingBusy(true);
    try {
      const created = await createPairInvitationOnServer(targetSession.client, 24);
      const info: ActiveInvitationInfo = {
        id: created.id,
        code: created.code,
        expires_at: created.expires_at,
      };
      await saveActiveInvitation(targetSession.userId, info);
      if (
        sessionRef.current?.userId === targetSession.userId &&
        sessionRef.current?.slot === targetSession.slot
      ) {
        setActiveInvitation(info);
      }
      return info;
    } finally {
      setIsPairingBusy(false);
    }
  }, [dataset.active_pair]);

  const cancelInviteCode = useCallback(async (): Promise<void> => {
    const targetSession = sessionRef.current;
    if (!targetSession) throw new Error('ログインが必要です。');
    if (targetSession.role !== 'coach') {
      throw new Error('招待コードの無効化はコーチアカウントのみ操作できます。');
    }
    if (!getCurrentOnlineStatus()) {
      throw new Error('オフラインのため招待コードを無効化できません。');
    }
    if (!activeInvitation) return;
    setIsPairingBusy(true);
    try {
      await cancelPairInvitationOnServer(targetSession.client, activeInvitation.id);
      await saveActiveInvitation(targetSession.userId, null);
      if (
        sessionRef.current?.userId === targetSession.userId &&
        sessionRef.current?.slot === targetSession.slot
      ) {
        setActiveInvitation(null);
      }
    } finally {
      setIsPairingBusy(false);
    }
  }, [activeInvitation]);

  const redeemInviteCode = useCallback(
    async (code: string): Promise<CoachAthletePairRow> => {
      const targetSession = sessionRef.current;
      if (!targetSession) throw new Error('ログインが必要です。');
      if (targetSession.role !== 'athlete') {
        throw new Error('招待コードの入力は選手アカウントのみ操作できます。');
      }
      if (!getCurrentOnlineStatus()) {
        throw new Error('オフラインのためペアリングを実行できません。通信状況を確認してください。');
      }
      setIsPairingBusy(true);
      try {
        const pair = await redeemPairInvitationOnServer(targetSession.client, code);
        await syncNow();
        return pair;
      } finally {
        setIsPairingBusy(false);
      }
    },
    [syncNow]
  );

  const dissolvePair = useCallback(async (): Promise<void> => {
    const targetSession = sessionRef.current;
    if (!targetSession) throw new Error('ログインが必要です。');
    if (!getCurrentOnlineStatus()) {
      throw new Error('オフラインのためペアを解除できません。通信状況を確認してください。');
    }
    const pair = dataset.active_pair;
    if (!pair) throw new Error('有効なペアが存在しません。');
    setIsPairingBusy(true);
    try {
      await dissolvePairOnServer(targetSession.client, pair.id);
      await syncNow();
    } finally {
      setIsPairingBusy(false);
    }
  }, [dataset.active_pair, syncNow]);

  const addCompetition = useCallback(
    async (params: { name: string; event_date: string; end_date: string; note: string }) => {
      if (!session) throw new Error('ログインが必要です。');
      const trimmedName = params.name.trim();
      const trimmedNote = params.note.trim();
      if (!trimmedName || !params.event_date || !params.end_date) {
        throw new Error('大会名・開始日・終了日は必須です。');
      }
      if (params.end_date < params.event_date) {
        throw new Error('大会終了日は開始日以降の日付を選択してください。');
      }

      const activePair = dataset.active_pair;
      if (activePair) {
        const now = new Date().toISOString();
        const compId = createUuid();
        await enqueueAndApply([
          {
            queue_id: createUuid(),
            owner_user_id: session.userId,
            owner_role: session.role,
            table_name: 'competitions',
            client_temp_id: compId,
            operation: 'insert',
            expected_revision: null,
            payload: {
              pair_id: activePair.id,
              name: trimmedName,
              event_date: params.event_date,
              end_date: params.end_date,
              note: trimmedNote,
              is_deleted: false,
            },
            status: 'pending',
            retry_count: 0,
            last_error: null,
            created_at: now,
            updated_at: now,
          },
        ]);
      } else {
        const next: LocalCompetitionGoal[] = [
          ...localCompetitions,
          {
            id: createUuid(),
            name: trimmedName,
            event_date: params.event_date,
            end_date: params.end_date,
            note: trimmedNote,
          },
        ];
        await saveCompetitions(session.userId, next);
        setLocalCompetitions(next);
      }
    },
    [session, dataset.active_pair, enqueueAndApply, localCompetitions]
  );

  const updateCompetition = useCallback(
    async (
      id: string,
      patch: { name: string; event_date: string; end_date: string; note: string }
    ) => {
      if (!session) throw new Error('ログインが必要です。');
      const trimmedName = patch.name.trim();
      const trimmedNote = patch.note.trim();
      if (!trimmedName || !patch.event_date || !patch.end_date) {
        throw new Error('大会名・開始日・終了日は必須です。');
      }
      if (patch.end_date < patch.event_date) {
        throw new Error('大会終了日は開始日以降の日付を選択してください。');
      }

      const activePair = dataset.active_pair;
      if (activePair) {
        const target = (dataset.competitions ?? []).find(
          (c) => c.id === id && c.pair_id === activePair.id && !c.is_deleted
        );
        if (!target) {
          throw new Error('編集対象の大会が見つかりません。');
        }
        const now = new Date().toISOString();
        await enqueueAndApply([
          {
            queue_id: createUuid(),
            owner_user_id: session.userId,
            owner_role: session.role,
            table_name: 'competitions',
            client_temp_id: id,
            operation: 'update',
            expected_revision: target.revision,
            payload: {
              name: trimmedName,
              event_date: patch.event_date,
              end_date: patch.end_date,
              note: trimmedNote,
            },
            status: 'pending',
            retry_count: 0,
            last_error: null,
            created_at: now,
            updated_at: now,
          },
        ]);
      } else {
        const next = localCompetitions.map((c) =>
          c.id === id
            ? {
                ...c,
                name: trimmedName,
                event_date: patch.event_date,
                end_date: patch.end_date,
                note: trimmedNote,
              }
            : c
        );
        await saveCompetitions(session.userId, next);
        setLocalCompetitions(next);
      }
    },
    [session, dataset.active_pair, dataset.competitions, enqueueAndApply, localCompetitions]
  );

  const removeCompetition = useCallback(
    async (id: string) => {
      if (!session) throw new Error('ログインが必要です。');
      const activePair = dataset.active_pair;
      if (activePair) {
        const target = (dataset.competitions ?? []).find(
          (c) => c.id === id && c.pair_id === activePair.id && !c.is_deleted
        );
        if (!target) return;
        const now = new Date().toISOString();
        await enqueueAndApply([
          {
            queue_id: createUuid(),
            owner_user_id: session.userId,
            owner_role: session.role,
            table_name: 'competitions',
            client_temp_id: id,
            operation: 'update',
            expected_revision: target.revision,
            payload: {
              is_deleted: true,
            },
            status: 'pending',
            retry_count: 0,
            last_error: null,
            created_at: now,
            updated_at: now,
          },
        ]);
      } else {
        const next = localCompetitions.filter((c) => c.id !== id);
        await saveCompetitions(session.userId, next);
        setLocalCompetitions(next);
      }
    },
    [session, dataset.active_pair, dataset.competitions, enqueueAndApply, localCompetitions]
  );

  // Lossless automatic migration of local_meta competitions when paired
  useEffect(() => {
    const activePair = dataset.active_pair;
    if (
      !session ||
      !activePair ||
      loadedLocalOwnerId !== session.userId ||
      localCompetitions.length === 0 ||
      migratingCompsRef.current
    ) {
      return;
    }

    const activePairId = activePair.id;
    const ownerUserId = session.userId;
    const ownerRole = session.role;
    const outboxTargetIds = new Set(
      outbox.filter((q) => q.table_name === 'competitions').map((q) => q.client_temp_id)
    );
    const serverSyncedCompetitions = (dataset.competitions ?? []).filter(
      (c) => !outboxTargetIds.has(c.id)
    );

    const plan = reconcileLocalCompetitionsWithPair({
      userId: ownerUserId,
      role: ownerRole,
      activePairId,
      localCompetitions,
      serverSyncedCompetitions,
      outbox,
      migrationMap: compMigrationMap,
    });

    if (!plan.migrationMapChanged && plan.outboxToEnqueue.length === 0) {
      return;
    }

    migratingCompsRef.current = true;
    void (async () => {
      try {
        if (plan.migrationMapChanged) {
          await saveCompetitionMigrationMap(ownerUserId, plan.nextMigrationMap);
          if (sessionRef.current?.userId === ownerUserId) {
            setCompMigrationMap(plan.nextMigrationMap);
          }
        }
        if (plan.outboxToEnqueue.length > 0) {
          await enqueueOutboxBatch(
            plan.outboxToEnqueue.map((item) => ({ item, mode: 'raw' as const }))
          );
          await reloadLocalForSession();
          const isVisible =
            typeof document === 'undefined' || document.visibilityState === 'visible';
          if (getCurrentOnlineStatus() && isVisible) {
            void syncNow();
          }
        }
      } finally {
        migratingCompsRef.current = false;
      }
    })();
  }, [
    session,
    loadedLocalOwnerId,
    dataset.active_pair,
    dataset.competitions,
    localCompetitions,
    outbox,
    compMigrationMap,
    reloadLocalForSession,
    syncNow,
  ]);

  const activePair = dataset.active_pair ?? null;

  const competitions = useMemo<CompetitionViewItem[]>(() => {
    if (activePair) {
      return (dataset.competitions ?? [])
        .filter((c) => !c.is_deleted && c.pair_id === activePair.id)
        .sort(
          (a, b) =>
            a.event_date.localeCompare(b.event_date) ||
            a.created_at.localeCompare(b.created_at)
        )
        .map((c) => {
          const syncInfo = getRecordSyncState(outbox, [c.id]);
          return {
            id: c.id,
            name: c.name,
            event_date: c.event_date,
            end_date: c.end_date ?? undefined,
            note: c.note,
            pair_id: c.pair_id,
            revision: c.revision,
            created_by: c.created_by,
            updated_by: c.updated_by,
            syncState: syncInfo.state,
            syncError: syncInfo.errorMessage,
          };
        });
    }
    return [...localCompetitions]
      .sort((a, b) => a.event_date.localeCompare(b.event_date))
      .map((c) => ({
        ...c,
        syncState: 'synced' as const,
        syncError: null,
      }));
  }, [activePair, dataset.competitions, outbox, localCompetitions]);

  const toggleTemplateFlag = useCallback(
    async (menuId: string, isTemplate: boolean, plannedDate?: string) => {
      if (!session) return;
      const next = templateMeta.filter((t) => t.menu_id !== menuId);
      if (isTemplate || plannedDate) {
        next.push({ menu_id: menuId, is_template: isTemplate, planned_date: plannedDate });
      }
      await saveTemplateMeta(session.userId, next);
      setTemplateMeta(next);
    },
    [session, templateMeta]
  );

  const exportJsonBackup = useCallback(async () => {
    if (!session) throw new Error('ログインが必要です。');
    return exportBackupBundle(session.userId, session.role);
  }, [session]);

  const previewJsonBackup = useCallback(async (rawBundle: unknown) => {
    const targetSession = sessionRef.current;
    if (!targetSession) throw new Error('ログインが必要です。');
    return previewBackupImport(rawBundle, targetSession.userId, targetSession.role);
  }, []);

  const importJsonBackup = useCallback(
    async (bundle: SwimlogBackupBundle) => {
      return executeBackupImportWithResync({
        targetSession: sessionRef.current,
        getActiveSession: () => sessionRef.current,
        syncingKeys: syncingKeysRef.current,
        profileUpdatingKeys: profileUpdatingKeysRef.current,
        importingBackupKeys: importingBackupKeysRef.current,
        pendingResyncKeys: pendingResyncKeysRef.current,
        isVisible: () =>
          typeof document === 'undefined' || document.visibilityState === 'visible',
        isOnline: () => getCurrentOnlineStatus(),
        runImport: (userId, role) => importBackupBundle(bundle, userId, role),
        onImportApplied: reloadLocalForSession,
        onResumeSync: syncNow,
      });
    },
    [reloadLocalForSession, syncNow]
  );

  const pendingCount = useMemo(
    () => outbox.filter((i) => i.status === 'pending' || i.status === 'syncing').length,
    [outbox]
  );
  const conflictItems = useMemo(
    () => outbox.filter((i) => i.status === 'conflict'),
    [outbox]
  );
  const errorItems = useMemo(
    () => outbox.filter((i) => i.status === 'error'),
    [outbox]
  );

  const contextValue = useMemo<SwimDataContextValue>(
    () => ({
      dataset,
      outbox,
      allOutboxCounts,
      competitions,
      activePair,
      activeInvitation,
      isPairingBusy,
      templateMeta,
      isSyncing,
      isUpdatingProfile,
      lastSyncMessage,
      lastSyncKind,
      pendingCount,
      conflictItems,
      errorItems,
      syncNow,
      updateMyDisplayName,
      createInviteCode,
      cancelInviteCode,
      redeemInviteCode,
      dissolvePair,
      createMenu,
      reviseMenu,
      updateMenuStatus,
      addCoachComment,
      createPracticeDay,
      createPracticeEntry,
      createSetResult,
      savePracticeLogBatch,
      updatePracticeLogBatch,
      updatePracticeDay,
      updatePracticeEntry,
      updateSetResult,
      acceptServerOnConflict,
      submitMergedConflict,
      refreshConflictRecord,
      retryErroredItem,
      retryAllErroredItems,
      discardOutboxItem,
      discardOutboxWithDependents,
      addCompetition,
      updateCompetition,
      removeCompetition,
      saveCompetitionsList,
      toggleTemplateFlag,
      exportJsonBackup,
      previewJsonBackup,
      importJsonBackup,
    }),
    [
      dataset,
      outbox,
      allOutboxCounts,
      competitions,
      activePair,
      activeInvitation,
      isPairingBusy,
      templateMeta,
      isSyncing,
      isUpdatingProfile,
      lastSyncMessage,
      lastSyncKind,
      pendingCount,
      conflictItems,
      errorItems,
      syncNow,
      updateMyDisplayName,
      createInviteCode,
      cancelInviteCode,
      redeemInviteCode,
      dissolvePair,
      createMenu,
      reviseMenu,
      updateMenuStatus,
      addCoachComment,
      createPracticeDay,
      createPracticeEntry,
      createSetResult,
      savePracticeLogBatch,
      updatePracticeLogBatch,
      updatePracticeDay,
      updatePracticeEntry,
      updateSetResult,
      acceptServerOnConflict,
      submitMergedConflict,
      refreshConflictRecord,
      retryErroredItem,
      retryAllErroredItems,
      discardOutboxItem,
      discardOutboxWithDependents,
      addCompetition,
      updateCompetition,
      removeCompetition,
      saveCompetitionsList,
      toggleTemplateFlag,
      exportJsonBackup,
      previewJsonBackup,
      importJsonBackup,
    ]
  );

  return (
    <SwimDataContext.Provider value={contextValue}>
      {children}
    </SwimDataContext.Provider>
  );
};

export function useSwimData(): SwimDataContextValue {
  const ctx = useContext(SwimDataContext);
  if (!ctx) {
    throw new Error('useSwimData must be used inside SwimDataProvider');
  }
  return ctx;
}
