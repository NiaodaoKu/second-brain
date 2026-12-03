import { handleChatAway } from './_lib/chat-away.js';
import { chatAwayDeps } from './_lib/admin.js';

function parseBody(raw) {
  if (typeof raw !== 'string') return raw;
  try { return JSON.parse(raw); } catch { return undefined; }
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'method_not_allowed' }));
  }
  const result = await handleChatAway({ authHeader: req.headers.authorization, body: parseBody(req.body) }, chatAwayDeps);
  res.statusCode = result.status;
  res.end(JSON.stringify(result.body));
}
