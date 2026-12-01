import React from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AnalyticsPage } from './components/analytics/AnalyticsPage';
import { DisplayNameSetupScreen } from './components/auth/DisplayNameSetupScreen';
import { LoginScreen } from './components/auth/LoginScreen';
import { HomePage } from './components/home/HomePage';
import { AppShell } from './components/layout/AppShell';
import { PracticeLogDetailPage } from './components/logs/PracticeLogDetailPage';
import { PracticeLogEditorPage } from './components/logs/PracticeLogEditorPage';
import { PracticeLogListPage } from './components/logs/PracticeLogListPage';
import { MenuDetailPrintPage } from './components/menus/MenuDetailPrintPage';
import { MenuEditorPage } from './components/menus/MenuEditorPage';
import { MenuListPage } from './components/menus/MenuListPage';
import { OfflineSyncBanner } from './components/pwa/OfflineSyncBanner';
import { SettingsPage } from './components/settings/SettingsPage';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { SwimDataProvider } from './hooks/useSwimData';
import { useTheme } from './hooks/useTheme';
import { isDisplayNameEmpty } from './utils/displayName';

const AuthenticatedApp: React.FC = () => {
  const { session, isLoading } = useAuth();
  useTheme();

  if (isLoading && !session) {
    return (
      <div
        role="status"
        aria-label="AQUVIA 起動中"
        className="relative min-h-screen flex items-center justify-center overflow-hidden bg-black px-6 py-8"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_45%_at_80%_15%,rgba(56,189,248,0.10),transparent_70%),radial-gradient(50%_40%_at_20%_85%,rgba(255,255,255,0.04),transparent_72%)]"
        />
        <img
          src={`${import.meta.env.BASE_URL}assets/aistudio/514BB7CA-2E71-413B-AF2C-A634A9B2D97B_c7558613.png`}
          alt="AQUVIA — 挑戦を共有し、成長をともに。"
          className="relative z-10 w-full max-w-[320px] sm:max-w-[400px] h-auto aspect-square object-contain select-none"
        />
      </div>
    );
  }

  if (!session) {
    return <LoginScreen />;
  }

  if (isDisplayNameEmpty(session.displayName)) {
    return <DisplayNameSetupScreen />;
  }

  return (
    <AppShell>
      <OfflineSyncBanner />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/menus" element={<MenuListPage />} />
        <Route path="/menus/new" element={<MenuEditorPage />} />
        <Route path="/menus/:menuId" element={<MenuDetailPrintPage />} />
        <Route path="/menus/:menuId/revise" element={<MenuEditorPage />} />
        <Route path="/logs" element={<PracticeLogListPage />} />
        <Route path="/logs/new" element={<PracticeLogEditorPage />} />
        <Route path="/logs/day/:dayId" element={<PracticeLogDetailPage />} />
        <Route path="/logs/day/:dayId/edit" element={<PracticeLogEditorPage />} />
        <Route path="/logs/entry/:entryId/edit" element={<PracticeLogEditorPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
};

export const App: React.FC = () => {
  return (
    <HashRouter>
      <AuthProvider>
        <SwimDataProvider>
          <AuthenticatedApp />
        </SwimDataProvider>
      </AuthProvider>
    </HashRouter>
  );
};

export default App;
