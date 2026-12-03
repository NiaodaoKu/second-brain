import { checkSession } from './_lib/session.js';
import { sessionDeps } from './_lib/admin.js';

export default async function handler(req, res) {
  const { status, body } = await checkSession(req.headers.authorization, sessionDeps);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}
