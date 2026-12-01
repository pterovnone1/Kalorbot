'use strict';
// Kiểm thử toàn bộ luồng với Discord giả: node test/smoke.js
const http = require('http');
const assert = require('assert');

const { mock, sent, GID } = require('./mock-discord');

function client(base) {
  let jar = {};
  const call = async (method, path, body, opts = {}) => {
    const r = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { 'Content-Type': 'application/json', Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), ...(opts.headers || {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of r.headers.getSetCookie()) {
      const [kv, ...attrs] = c.split(';');
      const i = kv.indexOf('=');
      const k = kv.slice(0, i), v = kv.slice(i + 1);
      if (/Max-Age=0/i.test(attrs.join(';')) || v === '') delete jar[k]; else jar[k] = v;
    }
    let data = null;
    try { data = await r.json(); } catch { /* redirect */ }
    return { status: r.status, data, loc: r.headers.get('location') };
  };
  return { call, reset: () => (jar = {}) };
}

(async () => {
  await new Promise((ok) => mock.listen(0, ok));
  process.env.DISCORD_API_BASE = `http://127.0.0.1:${mock.address().port}`;
  const { createServer } = require('../dev');
  const app = createServer();
  await new Promise((ok) => app.listen(0, ok));
  const base = `http://127.0.0.1:${app.address().port}`;
  const store = require('../lib/store');
  let n = 0;
  const ok = (name) => console.log(`  ✓ ${++n}. ${name}`);

  const alice = client(base), bob = client(base), carol = client(base);

  let r = await alice.call('GET', '/api/public');
  assert.equal(r.data.firstUser, true); ok('người đầu tiên: firstUser = true');

  r = await alice.call('POST', '/api/auth/register', { username: 'alice', password: 'short' });
  assert.equal(r.status, 400); ok('mật khẩu ngắn bị từ chối');
  r = await alice.call('POST', '/api/auth/register', { username: 'alice', password: 'password123' });
  assert.equal(r.status, 201); assert.equal(r.data.user.role, 'admin'); ok('đăng ký đầu tiên → admin');
  r = await bob.call('POST', '/api/auth/register', { username: 'Alice', password: 'password123' });
  assert.equal(r.status, 409); ok('trùng tên (không phân biệt hoa thường) bị từ chối');
  r = await bob.call('POST', '/api/auth/register', { username: 'bob', password: 'password123' });
  assert.equal(r.data.user.role, 'user'); ok('đăng ký thứ hai → thành viên');

  r = await bob.call('GET', '/api/admin/settings');
  assert.equal(r.status, 403); ok('thành viên không vào được API admin');
  r = await client(base).call('GET', '/api/me');
  assert.equal(r.status, 401); ok('chưa đăng nhập → 401');
  r = await carol.call('POST', '/api/auth/login', { username: 'alice', password: 'wrongpass1' });
  assert.equal(r.status, 401); ok('sai mật khẩu → 401');
  r = await bob.call('POST', '/api/guilds/' + GID + '/config', {}, { headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403); ok('chặn request từ origin lạ');

  r = await alice.call('GET', '/api/public');
  assert.equal(r.data.discordEnabled, false); ok('Discord login tắt khi chưa cấu hình');
  r = await carol.call('GET', '/api/auth/discord?mode=login');
  assert.equal(r.status, 400); ok('bấm Discord khi chưa cấu hình → báo lỗi');

  r = await alice.call('PUT', '/api/admin/settings', { client_id: 'abc', client_secret: 'sec', bot_token: 'BOTTOKEN' });
  assert.equal(r.status, 400); ok('Client ID sai định dạng bị từ chối');
  r = await alice.call('PUT', '/api/admin/settings', { client_id: '123456789012345678', client_secret: 'sec', bot_token: 'BOTTOKEN', site_name: 'TestDeck' });
  assert.equal(r.status, 200); ok('admin lưu cấu hình Discord');
  const rawSettings = JSON.stringify(await store.get('sys:settings'));
  assert(!rawSettings.includes('BOTTOKEN') && !rawSettings.includes('"sec"')); ok('token & secret được mã hóa trong DB');
  r = await alice.call('GET', '/api/admin/settings');
  assert.equal(r.data.has_bot_token, true); assert(!JSON.stringify(r.data).includes('BOTTOKEN')); ok('API không trả token về trình duyệt');
  assert(r.data.redirect_uri.endsWith('/api/auth/discord/callback'));
  r = await alice.call('POST', '/api/admin/test', {});
  assert(r.data.oauth.ok && r.data.bot.ok && r.data.bot.name === 'MyBot'); ok('nút "Kiểm tra kết nối" báo đúng');
  r = await alice.call('GET', '/api/public');
  assert.equal(r.data.discordEnabled, true); assert.equal(r.data.siteName, 'TestDeck'); ok('Discord login bật sau khi cấu hình');

  // Liên kết Discord cho alice
  r = await alice.call('GET', '/api/auth/discord?mode=link');
  assert.equal(r.status, 302); assert(r.loc.startsWith('https://discord.com/oauth2/authorize')); ok('liên kết: redirect sang Discord');
  const st = new URL(r.loc).searchParams.get('state');
  r = await alice.call('GET', '/api/auth/discord/callback?code=badcode&state=' + st);
  assert(r.loc.startsWith('/login?error=')); ok('code sai → quay về login kèm lỗi');
  r = await alice.call('GET', '/api/auth/discord?mode=link');
  const st2 = new URL(r.loc).searchParams.get('state');
  r = await alice.call('GET', '/api/auth/discord/callback?code=linkcode&state=wrong');
  assert(r.loc.startsWith('/login?error=')); ok('state sai bị từ chối (chống CSRF)');
  r = await alice.call('GET', '/api/auth/discord?mode=link');
  const st3 = new URL(r.loc).searchParams.get('state');
  r = await alice.call('GET', `/api/auth/discord/callback?code=linkcode&state=${st3}`);
  assert.equal(r.loc, '/dashboard'); ok('liên kết Discord thành công');

  r = await alice.call('GET', '/api/guilds');
  assert.equal(r.data.guilds.length, 2); // chỉ server có quyền quản lý
  assert.equal(r.data.guilds[0].botIn, true); assert.equal(r.data.guilds[1].botIn, false);
  assert(r.data.guilds[1].invite.includes('guild_id=333333333333333333')); ok('danh sách server: chỉ server quản lý được, có link mời bot');

  r = await alice.call('GET', `/api/guilds/${GID}`);
  assert.equal(r.data.channels.length, 2); assert.equal(r.data.roles.length, 1);
  assert.equal(r.data.config.security.antinuke, true); ok('đọc cấu hình server + kênh/role (lọc voice, @everyone, managed)');
  r = await alice.call('GET', '/api/guilds/222222222222222222');
  assert.equal(r.status, 403); ok('server không có quyền Manage Server → 403');

  r = await alice.call('PUT', `/api/guilds/${GID}/config`, { chat: { channel: '999999999999999999' } });
  assert.equal(r.status, 400); ok('kênh không thuộc server bị từ chối');
  r = await alice.call('PUT', `/api/guilds/${GID}/config`, { security: { antinuke: false, antiraid: true, log_channel: '444444444444444442', whitelist: ['900000000000000001'] } });
  assert.equal(r.data.rev, 1);
  r = await alice.call('PUT', `/api/guilds/${GID}/config`, { chat: { channel: '444444444444444441' }, tickets: { support_role: '555555555555555551', panel_channel: '444444444444444441' } });
  assert.equal(r.data.rev, 2);
  r = await alice.call('GET', `/api/guilds/${GID}`);
  assert.equal(r.data.config.security.antiraid, true); assert.equal(r.data.config.chat.channel, '444444444444444441'); ok('lưu & đọc lại cấu hình');
  assert.equal(await store.get('cfg:' + GID).then((x) => x.rev), 2);
  assert.deepEqual((await store.smembers('users')).length, 2);

  r = await alice.call('POST', `/api/guilds/${GID}/actions/ticket-panel`, { channel: '444444444444444441', title: 'Hỗ trợ', description: 'Bấm nút' });
  assert.equal(r.status, 200);
  const msg = sent.at(-1);
  assert.equal(msg.path, '/channels/444444444444444441/messages');
  assert.equal(msg.body.components[0].components[0].custom_id, 'ticket:create'); ok('gửi panel ticket đúng custom_id của bot');
  r = await alice.call('POST', `/api/guilds/${GID}/actions/send-message`, { channel: '444444444444444441', title: 'Hi', description: '@everyone', color: '#ff0000' });
  assert.equal(sent.at(-1).body.embeds[0].color, 0xff0000); assert.deepEqual(sent.at(-1).body.allowed_mentions, { parse: [] }); ok('gửi thông báo không ping everyone');

  // Đăng nhập bằng Discord lần đầu → tạo tài khoản mới (không phải admin)
  r = await carol.call('GET', '/api/auth/discord?mode=login');
  const stc = new URL(r.loc).searchParams.get('state');
  r = await carol.call('GET', `/api/auth/discord/callback?code=goodcode&state=${stc}`);
  assert.equal(r.loc, '/dashboard');
  r = await carol.call('GET', '/api/me');
  assert.equal(r.data.user.username, 'Carol'); assert.equal(r.data.user.role, 'user'); assert.equal(r.data.user.hasPassword, false); ok('đăng nhập Discord lần đầu tạo tài khoản thành viên');
  carol.reset();
  r = await carol.call('GET', '/api/auth/discord?mode=login');
  const stc2 = new URL(r.loc).searchParams.get('state');
  await carol.call('GET', `/api/auth/discord/callback?code=goodcode&state=${stc2}`);
  r = await alice.call('GET', '/api/admin/users');
  assert.equal(r.data.users.length, 3); ok('đăng nhập Discord lần hai dùng lại tài khoản cũ');

  const me = (await alice.call('GET', '/api/me')).data.user;
  r = await alice.call('PUT', '/api/admin/users/' + me.id, { role: 'user' });
  assert.equal(r.status, 400); ok('không thể hạ admin cuối cùng');
  const bobId = r.data && (await alice.call('GET', '/api/admin/users')).data.users.find((u) => u.username === 'bob').id;
  r = await alice.call('PUT', '/api/admin/users/' + bobId, { role: 'admin' });
  assert.equal(r.status, 200);
  r = await alice.call('DELETE', '/api/admin/users/' + bobId);
  assert.equal(r.status, 200); ok('admin đổi vai trò / xóa người dùng');

  r = await alice.call('PUT', '/api/admin/settings', { allow_register: false });
  r = await client(base).call('POST', '/api/auth/register', { username: 'dave', password: 'password123' });
  assert.equal(r.status, 403); ok('tắt đăng ký mới thì người lạ không đăng ký được');

  r = await alice.call('POST', '/api/auth/logout', {});
  r = await alice.call('GET', '/api/me');
  assert.equal(r.status, 401); ok('đăng xuất');

  console.log(`\nTất cả ${n} kiểm tra đều đạt.`);
  app.close(); mock.close();
})().catch((e) => { console.error('\n✗ THẤT BẠI:', e); process.exit(1); });
