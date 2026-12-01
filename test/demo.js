'use strict';
// Chạy thử giao diện với Discord giả:  node test/demo.js  →  http://localhost:4000
// Tài khoản mẫu: demo / demo-password-1 (admin). Không cần token thật.
const { mock } = require('./mock-discord');
mock.listen(4001, () => {
  process.env.DISCORD_API_BASE = 'http://127.0.0.1:4001';
  const { createServer } = require('../dev');
  const app = createServer();
  app.listen(4000, async () => {
    const base = 'http://127.0.0.1:4000';
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    await post('/api/auth/register', { username: 'demo', password: 'demo-password-1' });
    console.log('Demo: http://localhost:4000  (demo / demo-password-1)');
  });
});
