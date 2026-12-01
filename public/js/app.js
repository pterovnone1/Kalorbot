'use strict';
// Tiện ích dùng chung cho mọi trang.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api' + path, {
    method, credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await r.json(); } catch { /* không có nội dung */ }
  if (!r.ok) {
    const err = new Error(data.error || 'Có lỗi xảy ra, vui lòng thử lại.');
    err.status = r.status;
    throw err;
  }
  return data;
}

function toast(msg, kind = 'ok') {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + (kind === 'ok' ? 'ok' : 'err');
  t.setAttribute('role', 'status');
  t.textContent = msg;
  box.appendChild(t);
  setTimeout(() => t.remove(), 4200);
}

function setBusy(btn, busy, text) {
  if (!btn) return;
  if (busy) { btn.dataset.t = btn.textContent; btn.disabled = true; if (text) btn.textContent = text; }
  else { btn.disabled = false; if (btn.dataset.t) btn.textContent = btn.dataset.t; }
}

function guildIcon(g) {
  if (g.icon) return `<img class="gicon" alt="" src="https://cdn.discordapp.com/icons/${esc(g.id)}/${esc(g.icon)}.png?size=96">`;
  const ini = g.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase();
  return `<span class="gicon" aria-hidden="true">${esc(ini)}</span>`;
}
function userAvatar(u) {
  if (u.discord && u.discord.avatar) return `<img class="avatar" alt="" src="https://cdn.discordapp.com/avatars/${esc(u.discord.id)}/${esc(u.discord.avatar)}.png?size=64">`;
  return `<span class="avatar" aria-hidden="true">${esc(u.username[0].toUpperCase())}</span>`;
}

// Thanh trên cùng cho các trang cần đăng nhập. Trả về user.
async function appShell(active) {
  let me;
  try { me = (await api('/me')).user; } catch { location.replace('/login'); return new Promise(() => {}); }
  const pub = await api('/public').catch(() => ({ siteName: 'BotDeck' }));
  document.title = document.title.replace('BotDeck', pub.siteName);
  const bar = document.createElement('header');
  bar.className = 'app-top';
  bar.innerHTML = `
    <div style="display:flex;align-items:center;gap:22px">
      <a class="logo" href="/dashboard"><i>&gt;</i>${esc(pub.siteName)}</a>
      <nav aria-label="Điều hướng">
        <a href="/dashboard" class="${active === 'servers' ? 'on' : ''}">Server</a>
        ${me.role === 'admin' ? `<a href="/admin" class="${active === 'admin' ? 'on' : ''}">Quản trị</a>` : ''}
      </nav>
    </div>
    <div class="who">
      ${userAvatar(me)}
      <span>${esc(me.username)} <span class="badge ${me.role}">${me.role === 'admin' ? 'Admin' : 'Thành viên'}</span></span>
      <button class="btn small" id="logout">Đăng xuất</button>
    </div>`;
  document.body.prepend(bar);
  $('#logout').onclick = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); location.href = '/login'; };
  return me;
}
