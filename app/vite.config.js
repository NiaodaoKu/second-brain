import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// 本機開發時讓 /api/<name> 執行 api/<name>.js（Vercel 上由平台處理），機密從 repo 根目錄的 .env 讀
function localApi() {
  return {
    name: 'local-api',
    configureServer(server) {
      Object.assign(process.env, loadEnv('development', '..', 'FIREBASE_'));
      server.middlewares.use('/api', async (req, res, next) => {
        const name = req.url.split('?')[0].replace(/^\/+/, '');
        if (!/^[a-z-]+$/.test(name)) return next();
        try {
          const mod = await server.ssrLoadModule(`/api/${name}.js`);
          await mod.default(req, res);
        } catch (err) {
          console.error(`/api/${name} 執行失敗：`, err);
          res.statusCode = 500;
          res.end(JSON.stringify({ error: 'server_error' }));
        }
      });
    },
  };
}

const appVersion = process.env.VERCEL_GIT_COMMIT_SHA || String(Date.now());

function versionFile() {
  return {
    name: 'version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version: appVersion }),
      });
    },
  };
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  plugins: [react(), localApi(), versionFile()],
  server: { port: 5173 },
});
