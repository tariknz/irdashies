import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { servePreviewLanguage } from '@irdashies/frontend/i18n/servePreviewLanguage';
import { App } from './App';
import { startSiteLanguage } from './i18n/chooseLanguage';
import { siteLanguage } from './i18n/siteLanguage';
import { initSiteAnalytics } from './utils/siteAnalytics';
import './theme.css';

initSiteAnalytics();

servePreviewLanguage({
  current: () => siteLanguage.getSnapshot().language,
  subscribe: siteLanguage.subscribe,
});

void startSiteLanguage().then(() => {
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
});
