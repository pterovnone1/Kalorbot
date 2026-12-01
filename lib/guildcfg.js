'use strict';
// Cấu hình từng server: web ghi vào Redis (cfg:<guildId>), bot đọc và áp dụng.
const store = require('./store');
const { HttpError } = require('./http');

const SECURITY_FLAGS = { antinuke: true, antiraid: false, antilink: false, antiscam: true, antispam: true };
const ID_RE = /^\d{17,20}$/;

const DEFAULT_CONFIG = () => ({
  security: { ...SECURITY_FLAGS, log_channel: null, whitelist: [] },
  tickets: { owner_role: null, support_role: null, panel_channel: null, log_channel: null },
  roles: { autorole: null, welcome_channel: null },
  chat: { channel: null },
  wordchain: { channel: null },
});

async function load(gid) {
  const rec = await store.get(`cfg:${gid}`);
  const def = DEFAULT_CONFIG();
  const data = (rec && rec.data) || {};
  const out = {};
  for (const k of Object.keys(def)) out[k] = { ...def[k], ...(data[k] || {}) };
  return { rev: rec ? rec.rev : 0, config: out };
}

function pickId(v, allowed, label) {
  if (v == null || v === '') return null;
  const s = String(v);
  if (!ID_RE.test(s) || !allowed.has(s)) throw new HttpError(400, `${label} không hợp lệ hoặc không thuộc server này.`);
  return s;
}

// Kiểm tra dữ liệu người dùng gửi lên, chỉ giữ những trường hợp lệ.
function sanitize(input, res) {
  const ch = new Set(res.channels.map((c) => c.id));
  const ro = new Set(res.roles.map((r) => r.id));
  const out = {};
  if (input.security) {
    const s = input.security, o = {};
    for (const k of Object.keys(SECURITY_FLAGS)) o[k] = Boolean(s[k]);
    o.log_channel = pickId(s.log_channel, ch, 'Kênh log bảo mật');
    const wl = Array.isArray(s.whitelist) ? s.whitelist : [];
    if (wl.length > 50) throw new HttpError(400, 'Whitelist tối đa 50 người.');
    o.whitelist = [...new Set(wl.map(String))].map((x) => {
      if (!ID_RE.test(x)) throw new HttpError(400, `ID người dùng không hợp lệ: ${x.slice(0, 30)}`);
      return x;
    });
    out.security = o;
  }
  if (input.tickets) {
    const t = input.tickets;
    out.tickets = {
      owner_role: pickId(t.owner_role, ro, 'Role Owner'),
      support_role: pickId(t.support_role, ro, 'Role hỗ trợ'),
      panel_channel: pickId(t.panel_channel, ch, 'Kênh panel'),
      log_channel: pickId(t.log_channel, ch, 'Kênh log ticket'),
    };
  }
  if (input.roles) {
    out.roles = {
      autorole: pickId(input.roles.autorole, ro, 'Role tự động'),
      welcome_channel: pickId(input.roles.welcome_channel, ch, 'Kênh chào mừng'),
    };
  }
  if (input.chat) out.chat = { channel: pickId(input.chat.channel, ch, 'Kênh chatbot') };
  if (input.wordchain) out.wordchain = { channel: pickId(input.wordchain.channel, ch, 'Kênh nối từ') };
  return out;
}

async function save(gid, patch) {
  const rec = (await store.get(`cfg:${gid}`)) || { rev: 0, data: {} };
  const data = { ...(rec.data || {}) };
  for (const [k, v] of Object.entries(patch)) data[k] = v;
  const next = { rev: rec.rev + 1, updated: Date.now(), source: 'web', data };
  await store.set(`cfg:${gid}`, next);
  // Bot chỉ cần đọc 1 hash này mỗi lần kiểm tra để biết server nào có thay đổi.
  await store.hset('cfgrev', gid, next.rev);
  return next;
}

module.exports = { load, sanitize, save, DEFAULT_CONFIG, ID_RE };
