'use strict';
const isRegister = location.pathname.startsWith('/register');
function showErr(m) { const e = $('#err'); e.textContent = m; e.classList.toggle('hidden', !m); }

(async () => {
  const q = new URLSearchParams(location.search).get('error');
  if (q) showErr(q);
  try { await api('/me'); location.replace('/dashboard'); return; } catch { /* chưa đăng nhập */ }
  try {
    const p = await api('/public');
    $$('.site-name').forEach((e) => (e.textContent = p.siteName));
    document.title = document.title.replace('BotDeck', p.siteName);
    if (p.discordEnabled) { const b = $('#dbtn'); b.classList.remove('disabled'); b.removeAttribute('aria-disabled'); }
    else $('#dhint').classList.remove('hidden');
    if (isRegister && p.firstUser) $('#first').classList.remove('hidden');
    if (isRegister && !p.allowRegister && !p.firstUser) showErr('Hệ thống đang tạm đóng đăng ký.');
  } catch { /* bỏ qua */ }
})();

$('#f').addEventListener('submit', async (e) => {
  e.preventDefault();
  showErr('');
  const username = $('#u').value.trim(), password = $('#p').value;
  if (!username || !password) return showErr('Hãy nhập đầy đủ tên đăng nhập và mật khẩu.');
  if (isRegister) {
    if (password.length < 8) return showErr('Mật khẩu cần tối thiểu 8 ký tự.');
    if (password !== $('#p2').value) return showErr('Hai mật khẩu chưa khớp.');
  }
  const btn = $('#go');
  setBusy(btn, true, isRegister ? 'Đang tạo…' : 'Đang đăng nhập…');
  try {
    await api(isRegister ? '/auth/register' : '/auth/login', { method: 'POST', body: { username, password } });
    location.href = '/dashboard';
  } catch (err) { showErr(err.message); setBusy(btn, false); }
});
