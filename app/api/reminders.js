import { handleReminders } from './_lib/reminders.js';
import { remindersDeps } from './_lib/admin.js';

export const config = { maxDuration: 30 };

function parseBody(raw) {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function createHandler(deps) {
  return async function handler(req, res) {
    const send = (status, body) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'PATCH' && req.method !== 'DELETE') {
      res.setHeader('Allow', 'PATCH, DELETE');
      return send(405, { error: 'method_not_allowed' });
    }
    const { status, body } = await handleReminders({ method: req.method, authHeader: req.headers.authorization, body: parseBody(req.body) }, deps);
    send(status, body);
  };
}

export default createHandler(remindersDeps);
