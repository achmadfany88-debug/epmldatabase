import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Only register service worker in production builds (avoids dev-mode HMR conflicts)
// and actively check for updates whenever the user returns to the installed app.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      const checkForUpdate = () => {
        if (navigator.onLine) {
          registration.update().catch(() => {
            // Silently ignore transient network errors during background update checks
          });
        }
      };

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          checkForUpdate();
        }
      });

      window.setInterval(checkForUpdate, 30 * 60 * 1000);
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);
