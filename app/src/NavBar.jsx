import React, { useEffect, useRef } from 'react';
import { mountLiquidLens } from './liquidLens.ts';

const svg = children => (
  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);

export const TABS = [
  { id: 'core', label: '核心', icon: svg(<><path d="M12 3.6c.5 3.9 2.5 5.9 6.4 6.4-3.9.5-5.9 2.5-6.4 6.4-.5-3.9-2.5-5.9-6.4-6.4 3.9-.5 5.9-2.5 6.4-6.4z" /><path d="M18.2 15.6c.2 1.4.9 2.1 2.3 2.3-1.4.2-2.1.9-2.3 2.3-.2-1.4-.9-2.1-2.3-2.3 1.4-.2 2.1-.9 2.3-2.3z" /></>) },
  { id: 'brain', label: '大腦', icon: svg(<><path d="M11.2 5.3a2.6 2.6 0 0 0-4.6.9 2.9 2.9 0 0 0-2 4.4 3 3 0 0 0 .6 5 2.8 2.8 0 0 0 3.6 3 2.4 2.4 0 0 0 2.4.9z" /><path d="M12.8 5.3a2.6 2.6 0 0 1 4.6.9 2.9 2.9 0 0 1 2 4.4 3 3 0 0 1-.6 5 2.8 2.8 0 0 1-3.6 3 2.4 2.4 0 0 1-2.4.9z" /><path d="M8.3 9.6c1 .1 1.8.7 2.1 1.6M15.7 9.6c-1 .1-1.8.7-2.1 1.6M8.6 15.2c.8-.4 1.7-.3 2.3.3M15.4 15.2c-.8-.4-1.7-.3-2.3.3" /></>) },
  { id: 'todo', label: '待辦', icon: svg(<><rect x="4.5" y="4.5" width="15" height="15" rx="4.5" /><path d="M8.6 12.3l2.3 2.3 4.6-5.1" /></>) },
  { id: 'briefing', label: '情報', icon: svg(<><path d="M5 6.2c0-.9.7-1.7 1.7-1.7h7.6c.9 0 1.7.8 1.7 1.7v11.6c0 1 .8 1.7 1.7 1.7H6.7c-.9 0-1.7-.8-1.7-1.7z" /><path d="M16 9h1.8c.9 0 1.7.8 1.7 1.7v7.1a1.7 1.7 0 0 1-3.5 0" /><path d="M8 8.5h5M8 11.7h5M8 14.9h3.2" /></>) },
];

export default function NavBar({ current, onSelect }) {
  const nav = useRef(null);
  const canvas = useRef(null);

  useEffect(() => {
    if (nav.current && canvas.current) return mountLiquidLens(nav.current, canvas.current);
  }, []);

  return (
    <nav ref={nav} className="nav liquid-navigation" aria-label="主選單">
      <div className="liquid-nav-fallback" aria-hidden="true" />
      {TABS.map(tab => (
        <button key={tab.id} type="button" aria-label={tab.label} aria-current={current === tab.id ? 'page' : undefined} onClick={() => onSelect(tab.id)}>
          {tab.icon}
        </button>
      ))}
      <canvas ref={canvas} className="liquid-nav-canvas" aria-hidden="true" />
    </nav>
  );
}
