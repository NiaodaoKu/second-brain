import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

const source = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

function harness(windows = []) {
  const listeners = {};
  const calls = [];
  const self = {
    location: { origin: 'https://second-brain-tw.vercel.app' },
    addEventListener: (name, handler) => { listeners[name] = handler; },
    registration: { showNotification: async (title, options) => { calls.push({ title, options }); } },
    clients: {
      matchAll: async () => windows,
      openWindow: async url => { calls.push({ open: url }); },
    },
  };
  vm.runInNewContext(source, { self, URL, console });
  return { listeners, calls };
}

test('push event shows notification with body, tag, url and existing icon', async () => {
  const { listeners, calls } = harness();
  let pending;
  listeners.push({
    data: { json: () => ({ title: '喝水', body: '', tag: 'r1', url: '/#todo' }) },
    waitUntil: promise => { pending = promise; },
  });
  await pending;
  assert.equal(calls[0].title, '喝水');
  assert.equal(calls[0].options.body, '');
  assert.equal(calls[0].options.tag, 'r1');
  assert.equal(calls[0].options.data.url, '/#todo');
  assert.equal(calls[0].options.icon, '/icons/icon-192.png');
});

test('notification click focuses an App window and navigates to todo', async () => {
  const calls = [];
  const app = {
    url: 'https://second-brain-tw.vercel.app/#core',
    focus: async () => { calls.push('focus'); },
    navigate: async url => { calls.push(url); },
  };
  const { listeners } = harness([app]);
  let pending;
  listeners.notificationclick({
    notification: { data: { url: '/#todo' }, close: () => calls.push('close') },
    waitUntil: promise => { pending = promise; },
  });
  await pending;
  assert.deepEqual(calls, ['close', 'focus', 'https://second-brain-tw.vercel.app/#todo']);
});

test('notification click opens App when absent and rejects external destinations', async () => {
  const { listeners, calls } = harness();
  const click = async url => {
    let pending;
    listeners.notificationclick({ notification: { data: { url }, close: () => {} }, waitUntil: promise => { pending = promise; } });
    await pending;
  };
  await click('/#todo');
  assert.deepEqual(calls, [{ open: 'https://second-brain-tw.vercel.app/#todo' }]);
  await click('https://evil.example/');
  assert.equal(calls.length, 1);
});
