import { handleCalendar } from './_lib/calendar.js';
import { calendarDeps } from './_lib/admin.js';

export const config = { maxDuration: 30 };

function parseBody(raw) {
  if (typeof raw !== 'string') return raw;
  try { return JSON.parse(raw); } catch { return undefined; }
}

export function createHandler(deps) {
  return async function handler(req, res) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const host = req.headers.host;
    const origin = typeof host === 'string' ? `https://${host}` : '';
    const result = await handleCalendar({ method: req.method, authHeader: req.headers.authorization,
      body: parseBody(req.body), origin: req.headers.origin && req.headers.origin !== origin ? '' : origin }, deps);
    if (result.cookie) res.setHeader('Set-Cookie', result.cookie);
    res.statusCode = result.status;
    res.end(JSON.stringify(result.body));
  };
}

export default createHandler(calendarDeps);
