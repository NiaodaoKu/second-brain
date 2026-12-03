// 一次性工具：用設計稿的 3D 核心渲染 App 圖示並存到 public/icons/
// 用法：npx vite --config scripts/vite.icons.config.js，打開 /scripts/export-icons.html
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED = new Set(['icon-192.png', 'icon-512.png', 'apple-touch-icon.png']);

export default defineConfig({
  root,
  server: { port: 5174, strictPort: true },
  plugins: [{
    name: 'export-icons',
    configureServer(server) {
      server.middlewares.use('/__export-icon', (req, res) => {
        const name = new URL(req.url, 'http://x').searchParams.get('name');
        if (req.method !== 'POST' || !ALLOWED.has(name)) { res.statusCode = 400; return res.end('bad request'); }
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => {
          fs.writeFileSync(path.join(root, 'public', 'icons', name), Buffer.concat(chunks));
          res.end('ok');
        });
      });
    },
  }],
});
