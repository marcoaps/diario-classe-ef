import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';

// Depois de uma publicação nova, uma aba aberta antes tenta baixar partes do
// app (ex.: o gerador de PDF) que não existem mais e a ação falha. Nesse caso
// recarrega a página uma vez para pegar a versão atual.
window.addEventListener('vite:preloadError', (event) => {
  try {
    const ultima = Number(sessionStorage.getItem('recarregouPorAtualizacao') || 0);
    if (Date.now() - ultima < 60_000) return; // evita recarregar em loop
    sessionStorage.setItem('recarregouPorAtualizacao', String(Date.now()));
  } catch { /* sem sessionStorage: recarrega mesmo assim */ }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline (fatia 1): registra o service worker só em produção.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}
