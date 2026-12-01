'use strict';
// Gọi Discord API: OAuth2 (đăng nhập người dùng) và REST bằng token bot.
const API = process.env.DISCORD_API_BASE || 'https://discord.com/api/v10';
const core = require('./core');
const store = require('./store');
const { HttpError } = require('./http');

async function call(path, { token, bot, method = 'GET', body, form } = {}) {
  const headers = { 'User-Agent': 'BotDeck (dashboard, 1.0)' };
  if (token) headers.Authorization = `${bot ? 'Bot' : 'Bearer'} ${token}`;
  let payload;
  if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(API + path, { method, headers, body: payload });
    if (r.status === 429 && attempt === 0) {
      const j = await r.json().catch(() => ({}));
      await new Promise((ok) => setTimeout(ok, Math.min((j.retry_after || 1) * 1000, 3000)));
      continue;
    }
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { ok: r.ok, status: r.status, data };
  }
  throw new HttpError(429, 'Discord đang giới hạn tốc độ, thử lại sau ít giây.');
}

function redirectUri(req, settings, origin) {
  const base = (settings.public_url || origin).replace(/\/+$/, '');
  return `${base}/api/auth/discord/callback`;
}

function authorizeUrl(settings, uri, state) {
  const q = new URLSearchParams({
    client_id: settings.client_id, redirect_uri: uri, response_type: 'code',
    scope: 'identify guilds', state, prompt: 'none',
  });
  return `https://discord.com/oauth2/authorize?${q}`;
}

async function exchangeCode(settings, uri, code) {
  const r = await call('/oauth2/token', {
    method: 'POST',
    form: {
      client_id: settings.client_id, client_secret: settings.client_secret,
      grant_type: 'authorization_code', code, redirect_uri: uri,
    },
  });
  if (!r.ok) throw new HttpError(400, 'Discord từ chối mã đăng nhập. Kiểm tra Client ID, Client Secret và Redirect URI trong trang Admin.');
  return r.data;
}

async function saveTokens(userId, t) {
  await store.set(`dtoken:${userId}`, {
    access_token: t.access_token, refresh_token: t.refresh_token,
    expires_at: Date.now() + (t.expires_in - 60) * 1000,
  }, 60 * 86400);
}

async function userToken(userId) {
  const t = await store.get(`dtoken:${userId}`);
  if (!t) return null;
  if (t.expires_at > Date.now()) return t.access_token;
  const s = await core.getSettings();
  const r = await call('/oauth2/token', {
    method: 'POST',
    form: { client_id: s.client_id, client_secret: s.client_secret, grant_type: 'refresh_token', refresh_token: t.refresh_token },
  });
  if (!r.ok) { await store.del(`dtoken:${userId}`); return null; }
  await saveTokens(userId, r.data);
  return r.data.access_token;
}

const MANAGE_GUILD = 0x20n, ADMIN = 0x8n;
const canManage = (g) => g.owner || (BigInt(g.permissions || '0') & (MANAGE_GUILD | ADMIN)) !== 0n;

const cache = new Map(); // key -> {t, v}
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

async function manageableGuilds(userId) {
  const token = await userToken(userId);
  if (!token) return null; // chưa liên kết Discord
  return cached(`ug:${userId}`, 20000, async () => {
    const r = await call('/users/@me/guilds', { token });
    if (!r.ok) throw new HttpError(502, 'Không lấy được danh sách server từ Discord. Hãy đăng nhập lại bằng Discord.');
    return r.data.filter(canManage).map((g) => ({ id: g.id, name: g.name, icon: g.icon, owner: !!g.owner }));
  });
}

async function botGuildIds(botToken) {
  return cached('botguilds', 10000, async () => {
    const ids = new Set();
    let after = '0';
    for (let i = 0; i < 10; i++) {
      const r = await call(`/users/@me/guilds?limit=200&after=${after}`, { token: botToken, bot: true });
      if (!r.ok) throw new HttpError(502, 'Token bot không hợp lệ hoặc Discord đang lỗi. Admin hãy kiểm tra lại phần cấu hình.');
      r.data.forEach((g) => ids.add(g.id));
      if (r.data.length < 200) break;
      after = r.data[r.data.length - 1].id;
    }
    return ids;
  });
}
const invalidateBotGuilds = () => { cache.delete('botguilds'); };
const invalidateUserGuilds = (uid) => { cache.delete(`ug:${uid}`); };

function inviteUrl(settings, guildId) {
  const q = new URLSearchParams({
    client_id: settings.client_id, permissions: settings.bot_permissions || '8',
    scope: 'bot applications.commands',
  });
  if (guildId) { q.set('guild_id', guildId); q.set('disable_guild_select', 'true'); }
  return `https://discord.com/oauth2/authorize?${q}`;
}

async function guildResources(botToken, guildId) {
  return cached(`gr:${guildId}`, 8000, async () => {
    const [ch, ro] = await Promise.all([
      call(`/guilds/${guildId}/channels`, { token: botToken, bot: true }),
      call(`/guilds/${guildId}/roles`, { token: botToken, bot: true }),
    ]);
    if (!ch.ok || !ro.ok) throw new HttpError(502, 'Bot chưa ở trong server này hoặc thiếu quyền xem kênh/role.');
    const cats = new Map(ch.data.filter((c) => c.type === 4).map((c) => [c.id, c.name]));
    return {
      channels: ch.data.filter((c) => c.type === 0 || c.type === 5)
        .sort((a, b) => a.position - b.position)
        .map((c) => ({ id: c.id, name: c.name, category: cats.get(c.parent_id) || null })),
      roles: ro.data.filter((r) => r.name !== '@everyone' && !r.managed)
        .sort((a, b) => b.position - a.position)
        .map((r) => ({ id: r.id, name: r.name, color: r.color })),
    };
  });
}
const invalidateResources = (gid) => { cache.delete(`gr:${gid}`); };

module.exports = {
  call, redirectUri, authorizeUrl, exchangeCode, saveTokens, userToken, manageableGuilds,
  botGuildIds, invalidateBotGuilds, invalidateUserGuilds, inviteUrl, guildResources,
  invalidateResources, canManage,
};
