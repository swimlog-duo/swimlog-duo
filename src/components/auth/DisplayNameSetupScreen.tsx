import React, { useMemo, useState } from 'react';
import { AlertCircle, LogOut, RefreshCw, UserCheck, WifiOff } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { useSwimData } from '../../hooks/useSwimData';
import {
  DISPLAY_NAME_MAX_LENGTH,
  normalizeDisplayName,
  validateDisplayNameInput,
} from '../../utils/displayName';
import { AquviaWaterBackdrop } from '../common/AquviaWaterBackdrop';

export const DisplayNameSetupScreen: React.FC = () => {
  const { activeSlot, session, slotMetas, switchSlot, signOutSlot } = useAuth();
  const { dataset, isSyncing, isUpdatingProfile, syncNow, updateMyDisplayName } = useSwimData();
  const isOnline = useOnlineStatus();

  const [draft, setDraft] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hasOwnProfileInCache = useMemo(
    () => Boolean(session && dataset.profiles.some((p) => p.id === session.userId)),
    [dataset.profiles, session]
  );

  if (!session) return null;

  const roleLabel = session.role === 'coach' ? 'コーチ' : '選手';
  const otherSlot = activeSlot === 'coach' ? 'athlete' : 'coach';
  const otherMeta = slotMetas[otherSlot];
  const otherLabel = otherSlot === 'coach' ? 'コーチ枠へ切替' : '選手枠へ切替';

  const normalizedLength = [...normalizeDisplayName(draft)].length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const check = validateDisplayNameInput(draft);
    if (!check.valid) {
      setErrorMessage(check.error);
      return;
    }

    try {
      await updateMyDisplayName(check.normalized);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '表示名の登録に失敗しました。');
    }
  };

  return (
    <div className="relative min-h-screen bg-transparent px-4 py-8 text-[var(--text-primary)] flex items-center justify-center">
      <AquviaWaterBackdrop variant="splash" />
      <div className="relative z-10 w-full max-w-md space-y-5">
        <div className="aquvia-flow-stage rounded-3xl border border-white/10 px-6 py-5 text-center text-white shadow-[var(--shadow-card)]">
          <div className="relative z-10">
            <div className="inline-flex items-center justify-center gap-2 text-xs font-semibold text-sky-300">
              <span>AQUVIA · {roleLabel}アカウント</span>
              <span className="rounded-md border border-sky-400/35 bg-sky-400/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-sky-200">
                β ベータ版
              </span>
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-white">表示名の登録</h1>
            <p className="mt-1 text-xs text-slate-300 leading-relaxed">
              アプリ内で表示するあなたの名前を登録してください。
            </p>
          </div>
        </div>

        {!isOnline && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-4 text-xs text-[var(--status-warning-text)]">
            <WifiOff className="h-4 w-4 shrink-0 mt-0.5" />
            <span className="leading-relaxed">
              現在オフラインです。初回の表示名登録にはインターネット接続が必要です。
            </span>
          </div>
        )}

        {isOnline && isSyncing && (
          <div className="flex items-center gap-2.5 rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-3 text-xs text-[var(--text-primary)]">
            <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
            <span>プロフィール情報を読み込んでいます...</span>
          </div>
        )}

        {isOnline && !isSyncing && !hasOwnProfileInCache && (
          <div className="rounded-2xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-4 text-xs text-[var(--status-warning-text)] space-y-2.5">
            <p>プロフィール情報の読み込みがまだ完了していません。</p>
            <button
              type="button"
              onClick={() => void syncNow()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-700 px-3.5 text-xs font-semibold text-white transition hover:bg-amber-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>プロフィールを再取得</span>
            </button>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="aquvia-surface rounded-3xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent)]">
              <UserCheck className="h-4 w-4" />
              <span>ログイン中: {roleLabel}</span>
            </span>
            <span className="font-mono-num text-[var(--text-muted)]">
              {normalizedLength} / {DISPLAY_NAME_MAX_LENGTH}文字
            </span>
          </div>

          <div>
            <label
              htmlFor="onboarding-display-name"
              className="block text-sm font-semibold text-[var(--text-primary)]"
            >
              表示名（必須）
            </label>
            <input
              id="onboarding-display-name"
              type="text"
              autoFocus
              maxLength={60}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
              placeholder={session.role === 'coach' ? '例: 佐藤 コーチ' : '例: 田中 太郎'}
              className="aquvia-input mt-1.5 w-full min-h-[48px] rounded-2xl px-4 text-base"
            />
            <p className="mt-1.5 text-xs text-[var(--text-muted)]">
              1〜{DISPLAY_NAME_MAX_LENGTH}文字で入力してください。設定画面からいつでも変更できます。
            </p>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-3 text-xs text-[var(--status-danger-text)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={!isOnline || isSyncing || isUpdatingProfile || !hasOwnProfileInCache}
            className="aquvia-btn-pill flex w-full items-center justify-center px-6 text-sm disabled:opacity-50"
          >
            {isUpdatingProfile ? '登録中...' : '表示名を登録して始める'}
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            disabled={isUpdatingProfile}
            onClick={() => void switchSlot(otherSlot)}
            className="aquvia-btn-secondary inline-flex min-h-[44px] items-center rounded-full px-4 text-xs disabled:opacity-50"
          >
            {otherMeta ? `${otherLabel} (${otherMeta.displayName || '表示名未設定'})` : otherLabel}
          </button>
          <button
            type="button"
            disabled={isUpdatingProfile}
            onClick={() => void signOutSlot(session.slot)}
            className="aquvia-btn-secondary inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>この枠のみサインアウト</span>
          </button>
        </div>
      </div>
    </div>
  );
};
