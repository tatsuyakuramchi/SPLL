/* SPLL 入口サイト。GAS は呼ばない。Lambda（API_BASE）だけを呼ぶ */
{
  const C = window.SPLL_CONFIG || { API_BASE: '', FORM_ORIGINS: [], LINKS: {} };
  const $ = id => document.getElementById(id);

  // 公開文書へのリンクを設定から入れる
  document.querySelectorAll('[data-link]').forEach(a => {
    const href = (C.LINKS || {})[a.dataset.link];
    if (href) a.setAttribute('href', href);
  });

  const say = (el, text, err) => { el.className = 'msg' + (err ? ' err' : ''); el.textContent = text; };
  const post = async (path, body) => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(C.API_BASE.replace(/\/$/, '') + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal, credentials: 'omit' });
      const j = await r.json().catch(() => ({}));
      return { ok: r.ok, status: r.status, data: j };
    } finally { clearTimeout(t); }
  };

  // はじめての方：確認 → Lambda が受付番号を発行し、formrun の URL を返す → 移動
  const sf = $('startForm');
  if (sf) {
    const boxes = [...sf.querySelectorAll('input[type=checkbox]')];
    const sync = () => { $('startBtn').disabled = !boxes.every(b => b.checked); };
    boxes.forEach(b => b.addEventListener('change', sync)); sync();
    sf.addEventListener('submit', async e => {
      e.preventDefault();
      const msg = $('startMsg'), btn = $('startBtn');
      if (!boxes.every(b => b.checked)) return say(msg, 'すべての確認にチェックしてください。', true);
      if ($('website').value) return; // ボット
      if (!C.API_BASE) return say(msg, 'プレビューのため送信していません。本番では受付番号を発行し、クラウドサインフォームへ移動します。');
      btn.disabled = true; say(msg, 'フォームを準備しています…');
      try {
        const r = await post('/api/intake', { consents: ['contract', 'guideline', 'eligibility', 'privacy'] });
        const url = r.ok && r.data && r.data.redirect_url;
        let okUrl = false;
        try { okUrl = !!url && C.FORM_ORIGINS.includes(new URL(url).origin); } catch (_) {}
        if (!okUrl) throw new Error(r.status === 429 ? 'busy' : 'bad');
        location.assign(url);
      } catch (err) {
        btn.disabled = false;
        say(msg, err.message === 'busy' ? '混み合っています。少し時間をおいてもう一度お試しください。' : 'フォームを開けませんでした。時間をおいてもう一度お試しください。', true);
      }
    });
  }
}
