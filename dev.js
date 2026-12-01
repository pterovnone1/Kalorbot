'use strict';
// Chạy thử trên máy: node dev.js  →  http://localhost:3000
// (Không cần cho Vercel. Dữ liệu lưu trong bộ nhớ nếu chưa đặt UPSTASH_*.)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { handle } = require('./lib/router');

const PUB = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function createServer() {
  return http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.startsWith('/api/')) return handle(req, res);
    let file = path.join(PUB, p === '/' ? 'index.html' : p);
    if (!file.startsWith(PUB)) { res.statusCode = 403; return res.end(); }
    if (!path.extname(file)) file += '.html';
    fs.readFile(file, (err, buf) => {
      if (err) { res.statusCode = 404; return res.end('Not found'); }
      res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
      res.end(buf);
    });
  });
}
if (require.main === module) {
  const port = process.env.PORT || 3000;
  createServer().listen(port, () => console.log(`http://localhost:${port}`));
}
module.exports = { createServer };
