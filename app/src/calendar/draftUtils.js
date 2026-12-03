const MAX_TITLE = 200;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function validDate(value) {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function shiftDate(date, days) {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

export function draftToForm(draft) {
  if (draft.allDay) {
    return { title: draft.title, allDay: true, startDate: draft.start, startTime: '09:00', endDate: shiftDate(draft.end, -1), endTime: '10:00' };
  }
  return {
    title: draft.title, allDay: false,
    startDate: draft.start.slice(0, 10), startTime: draft.start.slice(11, 16),
    endDate: draft.end.slice(0, 10), endTime: draft.end.slice(11, 16),
  };
}

export function formToEvent(form) {
  const title = String(form.title ?? '').trim();
  if (!title || title.length > MAX_TITLE) return { error: 'title' };
  if (!validDate(form.startDate) || !validDate(form.endDate)) return { error: 'date' };
  if (form.allDay) {
    if (form.endDate < form.startDate) return { error: 'range' };
    return { event: { title, allDay: true, start: form.startDate, end: shiftDate(form.endDate, 1) } };
  }
  if (!TIME.test(form.startTime) || !TIME.test(form.endTime)) return { error: 'time' };
  const start = `${form.startDate}T${form.startTime}:00+08:00`;
  const end = `${form.endDate}T${form.endTime}:00+08:00`;
  if (Date.parse(end) <= Date.parse(start)) return { error: 'range' };
  return { event: { title, allDay: false, start, end } };
}

export const FORM_ERRORS = {
  title: '標題需要 1 到 200 個字。',
  date: '請填入正確的日期。',
  time: '請填入正確的時間。',
  range: '結束要晚於開始。',
};

export const CALENDAR_ERRORS = {
  auth: '登入已失效，請到設定登出後重新登入。',
  invalid: '內容不符合規則：開始不可早於今天、也要在 2 年內，結束要晚於開始。',
  error: '沒有加入成功，內容還在，請再試一次。',
  reconnect: '請到 設定 重新連結 Google 行事曆',
};

const storageKey = id => `sb-cal-draft:${id}`;

export function loadCardState(id, storage = globalThis.sessionStorage) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(storageKey(id));
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (saved && typeof saved.requestId === 'string') return saved;
  } catch (error) {
    console.error('讀取行事曆卡片狀態失敗：', error);
  }
  return null;
}

export function saveCardState(id, state, storage = globalThis.sessionStorage) {
  if (!storage) return;
  try {
    storage.setItem(storageKey(id), JSON.stringify(state));
  } catch (error) {
    console.error('儲存行事曆卡片狀態失敗：', error);
  }
}
