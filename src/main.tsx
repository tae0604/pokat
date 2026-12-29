import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installTauriBridge } from './bridge';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles/globals.css';

installTauriBridge();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
