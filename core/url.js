const dnsPromises = require('node:dns').promises;
const net = require('node:net');

const USER_URL_TIMEOUT_MS = 10_000;
const USER_URL_MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;

function isBlockedIPv4Parts(parts) {
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function parseIPv6Groups(ip) {
  let text = ip.split('%')[0];
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = tail.split('.').map(Number);
    text = `${text.slice(0, lastColon + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = text.split('::');
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length > 1 && halves[1] ? halves[1].split(':') : [];
  const missing = halves.length > 1 ? 8 - head.length - rest.length : 0;
  const groups = [...head, ...Array(missing).fill('0'), ...rest].map(g => parseInt(g, 16));
  return groups.length === 8 && groups.every(Number.isInteger) ? groups : null;
}

function isBlockedPrivateAddress(address) {
  if (!address) return true;
  const ip = String(address).replace(/^\[|\]$/g, '').toLowerCase();
  const family = net.isIP(ip.split('%')[0]);
  if (family === 4) return isBlockedIPv4Parts(ip.split('.').map(Number));
  if (family !== 6) return true;

  const g = parseIPv6Groups(ip);
  if (!g) return true;
  if (g.every(x => x === 0)) return true;
  if (g.slice(0, 7).every(x => x === 0) && g[7] === 1) return true;
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  if ((g[0] & 0xffc0) === 0xfe80) return true;
  const embedded = [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255];
  if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return isBlockedIPv4Parts(embedded);
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every(x => x === 0)) return isBlockedIPv4Parts(embedded);
  return false;
}

async function assertSafeUserUrl(rawUrl, { lookup = (host, opts) => dnsPromises.lookup(host, opts) } = {}) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (_) {
    throw new Error('URL 格式無效');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('只允許下載 https:// URL');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    throw new Error('不允許下載 localhost URL');
  }

  if (net.isIP(hostname)) {
    if (isBlockedPrivateAddress(hostname)) {
      throw new Error('不允許下載 private IP URL');
    }
    return parsed.toString();
  }

  const addresses = await lookup(hostname, { all: true });
  if (addresses.some(({ address }) => isBlockedPrivateAddress(address))) {
    throw new Error('不允許下載解析到 private IP 的 URL');
  }

  return parsed.toString();
}

async function fetchUserUrl(rawUrl, options = {}, { lookup, fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), USER_URL_TIMEOUT_MS);

  try {
    let currentUrl = rawUrl;
    for (let redirects = 0; ; redirects++) {
      const safeUrl = await assertSafeUserUrl(currentUrl, { lookup });
      const res = await fetchImpl(safeUrl, { ...options, redirect: 'manual', signal: controller.signal });
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (location) {
        if (res.body && typeof res.body.cancel === 'function') res.body.cancel().catch(() => {});
        if (redirects >= MAX_REDIRECTS) throw new Error('轉址次數過多');
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }
      const contentLength = Number(res.headers.get('content-length') || 0);
      if (contentLength > USER_URL_MAX_BYTES) {
        throw new Error('下載內容超過 5MB');
      }
      return res;
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('下載逾時');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

// 邊讀邊計算大小並自己計時：fetchUserUrl 的計時只涵蓋到回應標頭，內容可能被慢慢傳或傳得很大
async function readLimitedBytes(res, { maxBytes = USER_URL_MAX_BYTES, timeoutMs = USER_URL_TIMEOUT_MS, truncate = false } = {}) {
  const tooLarge = () => new Error(maxBytes === USER_URL_MAX_BYTES ? '下載內容超過 5MB' : '下載內容超過上限');
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length <= maxBytes) return buffer;
    if (truncate) return buffer.subarray(0, maxBytes);
    throw tooLarge();
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; reader.cancel().catch(() => {}); }, timeoutMs);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (timedOut) throw new Error('下載逾時');
      if (done) break;
      const chunk = Buffer.from(value);
      if (total + chunk.length > maxBytes) {
        reader.cancel().catch(() => {});
        if (!truncate) throw tooLarge();
        chunks.push(chunk.subarray(0, maxBytes - total));
        total = maxBytes;
        break;
      }
      chunks.push(chunk);
      total += chunk.length;
    }
  } finally {
    clearTimeout(timer);
  }
  return Buffer.concat(chunks, total);
}

async function readLimitedArrayBuffer(res, options) {
  const buffer = await readLimitedBytes(res, options);
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length);
}

async function readLimitedText(res, options) {
  return (await readLimitedBytes(res, options)).toString('utf8');
}

// 網頁標題與描述都在開頭，只讀前 512KB
const METADATA_MAX_BYTES = 512 * 1024;

async function fetchUrlMetadata(url, deps = {}) {
  try {
    const res = await fetchUserUrl(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }, deps);
    const html = await readLimitedText(res, { maxBytes: METADATA_MAX_BYTES, truncate: true });

    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i) || html.match(/<meta[^>]*property="og:title"[^>]*content="([^"]+)"/i);
    const descMatch = html.match(/<meta[^>]*name="description"[^>]*content="([^"]+)"/i) || html.match(/<meta[^>]*property="og:description"[^>]*content="([^"]+)"/i);

    return {
      title: titleMatch ? titleMatch[1].trim() : '',
      desc: descMatch ? descMatch[1].trim() : ''
    };
  } catch (e) {
    console.error('抓取網頁失敗:', e.message);
    return null;
  }
}

module.exports = {
  USER_URL_TIMEOUT_MS, USER_URL_MAX_BYTES, MAX_REDIRECTS,
  isBlockedPrivateAddress, assertSafeUserUrl, fetchUserUrl, readLimitedArrayBuffer, readLimitedText, fetchUrlMetadata,
};
