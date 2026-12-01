import React, { useState } from 'react';
import { AlertCircle, Eye, EyeOff, KeyRound, ShieldCheck, UserCheck, WifiOff } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { useSwimData } from '../../hooks/useSwimData';
import { getSupabaseConfigError } from '../../lib/supabase';
import type { AccountSlot } from '../../types/domain';
import { PWAInstallButton } from '../pwa/PWAInstallButton';

export const LoginScreen: React.FC = () => {
  const {
    activeSlot,
    slotMetas,
    isLoading,
    isConfigured,
    authError,
    switchSlot,
    signIn,
    clearAuthError,
  } = useAuth();
  const { allOutboxCounts } = useSwimData();
  const isOnline = useOnlineStatus();

  const [selectedSlot, setSelectedSlot] = useState<AccountSlot>(activeSlot);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const configError = getSupabaseConfigError();

  const handleSelectSlot = (slot: AccountSlot) => {
    setSelectedSlot(slot);
    setEmail('');
    setPassword('');
    setLocalError(null);
    clearAuthError();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    if (!email.trim() || !password) {
      setLocalError('メールアドレスとパスワードを入力してください。');
      return;
    }
    setSubmitting(true);
    try {
      await signIn(selectedSlot, email, password);
      setPassword('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'ログインに失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const coachMeta = slotMetas.coach;
  const athleteMeta = slotMetas.athlete;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] px-4 py-8 text-[var(--text-primary)] flex items-center justify-center">
      <div className="w-full max-w-md space-y-5">
        <div className="relative overflow-hidden rounded-3xl bg-black px-5 pt-3 pb-5 text-center text-white border border-white/10 shadow-[var(--shadow-elevated)]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(65%_50%_at_85%_15%,rgba(56,189,248,0.14),transparent_70%),radial-gradient(55%_45%_at_15%_90%,rgba(255,255,255,0.05),transparent_72%)]"
          />
          <div className="relative z-10 flex flex-col items-center gap-2">
            <h1 className="sr-only">AQUVIA</h1>
            <img
              src={`${import.meta.env.BASE_URL}assets/aistudio/514BB7CA-2E71-413B-AF2C-A634A9B2D97B_c7558613.png`}
              alt="AQUVIA — 挑戦を共有し、成長をともに。"
              className="w-full max-w-[230px] sm:max-w-[270px] h-auto aspect-square object-contain select-none"
            />
            <div className="inline-flex flex-wrap items-center justify-center gap-2">
              <span className="rounded-md border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] font-bold tracking-wider text-slate-200 uppercase">
                β ベータ版
              </span>
            </div>
            <div className="pt-1">
              <PWAInstallButton />
            </div>
          </div>
        </div>

        {!isConfigured && (
          <div className="rounded-2xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-4 text-sm text-[var(--status-warning-text)]">
            <p className="font-semibold">接続設定の確認が必要です</p>
            <p className="mt-1 text-xs leading-relaxed opacity-90">
              {configError ?? '接続先の環境設定を確認して再度起動してください。'}
            </p>
          </div>
        )}

        {!isOnline && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-4 text-sm text-[var(--status-warning-text)]">
            <WifiOff className="h-4 w-4 shrink-0 mt-0.5" />
            <span className="leading-relaxed">
              現在オフラインです。初回ログインにはインターネット接続が必要です。保存済みのアカウントがある場合は下の枠から切り替えできます。
            </span>
          </div>
        )}

        {/* Saved 2-Account Slots */}
        <div className="aquvia-surface rounded-2xl p-4 sm:p-5 space-y-3">
          <h2 className="text-sm font-bold text-[var(--text-primary)]">
            アカウント枠の選択
          </h2>

          <div className="grid grid-cols-2 gap-2.5">
            {(['coach', 'athlete'] as AccountSlot[]).map((slot) => {
              const meta = slot === 'coach' ? coachMeta : athleteMeta;
              const isSelected = selectedSlot === slot;
              const pending = meta ? allOutboxCounts[meta.userId] ?? 0 : 0;
              return (
                <button
                  key={slot}
                  type="button"
                  onClick={() => handleSelectSlot(slot)}
                  className={`min-h-[64px] rounded-xl border p-3 text-left transition ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold text-[var(--text-primary)]">
                      {slot === 'coach' ? 'コーチ枠' : '選手枠'}
                    </span>
                    {meta && (
                      <UserCheck className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
                    )}
                  </div>
                  <div className="mt-1 truncate text-xs text-[var(--text-secondary)]">
                    {meta ? meta.displayName || '表示名未設定' : '未ログイン'}
                  </div>
                  {pending > 0 && (
                    <div className="mt-0.5 font-mono-num text-[11px] font-semibold text-[var(--status-warning-text)]">
                      未送信 {pending}件
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {slotMetas[selectedSlot] && (
            <button
              type="button"
              disabled={isLoading}
              onClick={() => void switchSlot(selectedSlot)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-2 text-sm font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
            >
              保持中の「{slotMetas[selectedSlot]?.displayName || (selectedSlot === 'coach' ? 'コーチ（表示名未設定）' : '選手（表示名未設定）')}」セッションで続行
            </button>
          )}
        </div>

        {/* Sign-in Form */}
        <form
          onSubmit={handleSubmit}
          className="aquvia-surface rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
            <KeyRound className="h-4 w-4 text-[var(--accent)]" />
            <span>
              {selectedSlot === 'coach' ? 'コーチアカウント' : '選手アカウント'}でログイン
            </span>
          </div>

          {(localError || authError) && (
            <div className="flex items-start gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-xs text-[var(--status-danger-text)]">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{localError || authError}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="login-email"
              className="block text-xs font-semibold text-[var(--text-secondary)]"
            >
              メールアドレス（必須）
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="aquvia-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="login-password"
              className="block text-xs font-semibold text-[var(--text-secondary)]"
            >
              パスワード（必須）
            </label>
            <div className="relative">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="aquvia-input w-full rounded-xl pl-3.5 pr-12 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'パスワードを隠す' : 'パスワードを表示'}
                className="tap-target absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || isLoading || !isConfigured || !isOnline}
            className="aquvia-btn-primary w-full min-h-[48px] rounded-xl px-4 py-2.5 text-sm disabled:opacity-50"
          >
            {submitting ? '確認中...' : 'ログイン'}
          </button>

          <div className="flex items-start gap-2 pt-1 text-xs text-[var(--text-muted)]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--text-muted)] mt-0.5" />
            <span>
              登録済みのコーチ・選手アカウントのみ利用できます。パスワードはこの端末に保存されません。
            </span>
          </div>
        </form>
      </div>
    </div>
  );
};
