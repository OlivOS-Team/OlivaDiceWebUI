import React from 'react';
import ReactDOM from 'react-dom/client';
import '../index.css';
import { I18nProvider } from './i18n';
import { OlivaDiceApp } from './OlivaDiceApp';
import { ConfirmProvider } from './ui';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nProvider>
      <ConfirmProvider>
        <OlivaDiceApp />
      </ConfirmProvider>
    </I18nProvider>
  </React.StrictMode>,
);
