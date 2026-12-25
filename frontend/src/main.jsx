import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './context/AuthContext';
import { FocusTimerProvider } from './context/FocusTimerContext';
import { ToastProvider } from './context/ToastContext';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';

// Recover cleanly once if a lazy route chunk hash changes after a rebuild or deploy.
const PRELOAD_RELOAD_KEY = 'havico-preload-reload-at';
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) || 0);
    if (Date.now() - last > 10_000) {
      sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(Date.now()));
      event.preventDefault();
      window.location.reload();
    }
  } catch {
    // sessionStorage unavailable; let error surface normally
  }
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <FocusTimerProvider>
            <App />
          </FocusTimerProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>
);
