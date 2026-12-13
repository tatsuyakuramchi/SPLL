// SPLL利用許諾契約書（CloudSign FORM版）モックを作る。条文は docs/SPLL_利用許諾契約書_v5.0.md から読み込む
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'SPLL_利用許諾契約書_v5.0.md'), 'utf8');
const body = md.slice(md.indexOf('## 第1条'));
const esc = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const inl = s => esc(s).replace(/\*\*(.+?)\*\*/g,'$1').replace(/`([^`]+)`/g,'$1');
let html = '', inList = 0;
for (const raw of body.split('\n')) {
  const line = raw.replace(/\s+$/,'');
  if (line === '---' || line === '') continue;
  if (line.startsWith('## ')) { html += `<h3>${inl(line.slice(3))}</h3>\n`; continue; }
  let m;
  if ((m = line.match(/^(\d+)\. (.*)$/))) { html += `<p class="cl"><span class="n">${m[1]}</span>${inl(m[2])}</p>\n`; continue; }
  if ((m = line.match(/^\s{3}(\d+)\. (.*)$/))) { html += `<p class="sub"><span class="n">（${m[1]}）</span>${inl(m[2])}</p>\n`; continue; }
  if (line.startsWith('本契約の成立を証するため')) { html += `<p class="end">本契約の成立を証するため、本契約書の電磁的記録を作成し、利用者及び事務局が電子契約システム上で合意の措置を講じ、各自その電磁的記録を保管します。当事者の表示は第1ページの当事者欄のとおりとします。</p>\n`; continue; }
  if (line === '以上') { html += `<p class="ijo">以上</p>\n`; continue; }
  html += `<p class="cl">${inl(line)}</p>\n`;
}
const tpl = fs.readFileSync(path.join(__dirname, 'form_contract_mock.tpl.html'), 'utf8');
fs.writeFileSync(path.join(root, 'SPLL_利用許諾契約書_FORM版モック_v0.1.html'), tpl.replace('<!--CLAUSES-->', html));
console.log('ok', html.length);
