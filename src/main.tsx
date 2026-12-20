import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

registerSW({
  immediate: true,
  onRegisterError() {
    // Service worker registration skipped in unsupported/sandboxed contexts
  },
});

createRoot(document.getElementById('root')!).render(<App />);
