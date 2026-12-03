// pm2.config.js — PM2 Ecosystem 設定
module.exports = {
  apps: [
    {
      name: 'burnish-discord-bot',
      script: 'index.js',
      watch: false,          // 不需要 hot-reload
      autorestart: true,     // 崩潰自動重啟
      restart_delay: 5000,   // 重啟前等 5 秒
      max_restarts: 20,      // 最多重啟 20 次（避免無限 crash loop）
      min_uptime: '10s',     // 啟動超過 10 秒才算成功
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      error_file: './logs/bot-error.log',
      out_file: './logs/bot-out.log',
      merge_logs: true,
    }
  ]
};
