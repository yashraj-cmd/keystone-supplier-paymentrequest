import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import './index.css';
import './payments.css';
import './portal-shell.css';
import './heading-font.css';
import './login.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router';
import { PaymentRequests } from './payment-requests';

try { const saved = localStorage.getItem('supplier-payment-theme'); document.documentElement.dataset.theme = saved === 'dark' || saved === 'light' ? saved : window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch {}

createRoot(document.getElementById('root')).render(
  <StrictMode><BrowserRouter><Routes>
    <Route path="/" element={<PaymentRequests />} />
    <Route path="/dashboard" element={<Navigate to="/" replace />} />
    <Route path="/payment-requests" element={<PaymentRequests />} />
    <Route path="/profile/*" element={<PaymentRequests />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes></BrowserRouter></StrictMode>,
);
