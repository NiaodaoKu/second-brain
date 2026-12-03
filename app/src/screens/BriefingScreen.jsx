import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase.js';
import { taipeiDate, shiftDate, shortDate, findLatestBriefing, displaySections, cleanMainMessage, safeSources } from '../briefing/briefingUtils.js';
import '../brain/brain.css';
import '../briefing/briefing.css';

export default function BriefingScreen() {
  const today = taipeiDate();
  const [requestedDate, setRequestedDate] = useState(null);
  const [result, setResult] = useState({ date: today, report: null });
  const [status, setStatus] = useState('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setStatus('loading');
    async function load() {
      try {
        const readReport = date => getDoc(doc(db, 'daily_news_reports', date))
          .then(snap => snap.exists() ? snap.data() : null);
        const next = requestedDate
          ? { date: requestedDate, report: await readReport(requestedDate) }
          : await findLatestBriefing(today, readReport);
        if (active) { setResult(next); setStatus('ready'); }
      } catch (error) {
        console.error('讀取每日情報失敗:', error);
        if (active) setStatus('error');
      }
    }
    load();
    return () => { active = false; };
  }, [requestedDate, today, attempt]);

  const date = requestedDate || result.date;
  const report = result.report;
  const sections = displaySections(report?.sections);
  const fallback = sections === null ? cleanMainMessage(report?.main_message) : '';
  const sources = safeSources(report?.sources);
  const market = report?.market_alert;
  const hasMarket = market && typeof market.title === 'string' && market.title.trim();
  const hasContent = sections?.length > 0 || fallback || hasMarket || sources.length > 0;

  return (
    <>
      <header className="page-head">
        <span className="eyebrow">DAILY BRIEFING</span><h1>每日情報</h1>
        {status === 'ready' && !requestedDate && report && date !== today && <p className="briefing-notice">今天的情報尚未產生，顯示 {shortDate(date)} 的內容</p>}
      </header>
      <nav className="briefing-dates" aria-label="情報日期">
        <button type="button" className="brain-btn" disabled={status === 'loading'} onClick={() => setRequestedDate(shiftDate(date, -1))}>前一天</button>
        <time dateTime={date}>{date}</time>
        <button type="button" className="brain-btn" disabled={status === 'loading' || date >= today} onClick={() => setRequestedDate(shiftDate(date, 1))}>後一天</button>
      </nav>
      {status === 'loading' && <p className="brain-state" role="status">載入中…</p>}
      {status === 'error' && <div className="brain-state" role="alert"><p>情報讀取失敗，請稍後重試。</p><button type="button" className="brain-btn" onClick={() => setAttempt(value => value + 1)}>重試</button></div>}
      {status === 'ready' && (!report || !hasContent) && <p className="brain-state">{requestedDate ? '這天沒有情報' : '目前沒有情報內容'}</p>}
      {status === 'ready' && report && hasContent && <div className="briefing-content">
        {hasMarket && <section className="briefing-card briefing-market"><h2>盤勢提醒</h2><h3>{market.title}</h3>{typeof market.summary === 'string' && <p>{market.summary}</p>}{typeof market.assessment === 'string' && <p>{market.assessment}</p>}</section>}
        {(sections || []).map(section => <section className="briefing-card" key={section.key}><h2>{section.title}</h2><ul>{section.items.map((item, index) => <li key={index}><h3>{item.title}</h3>{item.summary && <p>{item.summary}</p>}</li>)}</ul></section>)}
        {fallback && <section className="briefing-card briefing-text" aria-label="新聞重點">{fallback}</section>}
        {sources.length > 0 && <section className="briefing-card"><h2>來源</h2><ul className="briefing-sources">{sources.map((source, index) => <li key={index}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul></section>}
      </div>}
    </>
  );
}
