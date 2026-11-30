import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Edit2,
  Link2,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { useSwimData } from '../../hooks/useSwimData';
import type { BackupImportPreview } from '../../lib/offlineDb';
import { getOutboxDependentItems } from '../../lib/outboxOverlay';
import type {
  AccountSlot,
  CompetitionViewItem,
  OutboxItem,
  SwimlogBackupBundle,
} from '../../types/domain';
import {
  formatIsoToJstDateTime,
  getCompetitionScheduleStatus,
  getTodayJst,
} from '../../utils/dateJst';
import {
  DISPLAY_NAME_MAX_LENGTH,
  normalizeDisplayName,
  validateDisplayNameInput,
} from '../../utils/displayName';
import { PWAInstallButton } from '../pwa/PWAInstallButton';
import { ConflictResolverModal } from '../sync/ConflictResolverModal';
import { SyncStatusBadge } from '../sync/SyncStatusBadge';

function formatOutboxTableLabel(tableName: OutboxItem['table_name']): string {
  switch (tableName) {
    case 'practice_days':
      return '練習日のメモ';
    case 'practice_entries':
      return 'メニュー全体の記録';
    case 'set_results':
      return 'セットごとの記録';
    case 'menus':
      return '練習メニュー';
    case 'menu_versions':
      return 'メニュー内容';
    case 'coach_comments':
      return 'コーチコメント';
    case 'competitions':
      return '大会予定';
    default:
      return '練習データ';
  }
}

function formatOutboxOpLabel(op: OutboxItem['operation']): string {
  switch (op) {
    case 'insert':
      return '新規登録';
    case 'update':
      return '更新';
    case 'revise_menu_version':
      return 'メニュー編集';
    default:
      return '変更';
  }
}

function formatOutboxStatusLabel(status: OutboxItem['status']): string {
  switch (status) {
    case 'pending':
      return '送信待ち（端末保存済み）';
    case 'syncing':
      return '送信中';
    case 'conflict':
      return '競合（要確認）';
    case 'error':
      return '送信エラー（端末保存済み）';
    default:
      return '保留中';
  }
}

function formatAccountCardName(displayName: string | null | undefined, slot: AccountSlot): string {
  const clean = normalizeDisplayName(displayName ?? '');
  if (!clean) return '表示名が未設定です';
  const roleLabel = slot === 'coach' ? 'コーチ' : '選手';
  if (clean.includes(`(${roleLabel})`) || clean.includes(`（${roleLabel}）`)) {
    return clean;
  }
  return `${clean}（${roleLabel}）`;
}

export const SettingsPage: React.FC = () => {
  const { activeSlot, session, slotMetas, switchSlot, signOutSlot, updatePassword } = useAuth();
  const isOnline = useOnlineStatus();
  const {
    dataset,
    outbox,
    allOutboxCounts,
    competitions,
    activePair,
    activeInvitation,
    isPairingBusy,
    isSyncing,
    isUpdatingProfile,
    lastSyncMessage,
    errorItems,
    syncNow,
    updateMyDisplayName,
    createInviteCode,
    cancelInviteCode,
    redeemInviteCode,
    dissolvePair,
    retryErroredItem,
    retryAllErroredItems,
    discardOutboxWithDependents,
    addCompetition,
    updateCompetition,
    removeCompetition,
    exportJsonBackup,
    previewJsonBackup,
    importJsonBackup,
  } = useSwimData();

  const [displayNameDraft, setDisplayNameDraft] = useState(session?.displayName ?? '');
  const [profileSaveMessage, setProfileSaveMessage] = useState<string | null>(null);
  const [profileSaveError, setProfileSaveError] = useState<string | null>(null);

  const [inviteInput, setInviteInput] = useState('');
  const [pairingMessage, setPairingMessage] = useState<string | null>(null);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [copiedInviteCode, setCopiedInviteCode] = useState(false);
  const [confirmDissolvePair, setConfirmDissolvePair] = useState(false);

  const [compName, setCompName] = useState('');
  const [compStartDate, setCompStartDate] = useState('');
  const [compEndDate, setCompEndDate] = useState('');
  const [compNote, setCompNote] = useState('');
  const [compError, setCompError] = useState<string | null>(null);
  const [editingCompId, setEditingCompId] = useState<string | null>(null);
  const [editCompName, setEditCompName] = useState('');
  const [editCompStartDate, setEditCompStartDate] = useState('');
  const [editCompEndDate, setEditCompEndDate] = useState('');
  const [editCompNote, setEditCompNote] = useState('');
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<{
    bundle: SwimlogBackupBundle;
    preview: BackupImportPreview;
  } | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);

  const [selectedConflict, setSelectedConflict] = useState<OutboxItem | null>(null);
  const [pendingDiscardItem, setPendingDiscardItem] = useState<{
    root: OutboxItem;
    dependents: OutboxItem[];
  } | null>(null);
  const [discardingQueue, setDiscardingQueue] = useState(false);

  useEffect(() => {
    setProfileSaveMessage(null);
    setProfileSaveError(null);
    setPairingMessage(null);
    setPairingError(null);
    setCopiedInviteCode(false);
    setConfirmDissolvePair(false);
    setInviteInput('');
    setCompError(null);
    setEditingCompId(null);
  }, [session?.slot, session?.userId]);

  useEffect(() => {
    setDisplayNameDraft(session?.displayName ?? '');
  }, [session?.slot, session?.userId, session?.displayName]);

  const handleSaveDisplayName = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSaveMessage(null);
    setProfileSaveError(null);

    const check = validateDisplayNameInput(displayNameDraft);
    if (!check.valid) {
      setProfileSaveError(check.error);
      return;
    }

    try {
      const savedName = await updateMyDisplayName(check.normalized);
      setDisplayNameDraft(savedName);
      setProfileSaveMessage(`表示名を「${savedName}」に更新しました。`);
    } catch (err) {
      setProfileSaveError(err instanceof Error ? err.message : '表示名の更新に失敗しました。');
    }
  };

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaveMessage, setPasswordSaveMessage] = useState<string | null>(null);
  const [passwordSaveError, setPasswordSaveError] = useState<string | null>(null);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordSaveMessage(null);
    setPasswordSaveError(null);

    if (newPassword !== confirmPassword) {
      setPasswordSaveError('新しいパスワードと確認用パスワードが一致しません。');
      return;
    }
    if (newPassword.length < 6) {
      setPasswordSaveError('新しいパスワードは6文字以上で入力してください。');
      return;
    }

    setIsUpdatingPassword(true);
    try {
      await updatePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSaveMessage('パスワードを正常に更新しました。');
    } catch (err) {
      setPasswordSaveError(err instanceof Error ? err.message : 'パスワードの更新に失敗しました。');
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleCreateInviteCode = async () => {
    setPairingMessage(null);
    setPairingError(null);
    setCopiedInviteCode(false);
    try {
      await createInviteCode();
      setPairingMessage('招待コードを発行しました（有効期限: 24時間）。選手へ共有してください。');
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : '招待コードの発行に失敗しました。');
    }
  };

  const handleCancelInviteCode = async () => {
    setPairingMessage(null);
    setPairingError(null);
    setCopiedInviteCode(false);
    try {
      await cancelInviteCode();
      setPairingMessage('招待コードを無効化しました。');
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : '招待コードの無効化に失敗しました。');
    }
  };

  const handleCopyInviteCode = async (code: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      }
      setCopiedInviteCode(true);
      window.setTimeout(() => setCopiedInviteCode(false), 2000);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  const handleRedeemInviteCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairingMessage(null);
    setPairingError(null);
    try {
      await redeemInviteCode(inviteInput);
      setInviteInput('');
      setPairingMessage('ペアリングが完了しました。大会予定の共有が有効になりました。');
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : 'ペアリングに失敗しました。');
    }
  };

  const handleDissolvePair = async () => {
    setPairingMessage(null);
    setPairingError(null);
    try {
      await dissolvePair();
      setConfirmDissolvePair(false);
      setPairingMessage('ペアを解除しました。');
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : 'ペアの解除に失敗しました。');
    }
  };

  const handleStartDateChange = (val: string) => {
    setCompStartDate(val);
    if (compEndDate && compEndDate < val) {
      setCompEndDate('');
    }
  };

  const handleAddCompetition = async (e: React.FormEvent) => {
    e.preventDefault();
    setCompError(null);
    if (!compName.trim() || !compStartDate || !compEndDate) return;
    if (compEndDate < compStartDate) return;
    try {
      await addCompetition({
        name: compName.trim(),
        event_date: compStartDate,
        end_date: compEndDate,
        note: compNote.trim(),
      });
      setCompName('');
      setCompStartDate('');
      setCompEndDate('');
      setCompNote('');
    } catch (err) {
      setCompError(err instanceof Error ? err.message : '大会予定の登録に失敗しました。');
    }
  };

  const startEditCompetition = (comp: CompetitionViewItem) => {
    setCompError(null);
    setEditingCompId(comp.id);
    setEditCompName(comp.name);
    setEditCompStartDate(comp.event_date);
    setEditCompEndDate(comp.end_date ?? comp.event_date);
    setEditCompNote(comp.note ?? '');
  };

  const handleEditStartDateChange = (val: string) => {
    setEditCompStartDate(val);
    if (editCompEndDate && editCompEndDate < val) {
      setEditCompEndDate(val);
    }
  };

  const handleSaveEditCompetition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCompId) return;
    setCompError(null);
    try {
      await updateCompetition(editingCompId, {
        name: editCompName.trim(),
        event_date: editCompStartDate,
        end_date: editCompEndDate,
        note: editCompNote.trim(),
      });
      setEditingCompId(null);
    } catch (err) {
      setCompError(err instanceof Error ? err.message : '大会予定の更新に失敗しました。');
    }
  };

  const handleRemoveCompetition = async (id: string) => {
    setCompError(null);
    try {
      await removeCompetition(id);
      if (editingCompId === id) {
        setEditingCompId(null);
      }
    } catch (err) {
      setCompError(err instanceof Error ? err.message : '大会予定の削除に失敗しました。');
    }
  };

  const partnerDisplayLabel = (() => {
    if (!activePair || !session) return '';
    const partnerId = session.role === 'coach' ? activePair.athlete_id : activePair.coach_id;
    const partnerProfile = dataset.profiles.find((p) => p.id === partnerId);
    const clean = normalizeDisplayName(partnerProfile?.display_name ?? '');
    if (clean) return clean;
    return session.role === 'coach' ? '選手' : 'コーチ';
  })();

  const handleExportBackup = async () => {
    setBackupMessage(null);
    setBackupError(null);
    try {
      const bundle = await exportJsonBackup();
      const blob = new Blob([JSON.stringify(bundle, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `swimlog-duo-backup-${bundle.owner_role}-${getTodayJst()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupMessage('バックアップファイルを保存しました。');
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : 'バックアップの保存に失敗しました。'
      );
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupMessage(null);
    setBackupError(null);
    try {
      const text = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error('バックアップファイル（JSON形式）の読み込みに失敗しました。');
      }
      const previewResult = await previewJsonBackup(parsed);
      setPendingRestore(previewResult);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'ファイルの確認に失敗しました。');
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmRestoreBackup = async () => {
    if (!pendingRestore || restoringBackup) return;
    setRestoringBackup(true);
    setBackupError(null);
    try {
      const res = await importJsonBackup(pendingRestore.bundle);
      setPendingRestore(null);
      setBackupMessage(
        `バックアップを復元しました（未送信データ ${res.importedOutboxCount}件）。`
      );
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : '復元に失敗しました。');
      setPendingRestore(null);
    } finally {
      setRestoringBackup(false);
    }
  };

  const openDiscardConfirm = (item: OutboxItem) => {
    const dependents = getOutboxDependentItems(outbox, item.queue_id);
    setPendingDiscardItem({ root: item, dependents });
  };

  const handleConfirmDiscard = async () => {
    if (!pendingDiscardItem || discardingQueue) return;
    setDiscardingQueue(true);
    try {
      await discardOutboxWithDependents(pendingDiscardItem.root.queue_id);
      setPendingDiscardItem(null);
    } finally {
      setDiscardingQueue(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-[#0b1f3a] dark:text-slate-50">
          設定
        </h1>
        <PWAInstallButton />
      </div>

      {/* Display Name Settings */}
      {session && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#0b1f3a] dark:text-slate-50">
                表示名の変更（{session.role === 'coach' ? 'コーチ' : '選手'}）
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                アプリ内に表示される自分の名前を変更できます。
              </p>
            </div>
            <span className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
              {[...normalizeDisplayName(displayNameDraft)].length} / {DISPLAY_NAME_MAX_LENGTH}文字
            </span>
          </div>

          <form onSubmit={handleSaveDisplayName} className="space-y-2">
            <label
              htmlFor="settings-display-name"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              表示名（必須）
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="settings-display-name"
                type="text"
                maxLength={60}
                value={displayNameDraft}
                onChange={(e) => {
                  setDisplayNameDraft(e.target.value);
                  if (profileSaveMessage) setProfileSaveMessage(null);
                  if (profileSaveError) setProfileSaveError(null);
                }}
                placeholder={session.role === 'coach' ? '例: 佐藤 コーチ' : '例: 田中 太郎'}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#0b1f3a] dark:border-slate-700 dark:bg-[#07111e] dark:text-slate-50"
              />
              <button
                type="submit"
                disabled={
                  !isOnline ||
                  isSyncing ||
                  isUpdatingProfile ||
                  normalizeDisplayName(displayNameDraft) === normalizeDisplayName(session.displayName)
                }
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0077b6] px-4 text-xs font-semibold text-white hover:bg-[#005f92] disabled:opacity-50 dark:bg-[#38bdf8] dark:text-[#0b1f3a] dark:hover:bg-[#7dd3fc] whitespace-nowrap"
              >
                <Save className="h-4 w-4" />
                <span>{isUpdatingProfile ? '更新中...' : '表示名を保存'}</span>
              </button>
            </div>
          </form>

          {!isOnline && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              オフラインのため表示名の変更はできません。オンライン時に変更してください。
            </p>
          )}
          {profileSaveError && (
            <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
              {profileSaveError}
            </p>
          )}
          {profileSaveMessage && (
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{profileSaveMessage}</span>
            </p>
          )}
        </section>
      )}

      {/* Password Change Section */}
      {session && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e] space-y-4">
          <div>
            <h2 className="text-base font-bold text-[#0b1f3a] dark:text-slate-50">
              パスワードの変更（{session.role === 'coach' ? 'コーチ' : '選手'}）
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              現在のアカウントのパスワードを変更します。
            </p>
          </div>

          <form onSubmit={handleUpdatePassword} className="space-y-3">
            <div>
              <label
                htmlFor="current-password"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                現在のパスワード（必須）
              </label>
              <input
                id="current-password"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  if (passwordSaveMessage) setPasswordSaveMessage(null);
                  if (passwordSaveError) setPasswordSaveError(null);
                }}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#0b1f3a] dark:border-slate-700 dark:bg-[#07111e] dark:text-slate-50"
              />
            </div>

            <div>
              <label
                htmlFor="new-password"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                新しいパスワード（6文字以上）
              </label>
              <input
                id="new-password"
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  if (passwordSaveMessage) setPasswordSaveMessage(null);
                  if (passwordSaveError) setPasswordSaveError(null);
                }}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#0b1f3a] dark:border-slate-700 dark:bg-[#07111e] dark:text-slate-50"
              />
            </div>

            <div>
              <label
                htmlFor="confirm-password"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                新しいパスワード（確認用）
              </label>
              <input
                id="confirm-password"
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (passwordSaveMessage) setPasswordSaveMessage(null);
                  if (passwordSaveError) setPasswordSaveError(null);
                }}
                className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#0b1f3a] dark:border-slate-700 dark:bg-[#07111e] dark:text-slate-50"
              />
            </div>

            <button
              type="submit"
              disabled={!isOnline || isUpdatingPassword}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0077b6] px-4 text-xs font-semibold text-white hover:bg-[#005f92] disabled:opacity-50 dark:bg-[#38bdf8] dark:text-[#0b1f3a] dark:hover:bg-[#7dd3fc]"
            >
              <Save className="h-4 w-4" />
              <span>{isUpdatingPassword ? '更新中...' : 'パスワードを変更'}</span>
            </button>
          </form>

          {!isOnline && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              オフラインのためパスワードの変更はできません。オンライン時に変更してください。
            </p>
          )}
          {passwordSaveError && (
            <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
              {passwordSaveError}
            </p>
          )}
          {passwordSaveMessage && (
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{passwordSaveMessage}</span>
            </p>
          )}
        </section>
      )}

      {/* 2-Account Slot Management */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e] space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#0b1f3a] dark:text-slate-50">
            アカウントの切替
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            コーチと選手を同じ端末で切り替えられます。切り替え後も下書きや未送信データは保持されます。
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {(['coach', 'athlete'] as AccountSlot[]).map((slot) => {
            const meta = slotMetas[slot];
            const isCurrent = activeSlot === slot && session?.slot === slot;
            const queued = meta ? allOutboxCounts[meta.userId] ?? 0 : 0;
            return (
              <div
                key={slot}
                className={`rounded-2xl border p-4 space-y-3 ${
                  isCurrent
                    ? 'border-[#0077b6] bg-[#0077b6]/5 dark:border-[#38bdf8] dark:bg-[#38bdf8]/10'
                    : 'border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-[#07111e]/50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-[#0b1f3a] dark:text-slate-50">
                    {slot === 'coach' ? 'コーチ' : '選手'}
                  </span>
                  <span className="font-mono-num text-xs font-medium text-slate-500 dark:text-slate-400">
                    {isCurrent ? '使用中' : meta ? '待機中' : '未ログイン'}
                  </span>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  {meta
                    ? formatAccountCardName(meta.displayName, slot)
                    : 'サインインしていません'}
                </div>
                {queued > 0 && (
                  <div className="font-mono-num text-xs font-semibold text-amber-700 dark:text-amber-300">
                    未送信データ: {queued}件
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {!isCurrent && (
                    <button
                      type="button"
                      disabled={isUpdatingProfile}
                      onClick={() => void switchSlot(slot)}
                      className="min-h-[44px] rounded-xl bg-[#0077b6] px-3.5 text-xs font-semibold text-white hover:bg-[#005f92] disabled:opacity-50 dark:bg-[#38bdf8] dark:text-[#0b1f3a]"
                    >
                      {meta ? 'この枠へ切替' : 'この枠でログイン'}
                    </button>
                  )}
                  {meta && (
                    <button
                      type="button"
                      disabled={isUpdatingProfile}
                      onClick={() => void signOutSlot(slot)}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-[#0e1b2e] dark:text-slate-200"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>サインアウト</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Sync Status & Pending Queue */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#0b1f3a] dark:text-slate-50">
              データの同期状況
            </h2>
            {lastSyncMessage && (
              <p className="text-xs text-slate-500 dark:text-slate-400">{lastSyncMessage}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {errorItems.length > 1 && (
              <button
                type="button"
                disabled={isSyncing || !isOnline}
                onClick={() => void retryAllErroredItems()}
                className="min-h-[44px] rounded-xl border border-amber-400 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
              >
                すべて再試行
              </button>
            )}
            <button
              type="button"
              disabled={isSyncing || !isOnline}
              onClick={() => void syncNow()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0077b6] px-4 text-xs font-semibold text-white hover:bg-[#005f92] disabled:opacity-50 dark:bg-[#38bdf8] dark:text-[#0b1f3a] dark:hover:bg-[#7dd3fc]"
            >
              <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>今すぐ同期する</span>
            </button>
          </div>
        </div>

        {outbox.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            未送信データはありません（すべてクラウドと同期済み）。
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {outbox.map((item) => (
              <div
                key={item.queue_id}
                className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="font-bold text-[#0b1f3a] dark:text-slate-100">
                    {formatOutboxTableLabel(item.table_name)} · {formatOutboxOpLabel(item.operation)} ·{' '}
                    {formatOutboxStatusLabel(item.status)}
                  </div>
                  {item.last_error && (
                    <div className="text-rose-600 dark:text-rose-400 break-words">
                      {item.last_error}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {item.status === 'conflict' && (
                    <button
                      type="button"
                      onClick={() => setSelectedConflict(item)}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-rose-600 px-3.5 font-semibold text-white"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>競合を解決</span>
                    </button>
                  )}
                  {item.status === 'error' && (
                    <button
                      type="button"
                      disabled={isSyncing || !isOnline}
                      onClick={() => void retryErroredItem(item)}
                      className="min-h-[44px] rounded-xl border border-slate-300 px-3.5 font-semibold disabled:opacity-50 dark:border-slate-700"
                    >
                      再試行
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openDiscardConfirm(item)}
                    aria-label="未送信データを削除"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Data Backup & Restore */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e] space-y-3">
        <div>
          <h2 className="text-base font-bold text-[#0b1f3a] dark:text-slate-50">
            データのバックアップ・復元
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            未送信の記録や大会予定をファイルに保存し、内容を確認したうえで安全に復元できます。
          </p>
        </div>
        {backupError && (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {backupError}
          </p>
        )}
        {backupMessage && (
          <p className="text-xs font-semibold text-[#0077b6] dark:text-[#38bdf8]">
            {backupMessage}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleExportBackup()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-4 text-xs font-semibold text-[#0b1f3a] hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="h-4 w-4" />
            <span>バックアップを保存</span>
          </button>
          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 px-4 text-xs font-semibold text-[#0b1f3a] hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800">
            <Upload className="h-4 w-4" />
            <span>バックアップから復元</span>
            <input
              type="file"
              accept="application/json"
              onChange={handleSelectBackupFile}
              className="hidden"
            />
          </label>
        </div>
      </section>

      {/* Duo Pairing Management */}
      {session && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#0b1f3a] dark:text-slate-50">
                コーチ・選手のペアリング
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                コーチ1人と選手1人を紐づけて大会カウントダウンを双方向に共有します。
              </p>
            </div>
            {activePair && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                <Link2 className="h-3.5 w-3.5" />
                <span>ペアリング中</span>
              </span>
            )}
          </div>

          {!isOnline && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              オフラインのためペアリング操作（招待コード発行・参加・解除）はできません。オンライン時に操作してください。
            </p>
          )}
          {pairingError && (
            <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
              {pairingError}
            </p>
          )}
          {pairingMessage && (
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{pairingMessage}</span>
            </p>
          )}

          {activePair ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-[#07111e]/50 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    接続中の{session.role === 'coach' ? '選手' : 'コーチ'}
                  </div>
                  <div className="text-sm font-bold text-[#0b1f3a] dark:text-slate-50">
                    {partnerDisplayLabel}
                  </div>
                  <div className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                    接続日時: {formatIsoToJstDateTime(activePair.created_at)}
                  </div>
                </div>

                {!confirmDissolvePair && (
                  <button
                    type="button"
                    disabled={!isOnline || isPairingBusy || isSyncing}
                    onClick={() => setConfirmDissolvePair(true)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:bg-[#0e1b2e] dark:text-rose-300 dark:hover:bg-rose-950/40"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                    <span>ペアを解除</span>
                  </button>
                )}
              </div>

              {confirmDissolvePair && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200 space-y-2.5">
                  <p className="font-semibold">
                    ペアを解除すると双方から共有中の大会予定が見えなくなります（過去の大会データは保護されます）。よろしいですか？
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!isOnline || isPairingBusy}
                      onClick={() => void handleDissolvePair()}
                      className="min-h-[44px] rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      {isPairingBusy ? '解除中...' : '解除を確定'}
                    </button>
                    <button
                      type="button"
                      disabled={isPairingBusy}
                      onClick={() => setConfirmDissolvePair(false)}
                      className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0e1b2e] dark:text-slate-200"
                    >
                      キャンセル
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : session.role === 'coach' ? (
            <div className="space-y-3">
              {activeInvitation ? (
                <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4 dark:border-sky-800 dark:bg-sky-950/30 space-y-3">
                  {activeInvitation.code ? (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                          選手に伝える招待コード（1回限り・24時間有効）
                        </div>
                        <div
                          data-testid="active-invite-code"
                          className="mt-1 font-mono-num text-2xl font-extrabold tracking-widest text-[#0077b6] dark:text-[#38bdf8]"
                        >
                          {activeInvitation.code}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyInviteCode(activeInvitation.code!)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#0b1f3a] hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0e1b2e] dark:text-slate-100"
                      >
                        {copiedInviteCode ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            <span>コピー済み</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>コードをコピー</span>
                          </>
                        )}
                      </button>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-700 dark:text-slate-200">
                      別の端末で発行済みの有効な招待コードがあります（セキュリティ保護のためコード文字列は発行端末のみ表示）。別の端末で使う場合は再発行してください。
                    </p>
                  )}

                  <div className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                    有効期限（日本時間）: {formatIsoToJstDateTime(activeInvitation.expires_at)}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!isOnline || isPairingBusy}
                      onClick={() => void handleCreateInviteCode()}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0077b6] px-4 text-xs font-semibold text-white hover:bg-[#005f92] disabled:opacity-50 dark:bg-[#38bdf8] dark:text-[#0b1f3a]"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isPairingBusy ? 'animate-spin' : ''}`} />
                      <span>コードを再発行</span>
                    </button>
                    <button
                      type="button"
                      disabled={!isOnline || isPairingBusy}
                      onClick={() => void handleCancelInviteCode()}
                      className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-[#0e1b2e] dark:text-slate-200"
                    >
                      招待コードを無効化
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <button
                    type="button"
                    disabled={!isOnline || isPairingBusy}
                    onClick={() => void handleCreateInviteCode()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0077b6] px-4 text-xs font-semibold text-white hover:bg-[#005f92] disabled:opacity-50 dark:bg-[#38bdf8] dark:text-[#0b1f3a]"
                  >
                    <Link2 className="h-4 w-4" />
                    <span>{isPairingBusy ? '発行中...' : '招待コードを発行'}</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleRedeemInviteCode} className="space-y-2">
              <label
                htmlFor="pair-invite-code-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                コーチの招待コード（6〜8桁の英数字）
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="pair-invite-code-input"
                  type="text"
                  maxLength={12}
                  value={inviteInput}
                  onChange={(e) => {
                    setInviteInput(e.target.value.toUpperCase());
                    if (pairingError) setPairingError(null);
                    if (pairingMessage) setPairingMessage(null);
                  }}
                  placeholder="例: ABCD2345"
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-sm tracking-widest uppercase text-[#0b1f3a] dark:border-slate-700 dark:bg-[#07111e] dark:text-slate-50"
                />
                <button
                  type="submit"
                  disabled={!isOnline || isPairingBusy || inviteInput.trim().length < 6}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0077b6] px-4 text-xs font-semibold text-white hover:bg-[#005f92] disabled:opacity-50 dark:bg-[#38bdf8] dark:text-[#0b1f3a] whitespace-nowrap"
                >
                  <Link2 className="h-4 w-4" />
                  <span>{isPairingBusy ? '接続中...' : 'ペアリングする'}</span>
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Competition Countdown */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0e1b2e] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#0b1f3a] dark:text-slate-50">
              大会カウントダウン
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              ホームと分析画面に表示する大会日程を登録・編集できます。
            </p>
          </div>
          {activePair ? (
            <span className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-[#0077b6] dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#38bdf8]">
              ペア共有中（コーチ・選手双方が編集可能）
            </span>
          ) : (
            <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-[#07111e] dark:text-slate-300">
              この端末のみ（ペアリング後に自動共有）
            </span>
          )}
        </div>

        {compError && (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {compError}
          </p>
        )}

        <form onSubmit={handleAddCompetition} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div>
            <label
              htmlFor="comp-name-input"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              大会名（必須）
            </label>
            <input
              id="comp-name-input"
              type="text"
              required
              value={compName}
              onChange={(e) => setCompName(e.target.value)}
              placeholder="例: 冬季チャンピオンシップ"
              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-[#07111e]"
            />
          </div>
          <div>
            <label
              htmlFor="comp-start-date-input"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              大会開始日（必須）
            </label>
            <input
              id="comp-start-date-input"
              type="date"
              required
              value={compStartDate}
              onChange={(e) => handleStartDateChange(e.target.value)}
              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-sm dark:border-slate-700 dark:bg-[#07111e]"
            />
          </div>
          <div>
            <label
              htmlFor="comp-end-date-input"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              大会終了日（必須）
            </label>
            <input
              id="comp-end-date-input"
              type="date"
              required
              min={compStartDate || undefined}
              value={compEndDate}
              onChange={(e) => setCompEndDate(e.target.value)}
              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-sm dark:border-slate-700 dark:bg-[#07111e]"
            />
          </div>
          <div>
            <label
              htmlFor="comp-note-input"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              目標メモ（任意）
            </label>
            <input
              id="comp-note-input"
              type="text"
              value={compNote}
              onChange={(e) => setCompNote(e.target.value)}
              placeholder="例: 100m Fr ベスト更新"
              className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-[#07111e]"
            />
          </div>
          <button
            type="submit"
            className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl bg-[#0077b6] px-4 text-xs font-semibold text-white hover:bg-[#005f92] dark:bg-[#38bdf8] dark:text-[#0b1f3a] dark:hover:bg-[#7dd3fc]"
          >
            <Plus className="h-4 w-4" />
            <span>追加</span>
          </button>
        </form>

        {competitions.length > 0 && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
            {competitions.map((c) => {
              const status = getCompetitionScheduleStatus(c.event_date, c.end_date, getTodayJst());
              const isEditing = editingCompId === c.id;
              const conflictItem =
                c.syncState === 'conflict'
                  ? outbox.find(
                      (i) =>
                        i.table_name === 'competitions' &&
                        i.client_temp_id === c.id &&
                        i.status === 'conflict'
                    ) ?? null
                  : null;

              if (isEditing) {
                return (
                  <form
                    key={c.id}
                    onSubmit={handleSaveEditCompetition}
                    className="py-3 space-y-3 rounded-xl bg-slate-50/70 p-3 dark:bg-[#07111e]/50"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      <div>
                        <label
                          htmlFor={`edit-comp-name-${c.id}`}
                          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                        >
                          大会名（必須）
                        </label>
                        <input
                          id={`edit-comp-name-${c.id}`}
                          type="text"
                          required
                          value={editCompName}
                          onChange={(e) => setEditCompName(e.target.value)}
                          className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-[#0e1b2e]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`edit-comp-start-${c.id}`}
                          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                        >
                          開始日（必須）
                        </label>
                        <input
                          id={`edit-comp-start-${c.id}`}
                          type="date"
                          required
                          value={editCompStartDate}
                          onChange={(e) => handleEditStartDateChange(e.target.value)}
                          className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-sm dark:border-slate-700 dark:bg-[#0e1b2e]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`edit-comp-end-${c.id}`}
                          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                        >
                          終了日（必須）
                        </label>
                        <input
                          id={`edit-comp-end-${c.id}`}
                          type="date"
                          required
                          min={editCompStartDate || undefined}
                          value={editCompEndDate}
                          onChange={(e) => setEditCompEndDate(e.target.value)}
                          className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-sm dark:border-slate-700 dark:bg-[#0e1b2e]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`edit-comp-note-${c.id}`}
                          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                        >
                          目標メモ（任意）
                        </label>
                        <input
                          id={`edit-comp-note-${c.id}`}
                          type="text"
                          value={editCompNote}
                          onChange={(e) => setEditCompNote(e.target.value)}
                          className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-[#0e1b2e]"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 justify-end">
                      <button
                        type="button"
                        onClick={() => setEditingCompId(null)}
                        className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0e1b2e] dark:text-slate-200"
                      >
                        キャンセル
                      </button>
                      <button
                        type="submit"
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0077b6] px-4 text-xs font-semibold text-white hover:bg-[#005f92] dark:bg-[#38bdf8] dark:text-[#0b1f3a]"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>変更を保存</span>
                      </button>
                    </div>
                  </form>
                );
              }

              return (
                <div key={c.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#0b1f3a] dark:text-slate-100 break-words">
                        {c.name}
                      </span>
                      {status.status === 'ongoing' ? (
                        <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                          開催中
                        </span>
                      ) : status.status === 'past' ? (
                        <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          終了
                        </span>
                      ) : (
                        <span className="font-mono-num text-xs font-semibold text-[#0077b6] dark:text-[#38bdf8]">
                          あと{status.daysUntilStart}日
                        </span>
                      )}
                      {c.syncState && c.syncState !== 'synced' && (
                        <SyncStatusBadge state={c.syncState} compact />
                      )}
                    </div>
                    <div className="font-mono-num text-xs text-slate-500 dark:text-slate-400 break-words">
                      {status.dateRangeLabel} {c.note ? `· ${c.note}` : ''}
                    </div>
                    {c.syncError && (
                      <div className="text-[11px] text-rose-600 dark:text-rose-400 break-words">
                        {c.syncError}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {conflictItem && (
                      <button
                        type="button"
                        onClick={() => setSelectedConflict(conflictItem)}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white"
                      >
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>競合解決</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => startEditCompetition(c)}
                      aria-label="大会を編集"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-[#0077b6] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-[#38bdf8]"
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemoveCompetition(c.id)}
                      aria-label="大会を削除"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Discard Unsent Item Confirmation Modal */}
      {pendingDiscardItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="discard-queue-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0e1b2e] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3
                id="discard-queue-modal-title"
                className="text-base font-bold text-[#0b1f3a] dark:text-slate-50"
              >
                未送信データの削除確認
              </h3>
              <button
                type="button"
                aria-label="閉じる"
                onClick={() => setPendingDiscardItem(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
              <p className="font-semibold text-rose-700 dark:text-rose-300">
                この操作は取り消せません。クラウド未送信の下書きデータも端末から完全に削除されます。
              </p>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-[#07111e]">
                <div className="font-bold text-[#0b1f3a] dark:text-slate-100">
                  対象: {formatOutboxTableLabel(pendingDiscardItem.root.table_name)} ·{' '}
                  {formatOutboxOpLabel(pendingDiscardItem.root.operation)}
                </div>
                {pendingDiscardItem.dependents.length > 0 && (
                  <div className="mt-2 space-y-1 text-amber-800 dark:text-amber-300">
                    <p className="font-semibold">
                      関連する未送信データ（{pendingDiscardItem.dependents.length}件）も同時に削除されます：
                    </p>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {pendingDiscardItem.dependents.map((dep) => (
                        <li key={dep.queue_id}>
                          {formatOutboxTableLabel(dep.table_name)}（{formatOutboxOpLabel(dep.operation)}）
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                disabled={discardingQueue}
                onClick={() => setPendingDiscardItem(null)}
                className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={discardingQueue}
                onClick={() => void handleConfirmDiscard()}
                className="min-h-[44px] rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {discardingQueue
                  ? '削除中...'
                  : pendingDiscardItem.dependents.length > 0
                  ? `関連データごと削除（${pendingDiscardItem.dependents.length + 1}件）`
                  : 'この未送信データを削除'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Backup Restore Preview & Confirmation Modal */}
      {pendingRestore && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="backup-preview-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0e1b2e] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3
                id="backup-preview-modal-title"
                className="text-base font-bold text-[#0b1f3a] dark:text-slate-50"
              >
                バックアップ復元の確認
              </h3>
              <button
                type="button"
                aria-label="閉じる"
                onClick={() => setPendingRestore(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-700 dark:text-slate-300">
              <p>
                作成日時（日本時間）:{' '}
                <strong className="font-mono-num">
                  {formatIsoToJstDateTime(pendingRestore.preview.exportedAt)}
                </strong>
              </p>

              <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-[#07111e] text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-semibold">項目</th>
                      <th className="px-3 py-2 font-semibold text-right">現在の端末</th>
                      <th className="px-3 py-2 font-semibold text-right">バックアップ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono-num">
                    <tr>
                      <td className="px-3 py-2 font-sans">練習メニュー</td>
                      <td className="px-3 py-2 text-right">{pendingRestore.preview.currentCounts.menus}件</td>
                      <td className="px-3 py-2 text-right font-bold">{pendingRestore.preview.backupCounts.menus}件</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-sans">練習日</td>
                      <td className="px-3 py-2 text-right">{pendingRestore.preview.currentCounts.practiceDays}件</td>
                      <td className="px-3 py-2 text-right font-bold">{pendingRestore.preview.backupCounts.practiceDays}件</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-sans">未送信データ</td>
                      <td className="px-3 py-2 text-right">{pendingRestore.preview.currentCounts.outbox}件</td>
                      <td className="px-3 py-2 text-right font-bold">{pendingRestore.preview.backupCounts.outbox}件</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-sans">大会予定</td>
                      <td className="px-3 py-2 text-right">{pendingRestore.preview.currentCounts.competitions}件</td>
                      <td className="px-3 py-2 text-right font-bold">{pendingRestore.preview.backupCounts.competitions}件</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {pendingRestore.preview.protectedLocalOutboxCount > 0 && (
                <p className="rounded-xl border border-sky-200 bg-sky-50 p-2.5 text-[#0b1f3a] dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-100">
                  現在の端末に残っている未送信データ（{pendingRestore.preview.protectedLocalOutboxCount}件）は消さずに保護されます。
                </p>
              )}

              {pendingRestore.preview.conflictingQueueIds.length > 0 && (
                <p className="rounded-xl border border-rose-300 bg-rose-50 p-2.5 font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
                  注意: 現在の端末の未送信データと内容が異なる項目が{' '}
                  {pendingRestore.preview.conflictingQueueIds.length} 件あるため、データ保護のため復元を実行すると中止されます。
                </p>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                disabled={restoringBackup}
                onClick={() => setPendingRestore(null)}
                className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={restoringBackup}
                onClick={() => void handleConfirmRestoreBackup()}
                className="min-h-[44px] rounded-xl bg-[#0077b6] px-4 text-xs font-semibold text-white hover:bg-[#005f92] disabled:opacity-50 dark:bg-[#38bdf8] dark:text-[#0b1f3a]"
              >
                {restoringBackup ? '復元中...' : '復元を実行'}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedConflict && (
        <ConflictResolverModal
          item={selectedConflict}
          onClose={() => setSelectedConflict(null)}
        />
      )}
    </div>
  );
};
