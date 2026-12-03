import React from 'react';

export default function EmptyBrain({ go }) {
  return (
    <section className="brain-empty" aria-label="還沒有筆記">
      <svg width="96" height="96" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="var(--c3)" strokeWidth="0.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2.8l7.9 4.6v9.2L12 21.2l-7.9-4.6V7.4z" /><circle cx="12" cy="12" r="3.2" /><path d="M12 2.8v3.4M12 17.8v3.4" /></svg>
      <span className="brain-eyebrow accent">EMPTY</span>
      <h2>大腦還是空的</h2>
      <p>丟給 Second Brain 的東西，都會自動分類整理在這裡。先從一件小事開始，例如說一句想記住的話：「蒂卡波湖可以看星空」。</p>
      <button type="button" className="brain-btn primary wide" onClick={() => go('core')}>記下第一筆</button>
    </section>
  );
}
