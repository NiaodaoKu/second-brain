export function taipeiDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const value = type => parts.find(part => part.type === type).value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function shiftDate(date, days) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function shortDate(date) {
  const [, month, day] = date.split('-');
  return `${Number(month)}/${Number(day)}`;
}

export async function findLatestBriefing(date, readReport) {
  for (let offset = 0; offset <= 7; offset++) {
    const candidate = shiftDate(date, -offset);
    try {
      const report = await readReport(candidate);
      if (report) return { date: candidate, report };
    } catch (error) {
      throw new Error(`讀取 ${candidate} 情報失敗：${error.message}`, { cause: error });
    }
  }
  return { date, report: null };
}

export function displaySections(sections) {
  if (!sections || typeof sections !== 'object' || Array.isArray(sections) ||
      !['interviews', 'ai', 'finance'].some(key => Array.isArray(sections[key]))) return null;
  return [['interviews', '科技人物訪談'], ['ai', 'AI 與科技'], ['finance', '財經焦點']].flatMap(([key, title]) => {
    if (!Array.isArray(sections[key])) return [];
    const items = sections[key].filter(item => item && typeof item.title === 'string' && item.title.trim())
      .map(item => ({ title: item.title, summary: typeof item.summary === 'string' ? item.summary : '' }));
    return items.length ? [{ key, title, items }] : [];
  });
}

export function cleanMainMessage(message) {
  return typeof message === 'string' ? message.replace(/\*\*/g, '').replace(/<@[^>]*>/g, '').trim() : '';
}

export function safeSources(sources) {
  if (!Array.isArray(sources)) return [];
  return sources.flatMap(source => {
    if (typeof source?.url !== 'string') return [];
    try {
      const url = new URL(source.url);
      if (!['http:', 'https:'].includes(url.protocol)) return [];
      return [{ title: typeof source.title === 'string' && source.title ? source.title : url.hostname, url: url.href }];
    } catch {
      return [];
    }
  });
}
