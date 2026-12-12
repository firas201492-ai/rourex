import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const searchParams = new URLSearchParams(window.location.search);
  const customerToken = searchParams.get('customer')?.trim();
  const isUnifiedApp = searchParams.get('app') === '1' || customerToken === 'login';
  if ((customerToken && customerToken.length >= 20) || isUnifiedApp) {
    const dynamicManifestHref =
      customerToken && customerToken.length >= 20
        ? `/api/public/customer/${encodeURIComponent(customerToken)}/manifest.webmanifest`
        : '/manifest.webmanifest?app=1';
    const existingManifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (existingManifest) {
      existingManifest.href = dynamicManifestHref;
    } else {
      const link = document.createElement('link');
      link.rel = 'manifest';
      link.href = dynamicManifestHref;
      document.head.appendChild(link);
    }
  }
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(<App />);
