import React, { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, Timestamp, where } from 'firebase/firestore';
import { db } from '../firebase.js';
import { taipeiDate, shiftDate, findLatestBriefing } from '../briefing/briefingUtils.js';
import { getSettingsInfo } from '../settings/settingsApi.js';
import { reminderSummary, marketSummary, emailSummary, loadOwnerEmails } from './summaryUtils.js';
import './summary.css';

function SummaryRow({ label, href, state, data }) {
  const Row = href ? 'a' : 'div';
  return <Row className="summary-row" href={href} aria-busy={state === 'loading'}>
    <span className="summary-label">{label}</span>
    {state === 'loading' ? <span className="summary-skeleton" aria-label="載入中" /> : <span className="summary-value" title={state === 'error' ? '讀取失敗' : data.text}>{state === 'error' ? '讀取失敗' : data.text}</span>}
    {state === 'ready' && data.remaining > 0 && <span className="summary-more">還有 {data.remaining} 筆</span>}
  </Row>;
}

export default function CoreSummary({ user }) {
  const [now, setNow] = useState(Date.now);
  const today = taipeiDate(new Date(now));
  const [reminders, setReminders] = useState({ status: 'loading', items: [] });
  const [market, setMarket] = useState({ status: 'loading', result: null });
  const [emails, setEmails] = useState({ isOwner: false, status: 'loading', reports: [] });

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setReminders({ status: 'loading', items: [] });
    const q = query(collection(db, 'reminders'), where('user_id', '==', user.uid), limit(100));
    return onSnapshot(q,
      snapshot => setReminders({ status: 'ready', items: snapshot.docs.map(item => item.data()) }),
      error => { console.error('讀取提醒摘要失敗:', error); setReminders({ status: 'error', items: [] }); });
  }, [user.uid]);

  useEffect(() => {
    let generation = 0;
    setMarket({ status: 'loading', result: null });
    const unsubscribe = onSnapshot(doc(db, 'daily_news_reports', today), snapshot => {
      const request = ++generation;
      async function load() {
        try {
          const result = await findLatestBriefing(today, date => date === today
            ? Promise.resolve(snapshot.exists() ? snapshot.data() : null)
            : getDoc(doc(db, 'daily_news_reports', date)).then(item => item.exists() ? item.data() : null));
          if (request === generation) setMarket({ status: 'ready', result });
        } catch (error) {
          console.error('讀取盤勢摘要失敗:', error);
          if (request === generation) setMarket({ status: 'error', result: null });
        }
      }
      load();
    }, error => {
      generation++;
      console.error('讀取盤勢摘要失敗:', error);
      setMarket({ status: 'error', result: null });
    });
    return () => { generation++; unsubscribe(); };
  }, [today]);

  useEffect(() => {
    let active = true;
    setEmails({ isOwner: false, status: 'loading', reports: [] });
    const readEmails = () => getDocs(query(collection(db, 'daily_email_reports'),
      where('last_reported_at', '>=', Timestamp.fromDate(new Date(`${today}T00:00:00+08:00`))),
      where('last_reported_at', '<', Timestamp.fromDate(new Date(`${shiftDate(today, 1)}T00:00:00+08:00`))),
      orderBy('last_reported_at', 'desc'), limit(100)))
      .then(snapshot => snapshot.docs.map(item => item.data()));
    loadOwnerEmails({ getOwnerInfo: () => getSettingsInfo({ getToken: () => user.getIdToken() }), readEmails })
      .then(result => { if (active) setEmails(result); });
    return () => { active = false; };
  }, [user, today]);

  const reminderData = reminderSummary(reminders.items, now);
  const marketData = marketSummary(market.result, today);
  const showReminders = !(reminders.status === 'ready' && reminderData.empty);
  const showMarket = !(market.status === 'ready' && marketData.empty);
  if (!showReminders && !showMarket && !emails.isOwner) return null;
  return <section className="core-summary" aria-label="今日摘要">
    <h2>今日摘要</h2>
    {showReminders && <SummaryRow label="提醒" href="#todo" state={reminders.status} data={reminderData} />}
    {showMarket && <SummaryRow label="盤勢" href="#briefing" state={market.status} data={marketData} />}
    {emails.isOwner && <SummaryRow label="信件" state={emails.status} data={emailSummary(emails.reports, today)} />}
  </section>;
}
