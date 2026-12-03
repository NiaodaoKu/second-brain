import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import React from 'react';
import { useSession } from '../src/session.js';

const swSource = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const appSource = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const htmlSource = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function mountSessionHook(hookFn) {
  const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;
  let stateValue;
  let effectFn;
  let cleanupFn;
  let currentValue;

  const rerender = () => {
    const dispatcher = {
      useState(initial) {
        if (stateValue === undefined) {
          stateValue = typeof initial === 'function' ? initial() : initial;
        }
        const setState = next => {
          stateValue = typeof next === 'function' ? next(stateValue) : next;
          rerender();
        };
        return [stateValue, setState];
      },
      useCallback(fn) {
        return fn;
      },
      useEffect(fn) {
        if (!effectFn) effectFn = fn;
      },
    };
    const prev = internals.current;
    internals.current = dispatcher;
    try {
      currentValue = hookFn();
    } finally {
      internals.current = prev;
    }
  };

  rerender();
  if (effectFn) cleanupFn = effectFn();

  return {
    get value() {
      return currentValue;
    },
    unmount() {
      if (typeof cleanupFn === 'function') cleanupFn();
    },
  };
}

const flushMicrotasks = async () => {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
};

function loadHideSplash() {
  const start = appSource.indexOf('export const SPLASH_MIN_MS');
  const end = appSource.indexOf('function isStandalone()');
  assert.ok(start >= 0 && end > start);
  const snippet = appSource
    .slice(start, end)
    .replace(/export const /g, 'const ')
    .replace(/export function /g, 'function ');
  const context = vm.createContext({ Date, Math, setTimeout, globalThis: {} });
  vm.runInContext(`${snippet}\nglobalThis.hideSplash = hideSplash;`, context);
  return context.globalThis.hideSplash;
}

test('useSession immediately becomes signedIn when cached user exists without waiting for /api/session', async () => {
  let authCallback;
  let resolveFetch;
  const fetchCalls = [];
  const fakeUser = {
    uid: 'u-1',
    getIdToken: async () => 'token-123',
  };

  const hook = mountSessionHook(() => useSession({
    auth: {},
    onAuthStateChanged: (_auth, cb) => {
      authCallback = cb;
      return () => {};
    },
    signOut: async () => {},
    fetchImpl: (url, opts) => {
      fetchCalls.push({ url, opts });
      return new Promise(resolve => {
        resolveFetch = resolve;
      });
    },
  }));

  assert.equal(hook.value.status, 'loading');

  authCallback(fakeUser);
  assert.equal(hook.value.status, 'signedIn');
  assert.equal(hook.value.user, fakeUser);
  assert.equal(hook.value.notice, '');

  await flushMicrotasks();
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, '/api/session');
  assert.equal(hook.value.status, 'signedIn');

  resolveFetch({ ok: true, status: 200 });
  await flushMicrotasks();
  assert.equal(hook.value.status, 'signedIn');
  assert.equal(hook.value.user, fakeUser);
  hook.unmount();
});

test('useSession signs out and shows notice when background /api/session returns 401 or 403', async () => {
  for (const [status, expectedNotice] of [
    [401, '登入已失效，請重新登入'],
    [403, '此帳號尚未開放'],
  ]) {
    let authCallback;
    let resolveFetch;
    let signOutCalls = 0;
    const fakeUser = {
      uid: 'u-1',
      getIdToken: async () => 'token-123',
    };

    const hook = mountSessionHook(() => useSession({
      auth: {},
      onAuthStateChanged: (_auth, cb) => {
        authCallback = cb;
        return () => {};
      },
      signOut: async () => {
        signOutCalls++;
      },
      fetchImpl: () => new Promise(resolve => {
        resolveFetch = resolve;
      }),
    }));

    authCallback(fakeUser);
    assert.equal(hook.value.status, 'signedIn');

    await flushMicrotasks();
    resolveFetch({ ok: false, status });
    await flushMicrotasks();

    assert.equal(hook.value.status, 'signedOut');
    assert.equal(hook.value.user, null);
    assert.equal(hook.value.notice, expectedNotice);
    assert.equal(signOutCalls, 1);
    hook.unmount();
  }
});

test('useSession keeps user signedIn on network errors and 5xx responses', async t => {
  const errors = [];
  t.mock.method(console, 'error', (...args) => {
    errors.push(args);
  });

  const failureModes = [
    async () => { throw new Error('network_offline'); },
    async () => ({ ok: false, status: 500 }),
    async () => ({ ok: false, status: 503 }),
  ];

  for (const fetchImpl of failureModes) {
    let authCallback;
    let signOutCalls = 0;
    const fakeUser = {
      uid: 'u-1',
      getIdToken: async () => 'token-123',
    };

    const hook = mountSessionHook(() => useSession({
      auth: {},
      onAuthStateChanged: (_auth, cb) => {
        authCallback = cb;
        return () => {};
      },
      signOut: async () => {
        signOutCalls++;
      },
      fetchImpl,
    }));

    authCallback(fakeUser);
    assert.equal(hook.value.status, 'signedIn');
    await flushMicrotasks();

    assert.equal(hook.value.status, 'signedIn');
    assert.equal(hook.value.user, fakeUser);
    assert.equal(hook.value.notice, '');
    assert.equal(signOutCalls, 0);
    hook.unmount();
  }

  assert.equal(errors.length, 3);
});

test('useSession transitions to signedOut when there is no cached user', () => {
  let authCallback;
  const hook = mountSessionHook(() => useSession({
    auth: {},
    onAuthStateChanged: (_auth, cb) => {
      authCallback = cb;
      return () => {};
    },
    signOut: async () => {},
    fetchImpl: async () => ({ ok: true, status: 200 }),
  }));

  assert.equal(hook.value.status, 'loading');
  authCallback(null);
  assert.equal(hook.value.status, 'signedOut');
  assert.equal(hook.value.user, null);
  assert.equal(hook.value.notice, '');
  hook.unmount();
});

test('sw.js navigate returns cached / immediately and updates cache in background, or falls back to network on cache miss', async () => {
  const listeners = {};
  const ops = [];
  let cachedShell = { status: 200, body: 'cached-html' };
  let resolveNetwork;

  const self = {
    location: { origin: 'https://second-brain-tw.vercel.app' },
    addEventListener: (name, handler) => {
      listeners[name] = handler;
    },
    skipWaiting: () => {},
    clients: { claim: () => {} },
  };
  const caches = {
    match: async key => {
      ops.push({ op: 'match', key });
      return key === '/' ? cachedShell : null;
    },
    open: async name => {
      ops.push({ op: 'open', name });
      return {
        put: async (key, res) => {
          ops.push({ op: 'put', key, body: res.body });
        },
        addAll: async () => {},
      };
    },
    keys: async () => [],
    delete: async () => true,
  };
  const fetch = req => {
    ops.push({ op: 'fetch', url: req.url });
    return new Promise(resolve => {
      resolveNetwork = resolve;
    });
  };

  vm.runInNewContext(swSource, { self, caches, fetch, URL, console });

  let respondedPromise;
  let waitUntilPromise;
  listeners.fetch({
    request: { method: 'GET', url: 'https://second-brain-tw.vercel.app/#todo', mode: 'navigate' },
    respondWith: p => {
      respondedPromise = p;
    },
    waitUntil: p => {
      waitUntilPromise = p;
    },
  });

  const hitResponse = await respondedPromise;
  assert.equal(hitResponse, cachedShell);
  assert.deepEqual(ops, [
    { op: 'match', key: '/' },
    { op: 'fetch', url: 'https://second-brain-tw.vercel.app/#todo' },
  ]);

  const freshHtml = {
    ok: true,
    status: 200,
    body: 'fresh-html',
    redirected: false,
    headers: { get: () => 'text/html; charset=utf-8' },
    clone() {
      return this;
    },
  };
  resolveNetwork(freshHtml);
  await waitUntilPromise;
  assert.deepEqual(ops, [
    { op: 'match', key: '/' },
    { op: 'fetch', url: 'https://second-brain-tw.vercel.app/#todo' },
    { op: 'open', name: 'second-brain-shell-v4' },
    { op: 'put', key: '/', body: 'fresh-html' },
  ]);

  ops.length = 0;
  cachedShell = null;
  let missPromise;
  listeners.fetch({
    request: { method: 'GET', url: 'https://second-brain-tw.vercel.app/', mode: 'navigate' },
    respondWith: p => {
      missPromise = p;
    },
  });

  await flushMicrotasks();
  assert.deepEqual(ops, [
    { op: 'match', key: '/' },
    { op: 'fetch', url: 'https://second-brain-tw.vercel.app/' },
  ]);

  const networkHtml = {
    ok: true,
    status: 200,
    body: 'network-html',
    redirected: false,
    headers: { get: () => 'text/html; charset=utf-8' },
    clone() {
      return this;
    },
  };
  resolveNetwork(networkHtml);
  const missResponse = await missPromise;
  assert.equal(missResponse, networkHtml);
  assert.deepEqual(ops, [
    { op: 'match', key: '/' },
    { op: 'fetch', url: 'https://second-brain-tw.vercel.app/' },
    { op: 'open', name: 'second-brain-shell-v4' },
    { op: 'put', key: '/', body: 'network-html' },
  ]);
});

test('hideSplash waits until at least 600ms from initial paint before 200ms fade-out', () => {
  const hideSplash = loadHideSplash();
  let currentTime = 1000;
  const timers = [];
  const classes = new Set();
  let removed = false;
  const splash = {
    dataset: {},
    style: {},
    classList: {
      add: cls => classes.add(cls),
      contains: cls => classes.has(cls),
    },
    remove: () => {
      removed = true;
    },
  };

  const advance = ms => {
    currentTime += ms;
    const due = timers.filter(t => !t.done && t.runAt <= currentTime).sort((a, b) => a.runAt - b.runAt);
    for (const timer of due) {
      timer.done = true;
      timer.fn();
    }
  };

  const startTime = 1000;
  currentTime = 1150;
  hideSplash({
    element: splash,
    startTime,
    now: () => currentTime,
    setTimeoutImpl: (fn, ms) => {
      timers.push({ fn, runAt: currentTime + ms, done: false });
    },
  });

  assert.equal(classes.has('splash-out'), false);
  assert.equal(removed, false);

  advance(449);
  assert.equal(classes.has('splash-out'), false);
  assert.equal(removed, false);

  advance(1);
  assert.equal(classes.has('splash-out'), true);
  assert.equal(splash.style.opacity, '0');
  assert.equal(removed, false);

  advance(199);
  assert.equal(removed, false);

  advance(1);
  assert.equal(removed, true);
});

test('hideSplash fades out immediately when App takes longer than 600ms', () => {
  const hideSplash = loadHideSplash();
  let currentTime = 1000;
  const timers = [];
  const classes = new Set();
  let removed = false;
  const splash = {
    dataset: {},
    style: {},
    classList: {
      add: cls => classes.add(cls),
      contains: cls => classes.has(cls),
    },
    remove: () => {
      removed = true;
    },
  };

  const advance = ms => {
    currentTime += ms;
    const due = timers.filter(t => !t.done && t.runAt <= currentTime).sort((a, b) => a.runAt - b.runAt);
    for (const timer of due) {
      timer.done = true;
      timer.fn();
    }
  };

  const startTime = 1000;
  currentTime = 1850;
  hideSplash({
    element: splash,
    startTime,
    now: () => currentTime,
    setTimeoutImpl: (fn, ms) => {
      timers.push({ fn, runAt: currentTime + ms, done: false });
    },
  });

  assert.equal(classes.has('splash-out'), true);
  assert.equal(splash.style.opacity, '0');
  assert.equal(removed, false);

  advance(199);
  assert.equal(removed, false);

  advance(1);
  assert.equal(removed, true);
});

test('App.jsx lazy-loads secondary screens and index.html includes non-blocking fonts and splash', () => {
  for (const screen of ['BrainScreen', 'TodoScreen', 'BriefingScreen', 'SettingsScreen', 'TermsScreen']) {
    assert.match(appSource, new RegExp(`const ${screen} = lazy\\(withChunkReload\\(\\(\\) => import\\('./screens/${screen}\\.jsx'\\)\\)\\)`));
  }
  assert.match(appSource, /import CoreScreen from '\.\/screens\/CoreScreen\.jsx'/);
  assert.match(appSource, /import LoginScreen from '\.\/screens\/LoginScreen\.jsx'/);
  assert.doesNotMatch(appSource, /app splash/);

  assert.match(htmlSource, /rel="stylesheet"\s+media="print"\s+onload="this\.media='all'"/);
  assert.match(htmlSource, /<noscript><link [^>]*display=swap" rel="stylesheet"><\/noscript>/);
  assert.match(htmlSource, /<div id="splash"/);
  assert.match(htmlSource, /\/icons\/icon-192\.png/);
  assert.match(htmlSource, /prefers-reduced-motion:\s*reduce/);
});

test('index.html inline splash script resolves theme from localStorage or prefers-color-scheme with try/catch', () => {
  const scriptMatch = htmlSource.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch);
  const inlineScript = scriptMatch[1];

  const runInline = (prefValue, prefersLight, throwOnStorage = false) => {
    const doc = { documentElement: { dataset: {} } };
    const errors = [];
    const win = {
      matchMedia: () => ({ matches: prefersLight }),
    };
    const localStorage = {
      getItem: () => {
        if (throwOnStorage) throw new Error('storage_disabled');
        return prefValue;
      },
    };
    vm.runInNewContext(inlineScript, {
      window: win,
      document: doc,
      localStorage,
      Date,
      console: { error: err => errors.push(err) },
    });
    return { theme: doc.documentElement.dataset.theme, splashStart: win.__SPLASH_START__, errors };
  };

  assert.equal(runInline('dark', true).theme, 'dark');
  assert.equal(runInline('light', false).theme, 'light');
  assert.equal(runInline('system', true).theme, 'light');
  assert.equal(runInline('system', false).theme, 'dark');
  assert.equal(runInline(null, false).theme, 'dark');

  const thrown = runInline(null, true, true);
  assert.equal(thrown.errors.length, 1);
  assert.equal(typeof thrown.splashStart, 'number');
});


function loadWithChunkReload() {
  const start = appSource.indexOf('const CHUNK_RELOAD_KEY');
  const end = appSource.indexOf('const BrainScreen');
  assert.ok(start >= 0 && end > start);
  const snippet = appSource.slice(start, end).replace(/export function /g, 'function ');
  const context = vm.createContext({ console, Promise, globalThis: {} });
  vm.runInContext(`${snippet}\nglobalThis.withChunkReload = withChunkReload;`, context);
  return context.globalThis.withChunkReload;
}

function memoryStorage() {
  const data = new Map();
  return { getItem: k => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k) };
}

test('lazy screen reloads once when a stale chunk fails to load, then surfaces later failures', async () => {
  const withChunkReload = loadWithChunkReload();
  const storage = memoryStorage();
  let reloads = 0;
  const failing = withChunkReload(() => Promise.reject(new Error('chunk 404')), storage, () => { reloads++; });
  let settled = false;
  failing().then(() => { settled = true; }, () => { settled = true; });
  await flushMicrotasks();
  assert.equal(reloads, 1);
  assert.equal(settled, false);
  await assert.rejects(failing(), /chunk 404/);
  assert.equal(reloads, 1);
});

test('lazy screen clears the reload flag after a successful load', async () => {
  const withChunkReload = loadWithChunkReload();
  const storage = memoryStorage();
  storage.setItem('sb-chunk-reload', '1');
  const mod = { default: 'Screen' };
  assert.equal(await withChunkReload(() => Promise.resolve(mod), storage, () => assert.fail('no reload'))(), mod);
  assert.equal(storage.getItem('sb-chunk-reload'), null);
});

function loadSwFetchHandler(fetchImpl, puts) {
  const listeners = {};
  const self = { location: { origin: 'https://second-brain-tw.vercel.app' }, addEventListener: (n, h) => { listeners[n] = h; }, skipWaiting: () => {}, clients: { claim: () => {} } };
  const caches = {
    match: async key => (key === '/' ? null : null),
    open: async () => ({ put: async (key, res) => puts.push({ key, body: res.body }), addAll: async () => {} }),
    keys: async () => [], delete: async () => true,
  };
  vm.runInNewContext(swSource, { self, caches, fetch: fetchImpl, URL, console });
  return listeners.fetch;
}

test('sw.js leaves non-shell navigations to the network and never caches them as the shell', () => {
  const puts = [];
  const onFetch = loadSwFetchHandler(() => assert.fail('sw should not fetch'), puts);
  let responded = false;
  onFetch({ request: { method: 'GET', url: 'https://second-brain-tw.vercel.app/guide.html', mode: 'navigate' }, respondWith: () => { responded = true; } });
  assert.equal(responded, false);
  assert.deepEqual(puts, []);
});

test('sw.js does not cache redirected or non-HTML shell responses', async () => {
  for (const res of [
    { ok: true, redirected: true, headers: { get: () => 'text/html' }, body: 'redirected', clone() { return this; } },
    { ok: true, redirected: false, headers: { get: () => 'application/json' }, body: 'json', clone() { return this; } },
  ]) {
    const puts = [];
    const onFetch = loadSwFetchHandler(async () => res, puts);
    let responded;
    onFetch({ request: { method: 'GET', url: 'https://second-brain-tw.vercel.app/', mode: 'navigate' }, respondWith: p => { responded = p; } });
    assert.equal(await responded, res);
    assert.deepEqual(puts, []);
  }
});
