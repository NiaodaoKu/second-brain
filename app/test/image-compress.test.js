import test from 'node:test';
import assert from 'node:assert/strict';
import {
  targetSize, encodeWithin, checkFile, stripDataUrl, MAX_PDF_BYTES, MAX_SOURCE_BYTES,
} from '../src/chat/imageCompress.js';

test('targetSize scales long edge down, never up, keeps ratio', () => {
  assert.deepEqual(targetSize(4000, 3000, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(targetSize(3000, 4000, 1600), { width: 1200, height: 1600 });
  assert.deepEqual(targetSize(800, 600, 1600), { width: 800, height: 600 });
  assert.deepEqual(targetSize(1000, 1, 240), { width: 240, height: 1 });
  assert.deepEqual(targetSize(0, 0, 240), { width: 0, height: 0 });
});

test('encodeWithin picks first quality that fits', async () => {
  const calls = [];
  const encode = async (w, h, q) => { calls.push([w, h, q]); return { size: q <= 0.66 ? 100 : 999 }; };
  const r = await encodeWithin({ width: 4000, height: 3000, maxEdge: 1600, maxBytes: 300, encode });
  assert.equal(r.width, 1600);
  assert.equal(r.blob.size, 100);
  assert.deepEqual(calls.map(c => c[2]), [0.82, 0.74, 0.66]);
});

test('encodeWithin shrinks by 0.8 when quality alone is not enough, then gives up', async () => {
  const sizes = [];
  const encode = async (w, h) => { sizes.push(w); return { size: w <= 1000 ? 1 : 10_000 }; };
  const r = await encodeWithin({ width: 2000, height: 1000, maxEdge: 1600, maxBytes: 100, encode });
  assert.deepEqual([...new Set(sizes)], [1600, 1280, 1024, 819]);
  assert.equal(r.width, 819);

  const never = await encodeWithin({ width: 2000, height: 1000, maxEdge: 1600, maxBytes: 100, rounds: 3, encode: async () => ({ size: 10_000 }) });
  assert.equal(never, null);
});

test('checkFile rejects wrong type and oversized files', () => {
  assert.equal(checkFile({ type: 'image/png', size: 1000 }), null);
  assert.equal(checkFile({ type: 'application/pdf', size: MAX_PDF_BYTES }), null);
  assert.equal(checkFile({ type: 'application/pdf', size: MAX_PDF_BYTES + 1 }).code, 'pdf_too_large');
  assert.equal(checkFile({ type: 'image/jpeg', size: MAX_SOURCE_BYTES + 1 }).code, 'file_too_large');
  assert.equal(checkFile({ type: 'text/plain', size: 1 }).code, 'unsupported_type');
  assert.equal(checkFile({ type: '', size: 1 }).code, 'unsupported_type');
});

test('stripDataUrl removes the data: prefix', () => {
  assert.equal(stripDataUrl('data:image/jpeg;base64,AAAA'), 'AAAA');
  assert.equal(stripDataUrl('AAAA'), 'AAAA');
});
