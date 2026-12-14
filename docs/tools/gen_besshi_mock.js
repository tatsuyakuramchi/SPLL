/**
 * 別紙（個別契約・許諾作品通知書）のモックを作る。
 * GAS の本番コード（spll_src/48_besshi.gs の besshiHtml_）をそのまま実行して紙面を出すので、
 * モックの文面＝送られる PDF の文面になる。差し込み項目には印を付けて出どころを示す。
 *   node docs/tools/gen_besshi_mock.js → docs/SPLL_別紙_個別契約モック_v0.1.html
 */
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const root = path.join(__dirname, '..', '..');

const sandbox = {
  Utilities: {
    computeDigest: (a, v) => Array.from(crypto.createHash('sha256').update(Buffer.from(String(v), 'utf8')).digest()).map(b => b > 127 ? b - 256 : b),
    DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 'UTF-8' }
  },
  prop_: k => ({ INVOICE_REG_NUMBER: 'T〔13桁〕', INVOICE_ISSUER_ADDRESS: '〔株式会社アークライトの住所〕', INVOICE_BANK_ACCOUNT: '〔銀行名・支店名・普通・口座番号・口座名義〕' })[k] || ''
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'spll_src', '48_besshi.gs'), 'utf8') + '\nthis.besshiHtml_=besshiHtml_;this.besshiHash_=besshiHash_;', sandbox);

// 差し込み項目の出どころ（画面の凡例と同じキー）
const SRC = {
  input: '専用ページの入力', ledger: '利用許諾契約の台帳', fee: '料金表（申込時の版）', works: '原作マスタ・パートナー（申込時に固定）', auto: '自動（採番・日時）', cfg: '設定'
};
const KEYSRC = {
  creation_title: 'input', usage_category: 'input', applied_at: 'auto',
  agreement_no: 'ledger', party_name: 'ledger', circle_name: 'ledger',
  license_id: 'auto', issued_at: 'auto', invoice_no: 'auto',
  license_term: 'fee', fee_amount_or_rate: 'fee', fee_schedule_version: 'fee', payment_timing: 'fee', payment_due: 'fee', reporting_terms: 'fee', special_terms: 'fee', fee_amount_incl_tax: 'fee',
  territory: 'cfg', work_title: 'works', licensor_name: 'works', credit_text: 'works'
};

const base = {
  agreement_no: 'C-202612-0004', party_name: '山田 太郎', circle_name: '',
  territory: '日本国内', special_terms: '', applied_at: '2026年12月13日 10時05分', issued_at: '2026年12月14日'
};
const samples = {
  prepaid: Object.assign({}, base, {
    license_id: 'SPLL-202612-0019', creation_title: 'シナリオ集『迷宮の夜明け』', usage_category: '商品販売（同人誌・物販）',
    license_term: '入金を確認した日から、期間の定めなし（定額）',
    fee_amount_or_rate: '16,500円（税込）（2原作合計・許諾料は権利者間で分配）', fee_schedule_version: '2026-12-01.1', fee_amount_incl_tax: 16500,
    invoice_no: 'INV-202612-0007', payment_timing: 'PREPAID',
    payment_due: '本別紙が本契約に追加された日から3か月以内（入金の確認で許諾が有効になります）',
    reporting_terms: '利用報告は不要',
    works: [
      { work_id: 'W01', work_title: '星喰いの迷宮 基本ルールブック', licensor_name: '株式会社サンプルゲームズ', credit_text: '©株式会社サンプルゲームズ／「星喰いの迷宮」' },
      { work_id: 'W06', work_title: '辺境開拓記', licensor_name: '有限会社テーブルトーク企画／月影書房', credit_text: '©テーブルトーク企画・月影書房／「辺境開拓記」' }
    ]
  }),
  offset: Object.assign({}, base, {
    license_id: 'SPLL-202612-0012', creation_title: 'リプレイ本『月下の宴』電子版', usage_category: '電子書籍',
    license_term: '本別紙が本契約に追加された日から、本契約の有効期間中（売上連動）',
    fee_amount_or_rate: '販売額（税抜）の10%（1原作でも複数原作でも同率）', fee_schedule_version: '2026-12-01.1', fee_amount_incl_tax: null,
    invoice_no: '', payment_timing: 'OFFSET',
    payment_due: '利用許諾料は、電子書籍配信事業者が利用者に支払う販売代金から差し引いて事務局へ支払い、残額は電子書籍配信事業者から利用者へ送金されます（利用者から事務局へのお支払いはありません）',
    reporting_terms: '配信会社の販売報告によるため、利用者からの報告は不要',
    works: [{ work_id: 'W05', work_title: '月影の神話TRPG', licensor_name: '月影書房', credit_text: '©月影書房／「月影の神話TRPG」' }]
  })
};

// 値に目印を付けて流し、エスケープ後に <mark> へ置き換える
const S0 = '', S1 = '', S2 = '';
const tag = (k, v) => (v === '' || v == null) ? v : S0 + k + S1 + v + S2;
function marked(t) {
  const m = {};
  Object.keys(t).forEach(k => {
    if (k === 'works') m.works = t.works.map(w => ({ work_id: w.work_id, work_title: tag('work_title', w.work_title), licensor_name: tag('licensor_name', w.licensor_name), credit_text: tag('credit_text', w.credit_text) }));
    else if (k === 'fee_amount_incl_tax' || k === 'payment_timing') m[k] = t[k];
    else m[k] = tag(k, t[k]);
  });
  return m;
}
function render(t) {
  const code = sandbox.besshiHash_(t);
  let html = sandbox.besshiHtml_(marked(t));
  const fake = sandbox.besshiHash_(marked(t));
  html = html.split(fake).join(code);
  html = html.replace(new RegExp(S0 + '(\\w+)' + S1 + '([\\s\\S]*?)' + S2, 'g'), (_, k, v) => `<mark class="v s-${KEYSRC[k] || 'auto'}" data-k="${k}">${v}</mark>`);
  // 支払方法の表示（前払い等）は besshiHtml_ がラベルに変えるので、行ごと印を付ける
  html = html.replace(/(<tr><th>支払方法<\/th><td>)([^<（]+)/, '$1<mark class="v s-fee" data-k="payment_timing">$2</mark>');
  html = html.replace(/(<b>)([\d,]+円)(<\/b>)/g, '$1<mark class="v s-fee" data-k="fee_amount_incl_tax">$2</mark>$3');
  const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  const body = html.match(/<body>([\s\S]*)<\/body>/)[1];
  const parts = body.split('<div class="invoice">');
  return { code, style, main: parts[0], invoice: parts[1] ? '<div class="invoice">' + parts[1] : '' };
}
// 紙面の CSS を .doc の中だけに効かせる
function scope(css) {
  return css.split('}').map(r => r.trim()).filter(Boolean).map(r => {
    const [sel, decl] = r.split('{');
    if (/^@page/.test(sel)) return '';
    const s = sel.trim().split(',').map(x => x.trim() === 'body' ? '.doc' : '.doc ' + x.trim()).join(',');
    return s + '{' + decl + '}';
  }).join('\n');
}

const P = render(samples.prepaid), O = render(samples.offset);
const legend = Object.keys(SRC).map(k => `<li><i class="sw s-${k}"></i>${SRC[k]}</li>`).join('');
const tpl = fs.readFileSync(path.join(__dirname, 'besshi_mock.tpl.html'), 'utf8');
const out = tpl
  .replace('/*DOC_CSS*/', scope(P.style))
  .replace('<!--PREPAID_MAIN-->', P.main).replace('<!--PREPAID_INVOICE-->', P.invoice)
  .replace('<!--OFFSET_MAIN-->', O.main)
  .replace('<!--LEGEND-->', legend)
  .replace(/\{\{CODE_P\}\}/g, P.code).replace(/\{\{CODE_O\}\}/g, O.code);
const dest = path.join(root, 'docs', 'SPLL_別紙_個別契約モック_v0.1.html');
fs.writeFileSync(dest, out);
console.log('wrote', dest, out.length);
