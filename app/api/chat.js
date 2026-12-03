import { handleChat } from './_lib/chat.js';
import { chatDeps } from './_lib/admin.js';

export const config = { maxDuration: 60 };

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
    const send = (status, body, timing) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      if (timing) res.setHeader('Server-Timing', Object.entries(timing).map(([name, ms]) => `${name};dur=${ms}`).join(', '));
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return send(405, { error: 'method_not_allowed' });
    }
    const parsed = parseBody(req.body);
    let streaming = false;
    const onProgress = parsed?.stream === true
      ? event => {
        if (streaming) return;
        streaming = true;
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.write(`${JSON.stringify({ type: 'progress', action: event.action })}\n`);
        res.flush?.();
      }
      : undefined;
    const { status, body, timing } = await handleChat({ authHeader: req.headers.authorization, body: parsed, onProgress }, deps);
    if (!streaming) return send(status, body, timing);
    res.write(`${JSON.stringify({ type: 'final', status, body })}\n`);
    res.end();
  };
}

export default createHandler(chatDeps);
