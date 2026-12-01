'use strict';
const core = require('./core');
const dc = require('./discord');
const gcfg = require('./guildcfg');
const store = require('./store');
const { HttpError, send, redirect, readBody, parseCookies, cookie, origin, clientIp } = require('./http');
const crypto = require('crypto');

const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;

function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === (req.headers['x-forwarded-host'] || req.headers.host); } catch { return false; }
}

function validateCreds(b) {
  const username = String(b.username || '').trim();
  const password = String(b.password || '');
  if (!USERNAME_RE.test(username)) throw new HttpError(400, 'Tên đăng nhập gồm 3–32 ký tự: chữ, số, dấu chấm, gạch dưới hoặc gạch ngang.');
  if (password.length < 8 || password.length > 128) throw new HttpError(400, 'Mật khẩu cần từ 8 đến 128 ký tự.');
  return { username, password };
}

async function userCount() { return (await store.smembers('users')).length; }

// ------------------------------------------------------------------ auth
async function publicInfo() {
  const s = await core.getSettings();
  return {
    siteName: s.site_name,
    discordEnabled: Boolean(s.client_id && s.client_secret),
    allowRegister: s.allow_register,
    firstUser: (await userCount()) === 0,
  };
}

async function register(req, res) {
  await core.rateLimit(`reg:${clientIp(req)}`, 10, 3600);
  const s = await core.getSettings();
  const first = (await userCount()) === 0;
  if (!s.allow_register && !first) throw new HttpError(403, 'Hệ thống đang tạm đóng đăng ký.');
  const { username, password } = validateCreds(await readBody(req));
  const user = await core.createUser({ username, pass: await core.hashPassword(password) });
  send(res, 201, { user: core.publicUser(user) }, { 'Set-Cookie': await core.startSession(req, user) });
}

async function login(req, res) {
  const ip = clientIp(req);
  await core.rateLimit(`login:${ip}`, 15, 600);
  const b = await readBody(req);
  const username = String(b.username || '').trim().toLowerCase();
  const id = await store.get(`uname:${username}`);
  const user = id ? await core.getUser(id) : null;
  // Luôn chạy so sánh mật khẩu để thời gian phản hồi không lộ tài khoản có tồn tại hay không.
  const ok = await core.checkPassword(String(b.password || ''), user && user.pass ? user.pass : 's1$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(64).toString('base64'));
  if (!user || !user.pass || !ok) throw new HttpError(401, 'Sai tên đăng nhập hoặc mật khẩu.');
  send(res, 200, { user: core.publicUser(user) }, { 'Set-Cookie': await core.startSession(req, user) });
}

async function discordStart(req, res, url) {
  const s = await core.getSettings();
  if (!s.client_id || !s.client_secret) throw new HttpError(400, 'Admin chưa cấu hình đăng nhập Discord.');
  const mode = url.searchParams.get('mode') === 'link' ? 'link' : 'login';
  let uid = null;
  if (mode === 'link') uid = (await core.requireUser(req)).id;
  const state = crypto.randomBytes(16).toString('hex');
  const token = await core.sign({ s: state, m: mode, u: uid, e: Date.now() + 10 * 60000 });
  const uri = dc.redirectUri(req, s, origin(req));
  redirect(res, dc.authorizeUrl(s, uri, state), [cookie(req, 'ostate', token, 600)]);
}

const fail = (res, req, msg) => redirect(res, `/login?error=${encodeURIComponent(msg)}`, [cookie(req, 'ostate', '', 0)]);

async function discordCallback(req, res, url) {
  const st = await core.verify(parseCookies(req).ostate);
  const code = url.searchParams.get('code');
  if (url.searchParams.get('error')) return fail(res, req, 'Bạn đã hủy đăng nhập Discord.');
  if (!st || !code || st.s !== url.searchParams.get('state')) return fail(res, req, 'Phiên đăng nhập Discord đã hết hạn, hãy thử lại.');
  const s = await core.getSettings();
  const uri = dc.redirectUri(req, s, origin(req));
  let tokens, me;
  try {
    tokens = await dc.exchangeCode(s, uri, code);
    const r = await dc.call('/users/@me', { token: tokens.access_token });
    if (!r.ok) throw new HttpError(502, 'Không đọc được thông tin tài khoản Discord.');
    me = r.data;
  } catch (e) { return fail(res, req, e.message); }
  const discord = { id: me.id, username: me.username, avatar: me.avatar || null };

  let user;
  if (st.m === 'link') {
    user = await core.getUser(st.u);
    if (!user) return fail(res, req, 'Phiên đăng nhập hết hạn.');
    const owner = await store.get(`duser:${me.id}`);
    if (owner && owner !== user.id) return fail(res, req, 'Tài khoản Discord này đã liên kết với người dùng khác.');
    user.discord = discord;
    await core.saveUser(user);
    await store.set(`duser:${me.id}`, user.id);
  } else {
    const existing = await store.get(`duser:${me.id}`);
    user = existing ? await core.getUser(existing) : null;
    if (user) {
      user.discord = discord;
      await core.saveUser(user);
    } else {
      const first = (await userCount()) === 0;
      if (!s.allow_register && !first) return fail(res, req, 'Hệ thống đang tạm đóng đăng ký.');
      await core.rateLimit(`reg:${clientIp(req)}`, 10, 3600);
      let name = String(me.username).replace(/[^a-zA-Z0-9_.-]/g, '') || 'discord';
      if (name.length < 3) name = (name + 'user').slice(0, 8);
      name = name.slice(0, 28);
      for (let i = 0; ; i++) {
        try { user = await core.createUser({ username: i ? `${name}${Math.floor(1000 + Math.random() * 9000)}` : name, discord }); break; }
        catch (e) { if (!(e instanceof HttpError) || e.status !== 409 || i > 5) throw e; }
      }
    }
  }
  await dc.saveTokens(user.id, tokens);
  dc.invalidateUserGuilds(user.id);
  redirect(res, '/dashboard', [await core.startSession(req, user), cookie(req, 'ostate', '', 0)]);
}

// ------------------------------------------------------------------ servers
async function guildAccess(user, gid) {
  if (!gcfg.ID_RE.test(gid)) throw new HttpError(400, 'ID server không hợp lệ.');
  const list = await dc.manageableGuilds(user.id);
  if (list === null) throw new HttpError(403, 'Bạn cần liên kết tài khoản Discord để quản lý server.');
  const g = list.find((x) => x.id === gid);
  if (!g) throw new HttpError(403, 'Bạn không có quyền Manage Server ở server này.');
  const s = await core.getSettings();
  if (!s.bot_token) throw new HttpError(400, 'Admin chưa nhập token bot.');
  const inGuild = (await dc.botGuildIds(s.bot_token)).has(gid);
  return { g, s, inGuild };
}

async function listGuilds(req, res) {
  const user = await core.requireUser(req);
  const s = await core.getSettings();
  const base = { linked: Boolean(user.discord), botReady: Boolean(s.bot_token && s.client_id), inviteBase: s.client_id ? dc.inviteUrl(s) : null };
  if (!user.discord) return send(res, 200, { ...base, guilds: [] });
  const list = await dc.manageableGuilds(user.id);
  if (list === null) return send(res, 200, { ...base, linked: false, guilds: [] });
  let inSet = new Set();
  if (s.bot_token) inSet = await dc.botGuildIds(s.bot_token);
  const guilds = list.map((g) => ({
    ...g, botIn: inSet.has(g.id),
    invite: s.client_id ? dc.inviteUrl(s, g.id) : null,
  })).sort((a, b) => Number(b.botIn) - Number(a.botIn) || a.name.localeCompare(b.name));
  send(res, 200, { ...base, guilds });
}

async function getGuild(req, res, gid) {
  const user = await core.requireUser(req);
  const { g, s, inGuild } = await guildAccess(user, gid);
  if (!inGuild) return send(res, 200, { guild: g, botIn: false, invite: dc.inviteUrl(s, gid) });
  const resources = await dc.guildResources(s.bot_token, gid);
  const { rev, config } = await gcfg.load(gid);
  send(res, 200, { guild: g, botIn: true, rev, config, ...resources });
}

async function putConfig(req, res, gid) {
  const user = await core.requireUser(req);
  const { s, inGuild } = await guildAccess(user, gid);
  if (!inGuild) throw new HttpError(400, 'Bot chưa ở trong server này.');
  const body = await readBody(req);
  const resources = await dc.guildResources(s.bot_token, gid);
  const patch = gcfg.sanitize(body, resources);
  if (!Object.keys(patch).length) throw new HttpError(400, 'Không có thay đổi nào để lưu.');
  const rec = await gcfg.save(gid, patch);
  send(res, 200, { ok: true, rev: rec.rev });
}

const COLOR_RE = /^#?([0-9a-fA-F]{6})$/;
function embedFrom(b, defTitle, defDesc) {
  const title = String(b.title ?? defTitle).slice(0, 256);
  const description = String(b.description ?? defDesc).slice(0, 2000);
  if (!title.trim() && !description.trim()) throw new HttpError(400, 'Cần có tiêu đề hoặc nội dung.');
  const m = COLOR_RE.exec(String(b.color || '5865F2'));
  return { title, description, color: parseInt(m ? m[1] : '5865F2', 16) };
}

async function runAction(req, res, gid, action) {
  const user = await core.requireUser(req);
  const { s, inGuild } = await guildAccess(user, gid);
  if (!inGuild) throw new HttpError(400, 'Bot chưa ở trong server này.');
  const b = await readBody(req);
  const resources = await dc.guildResources(s.bot_token, gid);
  const chIds = new Set(resources.channels.map((c) => c.id));
  let channel, payload;
  if (action === 'ticket-panel') {
    const cfg = (await gcfg.load(gid)).config;
    channel = String(b.channel || cfg.tickets.panel_channel || '');
    payload = {
      embeds: [embedFrom(b, '🎫 Hỗ trợ / Tạo ticket', 'Bấm nút **Tạo ticket** bên dưới để mở một kênh riêng với đội ngũ hỗ trợ.')],
      // custom_id trùng với nút của bot (cogs/tickets.py) nên bot xử lý được ngay.
      components: [{ type: 1, components: [{ type: 2, style: 1, label: 'Tạo ticket', emoji: { name: '🎫' }, custom_id: 'ticket:create' }] }],
    };
  } else if (action === 'send-message') {
    channel = String(b.channel || '');
    payload = { embeds: [embedFrom(b, '', '')], allowed_mentions: { parse: [] } };
  } else throw new HttpError(404, 'Không có hành động này.');
  if (!chIds.has(channel)) throw new HttpError(400, 'Hãy chọn một kênh hợp lệ.');
  const r = await dc.call(`/channels/${channel}/messages`, { method: 'POST', token: s.bot_token, bot: true, body: payload });
  if (!r.ok) throw new HttpError(400, r.status === 403 ? 'Bot không có quyền gửi tin vào kênh này (cần View Channel, Send Messages, Embed Links).' : `Discord báo lỗi ${r.status}.`);
  send(res, 200, { ok: true });
}

// ------------------------------------------------------------------ admin
async function adminGetSettings(req, res) {
  await core.requireAdmin(req);
  const s = await core.getSettings();
  send(res, 200, {
    site_name: s.site_name, client_id: s.client_id, bot_permissions: s.bot_permissions,
    allow_register: s.allow_register, public_url: s.public_url,
    has_client_secret: Boolean(s.client_secret), has_bot_token: Boolean(s.bot_token),
    redirect_uri: dc.redirectUri(req, s, origin(req)),
    storage: store.usingRedis() ? 'redis' : 'memory',
  });
}

async function adminPutSettings(req, res) {
  await core.requireAdmin(req);
  const b = await readBody(req);
  if (b.client_id && !/^\d{17,20}$/.test(String(b.client_id).trim())) throw new HttpError(400, 'Client ID là dãy số 17–20 chữ số (Application ID).');
  if (b.bot_permissions && !/^\d{1,20}$/.test(String(b.bot_permissions).trim())) throw new HttpError(400, 'Quyền bot phải là một số nguyên.');
  if (b.public_url && !/^https?:\/\/[^\s/]+/.test(String(b.public_url).trim())) throw new HttpError(400, 'URL công khai phải bắt đầu bằng https://');
  await core.saveSettings(b);
  dc.invalidateBotGuilds();
  send(res, 200, { ok: true });
}

async function adminTest(req, res) {
  await core.requireAdmin(req);
  const s = await core.getSettings();
  const out = { oauth: null, bot: null };
  if (s.client_id && s.client_secret) {
    const r = await dc.call('/oauth2/token', { method: 'POST', form: { grant_type: 'client_credentials', scope: 'identify', client_id: s.client_id, client_secret: s.client_secret } });
    out.oauth = r.ok ? { ok: true } : { ok: false, message: 'Client ID hoặc Client Secret chưa đúng.' };
  } else out.oauth = { ok: false, message: 'Chưa nhập Client ID / Client Secret.' };
  if (s.bot_token) {
    const r = await dc.call('/users/@me', { token: s.bot_token, bot: true });
    out.bot = r.ok ? { ok: true, name: r.data.username } : { ok: false, message: 'Token bot không hợp lệ.' };
  } else out.bot = { ok: false, message: 'Chưa nhập token bot.' };
  send(res, 200, out);
}

async function adminUsers(req, res) {
  await core.requireAdmin(req);
  const ids = await store.smembers('users');
  const users = (await Promise.all(ids.map((id) => core.getUser(id)))).filter(Boolean)
    .sort((a, b) => a.created - b.created).map(core.publicUser);
  send(res, 200, { users });
}

async function adminUserUpdate(req, res, id) {
  const me = await core.requireAdmin(req);
  const u = await core.getUser(id);
  if (!u) throw new HttpError(404, 'Không tìm thấy người dùng.');
  const admins = (await Promise.all((await store.smembers('users')).map((x) => core.getUser(x)))).filter((x) => x && x.role === 'admin');
  if (req.method === 'DELETE') {
    if (u.id === me.id) throw new HttpError(400, 'Bạn không thể tự xóa tài khoản đang dùng.');
    if (u.role === 'admin' && admins.length <= 1) throw new HttpError(400, 'Phải còn ít nhất một admin.');
    await core.deleteUser(u);
    return send(res, 200, { ok: true });
  }
  const b = await readBody(req);
  if (b.role !== 'admin' && b.role !== 'user') throw new HttpError(400, 'Vai trò không hợp lệ.');
  if (u.role === 'admin' && b.role === 'user' && admins.length <= 1) throw new HttpError(400, 'Phải còn ít nhất một admin.');
  u.role = b.role;
  await core.saveUser(u);
  send(res, 200, { ok: true });
}

// ------------------------------------------------------------------ router
async function handle(req, res) {
  try {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname.replace(/^\/api/, '').replace(/\/+$/, '') || '/';
    const m = req.method;
    if (m !== 'GET' && m !== 'HEAD' && !sameOrigin(req)) throw new HttpError(403, 'Yêu cầu bị từ chối (sai nguồn gốc).');
    let g;

    if (path === '/public' && m === 'GET') return send(res, 200, await publicInfo());
    if (path === '/auth/register' && m === 'POST') return await register(req, res);
    if (path === '/auth/login' && m === 'POST') return await login(req, res);
    if (path === '/auth/logout' && m === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': core.endSession(req) });
    if (path === '/auth/discord' && m === 'GET') return await discordStart(req, res, url);
    if (path === '/auth/discord/callback' && m === 'GET') return await discordCallback(req, res, url);
    if (path === '/me' && m === 'GET') {
      const u = await core.currentUser(req);
      return send(res, u ? 200 : 401, u ? { user: core.publicUser(u) } : { error: 'Bạn cần đăng nhập.' });
    }
    if (path === '/guilds' && m === 'GET') return await listGuilds(req, res);
    if ((g = path.match(/^\/guilds\/(\d+)$/)) && m === 'GET') return await getGuild(req, res, g[1]);
    if ((g = path.match(/^\/guilds\/(\d+)\/config$/)) && m === 'PUT') return await putConfig(req, res, g[1]);
    if ((g = path.match(/^\/guilds\/(\d+)\/actions\/([a-z-]+)$/)) && m === 'POST') return await runAction(req, res, g[1], g[2]);
    if (path === '/admin/settings' && m === 'GET') return await adminGetSettings(req, res);
    if (path === '/admin/settings' && m === 'PUT') return await adminPutSettings(req, res);
    if (path === '/admin/test' && m === 'POST') return await adminTest(req, res);
    if (path === '/admin/users' && m === 'GET') return await adminUsers(req, res);
    if ((g = path.match(/^\/admin\/users\/([a-f0-9]+)$/)) && (m === 'PUT' || m === 'DELETE')) return await adminUserUpdate(req, res, g[1]);
    throw new HttpError(404, 'Không tìm thấy.');
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error(e);
    send(res, 500, { error: 'Lỗi máy chủ. Vui lòng thử lại.' });
  }
}

module.exports = { handle };
