'use strict';
(async () => {
  const me = await appShell('admin');
  if (me.role !== 'admin') { location.replace('/dashboard'); return; }
  const box = $('#content');
  let tab = 'discord';
  $$('.sub-tabs button').forEach((b) => (b.onclick = () => {
    tab = b.dataset.t;
    $$('.sub-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    render();
  }));

  async function discordTab() {
    const s = await api('/admin/settings');
    box.innerHTML = `
    <div class="panel">
      <h3>Đăng nhập bằng Discord</h3>
      <p class="mute">Lấy thông tin từ <a href="https://discord.com/developers/home" target="_blank" rel="noopener">discord.com/developers/home</a>.</p>
      <ol class="steps">
        <li>Mở <b>Applications</b>, chọn ứng dụng của bot (hoặc tạo mới).</li>
        <li>Vào <b>OAuth2</b>: copy <b>Client ID</b> và <b>Client Secret</b> dán vào form bên dưới.</li>
        <li>Vẫn ở <b>OAuth2 → Redirects</b>: thêm đúng địa chỉ này rồi bấm <b>Save Changes</b>.</li>
        <li>Vào <b>Bot</b>: copy <b>Token</b> dán vào ô token bot (web dùng để xem kênh/role và gửi panel).</li>
      </ol>
      <div class="copyrow"><span class="copy" id="ru">${esc(s.redirect_uri)}</span><button class="btn small" id="cp" type="button">Sao chép</button></div>
      <form id="f">
        <div class="grid2">
          <div class="field"><label for="cid">Client ID (Application ID)</label><input id="cid" type="text" inputmode="numeric" value="${esc(s.client_id)}" placeholder="123456789012345678"></div>
          <div class="field"><label for="cs">Client Secret</label><input id="cs" type="password" autocomplete="new-password" placeholder="${s.has_client_secret ? '•••••••• đã lưu — để trống nếu giữ nguyên' : 'Dán Client Secret'}"></div>
        </div>
        <div class="field"><label for="bt">Token bot</label><input id="bt" type="password" autocomplete="new-password" placeholder="${s.has_bot_token ? '•••••••• đã lưu — để trống nếu giữ nguyên' : 'Dán token bot'}"><div class="hint">Token được mã hóa trước khi lưu và không bao giờ gửi ngược về trình duyệt.</div></div>
        <div class="grid2">
          <div class="field"><label for="sn">Tên hiển thị của web</label><input id="sn" type="text" maxlength="30" value="${esc(s.site_name)}"></div>
          <div class="field"><label for="bp">Quyền khi mời bot</label><input id="bp" type="text" inputmode="numeric" value="${esc(s.bot_permissions)}"><div class="hint">Mặc định 8 = Administrator. Có thể thay bằng số quyền tối thiểu.</div></div>
        </div>
        <div class="field"><label for="pu">URL công khai (tùy chọn)</label><input id="pu" type="url" value="${esc(s.public_url)}" placeholder="https://ten-mien-cua-ban.com"><div class="hint">Chỉ điền khi Redirect URI ở trên hiển thị sai tên miền.</div></div>
        <div class="field" style="display:flex;align-items:center;gap:12px"><label class="sw" style="margin:0"><input id="ar" type="checkbox" ${s.allow_register ? 'checked' : ''} aria-label="Cho phép đăng ký mới"><b></b></label><span>Cho phép người lạ đăng ký tài khoản mới</span></div>
        <div class="savebar"><button class="btn primary" type="submit" id="save">Lưu cấu hình</button><button class="btn" type="button" id="test">Kiểm tra kết nối</button></div>
        <div id="res" style="margin-top:16px"></div>
      </form>
      ${s.storage === 'memory' ? '<div class="alert error" style="margin-top:18px">Đang chạy bằng bộ nhớ tạm: dữ liệu sẽ mất khi khởi động lại. Hãy kết nối Upstash Redis (xem README).</div>' : ''}
    </div>`;
    $('#cp').onclick = async () => { try { await navigator.clipboard.writeText(s.redirect_uri); toast('Đã sao chép Redirect URI'); } catch { toast('Hãy chọn và sao chép thủ công', 'err'); } };
    $('#f').onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('#save'); setBusy(btn, true, 'Đang lưu…');
      try {
        await api('/admin/settings', { method: 'PUT', body: {
          client_id: $('#cid').value, client_secret: $('#cs').value, bot_token: $('#bt').value,
          site_name: $('#sn').value || 'BotDeck', bot_permissions: $('#bp').value || '8',
          public_url: $('#pu').value, allow_register: $('#ar').checked,
        } });
        toast('Đã lưu cấu hình'); discordTab();
      } catch (err) { toast(err.message, 'err'); setBusy(btn, false); }
    };
    $('#test').onclick = async () => {
      const btn = $('#test'); setBusy(btn, true, 'Đang kiểm tra…');
      try {
        const r = await api('/admin/test', { method: 'POST', body: {} });
        const line = (ok, okMsg, msg) => `<div class="alert ${ok ? 'ok' : 'error'}">${esc(ok ? okMsg : msg)}</div>`;
        $('#res').innerHTML = line(r.oauth.ok, 'Client ID và Client Secret hợp lệ.', r.oauth.message) + line(r.bot.ok, `Token bot hợp lệ (${r.bot.name}).`, r.bot.message);
      } catch (err) { toast(err.message, 'err'); }
      setBusy(btn, false);
    };
  }

  async function usersTab() {
    const { users } = await api('/admin/users');
    box.innerHTML = `<div class="panel"><h3>Người dùng (${users.length})</h3><p class="mute">Người đăng ký đầu tiên là admin. Bạn có thể đổi vai trò hoặc xóa tài khoản.</p>
    <div class="tbl-wrap"><table><thead><tr><th>Tên</th><th>Discord</th><th>Đăng nhập</th><th>Vai trò</th><th></th></tr></thead><tbody>
    ${users.map((u) => `<tr><td>${esc(u.username)}${u.id === me.id ? ' <span class="small mute">(bạn)</span>' : ''}</td>
      <td>${u.discord ? esc(u.discord.username) : '<span class="mute">—</span>'}</td>
      <td class="small mute">${u.hasPassword ? 'Mật khẩu' : ''}${u.hasPassword && u.discord ? ' + ' : ''}${u.discord ? 'Discord' : ''}</td>
      <td><select data-role="${u.id}" style="width:auto;padding:6px 30px 6px 10px"><option value="user" ${u.role === 'user' ? 'selected' : ''}>Thành viên</option><option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option></select></td>
      <td style="text-align:right">${u.id === me.id ? '' : `<button class="btn danger small" data-del="${u.id}">Xóa</button>`}</td></tr>`).join('')}
    </tbody></table></div></div>`;
    $$('[data-role]').forEach((s) => (s.onchange = async () => {
      try { await api('/admin/users/' + s.dataset.role, { method: 'PUT', body: { role: s.value } }); toast('Đã cập nhật vai trò'); }
      catch (err) { toast(err.message, 'err'); usersTab(); }
    }));
    $$('[data-del]').forEach((b) => (b.onclick = async () => {
      if (!confirm('Xóa tài khoản này? Thao tác không thể hoàn tác.')) return;
      try { await api('/admin/users/' + b.dataset.del, { method: 'DELETE' }); toast('Đã xóa tài khoản'); usersTab(); }
      catch (err) { toast(err.message, 'err'); }
    }));
  }

  async function render() {
    box.innerHTML = '<p class="mute">Đang tải…</p>';
    try { await (tab === 'discord' ? discordTab() : usersTab()); }
    catch (e) { box.innerHTML = `<div class="alert error">${esc(e.message)}</div>`; }
  }
  render();
})();
