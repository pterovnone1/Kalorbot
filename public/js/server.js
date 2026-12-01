'use strict';
(async () => {
  await appShell('servers');
  const gid = new URLSearchParams(location.search).get('id');
  const box = $('#content');
  if (!/^\d{17,20}$/.test(gid || '')) { box.innerHTML = '<div class="alert error">Thiếu hoặc sai ID server.</div>'; return; }

  let d, tab = 'security';

  const chOpts = (val, ph = '— Không chọn —') => `<option value="">${esc(ph)}</option>` + d.channels.map((c) =>
    `<option value="${c.id}" ${c.id === val ? 'selected' : ''}>#${esc(c.name)}${c.category ? ' · ' + esc(c.category) : ''}</option>`).join('');
  const roleOpts = (val, ph = '— Không chọn —') => `<option value="">${esc(ph)}</option>` + d.roles.map((r) =>
    `<option value="${r.id}" ${r.id === val ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
  const cmds = (rows) => `<div class="cmdlist" aria-label="Lệnh tương đương trong Discord">${rows.map(([c, t]) => `<div class="pair-row"><div><code>${esc(c)}</code><span>${esc(t)}</span></div></div>`).join('')}</div>`;
  const field = (id, label, control, hint) => `<div class="field"><label for="${id}">${label}</label>${control}${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  const sw = (id, on, label) => `<label class="sw"><input id="${id}" type="checkbox" ${on ? 'checked' : ''} aria-label="${esc(label)}"><b></b></label>`;

  const SEC = [
    ['antinuke', 'Anti-nuke', 'Chống phá server: tự ban người xóa kênh/role hoặc ban hàng loạt'],
    ['antiraid', 'Anti-raid', 'Chống nhiều tài khoản vào server cùng lúc'],
    ['antilink', 'Anti-link', 'Xóa tin nhắn có link của người không có quyền quản lý tin nhắn'],
    ['antiscam', 'Anti-scam', 'Chặn mẫu tin lừa đảo như free nitro, airdrop'],
    ['antispam', 'Anti-spam', 'Timeout người gửi quá nhiều tin trong vài giây'],
  ];

  const TABS = {
    security: {
      name: 'Bảo mật',
      on: () => SEC.some(([k]) => d.config.security[k]),
      html() {
        const s = d.config.security;
        return `<h3>Bảo mật</h3><p class="mute">Bật hoặc tắt từng lớp bảo vệ cho server.</p>
        <div class="cmdlist">${SEC.map(([k, n, t]) => `<div class="pair-row"><div><code>&gt;${k} ${s[k] ? 'on' : 'off'}</code><span><b style="color:var(--paper)">${n}</b> — ${t}</span></div>${sw('sec_' + k, s[k], n)}</div>`).join('')}</div>
        ${field('sec_log', 'Kênh log bảo mật', `<select id="sec_log">${chOpts(s.log_channel)}</select>`, 'Tương đương <span class="mono">&gt;setseclog #kênh</span>. Bot gửi cảnh báo vào đây.')}
        ${field('sec_wl', 'Whitelist (miễn anti-nuke)', `<textarea id="sec_wl" placeholder="Mỗi dòng một ID người dùng">${esc(s.whitelist.join('\n'))}</textarea>`, 'Tương đương <span class="mono">&gt;whitelist @user</span>. Bật Developer Mode trong Discord, chuột phải vào người dùng → Copy User ID.')}`;
      },
      collect() {
        const o = { log_channel: $('#sec_log').value || null, whitelist: $('#sec_wl').value.split(/[\s,]+/).filter(Boolean) };
        SEC.forEach(([k]) => (o[k] = $('#sec_' + k).checked));
        return { security: o };
      },
    },
    tickets: {
      name: 'Ticket',
      on: () => Boolean(d.config.tickets.panel_channel),
      html() {
        const t = d.config.tickets;
        return `<h3>Ticket hỗ trợ</h3><p class="mute">Thành viên bấm nút để mở kênh riêng với đội hỗ trợ.</p>
        ${cmds([['>setupticket', 'Mở bảng thiết lập ticket trong Discord']])}
        <div class="grid2">
          ${field('tk_owner', 'Role Owner', `<select id="tk_owner">${roleOpts(t.owner_role)}</select>`)}
          ${field('tk_support', 'Role hỗ trợ', `<select id="tk_support">${roleOpts(t.support_role)}</select>`)}
          ${field('tk_panel', 'Kênh gửi panel', `<select id="tk_panel">${chOpts(t.panel_channel)}</select>`, 'Ticket mới được tạo cùng danh mục với kênh này.')}
          ${field('tk_log', 'Kênh log ticket', `<select id="tk_log">${chOpts(t.log_channel)}</select>`)}
        </div>
        <div class="panel" style="background:var(--ink);margin-top:6px"><h3 style="font-size:1rem">Nội dung panel</h3><p class="mute small" style="margin-bottom:14px">Bấm "Gửi panel" để bot đăng bảng có nút <b>Tạo ticket</b> vào kênh đã chọn.</p>
          ${field('tk_title', 'Tiêu đề', '<input id="tk_title" type="text" maxlength="256" value="🎫 Hỗ trợ / Tạo ticket">')}
          ${field('tk_desc', 'Nội dung', '<textarea id="tk_desc" maxlength="2000">Bấm nút **Tạo ticket** bên dưới để mở một kênh riêng với đội ngũ hỗ trợ.</textarea>')}
          <button class="btn" id="tk_send" type="button">📤 Lưu và gửi panel</button></div>`;
      },
      collect() {
        return { tickets: { owner_role: $('#tk_owner').value || null, support_role: $('#tk_support').value || null, panel_channel: $('#tk_panel').value || null, log_channel: $('#tk_log').value || null } };
      },
      bind() {
        $('#tk_send').onclick = async (e) => {
          const btn = e.currentTarget;
          if (!$('#tk_panel').value) return toast('Hãy chọn kênh gửi panel trước.', 'err');
          setBusy(btn, true, 'Đang gửi…');
          try {
            await save(true);
            await api(`/guilds/${gid}/actions/ticket-panel`, { method: 'POST', body: { channel: $('#tk_panel').value, title: $('#tk_title').value, description: $('#tk_desc').value } });
            toast('Đã gửi panel ticket vào kênh');
          } catch (err) { toast(err.message, 'err'); }
          setBusy(btn, false);
        };
      },
    },
    welcome: {
      name: 'Chào mừng & Role',
      on: () => Boolean(d.config.roles.autorole || d.config.roles.welcome_channel),
      html() {
        const r = d.config.roles;
        return `<h3>Chào mừng & role tự động</h3><p class="mute">Xử lý thành viên mới ngay khi họ vào server.</p>
        ${cmds([['>setautorole @role', 'Tự cấp role cho thành viên mới'], ['>setwelcome #kênh', 'Gửi tin chào mừng vào kênh']])}
        ${field('rl_auto', 'Role tự động', `<select id="rl_auto">${roleOpts(r.autorole, '— Tắt —')}</select>`, 'Role của bot phải nằm trên role này trong danh sách role của server.')}
        ${field('rl_wel', 'Kênh chào mừng', `<select id="rl_wel">${chOpts(r.welcome_channel, '— Tắt —')}</select>`)}`;
      },
      collect() { return { roles: { autorole: $('#rl_auto').value || null, welcome_channel: $('#rl_wel').value || null } }; },
    },
    chat: {
      name: 'Chatbot AI',
      on: () => Boolean(d.config.chat.channel),
      html() {
        return `<h3>Chatbot AI</h3><p class="mute">Mọi người nhắn trong kênh này, bot sẽ trả lời và nhớ ngữ cảnh gần đây.</p>
        ${cmds([['>setupchat #kênh', 'Bật chatbot ở kênh'], ['>chatoff', 'Tắt chatbot']])}
        ${field('ch_ch', 'Kênh chatbot', `<select id="ch_ch">${chOpts(d.config.chat.channel, '— Tắt —')}</select>`, 'Chọn "Tắt" rồi lưu để ngừng chatbot. Khóa API của chatbot đặt trong file config của bot.')}`;
      },
      collect() { return { chat: { channel: $('#ch_ch').value || null } }; },
    },
    wordchain: {
      name: 'Nối từ',
      on: () => Boolean(d.config.wordchain.channel),
      html() {
        return `<h3>Trò chơi nối từ</h3><p class="mute">Thành viên nối từ liên tiếp trong một kênh riêng.</p>
        ${cmds([['>setupnoitu #kênh', 'Chọn kênh chơi'], ['>start', 'Bắt đầu ván mới'], ['>stop', 'Dừng và xem bảng điểm']])}
        ${field('wc_ch', 'Kênh chơi', `<select id="wc_ch">${chOpts(d.config.wordchain.channel, '— Chưa chọn —')}</select>`, 'Ván chơi bắt đầu bằng lệnh <span class="mono">&gt;start</span> trong Discord.')}`;
      },
      collect() { return { wordchain: { channel: $('#wc_ch').value || null } }; },
    },
    announce: {
      name: 'Gửi thông báo', noSave: true,
      html() {
        return `<h3>Gửi thông báo</h3><p class="mute">Bot đăng một embed vào kênh bạn chọn. Không ping @everyone hay role.</p>
        ${cmds([['>embed', 'Gửi embed bằng lệnh'], ['>announce', 'Thông báo nhanh bằng lệnh']])}
        <div class="grid2">${field('an_ch', 'Kênh', `<select id="an_ch">${chOpts('', '— Chọn kênh —')}</select>`)}
        ${field('an_col', 'Màu viền', '<input id="an_col" type="text" value="#5865F2" maxlength="7" class="mono">')}</div>
        ${field('an_t', 'Tiêu đề', '<input id="an_t" type="text" maxlength="256">')}
        ${field('an_d', 'Nội dung', '<textarea id="an_d" maxlength="2000"></textarea>')}
        <button class="btn primary" id="an_go" type="button">Gửi vào kênh</button>`;
      },
      bind() {
        $('#an_go').onclick = async (e) => {
          const btn = e.currentTarget;
          if (!$('#an_ch').value) return toast('Hãy chọn kênh.', 'err');
          setBusy(btn, true, 'Đang gửi…');
          try {
            await api(`/guilds/${gid}/actions/send-message`, { method: 'POST', body: { channel: $('#an_ch').value, title: $('#an_t').value, description: $('#an_d').value, color: $('#an_col').value } });
            toast('Đã gửi thông báo');
          } catch (err) { toast(err.message, 'err'); }
          setBusy(btn, false);
        };
      },
    },
  };

  async function save(silent) {
    const t = TABS[tab];
    const res = await api(`/guilds/${gid}/config`, { method: 'PUT', body: t.collect() });
    d.rev = res.rev;
    Object.assign(d.config, t.collect());
    if (!silent) toast('Đã lưu. Bot áp dụng trong vòng khoảng 30 giây.');
    renderTabs();
  }

  function renderTabs() {
    $$('.tabs button').forEach((b) => { const t = TABS[b.dataset.k]; $('.st', b).textContent = t.on && t.on() ? '● bật' : ''; });
  }

  function renderBody() {
    const t = TABS[tab];
    $('#body').innerHTML = `<form id="form">${t.html()}${t.noSave ? '' : '<div class="savebar"><button class="btn primary" id="save" type="submit">Lưu thay đổi</button></div>'}</form>`;
    $('#form').onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('#save'); setBusy(btn, true, 'Đang lưu…');
      try { await save(); } catch (err) { toast(err.message, 'err'); }
      setBusy(btn, false);
    };
    if (t.bind) t.bind();
    // Dòng lệnh phản chiếu trạng thái công tắc ngay khi bật/tắt.
    $$('.sw input', $('#body')).forEach((i) => i.addEventListener('change', () => {
      const code = i.closest('.pair-row').querySelector('code');
      code.textContent = code.textContent.replace(/(on|off)$/, i.checked ? 'on' : 'off');
    }));
  }

  function renderPage() {
    box.innerHTML = `<div class="page-head"><div style="display:flex;gap:14px;align-items:center">${guildIcon(d.guild)}<div><h1 style="font-size:1.8rem">${esc(d.guild.name)}</h1><p><span class="dot on"></span>Bot đang hoạt động trong server này</p></div></div></div>
      <div class="srv"><nav class="tabs" aria-label="Tính năng">${Object.entries(TABS).map(([k, t]) => `<button data-k="${k}" class="${k === tab ? 'on' : ''}"><span>${t.name}</span><span class="st"></span></button>`).join('')}</nav>
      <section class="panel" id="body" aria-live="polite"></section></div>`;
    $$('.tabs button').forEach((b) => (b.onclick = () => { tab = b.dataset.k; $$('.tabs button').forEach((x) => x.classList.toggle('on', x === b)); renderBody(); }));
    renderTabs(); renderBody();
  }

  async function load() {
    try { d = await api(`/guilds/${gid}`); } catch (e) { box.innerHTML = `<div class="alert error">${esc(e.message)}</div>`; return; }
    if (!d.botIn) {
      box.innerHTML = `<div class="empty"><h3>Bot chưa ở trong ${esc(d.guild.name)}</h3><p>Mời bot vào server rồi quay lại tab này — trang sẽ tự cập nhật.</p>
        <a class="btn primary" target="_blank" rel="noopener" href="${esc(d.invite)}">Thêm bot vào server</a></div>`;
      window.addEventListener('focus', load, { once: true });
      return;
    }
    renderPage();
  }
  load();
})();
