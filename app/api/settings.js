import { handleSettings } from './_lib/settings.js';
import { settingsDeps } from './_lib/admin.js';

export const config = { maxDuration: 30 };

export function createHandler(deps) {
  return async function handler(req, res) {
    const send = (status, body) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(body));
    };
    try {
      if (!['GET', 'POST'].includes(req.method)) {
        res.setHeader('Allow', 'GET, POST');
        return send(405, { error: 'method_not_allowed' });
      }
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { body = undefined; }
      }
      const result = await handleSettings({ method: req.method, authHeader: req.headers.authorization, body }, deps);
      send(result.status, result.body);
    } catch (error) {
      console.error('通知設定 API 失敗:', error);
      send(500, { error: 'server_error' });
    }
  };
}

export default createHandler(settingsDeps);
