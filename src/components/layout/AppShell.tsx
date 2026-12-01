import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  ClipboardList,
  Home,
  RefreshCw,
  Settings,
  UserCheck,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { useSwimData } from '../../hooks/useSwimData';
import { PWAInstallButton } from '../pwa/PWAInstallButton';

interface AppShellProps {
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const { session, activeSlot, switchSlot } = useAuth();
  const { pendingCount, conflictItems, errorItems, isSyncing, syncNow } = useSwimData();
  const isOnline = useOnlineStatus();
  const navigate = useNavigate();

  const roleLabel = session?.role === 'coach' ? 'コーチ' : '選手';
  const otherSlot = activeSlot === 'coach' ? 'athlete' : 'coach';
  const otherLabel = otherSlot === 'coach' ? 'コーチへ切替' : '選手へ切替';

  const navItems = [
    { to: '/', label: 'ホーム', icon: Home, end: true },
    { to: '/menus', label: 'メニュー', icon: ClipboardList, end: false },
    { to: '/logs', label: '練習記録', icon: Activity, end: false },
    { to: '/analytics', label: '分析', icon: BarChart3, end: false },
    { to: '/settings', label: '設定', icon: Settings, end: false },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Sticky Glass Header */}
      <header className="no-print sticky top-0 z-30 border-b border-[var(--border-subtle)] aquvia-glass pt-safe">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 sm:gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-4 sm:gap-6 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap shrink-0 text-left group rounded-xl pr-1"
            >
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-brand-stage)] p-0.5 ring-1 ring-[var(--border-strong)]">
                <img
                  src={`${import.meta.env.BASE_URL}aquvia-symbol.png`}
                  alt=""
                  aria-hidden="true"
                  className="h-full w-full object-contain select-none"
                />
              </span>
              <span className="text-base sm:text-lg font-bold tracking-[0.06em] text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors">
                AQUVIA
              </span>
              <span className="rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-bold tracking-wide leading-none text-[var(--accent)] whitespace-nowrap uppercase">
                β
              </span>
            </button>

            <nav
              aria-label="デスクトップナビゲーション"
              className="hidden md:flex items-center gap-1 text-sm font-semibold text-[var(--text-secondary)]"
            >
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `inline-flex min-h-[44px] items-center px-3.5 rounded-xl whitespace-nowrap shrink-0 transition-all border ${
                      isActive
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)] font-bold'
                        : 'border-transparent hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {session && (
              <button
                type="button"
                onClick={() => void switchSlot(otherSlot)}
                title={`${session.displayName || '表示名未設定'} (${roleLabel}) でログイン中 — タップで${otherLabel}`}
                className="inline-flex min-h-[44px] items-center gap-1.5 sm:gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 sm:px-3 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0"
              >
                <UserCheck className="h-4 w-4 text-[var(--accent)] shrink-0" />
                <span className="max-w-[76px] sm:max-w-[140px] truncate">
                  {session.displayName || '表示名未設定'}
                </span>
                <span className="text-[var(--text-muted)] font-normal" aria-hidden="true">
                  ·
                </span>
                <span className="text-[var(--accent)] font-bold">{roleLabel}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void syncNow()}
              disabled={isSyncing || !isOnline}
              aria-label="同期を実行"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 sm:px-3 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {!isOnline ? (
                <WifiOff className="h-4 w-4 text-[var(--status-warning-text)]" />
              ) : (
                <RefreshCw
                  className={`h-4 w-4 ${
                    isSyncing ? 'animate-spin text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                  }`}
                />
              )}
              {(pendingCount > 0 || conflictItems.length > 0 || errorItems.length > 0) && (
                <span className="font-mono-num text-xs text-[var(--accent)] font-bold">
                  {conflictItems.length > 0
                    ? `競合${conflictItems.length}`
                    : errorItems.length > 0
                    ? `エラー${errorItems.length}`
                    : `未${pendingCount}`}
                </span>
              )}
            </button>

            <div className="hidden sm:block">
              <PWAInstallButton compact />
            </div>
          </div>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 py-6 pb-28 md:pb-10">
        {children}
      </main>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="モバイルナビゲーション"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-[var(--border-subtle)] aquvia-glass pb-safe shadow-[var(--shadow-elevated)]"
      >
        <div className="grid grid-cols-5 items-center h-16 px-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `relative flex flex-col items-center justify-center min-h-[48px] rounded-xl text-[11px] font-semibold transition-colors ${
                    isActive
                      ? 'text-[var(--accent)] font-bold'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute top-0.5 h-0.5 w-6 rounded-full bg-[var(--accent)]"
                      />
                    )}
                    <Icon className="h-5 w-5" />
                    <span className="mt-1 whitespace-nowrap tracking-tight">{item.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
