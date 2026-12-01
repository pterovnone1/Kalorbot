'use strict';
// Lưu trữ key-value. Dùng Upstash Redis (REST) khi có biến môi trường,
// nếu không thì dùng bộ nhớ tạm (chỉ để chạy thử trên máy).
const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';

const mem = new Map(); // key -> {v, exp}
const memSets = new Map();
const memHashes = new Map();

function memAlive(key) {
  const e = mem.get(key);
  if (!e) return null;
  if (e.exp && e.exp < Date.now()) { mem.delete(key); return null; }
  return e;
}

async function redis(args) {
  const r = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('Redis: ' + (j.error || r.status));
  return j.result;
}

const usingRedis = () => Boolean(URL_ && TOKEN);

async function getRaw(key) {
  if (usingRedis()) return redis(['GET', key]);
  const e = memAlive(key);
  return e ? e.v : null;
}
async function setRaw(key, value, exSeconds) {
  if (usingRedis()) {
    return exSeconds ? redis(['SET', key, value, 'EX', String(exSeconds)]) : redis(['SET', key, value]);
  }
  mem.set(key, { v: value, exp: exSeconds ? Date.now() + exSeconds * 1000 : 0 });
  return 'OK';
}

module.exports = {
  usingRedis,
  async get(key) {
    const raw = await getRaw(key);
    if (raw == null) return null;
    try { return JSON.parse(raw); } catch { return raw; }
  },
  async set(key, value, exSeconds) {
    return setRaw(key, JSON.stringify(value), exSeconds);
  },
  async del(key) {
    if (usingRedis()) return redis(['DEL', key]);
    mem.delete(key);
  },
  // Trả về true nếu tạo mới thành công (key chưa tồn tại).
  async setnx(key, value) {
    const raw = JSON.stringify(value);
    if (usingRedis()) return (await redis(['SET', key, raw, 'NX'])) === 'OK';
    if (memAlive(key)) return false;
    mem.set(key, { v: raw, exp: 0 });
    return true;
  },
  async incr(key, exSeconds) {
    if (usingRedis()) {
      const n = await redis(['INCR', key]);
      if (n === 1 && exSeconds) await redis(['EXPIRE', key, String(exSeconds)]);
      return n;
    }
    const e = memAlive(key);
    const n = (e ? Number(e.v) : 0) + 1;
    mem.set(key, { v: String(n), exp: e ? e.exp : (exSeconds ? Date.now() + exSeconds * 1000 : 0) });
    return n;
  },
  async sadd(key, member) {
    if (usingRedis()) return redis(['SADD', key, member]);
    if (!memSets.has(key)) memSets.set(key, new Set());
    memSets.get(key).add(member);
  },
  async srem(key, member) {
    if (usingRedis()) return redis(['SREM', key, member]);
    memSets.get(key)?.delete(member);
  },
  async hset(key, field, value) {
    if (usingRedis()) return redis(['HSET', key, field, String(value)]);
    if (!memHashes.has(key)) memHashes.set(key, new Map());
    memHashes.get(key).set(field, String(value));
  },
  async smembers(key) {
    if (usingRedis()) return redis(['SMEMBERS', key]);
    return [...(memSets.get(key) || [])];
  },
  _reset() { mem.clear(); memSets.clear(); memHashes.clear(); },
};
