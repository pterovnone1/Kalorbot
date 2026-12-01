'use strict';
(async () => {
  const me = await appShell('servers');
  const box = $('#content');

  async function load() {
    box.innerHTML = '<p class="mute">Đang tải…</p>';
    let d;
    try { d = await api('/guilds'); } catch (e) { box.innerHTML = `<div class="alert error">${esc(e.message)}</div>`; return; }
    const isAdmin = me.role === 'admin';
    const pub = await api('/public');

    if (!d.linked) {
      box.innerHTML = `<div class="empty"><h3>Liên kết Discord để quản lý server</h3>
        <p>Tài khoản này chưa nối với Discord nên web chưa biết bạn quản lý server nào.</p>
        ${pub.discordEnabled
          ? '<a class="btn discord" href="/api/auth/discord?mode=link">Liên kết tài khoản Discord</a>'
          : (isAdmin ? '<a class="btn primary" href="/admin">Cấu hình đăng nhập Discord</a>' : '<p class="small" style="margin-top:12px">Hãy nhờ admin bật đăng nhập Discord.</p>')}
      </div>`;
      return;
    }
    let banner = '';
    if (!d.botReady) {
      banner = `<div class="alert info">Bot chưa được thiết lập. ${isAdmin ? '<a href="/admin">Nhập Client ID và token bot trong Quản trị</a> để bắt đầu.' : 'Hãy nhờ admin nhập token bot.'}</div>`;
    }
    if (!d.guilds.length) {
      box.innerHTML = banner + `<div class="empty"><h3>Chưa có server nào để quản lý</h3><p>Bạn cần quyền <b>Manage Server</b> (hoặc là chủ server) để hiện ở đây.</p></div>`;
      return;
    }
    box.innerHTML = banner + '<div class="guilds">' + d.guilds.map((g) => `
      <article class="guild">
        <div class="guild-h">${guildIcon(g)}<div style="min-width:0"><b title="${esc(g.name)}">${esc(g.name)}</b>
          <span class="small mute"><span class="dot ${g.botIn ? 'on' : ''}"></span>${g.botIn ? 'Bot đang ở trong server' : 'Chưa có bot'}</span></div></div>
        ${g.botIn
          ? `<a class="btn primary" href="/server?id=${esc(g.id)}">Cài đặt</a>`
          : `<a class="btn ${g.invite && d.botReady ? '' : 'disabled'}" target="_blank" rel="noopener" href="${esc(g.invite || '#')}">Thêm bot vào server</a>`}
      </article>`).join('') + '</div>';
  }

  $('#refresh').onclick = load;
  window.addEventListener('focus', () => { if (document.visibilityState === 'visible') load(); });
  load();
})();
