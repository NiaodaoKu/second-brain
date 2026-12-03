const assert = require('node:assert/strict');
const { isBlockedPrivateAddress, assertSafeUserUrl, fetchUserUrl, fetchUrlMetadata, MAX_REDIRECTS } = require('../core/url');

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const res = (status, headers = {}, body = '') => ({
  status,
  headers: { get: name => headers[name.toLowerCase()] ?? null },
  body: null,
  text: async () => body,
  arrayBuffer: async () => new TextEncoder().encode(body).buffer,
});

(async () => {
  const blocked = [
    '0.0.0.0', '0.1.2.3', '10.0.0.1', '10.255.255.255', '100.64.0.1', '100.127.255.255', '127.0.0.1', '127.8.8.8',
    '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '::', '::1', '0:0:0:0:0:0:0:1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'febf::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:a00:1', '::ffff:192.168.0.1', '::ffff:169.254.169.254',
    '[::1]', '', 'not-an-ip',
  ];
  for (const address of blocked) assert.equal(isBlockedPrivateAddress(address), true, `should block ${address}`);

  const allowed = [
    '8.8.8.8', '93.184.216.34', '100.63.255.255', '100.128.0.1', '172.15.255.255', '172.32.0.1',
    '169.253.1.1', '192.169.0.1', '11.0.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '::ffff:808:808', 'fbff::1', 'fec0::1',
  ];
  for (const address of allowed) assert.equal(isBlockedPrivateAddress(address), false, `should allow ${address}`);

  assert.equal(await assertSafeUserUrl('https://example.com/a', { lookup: publicLookup }), 'https://example.com/a');
  await assert.rejects(() => assertSafeUserUrl('http://example.com', { lookup: publicLookup }), /https/);
  await assert.rejects(() => assertSafeUserUrl('https://localhost/x', { lookup: publicLookup }), /localhost/);
  await assert.rejects(() => assertSafeUserUrl('https://a.localhost/x', { lookup: publicLookup }), /localhost/);
  await assert.rejects(() => assertSafeUserUrl('https://169.254.169.254/latest', { lookup: publicLookup }), /private/);
  await assert.rejects(() => assertSafeUserUrl('https://[::1]/', { lookup: publicLookup }), /private/);
  await assert.rejects(() => assertSafeUserUrl('https://[::ffff:127.0.0.1]/', { lookup: publicLookup }), /private/);
  await assert.rejects(() => assertSafeUserUrl('https://[fd00::1]/', { lookup: publicLookup }), /private/);
  await assert.rejects(
    () => assertSafeUserUrl('https://evil.example/', { lookup: async () => [{ address: '8.8.8.8' }, { address: '10.0.0.5' }] }),
    /private/,
  );
  await assert.rejects(() => assertSafeUserUrl('not a url', { lookup: publicLookup }), /URL/);

  {
    const seen = [];
    const fetchImpl = async (url, options) => {
      seen.push({ url, redirect: options.redirect });
      return seen.length === 1 ? res(302, { location: '/next' }) : res(200, {}, 'ok');
    };
    const out = await fetchUserUrl('https://example.com/start', {}, { lookup: publicLookup, fetchImpl });
    assert.equal(await out.text(), 'ok');
    assert.deepEqual(seen, [
      { url: 'https://example.com/start', redirect: 'manual' },
      { url: 'https://example.com/next', redirect: 'manual' },
    ]);
  }

  {
    const seen = [];
    const fetchImpl = async url => { seen.push(url); return res(301, { location: 'https://169.254.169.254/latest/meta-data' }); };
    await assert.rejects(() => fetchUserUrl('https://example.com/', {}, { lookup: publicLookup, fetchImpl }), /private/);
    assert.deepEqual(seen, ['https://example.com/']);
  }

  {
    const lookup = async host => [{ address: host === 'internal.example' ? '10.1.1.1' : '8.8.8.8' }];
    const seen = [];
    const fetchImpl = async url => { seen.push(url); return res(302, { location: 'https://internal.example/x' }); };
    await assert.rejects(() => fetchUserUrl('https://example.com/', {}, { lookup, fetchImpl }), /private/);
    assert.equal(seen.length, 1);
  }

  {
    let count = 0;
    const fetchImpl = async () => { count++; return res(302, { location: `https://example.com/${count}` }); };
    await assert.rejects(() => fetchUserUrl('https://example.com/', {}, { lookup: publicLookup, fetchImpl }), /轉址次數過多/);
    assert.equal(count, MAX_REDIRECTS + 1);
  }

  {
    let count = 0;
    const fetchImpl = async () => { count++; return count <= MAX_REDIRECTS ? res(302, { location: `https://example.com/${count}` }) : res(200, {}, 'done'); };
    const out = await fetchUserUrl('https://example.com/', {}, { lookup: publicLookup, fetchImpl });
    assert.equal(await out.text(), 'done');
  }

  await assert.rejects(
    () => fetchUserUrl('https://example.com/', {}, { lookup: publicLookup, fetchImpl: async () => res(200, { 'content-length': String(6 * 1024 * 1024) }) }),
    /5MB/,
  );

  {
    const html = '<html><head><title> 標題 </title><meta name="description" content="描述"></head></html>';
    const meta = await fetchUrlMetadata('https://example.com/', { lookup: publicLookup, fetchImpl: async () => res(200, {}, html) });
    assert.deepEqual(meta, { title: '標題', desc: '描述' });
    const origError = console.error;
    console.error = () => {};
    try {
      assert.equal(await fetchUrlMetadata('https://10.0.0.1/', { lookup: publicLookup, fetchImpl: async () => res(200) }), null);
    } finally {
      console.error = origError;
    }
  }

  console.log('core-url tests passed');
})().catch(err => { console.error(err); process.exit(1); });

(async () => {
  const { readLimitedText, readLimitedArrayBuffer } = require('../core/url');
  const streamRes = chunks => ({ body: new ReadableStream({ start(c) { chunks.forEach(x => c.enqueue(new TextEncoder().encode(x))); c.close(); } }) });
  assert.equal(await readLimitedText(streamRes(['ab', 'cd'])), 'abcd');
  await assert.rejects(() => readLimitedText(streamRes(['abc', 'def']), { maxBytes: 4 }), /上限/);
  assert.equal(await readLimitedText(streamRes(['abc', 'def']), { maxBytes: 4, truncate: true }), 'abcd');
  assert.equal((await readLimitedArrayBuffer(streamRes(['xyz']))).byteLength, 3);
  const slow = { body: new ReadableStream({ pull() { return new Promise(() => {}); } }) };
  await assert.rejects(() => readLimitedText(slow, { timeoutMs: 50 }), /逾時/);
  console.log('readLimited stream tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
