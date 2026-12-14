/*
 * SPLL 専用ページ。Lambda（API_BASE）だけを呼ぶ。
 *   POST /api/my   {action:'get'|'apply'|'submit_link'|'logout', token, ...}
 *                  → GAS② web_getMyPage / web_applyWorks / web_getSubmitLinkFromMyPage / web_logoutMyPage
 *   GET  /api/works                                                  → GAS② web_listPublishedWorks（Lambda でキャッシュ）
 * セッションは login.html（契約番号＋登録メール＋確認コード）で受け取り、このブラウザの localStorage に期限つきで置く。
 * ないとき・期限切れ・サーバーが LOGIN_REQUIRED を返したときは login.html へ戻す。
 * 画面に出す値はすべて textContent で入れる（HTML として解釈しない）。
 */
{
  const C = window.SPLL_CONFIG || { API_BASE: '', LINKS: {} };
  const $ = id => document.getElementById(id);
  const PREVIEW = !C.API_BASE;
  const KEY = 'spll_my_s';
  const PAGE = 40;

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const say = (node, text, err) => { node.className = 'msg' + (err ? ' err' : ''); node.textContent = text; };
  const store = {
    get() {
      try {
        const v = JSON.parse(localStorage.getItem(KEY) || 'null');
        if (v && v.t && new Date(v.exp) > new Date()) return v.t;
        localStorage.removeItem(KEY);
      } catch (_) {}
      return '';
    },
    clear() { try { localStorage.removeItem(KEY); } catch (_) {} }
  };

  // ---- セッション ----
  const token = store.get();
  const toLogin = () => { store.clear(); location.replace('login.html'); };
  if (!token && !PREVIEW) toLogin();

  // ---- 通信 ----
  const call = async (method, path, body) => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(C.API_BASE.replace(/\/$/, '') + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined, signal: ctl.signal, credentials: 'omit', cache: 'no-store' });
      if (r.status === 429) throw new Error('短い時間に操作が続きました。少し待ってからもう一度お試しください。');
      const j = await r.json().catch(() => null);
      if (!j) throw new Error('通信に失敗しました。時間をおいてもう一度お試しください。');
      if (!j.ok) {
        const msg = String(j.error || '処理できませんでした。');
        if (/^LOGIN_REQUIRED/.test(msg)) { toLogin(); throw new Error('もう一度ログインしてください。'); }
        throw new Error(msg);
      }
      return j.result;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('応答がありません。時間をおいてもう一度お試しください。');
      throw e;
    } finally { clearTimeout(t); }
  };
  const api = {
    get: () => PREVIEW ? Promise.resolve(demo.page()) : call('POST', '/api/my', { action: 'get', token }),
    works: () => PREVIEW ? Promise.resolve(demo.works) : call('GET', '/api/works'),
    apply: data => PREVIEW ? Promise.resolve(demo.apply(data)) : call('POST', '/api/my', { action: 'apply', token, data }),
    submitLink: id => PREVIEW ? Promise.resolve({ url: '' }) : call('POST', '/api/my', { action: 'submit_link', token, license_id: id }),
    logout: () => PREVIEW ? Promise.resolve({ ok: true }) : call('POST', '/api/my', { action: 'logout', token })
  };

  // ---- 状態 ----
  const S = { page: null, works: [], usage: '', selected: [], shown: PAGE, reqId: newReqId(), busy: false };
  function newReqId() {
    const a = new Uint8Array(12); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach((_, i) => { a[i] = Math.random() * 256; });
    return 'r' + Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
  }

  // ---- 申込の状況 ----
  const TONE = { '提出待ち': 'go', '認証済み': 'done', '別紙の同意待ち': 'you', '入金待ち': 'you', '修正のお願い': 'you', '取消': 'off', '終了': 'off', '認証停止中': 'warn' };
  function renderCases() {
    const p = S.page, list = $('caseList'); list.replaceChildren();
    const q = $('queued'); q.replaceChildren();
    (p.queued || []).forEach(x => {
      const c = el('div', 'queued');
      c.append(el('b', '', '受付済み・処理待ち'), el('span', '', `「${x.creation_title}」 ${x.usage_category}・対象原作 ${x.work_count}件（${x.received_at}）。数分で下の一覧に載ります。`));
      q.append(c);
    });
    $('noCases').hidden = p.cases.length > 0 || (p.queued || []).length > 0;
    p.cases.forEach(k => {
      const card = el('article', 'case');
      const hd = el('header');
      const t = el('div'); t.append(el('h3', '', k.creation_title || '（名称未設定）'), el('span', 'lid', k.license_id));
      hd.append(t, el('span', 'badge ' + (TONE[k.status_label] || ''), k.status_label));
      const dl = el('dl');
      const row = (a, b) => { if (!b) return; dl.append(el('dt', '', a), el('dd', '', b)); };
      row('利用区分', k.usage_category);
      row('対象原作', (k.works || []).join('、'));
      row('支払方法', k.payment_label);
      row('申込日', k.applied_at);
      if (k.deadline) row(k.status === 'SIGNING' ? '同意の期限' : '入金の期限', k.deadline);
      const next = el('p', 'next'); next.append(el('b', '', '次にすること：'), document.createTextNode(k.next_action || '—'));
      card.append(hd, dl, next);
      if (k.can_submit) {
        const b = el('button', 'btn primary small', '作品を提出する'); b.type = 'button';
        b.addEventListener('click', () => goSubmit(k.license_id, b));
        const act = el('div', 'actions'); act.append(b); card.append(act);
      }
      list.append(card);
    });
  }
  async function goSubmit(id, btn) {
    btn.disabled = true;
    try {
      const r = await api.submitLink(id);
      if (PREVIEW) { alertMsg('プレビューのため提出ページへは移動しません。'); return; }
      let ok = false; try { ok = (C.SUBMIT_ORIGINS || []).includes(new URL(r.url).origin); } catch (_) {}
      if (!ok) throw new Error('提出ページを開けませんでした。事務局へお問い合わせください。');
      location.assign(r.url);
    } catch (e) { alertMsg(e.message, true); }
    finally { btn.disabled = false; }
  }
  function alertMsg(text, err) {
    let n = $('caseMsg'); if (!n) { n = el('div'); n.id = 'caseMsg'; n.setAttribute('role', 'status'); $('caseList').before(n); }
    say(n, text, err);
  }

  // ---- 新しく申し込む ----
  function renderUsage() {
    const box = $('usageList'); box.replaceChildren();
    S.page.usage_options.forEach((u, i) => {
      const lab = el('label', 'opt');
      const r = el('input'); r.type = 'radio'; r.name = 'usage'; r.value = u.category; r.checked = S.usage === u.category;
      r.addEventListener('change', () => { S.usage = u.category; sync(); });
      const body = el('span', 'opt-b');
      body.append(el('b', '', u.category), el('span', 'fee', u.fee_label || ''), el('span', 'pay-tag ' + (u.payment_timing || '').toLowerCase(), u.payment_label || ''));
      lab.append(r, body); box.append(lab);
    });
  }
  const norm = s => String(s || '').normalize('NFKC').toLowerCase();
  function filtered() {
    const q = norm($('q').value).split(/\s+/).filter(Boolean), cat = $('cat').value;
    return S.works.filter(w => (!cat || w.cat === cat) && q.every(t => norm(w.name + ' ' + w.pub).includes(t)));
  }
  function renderWorks() {
    const hits = filtered(), list = $('workList'); list.replaceChildren();
    const max = S.page.max_works, full = S.selected.length >= max;
    hits.slice(0, S.shown).forEach(w => {
      const li = el('li'); const lab = el('label', 'work');
      const cb = el('input'); cb.type = 'checkbox'; cb.value = w.id; cb.checked = S.selected.includes(w.id);
      cb.disabled = !cb.checked && full;
      cb.addEventListener('change', () => { toggle(w.id, cb.checked); });
      const body = el('span', 'work-b'); body.append(el('b', '', w.name), el('span', '', [w.pub, w.cat].filter(Boolean).join('　')));
      lab.append(cb, body); li.append(lab); list.append(li);
    });
    $('hitCount').textContent = hits.length ? `${hits.length}件${hits.length > S.shown ? `（${S.shown}件まで表示）` : ''}` : '見つかりませんでした。言葉を変えてお試しください。';
    $('more').hidden = hits.length <= S.shown;
  }
  function toggle(id, on) {
    const max = S.page.max_works;
    if (on && !S.selected.includes(id)) { if (S.selected.length >= max) return; S.selected.push(id); }
    if (!on) S.selected = S.selected.filter(x => x !== id);
    renderWorks(); renderSel(); sync();
  }
  function renderSel() {
    const ul = $('selList'); ul.replaceChildren();
    S.selected.forEach(id => {
      const w = S.works.find(x => x.id === id) || { name: id };
      const li = el('li', 'chip'); li.append(el('span', '', w.name));
      const x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', w.name + ' を外す');
      x.addEventListener('click', () => toggle(id, false));
      li.append(x); ul.append(li);
    });
    $('selCount').textContent = S.selected.length;
    $('selEmpty').hidden = S.selected.length > 0;
  }
  const PAY_NOTE = {
    PREPAID: '前払い：別紙に請求書が付きます。別紙に同意したあと、請求書の振込先へお支払いください。入金を確認した時点で許諾が有効になります（3か月以内）。',
    POSTPAID: '後払い：別紙に同意した時点で許諾が有効になります。利用許諾料は料金表の定めにより精算します。',
    OFFSET: '相殺：別紙に同意した時点で許諾が有効になります。利用許諾料は電子書籍配信事業者が販売代金から差し引いて事務局へ支払い、残額が配信事業者からあなたへ送金されます。あなたから事務局へのお支払いはありません。'
  };
  function sync() {
    const title = $('title').value.trim();
    $('titleCount').textContent = $('title').value.length;
    const u = S.page.usage_options.find(x => x.category === S.usage);
    $('sTitle').textContent = title || '—';
    $('sUsage').textContent = u ? u.category : '—';
    $('sFee').textContent = u ? (u.fee_label || '料金表のとおり') : '—';
    $('sPay').textContent = u ? (u.payment_label || '—') : '—';
    $('sWorks').textContent = S.selected.length ? S.selected.map(id => (S.works.find(w => w.id === id) || { name: id }).name).join('、') : '—';
    $('payNote').textContent = u ? (PAY_NOTE[u.payment_timing] || '') : '';
    $('applyBtn').disabled = S.busy || !(title && u && S.selected.length && $('agree').checked);
  }
  async function submit(e) {
    e.preventDefault();
    const msg = $('applyMsg');
    const title = $('title').value.trim();
    if (!title) return say(msg, '二次創作物の名称を入力してください。', true);
    if (!S.usage) return say(msg, '利用区分を選んでください。', true);
    if (!S.selected.length) return say(msg, '対象原作を1つ以上選んでください。', true);
    if (!$('agree').checked) return say(msg, '内容の確認にチェックしてください。', true);
    S.busy = true; sync(); say(msg, '送っています…');
    try {
      await api.apply({ creation_title: title, usage_category: S.usage, work_ids: S.selected.slice(), request_id: S.reqId });
      say(msg, `「${title}」の申込を受け付けました。事務局が内容を確認したあと、クラウドサインから別紙が届きます。` + (PREVIEW ? '（プレビューのため送信していません）' : ''));
      S.reqId = newReqId(); S.selected = []; $('applyForm').reset(); S.usage = '';
      renderUsage(); renderWorks(); renderSel();
      await refresh();
      $('cases').scrollIntoView({ behavior: 'smooth' });
    } catch (err) { say(msg, err.message, true); }
    finally { S.busy = false; sync(); }
  }

  async function refresh() {
    S.page = await api.get();
    $('agNo').textContent = S.page.agreement_no;
    $('agName').textContent = S.page.party_name || '—';
    $('agExp').textContent = S.page.session_expires_at || '—';
    $('maxWorks').textContent = S.page.max_works;
    $('titleMax').textContent = S.page.title_max;
    renderCases();
  }

  async function start() {
    if (!token && !PREVIEW) return;
    try {
      const [, works] = await Promise.all([refresh(), api.works()]);
      S.works = works || [];
      const cats = [...new Set(S.works.map(w => w.cat).filter(Boolean))].sort();
      cats.forEach(c => { const o = el('option', '', c); o.value = c; $('cat').append(o); });
      renderUsage(); renderWorks(); renderSel(); sync();
      $('loading').hidden = true; $('app').hidden = false;
    } catch (e) { gate(e.message); }
  }
  function gate(text) { $('loading').hidden = true; $('gateMsg').textContent = text; $('gate').hidden = false; }

  $('title').addEventListener('input', sync);
  $('agree').addEventListener('change', sync);
  $('q').addEventListener('input', () => { S.shown = PAGE; renderWorks(); });
  $('cat').addEventListener('change', () => { S.shown = PAGE; renderWorks(); });
  $('more').addEventListener('click', () => { S.shown += PAGE; renderWorks(); });
  $('reload').addEventListener('click', () => refresh().catch(e => alertMsg(e.message, true)));
  $('applyForm').addEventListener('submit', submit);
  $('logoutBtn').addEventListener('click', async () => {
    $('logoutBtn').disabled = true;
    try { await api.logout(); } catch (_) { /* 失敗してもこのブラウザからは消す */ }
    toLogin();
  });

  // ---- プレビュー用のデータ（API_BASE が空のときだけ使う。架空の内容） ----
  const demo = {
    works: [
      ['W01', '星喰いの迷宮', 'サンプルゲームズ', 'ルールブック'], ['W02', '黄昏ギルド戦記', 'ギルドワークス', 'ルールブック'],
      ['W03', '深淵図書館RPG', '月影書房', 'ルールブック'], ['W04', '蒸気都市アルヴァ', 'アルヴァ制作委員会', 'サプリメント'],
      ['W05', '月影の神話TRPG', '月影書房', 'ルールブック'], ['W06', '辺境開拓記', 'テーブルトーク企画', 'シナリオ集'],
      ['W07', '夢見る機械の国', 'サンプルゲームズ', 'サプリメント'], ['W08', '砂海のキャラバン', 'ギルドワークス', 'シナリオ集'],
      ['W09', '七つ鐘の聖堂', 'テーブルトーク企画', 'シナリオ集'], ['W10', '霧の港町奇譚', '月影書房', 'サプリメント']
    ].map(([id, name, pub, cat]) => ({ id, name, pub, cat })),
    cases: [
      { license_id: 'SPLL-202612-0012', creation_title: 'リプレイ本『月下の宴』', usage_category: '電子書籍', works: ['月影の神話TRPG'], status: 'AWAITING_SUBMISSION', status_label: '提出待ち', next_action: '許諾が有効です。二次創作物ができたら提出してください。', payment_label: '相殺', applied_at: '2026-12-02', deadline: '', can_submit: true },
      { license_id: 'SPLL-202612-0019', creation_title: 'シナリオ集『迷宮の夜明け』', usage_category: '商品販売（同人誌・物販）', works: ['星喰いの迷宮', '辺境開拓記'], status: 'PAYMENT_PENDING', status_label: '入金待ち', next_action: '別紙に付いた請求書の振込先へお支払いください。入金を確認すると許諾が有効になります。', payment_label: '前払い', applied_at: '2026-12-08', deadline: '2027-03-10', can_submit: false },
      { license_id: 'SPLL-202612-0023', creation_title: 'キャラクターシート集', usage_category: '商品販売（同人誌・物販）', works: ['黄昏ギルド戦記'], status: 'APPROVAL_PENDING', status_label: '確認中', next_action: '事務局が申込の内容を確認しています。', payment_label: '前払い', applied_at: '2026-12-12', deadline: '', can_submit: false }
    ],
    queued: [],
    page() {
      return { agreement_no: 'C-202612-0004', party_name: '山田 太郎（サンプル）', session_expires_at: '2026-12-14 18:30', cases: this.cases, queued: this.queued,
        usage_options: [
          { category: '商品販売（同人誌・物販）', fee_label: '16,500円（税込）／二次創作物1つ', payment_timing: 'PREPAID', payment_label: '前払い' },
          { category: '電子書籍', fee_label: '販売額（税抜）の10%', payment_timing: 'OFFSET', payment_label: '相殺' },
          { category: '動画・配信（収益化あり）', fee_label: '収益の10%', payment_timing: 'POSTPAID', payment_label: '後払い' }
        ], max_works: 5, title_max: 100 };
    },
    apply(d) {
      this.queued = [{ queue_id: 'AQ-demo', creation_title: d.creation_title, usage_category: d.usage_category, work_count: d.work_ids.length, received_at: new Date().toISOString().slice(0, 10) }];
      return { queue_id: 'AQ-demo' };
    }
  };

  start();
}
