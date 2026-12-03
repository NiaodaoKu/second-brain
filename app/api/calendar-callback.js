import { handleCalendarCallback } from './_lib/calendar.js';
import { calendarDeps } from './_lib/admin.js';

export function createHandler(deps) {
  return async function handler(req, res) {
    res.setHeader('Set-Cookie', 'cal_oauth=; HttpOnly; Secure; SameSite=Lax; Path=/api/calendar-callback; Max-Age=0');
    const host = req.headers.host;
    const origin = typeof host === 'string' ? `https://${host}` : '';
    const result = await handleCalendarCallback({ method: req.method, query: req.query, origin, cookieHeader: req.headers.cookie }, deps);
    res.statusCode = result.status;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Location', result.location);
    res.end();
  };
}

export default createHandler(calendarDeps);
