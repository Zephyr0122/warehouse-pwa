import React from 'react';
import { createRoot } from 'react-dom/client';
import Swal from 'sweetalert2';
import App from './App.jsx';
import './index.css';

window.onerror = function (message, source, lineno) {
  Swal.fire({ title: '程式發生錯誤', text: `${message} (Line: ${lineno})`, icon: 'error' });
};

createRoot(document.getElementById('root')).render(<App />);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  sessionStorage.removeItem('sw-reloading');
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register(
        `${import.meta.env.BASE_URL}service-worker.js`,
        { scope: import.meta.env.BASE_URL },
      );

      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener('statechange', async () => {
          if (worker.state !== 'installed' || !navigator.serviceWorker.controller) return;
          const result = await Swal.fire({
            title: '有新版本可用',
            text: '重新整理後即可使用最新版。',
            icon: 'info',
            showCancelButton: true,
            confirmButtonText: '重新整理',
            cancelButtonText: '稍後',
          });
          if (!result.isConfirmed) return;
          if (sessionStorage.getItem('sw-reloading') === '1') return;
          sessionStorage.setItem('sw-reloading', '1');
          worker.postMessage({ type: 'SKIP_WAITING' });
          navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
          window.setTimeout(() => window.location.reload(), 1500);
        });
      });
    } catch (error) {
      console.warn('Service worker registration failed', error);
    }
  });
}
