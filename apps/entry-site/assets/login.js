/*
 * SPLL 専用ページへのログイン。Lambda（API_BASE）だけを呼ぶ。
 *   POST /api/login {action:'request', agreement_no, email} → GAS② web_requestLoginCode（一致の有無にかかわらず {login_id}）
 *   POST /api/login {action:'verify', login_id, code}       → GAS② web_verifyLoginCode → {token, expires_at}
 * セッションはこのブラウザの localStorage に期限つきで置く（my.js と同じ鍵）。
 */
{
  const C = window.SPLL_CONFIG || { API_BASE: '', LINKS: {} };
  const $ = id => document.getElementById(id);
  const PREVIEW = !C.API_BASE;
  const KEY = 'spll_my_s';
  const say = (el, text, err) => { el.className = 'msg' + (err ? ' err' : ''); el.textContent = text; };
  const save = (token, exp) => { try { localStorage.setItem(KEY, JSON.stringify({ t: token, exp })); } catch (_) {} };
  const call = async body => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(C.API_BASE.replace(/\/$/, '') + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: ctl.signal, credentials: 'omit', cache: 'no-store' });
      if (r.status === 429) throw new Error('短い時間に操作が続きました。1時間ほどたってからお試しください。');
      const j = await r.json().catch(() => null);
      if (!j) throw new Error('通信に失敗しました。時間をおいてもう一度お試しください。');
      if (!j.ok) throw new Error(j.error || '処理できませんでした。');
      return j.result;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('応答がありません。時間をおいてもう一度お試しください。');
      throw e;
    } finally { clearTimeout(t); }
  };

  const lf = $('loginForm'), cf = $('codeForm');
  let loginId = '';
  const step = n => {
    lf.hidden = n !== 1; cf.hidden = n !== 2;
    (n === 1 ? $('agreementNo') : $('code')).focus();
  };

  lf.addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('loginMsg'), btn = $('loginBtn');
    const no = $('agreementNo').value.trim().toUpperCase(), mail = $('email').value.trim();
    if (!no || !mail) return say(msg, '契約番号とメールアドレスを入力してください。', true);
    if (!/^C-\d{6}-\d{4}$/.test(no)) return say(msg, '契約番号は「C-202612-0001」の形で入力してください。', true);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return say(msg, 'メールアドレスの形式を確認してください。', true);
    if ($('website2').value) return;   // ボット
    btn.disabled = true; say(msg, '確認コードを送っています…');
    try {
      loginId = PREVIEW ? 'LG-preview' : (await call({ action: 'request', agreement_no: no, email: mail })).login_id;
      say(msg, '');
      say($('codeMsg'), PREVIEW ? 'プレビューのため送信していません。6桁の数字ならどれでもログインできます。' : '');
      $('code').value = '';
      step(2);
    } catch (err) { say(msg, err.message, true); }
    finally { btn.disabled = false; }
  });

  // 全角の数字も受け付け、数字以外（空白・ハイフン）は除いて6桁にそろえる
  const digits = v => v.replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)).replace(/\D/g, '').slice(0, 6);
  $('code').addEventListener('input', () => { const v = digits($('code').value); if (v !== $('code').value) $('code').value = v; });
  cf.addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('codeMsg'), btn = $('codeBtn');
    const code = digits($('code').value);
    if (!/^\d{6}$/.test(code)) return say(msg, '確認コード（6桁の数字）を入力してください。', true);
    btn.disabled = true; say(msg, '確認しています…');
    try {
      const r = PREVIEW ? { token: 'preview', expires_at: new Date(Date.now() + 864e5).toISOString() }
        : await call({ action: 'verify', login_id: loginId, code });
      save(r.token, r.expires_at);
      location.replace('my.html');
    } catch (err) { say(msg, err.message, true); btn.disabled = false; }
  });
  $('backBtn').addEventListener('click', () => { say($('codeMsg'), ''); step(1); });
}
