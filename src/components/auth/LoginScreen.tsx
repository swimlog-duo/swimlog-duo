import React, { useState } from 'react';
import {
  AlertCircle,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  ShieldCheck,
  User,
  UserCheck,
  WifiOff,
} from 'lucide-react';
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
    <div className="min-h-screen bg-[var(--bg-canvas)] px-4 py-7 text-[var(--text-primary)] flex items-center justify-center">
      <div className="w-full max-w-md space-y-5">
        {/* Official Logo Stage Banner (Intact PNG on Obsidian Flow Stage matching Mockups 1 & 8) */}
        <div className="relative overflow-hidden rounded-3xl bg-black px-6 pt-6 pb-6 text-center text-white border border-white/10 shadow-[var(--shadow-elevated)] aquvia-flow-stage">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-[radial-gradient(85%_90%_at_50%_100%,rgba(56,189,248,0.28),transparent_72%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 bottom-0 h-px bg-gradient-to-r from-transparent via-sky-400/60 to-transparent"
          />
          <div className="relative flex flex-col items-center gap-3">
            <h1 className="sr-only">AQUVIA</h1>
            <img
              src={`${import.meta.env.BASE_URL}assets/aistudio/514BB7CA-2E71-413B-AF2C-A634A9B2D97B_c7558613.png`}
              alt="AQUVIA — 挑戦を共有し、成長をともに。"
              className="w-full max-w-[230px] sm:max-w-[260px] h-auto aspect-square object-contain select-none mix-blend-screen"
            />
            <div className="relative z-10 pt-1">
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

        {/* Account Selection Section (Mockup 2 Stacked Cards) */}
        <section className="space-y-3">
          <div className="text-center space-y-1">
            <h2 className="text-lg font-extrabold tracking-tight text-[var(--text-primary)]">
              アカウント選択
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              ログインするアカウントを選択してください
            </p>
          </div>

          <div className="space-y-2.5">
            {(['coach', 'athlete'] as AccountSlot[]).map((slot) => {
              const isCoachSlot = slot === 'coach';
              const meta = isCoachSlot ? coachMeta : athleteMeta;
              const isSelected = selectedSlot === slot;
              const pending = meta ? allOutboxCounts[meta.userId] ?? 0 : 0;
              const roleTitle = isCoachSlot ? 'コーチ' : '選手';
              const roleSubtitle = isCoachSlot ? 'チーム管理・指導者' : '練習記録・分析';

              return (
                <button
                  key={slot}
                  type="button"
                  aria-label={isCoachSlot ? 'コーチ枠' : '選手枠'}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectSlot(slot)}
                  className={`w-full min-h-[76px] flex items-center justify-between gap-3.5 rounded-2xl border px-4 py-3.5 text-left transition-all ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--bg-surface)] ring-1 ring-[var(--accent-border)] shadow-[var(--shadow-card)]'
                      : 'aquvia-surface hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors ${
                        isCoachSlot
                          ? 'bg-gradient-to-br from-sky-400 to-sky-600 text-white shadow-[0_0_16px_rgba(56,189,248,0.28)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-strong)]'
                      }`}
                    >
                      <User className="h-6 w-6" />
                    </span>

                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-[var(--text-primary)]">
                          {roleTitle}
                        </span>
                        {meta && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)]">
                            <UserCheck className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate max-w-[130px]">
                              {meta.displayName || '表示名未設定'}
                            </span>
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[var(--text-muted)] truncate">
                        {meta ? `${roleSubtitle} · 保存済み` : `${roleSubtitle} · 未ログイン`}
                      </p>
                      {pending > 0 && (
                        <p className="font-mono-num text-[11px] font-semibold text-[var(--status-warning-text)]">
                          未送信 {pending}件
                        </p>
                      )}
                    </div>
                  </div>

                  <ChevronRight
                    className={`h-4 w-4 shrink-0 transition-transform ${
                      isSelected ? 'text-[var(--accent)] translate-x-0.5' : 'text-[var(--text-muted)]'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {slotMetas[selectedSlot] && (
            <button
              type="button"
              disabled={isLoading}
              onClick={() => void switchSlot(selectedSlot)}
              className="w-full min-h-[46px] rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-2.5 text-xs font-bold text-[var(--text-primary)] transition hover:opacity-90"
            >
              保持中の「{slotMetas[selectedSlot]?.displayName || (selectedSlot === 'coach' ? 'コーチ（表示名未設定）' : '選手（表示名未設定）')}」セッションで続行
            </button>
          )}
        </section>

        {/* Centered Hairline Divider (Mockup 2) */}
        <div className="flex items-center gap-3 px-2" aria-hidden="true">
          <div className="h-px flex-1 bg-[var(--border-subtle)]" />
          <span className="text-xs font-medium text-[var(--text-muted)]">または</span>
          <div className="h-px flex-1 bg-[var(--border-subtle)]" />
        </div>

        {/* Sign-in Form Card */}
        <form
          onSubmit={handleSubmit}
          className="aquvia-surface rounded-3xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
            <KeyRound className="h-4 w-4 text-[var(--accent)]" />
            <span>
              {selectedSlot === 'coach' ? 'コーチアカウント' : '選手アカウント'}でログイン
            </span>
          </div>

          {(localError || authError) && (
            <div className="flex items-start gap-2 rounded-2xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-xs text-[var(--status-danger-text)]">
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
              className="aquvia-input w-full rounded-2xl px-4 py-2.5 text-sm"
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
                className="aquvia-input w-full rounded-2xl pl-4 pr-12 py-2.5 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'パスワードを隠す' : 'パスワードを表示'}
                className="tap-target absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center rounded-xl text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || isLoading || !isConfigured || !isOnline}
            className="aquvia-btn-pill w-full px-6 py-3 text-sm disabled:opacity-50"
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
