'use strict';
// Discord giả dùng cho kiểm thử và chạy thử (không cần token thật).
const http = require('http');
const sent = [];
const GID = '111111111111111111';
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const auth = req.headers.authorization || '';
    const json = (o, s = 200) => { res.statusCode = s; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    if (u.pathname === '/oauth2/token') {
      const p = new URLSearchParams(body);
      if (p.get('client_secret') !== 'sec') return json({ error: 'invalid_client' }, 401);
      if (p.get('grant_type') === 'authorization_code' && p.get('code') !== 'goodcode' && p.get('code') !== 'linkcode') return json({ error: 'bad' }, 400);
      return json({ access_token: p.get('code') === 'linkcode' ? 'tok-alice' : 'tok-carol', refresh_token: 'r', expires_in: 3600 });
    }
    if (u.pathname === '/users/@me' && auth.startsWith('Bot ')) return json(auth === 'Bot BOTTOKEN' ? { username: 'MyBot' } : {}, auth === 'Bot BOTTOKEN' ? 200 : 401);
    if (u.pathname === '/users/@me') return json(auth === 'Bearer tok-alice' ? { id: '900000000000000001', username: 'alice_d', avatar: null } : { id: '900000000000000002', username: 'Carol', avatar: 'abc' });
    if (u.pathname === '/users/@me/guilds' && auth.startsWith('Bot ')) return json([{ id: GID }]);
    if (u.pathname === '/users/@me/guilds') return json([{ id: GID, name: 'Test Server', owner: true, permissions: '8' }, { id: '222222222222222222', name: 'Other', owner: false, permissions: '0' }, { id: '333333333333333333', name: 'NoBot', owner: false, permissions: '32' }]);
    if (u.pathname === `/guilds/${GID}/channels`) return json([{ id: '444444444444444441', name: 'general', type: 0, position: 1 }, { id: '444444444444444442', name: 'logs', type: 0, position: 2 }, { id: '444444444444444443', name: 'voice', type: 2, position: 3 }]);
    if (u.pathname === `/guilds/${GID}/roles`) return json([{ id: GID, name: '@everyone', position: 0 }, { id: '555555555555555551', name: 'Mod', position: 2, color: 0 }, { id: '555555555555555552', name: 'BotRole', position: 3, managed: true }]);
    if (u.pathname.startsWith('/channels/') && req.method === 'POST') { sent.push({ path: u.pathname, body: JSON.parse(body) }); return json({ id: '1' }); }
    json({ error: 'nf' }, 404);
  });
});


module.exports = { mock, sent, GID };
