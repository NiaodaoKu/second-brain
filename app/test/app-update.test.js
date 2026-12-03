import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import React from 'react';
import viteConfig from '../vite.config.js';
import { applyUpdate, isNewVersion, useAppUpdate } from '../src/update/appUpdate.js';

const swSource = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

async function withGlobals(values, run) {
  const saved = new Map();
  for (const [key, value] of Object.entries(values)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  try {
    return await run();
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

function mountHook(hookFn) {
  const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;
  let stateValue;
  let effectFn;
  let cleanupFn;
  let currentValue;

  const dispatcher = {
    useState(initial) {
      if (stateValue === undefined) {
        stateValue = typeof initial === 'function' ? initial() : initial;
      }
      const setState = next => {
        stateValue = typeof next === 'function' ? next(stateValue) : next;
        currentValue = stateValue;
      };
      return [stateValue, setState];
    },
    useEffect(fn) {
      effectFn = fn;
    },
  };

  const prev = internals.current;
  internals.current = dispatcher;
  try {
    currentValue = hookFn();
  } finally {
    internals.current = prev;
  }

  if (effectFn) {
    cleanupFn = effectFn();
  }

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
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
};

test('isNewVersion checks non-empty string and difference from current', () => {
  assert.equal(isNewVersion('v2', 'v1'), true);
  assert.equal(isNewVersion('abc1234', 'def5678'), true);
  assert.equal(isNewVersion('v1', 'v1'), false);
  assert.equal(isNewVersion('', 'v1'), false);
  assert.equal(isNewVersion('', ''), false);
  assert.equal(isNewVersion('   ', 'v1'), false);
  assert.equal(isNewVersion(null, 'v1'), false);
  assert.equal(isNewVersion(undefined, 'v1'), false);
  assert.equal(isNewVersion(123, 'v1'), false);
  assert.equal(isNewVersion({}, 'v1'), false);
  assert.equal(isNewVersion(true, 'v1'), false);
});

test('useAppUpdate is disabled when not in PROD', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return { ok: true, status: 200, json: async () => ({ version: 'v2' }) };
  };
  const hook = mountHook(() => useAppUpdate({ prod: false, current: 'v1', fetchImpl }));
  await flushMicrotasks();
  assert.equal(hook.value, false);
  assert.equal(calls, 0);
  hook.unmount();
});

test('useAppUpdate checks on load, visibilitychange to visible, and every 10 minutes', async () => {
  const fetchCalls = [];
  let remoteVersion = 'v1';
  const fetchImpl = async (url, options) => {
    fetchCalls.push({ url, options });
    return { ok: true, status: 200, json: async () => ({ version: remoteVersion }) };
  };

  const listeners = {};
  const intervals = [];
  const clearedIntervals = [];
  const doc = {
    visibilityState: 'hidden',
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
    removeEventListener(type, fn) {
      if (listeners[type] === fn) delete listeners[type];
    },
  };

  await withGlobals({
    document: doc,
    setInterval: (fn, ms) => {
      const id = intervals.length + 1;
      intervals.push({ id, fn, ms });
      return id;
    },
    clearInterval: id => {
      clearedIntervals.push(id);
    },
  }, async () => {
    const hook = mountHook(() => useAppUpdate({ prod: true, current: 'v1', fetchImpl }));
    await flushMicrotasks();

    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, '/version.json');
    assert.deepEqual(fetchCalls[0].options, { cache: 'no-store' });
    assert.equal(hook.value, false);
    assert.equal(intervals.length, 1);
    assert.equal(intervals[0].ms, 10 * 60 * 1000);

    listeners.visibilitychange();
    await flushMicrotasks();
    assert.equal(fetchCalls.length, 1);

    doc.visibilityState = 'visible';
    listeners.visibilitychange();
    await flushMicrotasks();
    assert.equal(fetchCalls.length, 2);
    assert.equal(hook.value, false);

    remoteVersion = 'v2';
    intervals[0].fn();
    await flushMicrotasks();
    assert.equal(fetchCalls.length, 3);
    assert.equal(hook.value, true);

    hook.unmount();
    assert.equal(listeners.visibilitychange, undefined);
    assert.deepEqual(clearedIntervals, [1]);
  });
});

test('useAppUpdate silently ignores fetch failures and keeps update button hidden', async t => {
  t.mock.method(console, 'error', () => {});

  const failures = [
    async () => { throw new Error('network_down'); },
    async () => ({ ok: false, status: 500, json: async () => ({ version: 'v2' }) }),
    async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad_json'); } }),
    async () => ({ ok: true, status: 200, json: async () => ({ version: '' }) }),
    async () => ({ ok: true, status: 200, json: async () => ({}) }),
  ];

  for (const fetchImpl of failures) {
    const hook = mountHook(() => useAppUpdate({ prod: true, current: 'v1', fetchImpl }));
    await flushMicrotasks();
    assert.equal(hook.value, false);
    hook.unmount();
  }
});

test('applyUpdate awaits serviceWorker update before reloading and tolerates errors', async t => {
  t.mock.method(console, 'error', () => {});
  const steps = [];
  await withGlobals({
    navigator: {
      serviceWorker: {
        getRegistration: async () => {
          steps.push('getRegistration');
          return {
            update: async () => {
              steps.push('update');
            },
          };
        },
      },
    },
    location: {
      reload: () => {
        steps.push('reload');
      },
    },
  }, async () => {
    await applyUpdate();
  });
  assert.deepEqual(steps, ['getRegistration', 'update', 'reload']);

  const stepsOnFailure = [];
  await withGlobals({
    navigator: {
      serviceWorker: {
        getRegistration: async () => {
          stepsOnFailure.push('getRegistration');
          throw new Error('sw_error');
        },
      },
    },
    location: {
      reload: () => {
        stepsOnFailure.push('reload');
      },
    },
  }, async () => {
    await applyUpdate();
  });
  assert.deepEqual(stepsOnFailure, ['getRegistration', 'reload']);
});

test('sw.js uses v4 cache and never caches /version.json', async () => {
  assert.match(swSource, /const CACHE = 'second-brain-shell-v4'/);
  assert.match(swSource, /\/version\.json/);

  const listeners = {};
  const cacheCalls = [];
  const self = {
    location: { origin: 'https://second-brain-tw.vercel.app' },
    addEventListener: (name, handler) => {
      listeners[name] = handler;
    },
    skipWaiting: () => {},
    clients: { claim: () => {} },
  };
  const caches = {
    match: async req => {
      cacheCalls.push({ op: 'match', url: req.url });
      return null;
    },
    open: async name => {
      cacheCalls.push({ op: 'open', name });
      return {
        put: async (req, res) => {
          cacheCalls.push({ op: 'put', url: req.url, status: res.status });
        },
        addAll: async () => {},
      };
    },
    keys: async () => ['second-brain-shell-v3', 'second-brain-shell-v4'],
    delete: async key => {
      cacheCalls.push({ op: 'delete', key });
      return true;
    },
  };
  const fetch = async req => ({
    ok: true,
    status: 200,
    url: req.url,
    clone() {
      return this;
    },
  });

  vm.runInNewContext(swSource, { self, caches, fetch, URL, console });

  let versionResponded = false;
  listeners.fetch({
    request: { method: 'GET', url: 'https://second-brain-tw.vercel.app/version.json', mode: 'cors' },
    respondWith: () => {
      versionResponded = true;
    },
  });
  assert.equal(versionResponded, false);
  assert.equal(cacheCalls.length, 0);

  let assetPromise;
  listeners.fetch({
    request: { method: 'GET', url: 'https://second-brain-tw.vercel.app/assets/app.js', mode: 'cors' },
    respondWith: promise => {
      assetPromise = promise;
    },
  });
  await assetPromise;
  assert.deepEqual(cacheCalls, [
    { op: 'match', url: 'https://second-brain-tw.vercel.app/assets/app.js' },
    { op: 'open', name: 'second-brain-shell-v4' },
    { op: 'put', url: 'https://second-brain-tw.vercel.app/assets/app.js', status: 200 },
  ]);
});

test('vite.config.js defines __APP_VERSION__ and emits matching version.json on build', () => {
  const definedVersion = JSON.parse(viteConfig.define.__APP_VERSION__);
  assert.equal(typeof definedVersion, 'string');
  assert.ok(definedVersion.length > 0);

  const plugin = viteConfig.plugins.find(p => p && p.name === 'version-file');
  assert.ok(plugin);
  assert.equal(plugin.apply, 'build');

  const emitted = [];
  plugin.generateBundle.call({
    emitFile(file) {
      emitted.push(file);
    },
  });
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].type, 'asset');
  assert.equal(emitted[0].fileName, 'version.json');
  assert.deepEqual(JSON.parse(emitted[0].source), { version: definedVersion });
});

