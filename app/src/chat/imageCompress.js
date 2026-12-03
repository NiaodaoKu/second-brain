export const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
export const MAX_PDF_BYTES = 3_000_000;
export const IMAGE_MAX_EDGE = 1600;
export const IMAGE_MAX_BYTES = 300_000;
export const THUMB_MAX_EDGE = 240;
export const THUMB_MAX_BYTES = 15_000;
const QUALITIES = [0.82, 0.74, 0.66, 0.58, 0.5];
const MAX_ROUNDS = 5;
const SHRINK = 0.8;

export class AttachmentError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function targetSize(width, height, maxEdge) {
  const edge = Math.max(width, height);
  if (!(edge > 0)) return { width: 0, height: 0 };
  const scale = Math.min(1, maxEdge / edge);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export async function encodeWithin({ width, height, maxEdge, maxBytes, qualities = QUALITIES, rounds = MAX_ROUNDS, encode }) {
  let edge = maxEdge;
  for (let round = 0; round < rounds; round++) {
    const size = targetSize(width, height, edge);
    let last = null;
    for (const quality of qualities) {
      last = await encode(size.width, size.height, quality);
      if (last.size <= maxBytes) return { ...size, blob: last };
    }
    edge = Math.floor(Math.max(size.width, size.height) * SHRINK);
    if (edge < 1) break;
  }
  return null;
}

export function checkFile(file) {
  const type = file?.type || '';
  if (type === 'application/pdf') {
    if (file.size > MAX_PDF_BYTES) return new AttachmentError('pdf_too_large', 'PDF 超過 3MB，無法處理');
    return null;
  }
  if (type.startsWith('image/')) {
    if (file.size > MAX_SOURCE_BYTES) return new AttachmentError('file_too_large', '圖片超過 25MB，無法處理');
    return null;
  }
  return new AttachmentError('unsupported_type', '只支援圖片或 PDF');
}

export function stripDataUrl(dataUrl) {
  const i = dataUrl.indexOf(',');
  return i === -1 ? dataUrl : dataUrl.slice(i + 1);
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
    } catch { /* fall through to <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode_failed'));
      el.src = url;
    });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new AttachmentError('unreadable', '這個格式無法讀取');
  }
}

function canvasEncoder(source) {
  return (width, height, quality) => new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('encode_failed'))), 'image/jpeg', quality);
  });
}

export async function prepareAttachment(file) {
  const problem = checkFile(file);
  if (problem) throw problem;

  if (file.type === 'application/pdf') {
    const data = stripDataUrl(await readAsDataUrl(file));
    return { kind: 'pdf', mimeType: 'application/pdf', data, name: (file.name || 'file.pdf').slice(0, 120) };
  }

  const img = await decodeImage(file);
  try {
    if (!(img.width > 0 && img.height > 0)) throw new AttachmentError('unreadable', '這個格式無法讀取');
    const encode = canvasEncoder(img.source);
    const main = await encodeWithin({ width: img.width, height: img.height, maxEdge: IMAGE_MAX_EDGE, maxBytes: IMAGE_MAX_BYTES, encode });
    if (!main) throw new AttachmentError('too_large', '圖片壓縮後仍太大');
    const thumb = await encodeWithin({ width: img.width, height: img.height, maxEdge: THUMB_MAX_EDGE, maxBytes: THUMB_MAX_BYTES, encode });
    if (!thumb) throw new AttachmentError('too_large', '圖片壓縮後仍太大');
    const [data, thumbData] = await Promise.all([readAsDataUrl(main.blob), readAsDataUrl(thumb.blob)]);
    return {
      kind: 'image', mimeType: 'image/jpeg',
      data: stripDataUrl(data), thumb: stripDataUrl(thumbData),
      width: main.width, height: main.height,
    };
  } finally {
    img.close();
  }
}
