import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { beforeEach, test } from 'node:test';
import { allowedOrigin, decryptToken, encryptToken, handleCalendar, handleCalendarCallback } from '../api/_lib/calendar.js';
import { createHandler as createCalendarHandler } from '../api/calendar.js';
import { createHandler as createCallbackHandler } from '../api/calendar-callback.js';
import { addCalendarEvent } from '../src/calendar/calendarApi.js';
import { draftToForm, formToEvent, loadCardState, saveCardState } from '../src/calendar/draftUtils.js';

const origin = 'https://second-brain-tw.vercel.app';
const key = randomBytes(32).toString('base64');
const readScope = 'https://www.googleapis.com/auth/calendar.readonly';
const eventsScope = 'https://www.googleapis.com/auth/calendar.events';
const scope = `${readScope} ${eventsScope}`;
const now = new Date('2026-11-10T16:30:00.000Z');
const secret = 'synthetic-client-secret';
const refreshToken = 'synthetic-refresh-token';
const accessToken = 'synthetic-access-token';

function fixture(overrides = {}) {
  const states = new Map();
  const tokens = new Map();
  const fetches = [];
  const responses = [];
  const deps = {
    verifyIdToken: async value => {
      if (value !== 'valid') throw Object.assign(new Error('expired'), { code: 'auth/id-token-expired' });
      return { uid: 'member-1', email: 'member@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
    },
    isAllowedEmail: async () => true,
    clientId: () => 'synthetic-client-id', clientSecret: () => secret, key: () => key, now: () => now,
    saveState: async (id, value) => { states.set(id, value); },
    consumeState: async id => { const value = states.get(id); states.delete(id); return value; },
    getToken: async uid => tokens.get(uid),
    saveToken: async (uid, value) => { tokens.set(uid, value); },
    deleteToken: async uid => { tokens.delete(uid); },
    fetchImpl: async (url, options) => {
      fetches.push({ url: String(url), options });
      const response = responses.shift();
      if (!response) throw new Error('unmocked Google request');
      const ok = response.ok ?? (response.status ? response.status >= 200 && response.status < 300 : true);
      return { ok, status: response.status ?? (ok ? 200 : 500), json: async () => response.data || {} };
    },
    ...overrides,
  };
  return { deps, states, tokens, fetches, responses };
}

const call = (deps, action, authHeader = 'Bearer valid', requestOrigin = origin) => handleCalendar({ method: 'POST', authHeader, body: { action }, origin: requestOrigin }, deps);
const callback = (deps, query, requestOrigin = origin, cookieHeader = '') => handleCalendarCallback({ method: 'GET', query, origin: requestOrigin, cookieHeader }, deps);
beforeEach(t => t.mock.method(console, 'error', () => {}));

test('AES-256-GCM roundtrip uses random IV and stores no plaintext', () => {
  const bytes = Buffer.from(key, 'base64');
  const first = encryptToken(refreshToken, bytes);
  const second = encryptToken(refreshToken, bytes);
  assert.equal(decryptToken(first, bytes), refreshToken);
  assert.notDeepEqual(first, second);
  assert.equal(JSON.stringify(first).includes(refreshToken), false);
  assert.deepEqual(Object.keys(first).sort(), ['data', 'iv', 'tag']);
});

test('start authenticates, binds a one-time state, and uses only allowed exact HTTPS origins', async () => {
  const f = fixture();
  assert.equal((await call(f.deps, 'start', '')).status, 401);
  assert.equal((await call(f.deps, 'start', 'Bearer bad')).status, 401);
  assert.equal(f.states.size, 0);
  for (const bad of ['http://second-brain-tw.vercel.app', 'https://second-brain-tw.vercel.app.evil.test', 'https://evil.test', 'https://second-brain-git-a-pinopingpong-7734s-projects.vercel.app.evil.test']) {
    assert.equal(allowedOrigin(bad), false);
    assert.equal((await call(f.deps, 'start', 'Bearer valid', bad)).status, 400);
  }
  const preview = 'https://second-brain-git-calendar-pinopingpong-7734s-projects.vercel.app';
  assert.equal(allowedOrigin(preview), true);
  const result = await call(f.deps, 'start', 'Bearer valid', preview);
  assert.equal(result.status, 200);
  const url = new URL(result.body.url);
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('redirect_uri'), `${preview}/api/calendar-callback`);
  assert.equal(url.searchParams.get('scope'), scope);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'consent');
  assert.equal(url.searchParams.get('include_granted_scopes'), 'true');
  assert.equal(f.states.get(url.searchParams.get('state')).user_id, 'member-1');
  assert.equal(f.states.get(url.searchParams.get('state')).origin, preview);
});

test('callback rejects absent, expired, mismatched, denied and replayed states', async () => {
  const f = fixture();
  assert.equal((await callback(f.deps, { state: randomBytes(32).toString('base64url'), code: 'code' })).location, '/#settings?calendar=error');
  const start = await call(f.deps, 'start');
  const state = new URL(start.body.url).searchParams.get('state');
  f.states.get(state).created_at = new Date(now.getTime() - 600001);
  assert.equal((await callback(f.deps, { state, code: 'code' })).location, '/#settings?calendar=error');
  assert.equal(f.states.has(state), false);
  const next = new URL((await call(f.deps, 'start')).body.url).searchParams.get('state');
  assert.equal((await callback(f.deps, { state: next, code: 'code' }, 'https://second-brain-git-a-pinopingpong-7734s-projects.vercel.app')).location, '/#settings?calendar=error');
  assert.equal((await callback(f.deps, { state: next, code: 'code' })).location, '/#settings?calendar=error');
  const denied = new URL((await call(f.deps, 'start')).body.url).searchParams.get('state');
  assert.equal((await callback(f.deps, { state: denied, error: 'access_denied' })).location, '/#settings?calendar=error');
  assert.equal(f.fetches.length, 0);
});

test('callback stores only encrypted refresh token and redirects without secrets', async () => {
  const f = fixture();
  const start = await call(f.deps, 'start');
  const state = new URL(start.body.url).searchParams.get('state');
  f.responses.push({ data: { access_token: accessToken, refresh_token: refreshToken, scope } });
  const result = await callback(f.deps, { state, code: 'synthetic-code' }, origin, start.cookie.split(';')[0]);
  assert.equal(result.location, '/#settings?calendar=connected');
  assert.equal(f.states.size, 0);
  assert.equal(f.tokens.size, 1);
  assert.deepEqual(Object.keys(f.tokens.get('member-1')).sort(), ['created_at', 'enc', 'scope']);
  assert.equal(decryptToken(f.tokens.get('member-1').enc, Buffer.from(key, 'base64')), refreshToken);
  assert.equal(JSON.stringify(f.tokens.get('member-1')).includes(refreshToken), false);
  assert.equal(JSON.stringify(result).includes('synthetic-'), false);
  assert.equal(f.fetches[0].options.body.includes('redirect_uri='), true);
});

test('events use Taipei day boundaries, return only allowed event fields, and handle invalid_grant', async () => {
  const f = fixture();
  f.tokens.set('member-1', { enc: encryptToken(refreshToken, Buffer.from(key, 'base64')) });
  f.responses.push({ data: { access_token: accessToken } }, { data: { items: [{ id: 'primary@example.com', primary: true, selected: true }] } }, { data: { items: [{ id: 'one', summary: 'Meeting', start: { dateTime: '2026-11-11T09:00:00+08:00' }, end: { dateTime: '2026-11-11T10:00:00+08:00' }, location: 'Office', description: 'private' }, { id: 'two', start: { date: '2026-11-11' }, end: { date: '2026-11-12' } }] } });
  const result = await call(f.deps, 'events');
  assert.deepEqual(result.body.events, [
    { id: 'two', title: '未命名行程', start: '2026-11-11', end: '2026-11-12', allDay: true },
    { id: 'one', title: 'Meeting', start: '2026-11-11T09:00:00+08:00', end: '2026-11-11T10:00:00+08:00', allDay: false, location: 'Office' },
  ]);
  const url = new URL(f.fetches[2].url);
  assert.equal(url.pathname, '/calendar/v3/calendars/primary%40example.com/events');
  assert.equal(url.searchParams.get('timeMin'), '2026-11-11T00:00:00+08:00');
  assert.equal(url.searchParams.get('timeMax'), '2026-11-12T00:00:00+08:00');
  assert.equal(url.searchParams.get('timeZone'), 'Asia/Taipei');
  assert.equal(url.searchParams.get('maxResults'), '20');
  assert.equal(url.searchParams.get('singleEvents'), 'true');
  assert.equal(url.searchParams.get('orderBy'), 'startTime');
  f.responses.push({ ok: false, data: { error: 'invalid_grant' } });
  assert.deepEqual((await call(f.deps, 'events')).body, { status: 'reconnect' });
  assert.equal(f.tokens.size, 0);
});

test('events merge every selected calendar, skip hidden ones, dedupe, and sort by start', async () => {
  const f = fixture();
  f.tokens.set('member-1', { enc: encryptToken(refreshToken, Buffer.from(key, 'base64')) });
  f.responses.push(
    { data: { access_token: accessToken } },
    { data: { items: [{ id: 'me@example.com', primary: true, selected: true }, { id: 'school#group', selected: true }, { id: 'hidden-cal', selected: false }] } },
    { data: { items: [{ id: 'late', summary: 'Late', start: { dateTime: '2026-11-11T15:00:00+08:00' }, end: { dateTime: '2026-11-11T16:00:00+08:00' } }, { id: 'gone', status: 'cancelled', start: { dateTime: '2026-11-11T08:00:00+08:00' } }] } },
    { data: { items: [{ id: 'early', summary: 'Early', start: { dateTime: '2026-11-11T09:00:00+08:00' }, end: { dateTime: '2026-11-11T10:00:00+08:00' } }, { id: 'late', summary: 'Late', start: { dateTime: '2026-11-11T15:00:00+08:00' } }] } },
  );
  const result = await call(f.deps, 'events');
  assert.deepEqual(result.body.events.map(event => event.id), ['early', 'late']);
  assert.equal(f.fetches.length, 4);
  assert.equal(new URL(f.fetches[1].url).pathname, '/calendar/v3/users/me/calendarList');
  assert.equal(new URL(f.fetches[3].url).pathname, '/calendar/v3/calendars/school%23group/events');
  assert.equal(f.fetches.some(item => item.url.includes('hidden-cal')), false);
});

test('events still return when one calendar fails, and fail only when all fail', async () => {
  const f = fixture();
  f.tokens.set('member-1', { enc: encryptToken(refreshToken, Buffer.from(key, 'base64')) });
  const list = { data: { items: [{ id: 'a', primary: true, selected: true }, { id: 'b', selected: true }] } };
  f.responses.push({ data: { access_token: accessToken } }, list, { ok: false }, { data: { items: [{ id: 'x', summary: 'X', start: { dateTime: '2026-11-11T09:00:00+08:00' } }] } });
  assert.deepEqual((await call(f.deps, 'events')).body.events.map(event => event.id), ['x']);
  f.responses.push({ data: { access_token: accessToken } }, list, { ok: false }, { ok: false });
  assert.equal((await call(f.deps, 'events')).status, 503);
});

test('disconnect revokes and deletes even when Google revoke fails', async () => {
  const f = fixture();
  f.tokens.set('member-1', { enc: encryptToken(refreshToken, Buffer.from(key, 'base64')) });
  f.responses.push({ ok: false });
  assert.deepEqual((await call(f.deps, 'disconnect')).body, { connected: false });
  assert.equal(f.tokens.size, 0);
  assert.equal(f.fetches[0].url, 'https://oauth2.googleapis.com/revoke');
});

test('configuration, authentication, and failures do not expose secrets in responses or console', async t => {
  const logs = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));
  const f = fixture({ fetchImpl: async () => { throw new Error(`private ${refreshToken} ${secret}`); } });
  assert.deepEqual(await call(f.deps, 'status', ''), { status: 401, body: { error: 'missing_token' } });
  assert.equal((await call(f.deps, 'status', 'Bearer bad')).status, 401);
  assert.equal((await call(fixture({ isAllowedEmail: async () => false }).deps, 'status')).status, 403);
  assert.deepEqual(await call(fixture({ key: () => '' }).deps, 'status'), { status: 503, body: { error: 'calendar_unconfigured' } });
  f.tokens.set('member-1', { enc: encryptToken(refreshToken, Buffer.from(key, 'base64')) });
  const result = await call(f.deps, 'events');
  assert.equal(result.status, 503);
  assert.equal(JSON.stringify({ result, logs }).includes(refreshToken), false);
  assert.equal(JSON.stringify({ result, logs }).includes(secret), false);
});

test('HTTP routes send no-store and callback redirects without a bearer header', async () => {
  const f = fixture();
  const run = async (handler, req) => {
    const output = { headers: {} };
    const res = { setHeader: (key, value) => { output.headers[key] = value; }, end: body => { output.body = body; } };
    await handler(req, res);
    return { ...output, status: res.statusCode };
  };
  const start = await run(createCalendarHandler(f.deps), { method: 'POST', headers: { host: 'second-brain-tw.vercel.app', authorization: 'Bearer valid' }, body: '{"action":"start"}' });
  const state = new URL(JSON.parse(start.body).url).searchParams.get('state');
  assert.equal(start.headers['Cache-Control'], 'no-store');
  f.responses.push({ data: { refresh_token: refreshToken, scope } });
  const done = await run(createCallbackHandler(f.deps), { method: 'GET', headers: { host: 'second-brain-tw.vercel.app', cookie: start.headers['Set-Cookie'].split(';')[0] }, query: { state, code: 'synthetic-code' } });
  assert.equal(done.headers.Location, '/#settings?calendar=connected');
  assert.equal(done.headers['Cache-Control'], 'no-store');
});

const clearedCookie = 'cal_oauth=; HttpOnly; Secure; SameSite=Lax; Path=/api/calendar-callback; Max-Age=0';
async function http(handler, req) {
  const output = { headers: {} };
  const res = { setHeader: (name, value) => { output.headers[name] = value; }, end: body => { output.body = body; } };
  await handler(req, res);
  return { ...output, status: res.statusCode };
}
async function begin(f) {
  const start = await http(createCalendarHandler(f.deps), { method: 'POST', headers: { host: 'second-brain-tw.vercel.app', authorization: 'Bearer valid' }, body: { action: 'start' } });
  const url = new URL(JSON.parse(start.body).url);
  return { start, url, state: url.searchParams.get('state'), cookie: start.headers['Set-Cookie'].split(';')[0] };
}
const finish = (f, flow, overrides = {}) => http(createCallbackHandler(f.deps), {
  method: 'GET', headers: { host: 'second-brain-tw.vercel.app', cookie: flow.cookie },
  query: { state: flow.state, code: 'synthetic-code' }, ...overrides,
});

test('HTTP start binds a fresh browser nonce and S256 challenge without exposing verifier', async () => {
  const f = fixture();
  const first = await begin(f);
  const saved = f.states.get(first.state);
  assert.match(first.start.headers['Set-Cookie'], /^cal_oauth=[A-Za-z0-9_-]{43}; HttpOnly; Secure; SameSite=Lax; Path=\/api\/calendar-callback; Max-Age=600$/);
  assert.equal(saved.nonce_hash, createHash('sha256').update(first.cookie.slice('cal_oauth='.length)).digest('hex'));
  assert.match(saved.code_verifier, /^[A-Za-z0-9._~-]{43,128}$/);
  assert.equal(first.url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(first.url.searchParams.get('code_challenge'), createHash('sha256').update(saved.code_verifier).digest('base64url'));
  assert.equal(first.start.body.includes(saved.code_verifier), false);
  assert.equal(first.start.body.includes(first.cookie.slice('cal_oauth='.length)), false);
  const second = await begin(f);
  assert.notEqual(first.cookie, second.cookie);
  assert.notEqual(saved.code_verifier, f.states.get(second.state).code_verifier);
});

for (const kind of ['missing cookie', 'wrong cookie', 'malformed cookie', 'duplicate cookie', 'missing state', 'unknown state', 'expired state', 'future state', 'wrong origin', 'denied', 'missing code', 'malformed query', 'wrong method', 'unconfigured', 'state read failure', 'legacy state', 'invalid verifier']) {
  test(`HTTP callback rejects ${kind}, clears cookie, never exchanges or saves`, async () => {
    const f = fixture();
    const flow = await begin(f);
    const saved = f.states.get(flow.state);
    const req = { headers: { host: 'second-brain-tw.vercel.app', cookie: flow.cookie }, query: { state: flow.state, code: 'synthetic-code' } };
    if (kind === 'missing cookie') delete req.headers.cookie;
    if (kind === 'wrong cookie') req.headers.cookie = `cal_oauth=${randomBytes(32).toString('base64url')}`;
    if (kind === 'malformed cookie') req.headers.cookie = 'cal_oauth=%invalid';
    if (kind === 'duplicate cookie') req.headers.cookie = `${flow.cookie}; ${flow.cookie}`;
    if (kind === 'missing state') delete req.query.state;
    if (kind === 'unknown state') req.query.state = randomBytes(32).toString('base64url');
    if (kind === 'expired state') saved.created_at = new Date(now.getTime() - 600001);
    if (kind === 'future state') saved.created_at = new Date(now.getTime() + 1);
    if (kind === 'wrong origin') req.headers.host = 'second-brain-git-other-pinopingpong-7734s-projects.vercel.app';
    if (kind === 'denied') req.query.error = 'access_denied';
    if (kind === 'missing code') delete req.query.code;
    if (kind === 'malformed query') req.query.state = [flow.state];
    if (kind === 'wrong method') req.method = 'POST';
    if (kind === 'unconfigured') f.deps.key = () => '';
    if (kind === 'state read failure') f.deps.consumeState = async () => { throw new Error('synthetic failure'); };
    if (kind === 'legacy state') delete saved.nonce_hash;
    if (kind === 'invalid verifier') saved.code_verifier = 'short';
    const result = await finish(f, flow, req);
    assert.equal(result.headers.Location, '/#settings?calendar=error');
    assert.equal(result.headers['Set-Cookie'], clearedCookie);
    assert.equal(f.fetches.length, 0);
    assert.equal(f.tokens.size, 0);
  });
}

for (const kind of ['success', 'Google rejection', 'missing refresh token', 'missing scope', 'missing events scope', 'missing readonly scope', 'fetch failure', 'save failure']) {
  test(`HTTP matching cookie: ${kind} clears cookie and sends stored PKCE verifier`, async () => {
    const f = fixture();
    const flow = await begin(f);
    const verifier = f.states.get(flow.state).code_verifier;
    f.responses.push({
      ok: kind !== 'Google rejection',
      data: {
        refresh_token: refreshToken,
        scope,
        ...(kind === 'missing refresh token' ? { refresh_token: undefined } : {}),
        ...(kind === 'missing scope' ? { scope: '' } : {}),
        ...(kind === 'missing events scope' ? { scope: readScope } : {}),
        ...(kind === 'missing readonly scope' ? { scope: eventsScope } : {}),
      },
    });
    if (kind === 'fetch failure') f.deps.fetchImpl = async (url, options) => { f.fetches.push({ url, options }); throw new Error('synthetic failure'); };
    if (kind === 'save failure') f.deps.saveToken = async () => { throw new Error('synthetic failure'); };
    const result = await finish(f, flow, { headers: { host: 'second-brain-tw.vercel.app', cookie: `other=value; ${flow.cookie}; another=value` } });
    assert.equal(result.headers.Location, `/#settings?calendar=${kind === 'success' ? 'connected' : 'error'}`);
    assert.equal(result.headers['Set-Cookie'], clearedCookie);
    assert.equal(new URLSearchParams(f.fetches[0].options.body).get('code_verifier'), verifier);
    assert.equal(f.tokens.size, kind === 'success' ? 1 : 0);
    assert.equal(f.states.size, 0);
    if (kind === 'success') assert.equal(decryptToken(f.tokens.get('member-1').enc, Buffer.from(key, 'base64')), refreshToken);
    const replay = await finish(f, flow);
    assert.equal(replay.headers.Location, '/#settings?calendar=error');
    assert.equal(replay.headers['Set-Cookie'], clearedCookie);
    assert.equal(f.fetches.length, 1);
  });
}

const addCall = (deps, body, authHeader = 'Bearer valid') => handleCalendar({ method: 'POST', authHeader, body, origin }, deps);
const validTimedEvent = { title: ' 專題會議 ', allDay: false, start: '2026-11-11T14:00:00+08:00', end: '2026-11-11T15:00:00+08:00' };
const validAllDayEvent = { title: '校慶', allDay: true, start: '2026-11-21', end: '2026-11-22' };

test('add validates requestId, event fields, Taipei today floor, and 2-year ceiling with 400', async () => {
  const f = fixture();
  f.tokens.set('member-1', { enc: encryptToken(refreshToken, Buffer.from(key, 'base64')), scope });
  const badBodies = [
    { action: 'add' },
    { action: 'add', requestId: 'req-12345678' },
    { action: 'add', requestId: 'short', event: validTimedEvent },
    { action: 'add', requestId: 'bad space 123', event: validTimedEvent },
    { action: 'add', requestId: 'a'.repeat(65), event: validTimedEvent },
    { action: 'add', requestId: 'req-12345678', event: validTimedEvent, uid: 'attacker' },
    { action: 'add', requestId: 'req-12345678', event: null },
    { action: 'add', requestId: 'req-12345678', event: [] },
    { action: 'add', requestId: 'req-12345678', event: { ...validTimedEvent, extra: true } },
    { action: 'add', requestId: 'req-12345678', event: { title: 'x', allDay: false, start: validTimedEvent.start } },
    { action: 'add', requestId: 'req-12345678', event: { ...validTimedEvent, title: '   ' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validTimedEvent, title: 'a'.repeat(201) } },
    { action: 'add', requestId: 'req-12345678', event: { ...validTimedEvent, allDay: 'no' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validAllDayEvent, start: '2026-11-21T00:00:00+08:00' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validAllDayEvent, start: '2026-02-29', end: '2026-03-01' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validAllDayEvent, start: '2026-11-21', end: '2026-11-21' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validAllDayEvent, start: '2026-11-21', end: '2026-11-20' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validAllDayEvent, start: '2026-11-10', end: '2026-11-11' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validAllDayEvent, start: '2028-11-12', end: '2028-11-13' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validTimedEvent, start: '2026-11-11T14:00:00Z' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validTimedEvent, start: '2026-11-11' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validTimedEvent, end: '2026-11-11T14:00:00+08:00' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validTimedEvent, end: '2026-11-11T13:00:00+08:00' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validTimedEvent, start: '2026-11-10T23:59:59+08:00', end: '2026-11-11T01:00:00+08:00' } },
    { action: 'add', requestId: 'req-12345678', event: { ...validTimedEvent, start: '2028-11-11T00:30:01+08:00', end: '2028-11-11T01:30:01+08:00' } },
  ];
  for (const body of badBodies) {
    assert.deepEqual(await addCall(f.deps, body), { status: 400, body: { error: 'invalid_request' } }, JSON.stringify(body));
  }
  assert.equal(f.fetches.length, 0);
});

test('add returns not_connected when no token and needs_reconnect when events scope is missing or insufficient', async () => {
  const f = fixture();
  const reqBody = { action: 'add', requestId: 'req-12345678', event: validTimedEvent };
  assert.deepEqual(await addCall(f.deps, reqBody), { status: 200, body: { status: 'not_connected' } });
  assert.equal(f.fetches.length, 0);

  f.tokens.set('member-1', { enc: encryptToken(refreshToken, Buffer.from(key, 'base64')), scope: readScope });
  assert.deepEqual(await addCall(f.deps, reqBody), { status: 200, body: { status: 'needs_reconnect' } });
  assert.equal(f.fetches.length, 0);

  f.tokens.set('member-1', { enc: encryptToken(refreshToken, Buffer.from(key, 'base64')) });
  assert.deepEqual(await addCall(f.deps, reqBody), { status: 200, body: { status: 'needs_reconnect' } });
  assert.equal(f.fetches.length, 0);

  f.tokens.set('member-1', { enc: encryptToken(refreshToken, Buffer.from(key, 'base64')), scope });
  f.responses.push(
    { data: { access_token: accessToken } },
    { ok: false, status: 403, data: { error: { errors: [{ reason: 'insufficientPermissions' }] } } },
  );
  assert.deepEqual(await addCall(f.deps, reqBody), { status: 200, body: { status: 'needs_reconnect' } });

  f.responses.push({ ok: false, status: 400, data: { error: 'invalid_grant' } });
  assert.deepEqual(await addCall(f.deps, reqBody), { status: 200, body: { status: 'needs_reconnect' } });
  assert.equal(f.tokens.size, 0);
});

test('add writes timed and all-day events to primary calendar with base32hex id and treats 409 as duplicate success', async () => {
  const f = fixture();
  f.tokens.set('member-1', { enc: encryptToken(refreshToken, Buffer.from(key, 'base64')), scope });
  f.responses.push(
    { data: { access_token: accessToken } },
    { status: 200, data: { id: 'evt1', htmlLink: 'https://www.google.com/calendar/event?eid=1' } },
  );
  const timedRes = await addCall(f.deps, { action: 'add', requestId: 'req-12345678', event: validTimedEvent });
  assert.deepEqual(timedRes, { status: 200, body: { ok: true, htmlLink: 'https://www.google.com/calendar/event?eid=1' } });
  assert.equal(f.fetches[1].url, 'https://www.googleapis.com/calendar/v3/calendars/primary/events');
  const timedPayload = JSON.parse(f.fetches[1].options.body);
  assert.match(timedPayload.id, /^[0-9a-v]{5,1024}$/);
  assert.equal(timedPayload.summary, '專題會議');
  assert.deepEqual(timedPayload.start, { dateTime: '2026-11-11T14:00:00+08:00', timeZone: 'Asia/Taipei' });
  assert.deepEqual(timedPayload.end, { dateTime: '2026-11-11T15:00:00+08:00', timeZone: 'Asia/Taipei' });

  f.responses.push(
    { data: { access_token: accessToken } },
    { ok: false, status: 409, data: { error: { code: 409 } } },
  );
  const dupRes = await addCall(f.deps, { action: 'add', requestId: 'req-12345678', event: validTimedEvent });
  assert.deepEqual(dupRes, { status: 200, body: { ok: true, duplicate: true } });
  assert.equal(JSON.parse(f.fetches[3].options.body).id, timedPayload.id);

  f.responses.push(
    { data: { access_token: accessToken } },
    { status: 200, data: { id: 'evt2', htmlLink: 'https://www.google.com/calendar/event?eid=2' } },
  );
  const allDayRes = await addCall(f.deps, { action: 'add', requestId: 'req-87654321', event: validAllDayEvent });
  assert.deepEqual(allDayRes, { status: 200, body: { ok: true, htmlLink: 'https://www.google.com/calendar/event?eid=2' } });
  const allDayPayload = JSON.parse(f.fetches[5].options.body);
  assert.match(allDayPayload.id, /^[0-9a-v]{5,1024}$/);
  assert.notEqual(allDayPayload.id, timedPayload.id);
  assert.deepEqual(allDayPayload.start, { date: '2026-11-21' });
  assert.deepEqual(allDayPayload.end, { date: '2026-11-22' });
});

test('addCalendarEvent client and draftUtils convert form state and map responses', async () => {
  const allDayForm = draftToForm({ title: '校慶', allDay: true, start: '2026-11-21', end: '2026-11-22' });
  assert.deepEqual(allDayForm, { title: '校慶', allDay: true, startDate: '2026-11-21', startTime: '09:00', endDate: '2026-11-21', endTime: '10:00' });
  assert.deepEqual(formToEvent(allDayForm), { event: { title: '校慶', allDay: true, start: '2026-11-21', end: '2026-11-22' } });

  const timedForm = draftToForm({ title: '開會', allDay: false, start: '2026-11-21T14:00:00+08:00', end: '2026-11-21T15:30:00+08:00' });
  assert.deepEqual(timedForm, { title: '開會', allDay: false, startDate: '2026-11-21', startTime: '14:00', endDate: '2026-11-21', endTime: '15:30' });
  assert.deepEqual(formToEvent(timedForm), { event: { title: '開會', allDay: false, start: '2026-11-21T14:00:00+08:00', end: '2026-11-21T15:30:00+08:00' } });
  assert.deepEqual(formToEvent({ ...timedForm, title: ' ' }), { error: 'title' });
  assert.deepEqual(formToEvent({ ...timedForm, startDate: 'bad' }), { error: 'date' });
  assert.deepEqual(formToEvent({ ...timedForm, startTime: '25:00' }), { error: 'time' });
  assert.deepEqual(formToEvent({ ...timedForm, endTime: '13:00' }), { error: 'range' });

  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(loadCardState('c1', storage), null);
  saveCardState('c1', { requestId: 'req-12345678', status: 'added' }, storage);
  assert.deepEqual(loadCardState('c1', storage), { requestId: 'req-12345678', status: 'added' });

  const ok = await addCalendarEvent(
    { requestId: 'req-12345678', event: validAllDayEvent },
    { getToken: async () => 'tok', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }) },
  );
  assert.deepEqual(ok, { kind: 'ok', data: { ok: true } });
  const invalid = await addCalendarEvent(
    { requestId: 'req-12345678', event: validAllDayEvent },
    { getToken: async () => 'tok', fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({}) }) },
  );
  assert.deepEqual(invalid, { kind: 'invalid' });
  const authErr = await addCalendarEvent(
    { requestId: 'req-12345678', event: validAllDayEvent },
    { getToken: async () => 'tok', fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }) },
  );
  assert.deepEqual(authErr, { kind: 'auth' });
});
