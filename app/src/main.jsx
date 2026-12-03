import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(<App />);

// App 畫面固定大小：iOS Safari 不理會 user-scalable=no，另外擋雙指縮放手勢
document.addEventListener('gesturestart', e => e.preventDefault());

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(err => console.error('Service worker 註冊失敗：', err));
  });
}
