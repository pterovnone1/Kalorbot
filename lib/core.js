'use strict';
// Bí mật phiên, mã hóa cấu hình, người dùng, cài đặt hệ thống.
const crypto = require('crypto');
const store = require('./store');
const { HttpError, parseCookies, cookie } = require('./http');

const SESSION_DAYS = 7;
let secretCache = null;

async function getSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (secretCache) return secretCache;
  let s = await store.get('sys:secret');
  if (!s) {
    const fresh = crypto.randomBytes(32).toString('hex');
    await store.setnx('sys:secret', fresh);
    s = await store.get('sys:secret');
  }
  secretCache = s;
  return s;
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');

async function sign(payload) {
  const body = b64u(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', await getSecret()).update(body).digest('base64url');
  return `${body}.${mac}`;
}
async function verify(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const expect = crypto.createHmac('sha256', await getSecret()).update(body).digest('base64url');
  const a = Buffer.from(mac), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (p.e && p.e < Date.now()) return null;
    return p;
  } catch { return null; }
}

// ---- mã hóa các bí mật lưu trong DB (AES-256-GCM) ----
async function encKey() {
  return crypto.createHash('sha256').update('enc:' + (await getSecret())).digest();
}
async function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', await encKey(), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return 'enc:' + b64u(Buffer.concat([iv, c.getAuthTag(), data]));
}
async function decrypt(value) {
  if (!value || !value.startsWith('enc:')) return value || '';
  try {
    const raw = Buffer.from(value.slice(4), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', await encKey(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch { return ''; }
}

// ---- mật khẩu ----
function scrypt(password, salt) {
  return new Promise((res, rej) => crypto.scrypt(password, salt, 64, (e, k) => (e ? rej(e) : res(k))));
}
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `s1$${salt.toString('base64')}$${(await scrypt(password, salt)).toString('base64')}`;
}
async function checkPassword(password, stored) {
  if (!stored) return false;
  const [v, salt, hash] = stored.split('$');
  if (v !== 's1') return false;
  const got = await scrypt(password, Buffer.from(salt, 'base64'));
  const want = Buffer.from(hash, 'base64');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

// ---- cài đặt hệ thống (admin chỉnh) ----
const SETTINGS_KEY = 'sys:settings';
const DEFAULT_SETTINGS = {
  site_name: 'BotDeck',
  client_id: '',
  client_secret: '',
  bot_token: '',
  bot_permissions: '8',
  allow_register: true,
  public_url: '',
};
async function getSettings() {
  const s = { ...DEFAULT_SETTINGS, ...((await store.get(SETTINGS_KEY)) || {}) };
  const out = { ...s };
  out.client_secret = await decrypt(s.client_secret);
  out.bot_token = await decrypt(s.bot_token);
  // Biến môi trường chỉ dùng khi admin chưa nhập trên web.
  out.client_id = out.client_id || process.env.DISCORD_CLIENT_ID || '';
  out.client_secret = out.client_secret || process.env.DISCORD_CLIENT_SECRET || '';
  out.bot_token = out.bot_token || process.env.DISCORD_BOT_TOKEN || '';
  return out;
}
async function saveSettings(patch) {
  const cur = { ...DEFAULT_SETTINGS, ...((await store.get(SETTINGS_KEY)) || {}) };
  for (const k of ['site_name', 'client_id', 'bot_permissions', 'public_url']) {
    if (typeof patch[k] === 'string') cur[k] = patch[k].trim();
  }
  if (typeof patch.allow_register === 'boolean') cur.allow_register = patch.allow_register;
  if (typeof patch.client_secret === 'string' && patch.client_secret.trim()) cur.client_secret = await encrypt(patch.client_secret.trim());
  if (typeof patch.bot_token === 'string' && patch.bot_token.trim()) cur.bot_token = await encrypt(patch.bot_token.trim());
  if (patch.clear_client_secret) cur.client_secret = '';
  if (patch.clear_bot_token) cur.bot_token = '';
  await store.set(SETTINGS_KEY, cur);
}

// ---- người dùng ----
const publicUser = (u) => ({
  id: u.id, username: u.username, role: u.role, created: u.created,
  hasPassword: Boolean(u.pass), discord: u.discord || null,
});
async function getUser(id) { return id ? store.get(`user:${id}`) : null; }
async function saveUser(u) { await store.set(`user:${u.id}`, u); }

async function createUser({ username, pass = null, discord = null }) {
  const id = crypto.randomBytes(8).toString('hex');
  const lower = username.toLowerCase();
  if (!(await store.setnx(`uname:${lower}`, id))) throw new HttpError(409, 'Tên đăng nhập đã được dùng.');
  // Người đăng ký đầu tiên của hệ thống trở thành admin.
  const first = await store.setnx('sys:first_user', id);
  const user = { id, username, pass, role: first ? 'admin' : 'user', discord, created: Date.now() };
  await saveUser(user);
  await store.sadd('users', id);
  if (discord) await store.set(`duser:${discord.id}`, id);
  return user;
}

async function deleteUser(u) {
  await store.del(`user:${u.id}`);
  await store.del(`uname:${u.username.toLowerCase()}`);
  if (u.discord) await store.del(`duser:${u.discord.id}`);
  await store.del(`dtoken:${u.id}`);
  await store.srem('users', u.id);
}

// ---- phiên đăng nhập ----
async function startSession(req, user) {
  const token = await sign({ u: user.id, e: Date.now() + SESSION_DAYS * 86400000 });
  return cookie(req, 'sid', token, SESSION_DAYS * 86400);
}
const endSession = (req) => cookie(req, 'sid', '', 0);

async function currentUser(req) {
  const p = await verify(parseCookies(req).sid);
  if (!p) return null;
  return getUser(p.u);
}
async function requireUser(req) {
  const u = await currentUser(req);
  if (!u) throw new HttpError(401, 'Bạn cần đăng nhập.');
  return u;
}
async function requireAdmin(req) {
  const u = await requireUser(req);
  if (u.role !== 'admin') throw new HttpError(403, 'Chỉ admin mới được thực hiện thao tác này.');
  return u;
}

async function rateLimit(key, max, windowSec) {
  const n = await store.incr(`rl:${key}`, windowSec);
  if (n > max) throw new HttpError(429, 'Bạn thử quá nhiều lần. Vui lòng đợi vài phút rồi thử lại.');
}

module.exports = {
  sign, verify, hashPassword, checkPassword, getSettings, saveSettings,
  publicUser, getUser, saveUser, createUser, deleteUser, startSession, endSession,
  currentUser, requireUser, requireAdmin, rateLimit,
};
