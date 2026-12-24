import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import { PWAInstallPrompt } from './components/PWAInstallPrompt.tsx';
import { initPWAInstallListener } from './hooks/usePWAInstall.ts';
import './index.css';
import { checkForNewDeployment, startVersionAutoRefresh } from './services/versionCheck.ts';

initPWAInstallListener();
startVersionAutoRefresh();

registerSW({
  immediate: true,
  onNeedRefresh() {
    void checkForNewDeployment({ force: true, autoRefresh: true });
  },
  onRegisterError() {
    // Service worker registration skipped in unsupported/sandboxed contexts
  },
});

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary scope="app">
    <App />
    <PWAInstallPrompt />
  </AppErrorBoundary>
);
