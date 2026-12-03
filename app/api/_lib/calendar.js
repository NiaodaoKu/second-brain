import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { checkSession } from './session.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const CALENDARS_URL = 'https://www.googleapis.com/calendar/v3/calendars';
const CALENDAR_LIST_URL = 'https://www.googleapis.com/calendar/v3/users/me/calendarList';
const MAX_CALENDARS = 10;
const READ_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const SCOPE = `${READ_SCOPE} ${EVENTS_SCOPE}`;
const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const MAX_TITLE = 200;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?\+08:00$/;
const BASE32HEX = '0123456789abcdefghijklmnopqrstuv';
const STATE_LIFETIME = 10 * 60 * 1000;
const PREVIEW_HOST = /^second-brain-git-[a-z0-9-]+-pinopingpong-7734s-projects\.vercel\.app$/;

export function allowedOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname === 'second-brain-tw.vercel.app' || PREVIEW_HOST.test(url.hostname)) &&
      url.origin === origin;
  } catch { return false; }
}

export function encryptionKey(encoded) {
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return null;
  const key = Buffer.from(encoded, 'base64');
  return key.length === 32 && key.toString('base64') === encoded ? key : null;
}

export function encryptToken(token, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

export function decryptToken(enc, key) {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(enc.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(enc.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(enc.data, 'base64')), decipher.final()]).toString('utf8');
}

const failure = (status, error) => ({ status, body: { error } });
const oauthCookie = (nonce, maxAge) => `cal_oauth=${nonce}; HttpOnly; Secure; SameSite=Lax; Path=/api/calendar-callback; Max-Age=${maxAge}`;
const oauthRedirect = result => ({ status: 302, location: `/#settings?calendar=${result}` });
const errorType = error => ['TypeError', 'SyntaxError', 'AbortError'].includes(error?.name) ? error.name : 'unknown';

export function isDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const isDateTime = value => typeof value === 'string' && DATETIME_PATTERN.test(value) && isDate(value.slice(0, 10)) && !Number.isNaN(Date.parse(value));
export const taipeiDate = ms => new Date(ms + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);
export const taipeiIso = ms => `${new Date(ms + TAIPEI_OFFSET_MS).toISOString().slice(0, 19)}+08:00`;

export function addDays(date, days) {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

function parseAddRequest(body, now) {
  const { requestId, event } = body;
  if (typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId)) return null;
  if (!event || typeof event !== 'object' || Array.isArray(event) || Object.keys(event).sort().join() !== 'allDay,end,start,title') return null;
  const { allDay, start, end } = event;
  if (typeof event.title !== 'string' || typeof allDay !== 'boolean') return null;
  const title = event.title.trim();
  if (!title || title.length > MAX_TITLE) return null;
  const today = taipeiDate(now.getTime());
  const limit = new Date(now.getTime());
  limit.setUTCFullYear(limit.getUTCFullYear() + 2);
  if (allDay) {
    if (!isDate(start) || !isDate(end) || end <= start || start < today || start > taipeiDate(limit.getTime())) return null;
  } else if (!isDateTime(start) || !isDateTime(end) || Date.parse(end) <= Date.parse(start) ||
      Date.parse(start) < Date.parse(`${today}T00:00:00+08:00`) || Date.parse(start) > limit.getTime()) return null;
  return { requestId, event: { title, allDay, start, end } };
}

function eventId(uid, requestId) {
  let value = 0;
  let bits = 0;
  let id = '';
  for (const byte of createHash('sha256').update(`${uid}:${requestId}`).digest()) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      id += BASE32HEX[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return id;
}

async function addEvent({ uid, request, accessToken }, deps) {
  try {
    const { title, allDay, start, end } = request.event;
    const zone = { timeZone: 'Asia/Taipei' };
    const payload = {
      id: eventId(uid, request.requestId),
      summary: title,
      start: allDay ? { date: start } : { dateTime: start, ...zone },
      end: allDay ? { date: end } : { dateTime: end, ...zone },
    };
    const response = await deps.fetchImpl(`${CALENDARS_URL}/primary/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (response.status === 409) return { status: 200, body: { ok: true, duplicate: true } };
    if (!response.ok) {
      let reason;
      try { reason = (await response.json())?.error?.errors?.[0]?.reason; }
      catch (error) { console.error('Calendar add error body unreadable:', errorType(error)); }
      if (response.status === 403 && reason === 'insufficientPermissions') return { status: 200, body: { status: 'needs_reconnect' } };
      return failure(503, 'calendar_unavailable');
    }
    const data = await response.json();
    return { status: 200, body: { ok: true, ...(typeof data?.htmlLink === 'string' && data.htmlLink.startsWith('https://') ? { htmlLink: data.htmlLink } : {}) } };
  } catch (error) {
    console.error('Calendar add failed:', errorType(error));
    return failure(503, 'calendar_unavailable');
  }
}

async function tokenRequest(params, fetchImpl) {
  const response = await fetchImpl(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() });
  const data = await response.json();
  return { ok: response.ok, data };
}

export async function handleCalendar({ method, authHeader, body, origin }, deps) {
  if (method !== 'POST') return failure(405, 'method_not_allowed');
  const session = await checkSession(authHeader, deps);
  if (session.status !== 200) return session;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return failure(400, 'invalid_request');
  let addRequest = null;
  if (body.action === 'add') {
    addRequest = Object.keys(body).length === 3 ? parseAddRequest(body, deps.now()) : null;
    if (!addRequest) return failure(400, 'invalid_request');
  } else if (Object.keys(body).length !== 1 || !['start', 'status', 'events', 'disconnect'].includes(body.action)) return failure(400, 'invalid_request');
  const clientId = deps.clientId();
  const clientSecret = deps.clientSecret();
  const key = encryptionKey(deps.key());
  if (!clientId || !clientSecret || !key) return failure(503, 'calendar_unconfigured');
  const uid = session.body.uid;
  try {
    if (body.action === 'start') {
      if (!allowedOrigin(origin)) return failure(400, 'invalid_origin');
      const state = randomBytes(32).toString('base64url');
      const nonce = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      await deps.saveState(state, { user_id: uid, origin, created_at: deps.now(), nonce_hash: createHash('sha256').update(nonce).digest('hex'), code_verifier: verifier });
      const url = new URL(AUTH_URL);
      url.search = new URLSearchParams({ client_id: clientId, redirect_uri: `${origin}/api/calendar-callback`, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state, code_challenge: challenge, code_challenge_method: 'S256' }).toString();
      return { status: 200, body: { url: url.toString() }, cookie: oauthCookie(nonce, 600) };
    }
    if (body.action === 'status') return { status: 200, body: { connected: !!(await deps.getToken(uid)) } };
    const stored = await deps.getToken(uid);
    if (!stored) return ['events', 'add'].includes(body.action) ? { status: 200, body: { status: 'not_connected' } } : { status: 200, body: { connected: false } };
    if (body.action === 'disconnect') {
      try {
        const refreshToken = decryptToken(stored.enc, key);
        const response = await deps.fetchImpl(REVOKE_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refreshToken }).toString() });
        if (!response.ok) console.error('Calendar revoke failed:', 'http_error');
      } catch (error) { console.error('Calendar revoke failed:', errorType(error)); }
      await deps.deleteToken(uid);
      return { status: 200, body: { connected: false } };
    }
    if (addRequest && !(typeof stored.scope === 'string' && stored.scope.split(' ').includes(EVENTS_SCOPE))) return { status: 200, body: { status: 'needs_reconnect' } };
    const refreshToken = decryptToken(stored.enc, key);
    const refreshed = await tokenRequest({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }, deps.fetchImpl);
    if (!refreshed.ok && refreshed.data?.error === 'invalid_grant') {
      await deps.deleteToken(uid);
      return { status: 200, body: { status: addRequest ? 'needs_reconnect' : 'reconnect' } };
    }
    if (!refreshed.ok || !refreshed.data?.access_token) return failure(503, 'calendar_unavailable');
    if (addRequest) return await addEvent({ uid, request: addRequest, accessToken: refreshed.data.access_token }, deps);
    const taipei = new Date(deps.now().getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const nextDay = new Date(`${taipei}T00:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const headers = { Authorization: `Bearer ${refreshed.data.access_token}` };
    const listUrl = new URL(CALENDAR_LIST_URL);
    listUrl.search = new URLSearchParams({ minAccessRole: 'reader', maxResults: '50' }).toString();
    const listResponse = await deps.fetchImpl(listUrl, { headers });
    if (!listResponse.ok) return failure(503, 'calendar_unavailable');
    const listData = await listResponse.json();
    const calendarIds = (Array.isArray(listData.items) ? listData.items : [])
      .filter(item => typeof item?.id === 'string' && (item.selected || item.primary) && !item.deleted)
      .map(item => item.id).slice(0, MAX_CALENDARS);
    if (!calendarIds.length) calendarIds.push('primary');
    const params = new URLSearchParams({ timeMin: `${taipei}T00:00:00+08:00`, timeMax: `${nextDay.toISOString().slice(0, 10)}T00:00:00+08:00`, singleEvents: 'true', orderBy: 'startTime', maxResults: '20', timeZone: 'Asia/Taipei' }).toString();
    const results = await Promise.all(calendarIds.map(async id => {
      const url = new URL(`${CALENDARS_URL}/${encodeURIComponent(id)}/events`);
      url.search = params;
      const response = await deps.fetchImpl(url, { headers });
      if (!response.ok) return null;
      const data = await response.json();
      return Array.isArray(data.items) ? data.items : [];
    }));
    if (results.every(items => items === null)) return failure(503, 'calendar_unavailable');
    const seen = new Set();
    const events = results.flatMap(items => items || [])
      .filter(item => item?.id && item.status !== 'cancelled' && !seen.has(item.id) && seen.add(item.id))
      .map(item => ({
        id: item.id, title: item.summary || '未命名行程', start: item.start?.dateTime || item.start?.date,
        end: item.end?.dateTime || item.end?.date, allDay: !!item.start?.date,
        ...(item.location ? { location: item.location } : {}),
      }))
      .sort((a, b) => (b.allDay - a.allDay) || (Date.parse(a.start) - Date.parse(b.start)))
      .slice(0, 20);
    return { status: 200, body: { events } };
  } catch (error) {
    console.error('Calendar operation failed:', errorType(error));
    return failure(503, 'calendar_unavailable');
  }
}

export async function handleCalendarCallback({ method, query, origin, cookieHeader }, deps) {
  if (method !== 'GET') return oauthRedirect('error');
  const clientId = deps.clientId();
  const clientSecret = deps.clientSecret();
  const key = encryptionKey(deps.key());
  if (!clientId || !clientSecret || !key) return oauthRedirect('error');
  const { state, code, error: oauthError } = query || {};
  if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state)) return oauthRedirect('error');
  try {
    const saved = await deps.consumeState(state);
    const createdAt = saved?.created_at?.toDate?.() || saved?.created_at;
    const cookies = typeof cookieHeader === 'string' ? cookieHeader.split(';').map(value => value.trim()).filter(value => value.startsWith('cal_oauth=')) : [];
    const nonce = cookies.length === 1 ? cookies[0].slice('cal_oauth='.length) : '';
    if (!/^[A-Za-z0-9_-]{43}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(saved?.nonce_hash) ||
        !timingSafeEqual(createHash('sha256').update(nonce).digest(), Buffer.from(saved.nonce_hash, 'hex')) ||
        typeof saved?.code_verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(saved.code_verifier)) return oauthRedirect('error');
    if (!saved?.user_id || !allowedOrigin(saved.origin) || saved.origin !== origin ||
        !(createdAt instanceof Date) || deps.now().getTime() - createdAt.getTime() > STATE_LIFETIME ||
        deps.now().getTime() < createdAt.getTime() || oauthError || typeof code !== 'string' || !code) return oauthRedirect('error');
    const result = await tokenRequest({ code, code_verifier: saved.code_verifier, client_id: clientId, client_secret: clientSecret, redirect_uri: `${saved.origin}/api/calendar-callback`, grant_type: 'authorization_code' }, deps.fetchImpl);
    if (!result.ok || !result.data?.refresh_token || ![READ_SCOPE, EVENTS_SCOPE].every(scope => result.data?.scope?.split(' ').includes(scope))) return oauthRedirect('error');
    await deps.saveToken(saved.user_id, { enc: encryptToken(result.data.refresh_token, key), scope: result.data.scope, created_at: deps.now() });
    return oauthRedirect('connected');
  } catch (error) {
    console.error('Calendar callback failed:', errorType(error));
    return oauthRedirect('error');
  }
}
