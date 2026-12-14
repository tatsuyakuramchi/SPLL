/**
 * SPLL 45_mypage ― 専用ページ（作品の選択と申込）と、別紙（個別契約）の作成・送信・同意・期限（改修計画 P3・P4）
 *
 * 流れ（利用許諾契約書 第3条・第6条、別紙 v1.0）
 *   1. 利用許諾契約を結ぶと、契約番号と専用ページの入口（ログイン）を登録メールで案内する
 *      専用ページには「契約番号＋登録メールアドレス」を入力し、登録メールに届く6桁の確認コードでログインする
 *   2. 専用ページで、二次創作物の名称・利用区分・対象原作を選んで申し込む → Apply_Queue に1行（ロックなし・すぐ返す）
 *   3. 定期実行（processApplyQueue_）が SPLL番号を採番し、条件（対象原作・権利者・料金表の版・支払方法）を固定 → 承認待ち
 *      権利者の決まらない原作があれば個別確認（MANUAL_REVIEW）
 *   4. 事務局が承認（53_admin_approvals）→ APPROVED
 *   5. 定期実行（processBesshiSend_）が別紙PDF（前払いは請求書つき）を作り、CloudSign API で送信 → 同意待ち（SIGNING）
 *   6. CloudSign の締結通知（processBesshiEvent_）：照合コードが台帳と一致 → 別紙が本契約に追加（CLOUDSIGN_SIGNED）
 *      前払いは入金待ち、後払い・相殺は提出待ち。一致しなければ HOLD（法務確認）
 *   7. 日次（expireBesshi_）：同意待ちは送信から3か月、前払いの入金待ちは追加から3か月で取消
 *
 * 専用ページは入口サイト（S3 の my.html）にあり、Lambda から GAS② の RPC（?rpc=1）で呼ばれる。
 * ログインすると、ブラウザに一定時間（既定24時間）有効なセッション（MY_PAGE トークン）を渡す。台帳にはハッシュだけを持つ。
 * 確認コードもハッシュだけを保存し、10分で失効・5回まちがえると使えなくなる。
 * 口座情報はメール・専用ページに出さない（振込先は別紙に付した請求書にだけ載る）。
 */

const MY_PAGE_PURPOSE = 'MY_PAGE';
const APPLY_TITLE_MAX = 100;
/** 1日に受け付ける申込の上限（同じ契約番号）。連打・誤操作の歯止め */
function applyDailyLimit_(){ return num_(getConfig_('APPLY_DAILY_LIMIT', '10')) || 10; }
/** ログインしたままでいられる時間（時間） */
function myPageSessionHours_(){ return num_(getConfig_('MY_PAGE_SESSION_HOURS', '24')) || 24; }
const LOGIN_CODE_MINUTES = 10;
const LOGIN_CODE_MAX_TRIES = 5;
/** 別紙の同意期限・前払いの入金期限（月）。利用許諾契約書 第3条第4項・第6条第6項 */
function besshiExpiryMonths_(){ return num_(getConfig_('BESSHI_EXPIRY_MONTHS', '3')) || 3; }

/** 専用ページのログインの URL（入口サイト）。メールにはこれだけを載せる（トークンは載せない） */
function myPageLoginUrl_(){
  return String(getConfig_('MY_PAGE_LOGIN_URL', '') || '').trim() || 'login.html';
}

// ============================================================
// セッション（ログインで発行。メールでは送らない）
// ============================================================
/** 専用ページのセッションを発行する。ほかの端末のセッションは残す。平文はここでだけ返す */
function issueMyPageSession_(agreementNo){
  const no = String(agreementNo || '');
  if(!agreementByNo_(no)) throw new Error('DATA_NOT_FOUND: 利用許諾契約がありません: ' + no);
  const token = Utilities.getUuid() + randCode_(8);
  const expires = new Date(Date.now() + myPageSessionHours_() * 3600 * 1000).toISOString();
  appendRow_(ssOps_(), 'Access_Tokens', { token_id: Utilities.getUuid(), contract_id: '', license_id: '', reference_id: '',
    agreement_no: no, purpose: MY_PAGE_PURPOSE, token_hash: hash_(token), status: 'OPEN',
    expires_at: expires, max_uses: 0, used_count: 0, last_used_at: '',
    issued_at: new Date().toISOString(), revoked_at: '' });
  return { token: token, expires_at: expires };
}
/** 契約のセッションをすべて終わらせる（契約の終了で使う） */
function revokeMyPageTokens_(agreementNo){
  readRows_(ssOps_(), 'Access_Tokens').forEach(function(t){
    if(t.purpose === MY_PAGE_PURPOSE && t.agreement_no === String(agreementNo) && t.status === 'OPEN')
      updateRow_(ssOps_(), 'Access_Tokens', 'token_id', t.token_id, { status: 'REVOKED', revoked_at: new Date().toISOString() });
  });
}
/** トークン → 有効な利用許諾契約。無効・終了・確認中は利用者向けの言葉で断る */
function myPageAgreement_(token){
  const tok = resolveToken_(token, MY_PAGE_PURPOSE);
  if(!tok || !tok.agreement_no) throw new Error('LOGIN_REQUIRED: ログインの有効期限が切れました。もう一度ログインしてください。');
  const a = agreementByNo_(tok.agreement_no);
  if(!a) throw new Error('LOGIN_REQUIRED: もう一度ログインしてください。');
  if(a.status === 'REVIEW') throw new Error('ご契約の内容を事務局で確認しています。確認が済みしだいメールでお知らせします。');
  if(a.status !== 'ACTIVE') throw new Error('この利用許諾契約は終了しています。');
  return { tok: tok, agreement: a };
}

// ============================================================
// 専用ページ（RPC）
// ============================================================
/** 状態 → 利用者向けの表示（段階・次にすること） */
const MY_PAGE_STATUS = {
  APPLICATION_RECEIVED: ['受付', '申込を受け付けました。内容を確認しています。'],
  APPROVAL_PENDING:     ['確認中', '事務局が申込の内容を確認しています。'],
  MANUAL_REVIEW:        ['確認中', '事務局が対象原作の権利関係を確認しています。'],
  APPROVED:             ['別紙を準備中', '別紙（許諾作品通知書）を作成しています。まもなく電子契約のメールが届きます。'],
  SIGNING:              ['別紙の同意待ち', 'クラウドサインから届いたメールを開き、別紙の内容を確認して同意してください。'],
  PAYMENT_PENDING:      ['入金待ち', '別紙に付いた請求書の振込先へお支払いください。入金を確認すると許諾が有効になります。'],
  HOLD:                 ['確認中', '別紙の内容を事務局で確認しています。'],
  AWAITING_SUBMISSION:  ['提出待ち', '許諾が有効です。二次創作物ができたら提出してください。'],
  REVIEWING:            ['審査中', '提出いただいた二次創作物を審査しています。'],
  CORRECTION_REQUIRED:  ['修正のお願い', 'メールでお送りした内容を確認し、修正して再提出してください。'],
  CERTIFIED:            ['認証済み', '認証されました。認証バッジをお使いいただけます。'],
  SUSPENDED:            ['認証停止中', '認証を一時停止しています。事務局からのメールをご確認ください。'],
  TERMINATED:           ['終了', 'この許諾は終了しました。'],
  CANCELLED:            ['取消', 'この申込は取り消されました。']
};
const SUBMITTABLE_STATUSES = ['AWAITING_SUBMISSION','REVIEWING','CORRECTION_REQUIRED','CERTIFIED'];

/** 利用区分の選択肢（料金表）。支払方法と金額の目安を添える */
function myPageUsageOptions_(){
  return feeRows_().map(function(r){
    const t = computeFeeTerms_(r.usage_category, 1);
    return { category: r.usage_category, fee_label: t.fee_amount_or_rate, fee_model: t.fee_model,
      payment_timing: t.payment_timing, payment_label: PAYMENT_TIMING_LABEL[t.payment_timing] || '' };
  });
}

/** 専用ページの表示内容 */
function web_getMyPage(token){
  const ctx = myPageAgreement_(token);
  const a = ctx.agreement;
  const works = readRows_(ssOps_(), 'License_Works');
  const cases = agreementCases_(a.agreement_no)
    .sort(function(x, y){ return String(y.created_at).localeCompare(String(x.created_at)); })
    .map(function(k){
      const st = normalizeCaseStatus_(k.case_status);
      const label = MY_PAGE_STATUS[st] || [st, ''];
      return {
        license_id: k.license_id, creation_title: k.creation_title || '', usage_category: k.usage_category || '',
        works: works.filter(function(w){ return w.license_id === k.license_id && String(w.active) !== 'false'; })
          .map(function(w){ return w.work_name_snapshot; }),
        status: st, status_label: label[0], next_action: label[1],
        payment_timing: k.payment_timing || '', payment_label: PAYMENT_TIMING_LABEL[k.payment_timing] || '',
        payment_status: k.payment_status || '',
        besshi_sent_at: String(k.besshi_sent_at || '').slice(0, 10),
        besshi_agreed_at: String(k.besshi_agreed_at || '').slice(0, 10),
        deadline: myPageDeadline_(k, st),
        can_submit: SUBMITTABLE_STATUSES.indexOf(st) >= 0,
        applied_at: String(k.created_at || '').slice(0, 10)
      };
    });
  // 受付表で処理を待っている申込（まだSPLL番号が無いもの）
  const queued = readRows_(ssOps_(), 'Apply_Queue')
    .filter(function(q){ return q.agreement_no === a.agreement_no && (q.status === 'QUEUED' || q.status === 'PROCESSING'); })
    .map(function(q){ return { queue_id: q.queue_id, creation_title: q.creation_title || '', usage_category: q.usage_category || '',
      work_count: parseJson_(q.work_ids_json, []).length, received_at: String(q.received_at || '').slice(0, 10) }; });
  return {
    agreement_no: a.agreement_no, party_name: a.party_display_name || '',
    signed_at: String(a.signed_at || '').slice(0, 10),
    session_expires_at: ctx.tok.expires_at ? Utilities.formatDate(new Date(ctx.tok.expires_at), 'JST', 'yyyy-MM-dd HH:mm') : '',
    cases: cases, queued: queued,
    usage_options: myPageUsageOptions_(),
    max_works: formMaxWorks_(),
    title_max: APPLY_TITLE_MAX,
    office_contact: getConfig_('OFFICE_CONTACT', '')
  };
}
/** 同意・入金の期限（表示用 YYYY-MM-DD） */
function myPageDeadline_(k, st){
  const m = besshiExpiryMonths_();
  if(st === 'SIGNING' && k.besshi_sent_at) return addMonthsIso_(new Date(k.besshi_sent_at), m).slice(0, 10);
  if(st === 'PAYMENT_PENDING' && k.besshi_agreed_at) return addMonthsIso_(new Date(k.besshi_agreed_at), m).slice(0, 10);
  return '';
}

/** 公開中の原作（専用ページの検索・選択用）。中継（Lambda）がキャッシュする前提で、トークンは要らない */
function web_listPublishedWorks(){
  return readRows_(ssMaster_(), 'Works_Master')
    .filter(function(w){ return w.publish_status === 'PUBLISHED'; })
    .map(function(w){ return { id: w.work_id, name: w.work_name, pub: w.publisher || '', cat: w.category || '',
      credit: w.credit_text || '', media: String(w.media || '').split(',').filter(Boolean) }; });
}

/**
 * 申込の受付。受付表に1行足して返すだけ（採番・条件の確定は定期実行）。
 *   data … { creation_title, usage_category, work_ids:[...], request_id（画面が作る乱数。再送の判定に使う） }
 * 同じ request_id の再送は同じ受付を返す（二重に申し込まれない）。
 */
function web_applyWorks(token, data){
  const ctx = myPageAgreement_(token);
  const a = ctx.agreement;
  data = data || {};
  const title = String(data.creation_title || '').replace(/\s+/g, ' ').trim();
  if(!title) throw new Error('二次創作物の名称（予定）を入力してください。');
  if(title.length > APPLY_TITLE_MAX) throw new Error('二次創作物の名称は' + APPLY_TITLE_MAX + '文字以内で入力してください。');
  const usage = String(data.usage_category || '');
  if(!feeRuleFor_(usage)) throw new Error('利用区分を選んでください。');
  const ids = (Array.isArray(data.work_ids) ? data.work_ids : []).map(String)
    .filter(function(id, i, arr){ return id && arr.indexOf(id) === i; });
  if(!ids.length) throw new Error('対象原作を1つ以上選んでください。');
  if(ids.length > formMaxWorks_()) throw new Error('対象原作は' + formMaxWorks_() + '件まで選べます。');
  const published = {};
  readRows_(ssMaster_(), 'Works_Master').forEach(function(w){ if(w.publish_status === 'PUBLISHED') published[w.work_id] = true; });
  const bad = ids.filter(function(id){ return !published[id]; });
  if(bad.length) throw new Error('選べない原作が含まれています。ページを読み込み直してください。');
  const reqId = String(data.request_id || '').slice(0, 64);
  if(!/^[A-Za-z0-9_-]{8,64}$/.test(reqId)) throw new Error('画面を読み込み直してから、もう一度お試しください。');
  const dedupe = hash_(a.agreement_no + '|' + reqId);
  const queue = readRows_(ssOps_(), 'Apply_Queue');
  const same = queue.find(function(q){ return q.dedupe_key === dedupe; });
  if(same) return { queue_id: same.queue_id, duplicate: true };
  const today = Utilities.formatDate(new Date(), 'JST', 'yyyyMMdd');
  const todays = queue.filter(function(q){
    return q.agreement_no === a.agreement_no && q.received_at && Utilities.formatDate(new Date(q.received_at), 'JST', 'yyyyMMdd') === today; });
  if(todays.length >= applyDailyLimit_()) throw new Error('本日の申込の上限に達しました。明日以降にお申し込みください。');
  const queueId = 'AQ-' + Utilities.getUuid();
  appendRow_(ssOps_(), 'Apply_Queue', { queue_id: queueId, agreement_no: a.agreement_no, token_id: ctx.tok.token_id,
    work_ids_json: JSON.stringify(ids), usage_category: sanitizeCell_(usage), dedupe_key: dedupe, status: 'QUEUED',
    license_id: '', attempts: 0, last_error: '', received_at: new Date().toISOString(), processed_at: '',
    creation_title: sanitizeCell_(title) });
  return { queue_id: queueId, duplicate: false };
}

/** 専用ページから提出ページへ（許諾が有効な案件だけ）。押されたときに提出用トークンを発行する */
function web_getSubmitLinkFromMyPage(token, licenseId){
  const ctx = myPageAgreement_(token);
  const k = agreementCases_(ctx.agreement.agreement_no).find(function(x){ return x.license_id === String(licenseId || ''); });
  if(!k) throw new Error('この契約の申込ではありません。');
  if(SUBMITTABLE_STATUSES.indexOf(normalizeCaseStatus_(k.case_status)) < 0) throw new Error('この申込はまだ提出できません（許諾が有効になってから提出できます）。');
  if(!rateLimit_('mySubmit:' + ctx.tok.token_id, 20, 3600)) throw new Error('操作回数が上限に達しました。時間をおいて再度お試しください。');
  revokeTokens_(k.license_id, 'SUBMISSION');
  const st = prepareSubmissionToken_(k.license_id);
  logEvent_('license_case', k.license_id, 'licensee', null, { submit_link_issued_from: 'MY_PAGE' });
  return { url: userPageUrl_('upload', 't', st) };
}

// ============================================================
// 契約番号の予約（入口「はじめての方」→ Lambda → ここ。番号は締結書類に印字される）
// ============================================================
function intakeDailyLimit_(){ return num_(getConfig_('INTAKE_DAILY_LIMIT', '300')) || 300; }
function web_reserveAgreementNo(clientKey){
  const client = hash_('client|' + String(clientKey || ''));
  if(!rateLimit_('intakeClient:' + client, 5, 3600)) throw new Error('短い時間に何度も申込が始められました。1時間ほどたってからお試しください。');
  if(!rateLimit_('intakeDay:' + Utilities.formatDate(new Date(), 'JST', 'yyyyMMdd'), intakeDailyLimit_(), 86400))
    throw new Error('本日の受付は上限に達しました。明日以降にお試しください。');
  return reserveAgreementNo_(clientKey);
}

// ============================================================
// ログイン（入口「すでに契約している方」）：契約番号＋登録メールアドレス → 確認コード（6桁）→ セッション
// ============================================================
/**
 * 確認コードを求める。一致の有無にかかわらず同じ応答（login_id）を返す。
 * 一致したとき：有効な契約 → 登録メールへ確認コード。確認中 → 確認中の案内。終了 → 終了の案内（いずれもコードは送らない）
 *   clientKey … 中継（Lambda）が渡す接続元の識別子（そのまま保存せずハッシュにする）
 * 台帳（Login_Challenges）には、入力された番号・メールのハッシュ・コードのハッシュだけを残す。
 */
function web_requestLoginCode(agreementNo, email, clientKey){
  const no = String(agreementNo || '').trim().toUpperCase().slice(0, 32);
  const mail = normalizeEmail_(email);
  const client = hash_('client|' + String(clientKey || ''));
  const okNo = rateLimit_('loginReqNo:' + no, 5, 3600);
  const okClient = rateLimit_('loginReqClient:' + client, 10, 3600);
  if(!okNo || !okClient) throw new Error('短い時間に何度も確認コードが求められました。1時間ほどたってからお試しください。');
  const id = 'LG-' + Utilities.getUuid();
  const now = new Date();
  const row = { challenge_id: id, agreement_no_input: no.replace(/[^A-Z0-9-]/g, ''), email_hash: mail ? hash_(mail.toLowerCase()) : '',
    code_hash: '', status: 'NO_MATCH', attempts: 0, client_key: client, created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + LOGIN_CODE_MINUTES * 60 * 1000).toISOString(), used_at: '' };
  const a = (/^C-\d{6}-\d{4}$/.test(no) && mail) ? agreementByNo_(no) : null;
  const match = !!a && !!a.contact_email && hash_(String(normalizeEmail_(a.contact_email)).toLowerCase()) === row.email_hash;
  const vars = match ? { agreement_no: a.agreement_no, party_name: a.party_display_name || 'ご契約者',
    office_contact: getConfig_('OFFICE_CONTACT', ''), login_url: myPageLoginUrl_() } : null;
  if(match && a.status === 'ACTIVE'){
    const code = loginCode_();
    row.code_hash = hash_(id + '|' + code);
    row.status = 'PENDING';
    appendRow_(ssOps_(), 'Login_Challenges', row);
    vars.code = code; vars.minutes = LOGIN_CODE_MINUTES;
    sendPlainMail_(normalizeEmail_(a.contact_email), LOGIN_CODE_SUBJECT, LOGIN_CODE_BODY, vars);
    return { login_id: id };
  }
  if(match && a.status === 'TERMINATED'){
    row.status = 'ENDED_NOTICE';
    sendPlainMail_(normalizeEmail_(a.contact_email), AGREEMENT_ENDED_SUBJECT, AGREEMENT_ENDED_BODY, vars);
  }else if(match && a.status === 'REVIEW'){
    row.status = 'REVIEW_NOTICE';
    sendPlainMail_(normalizeEmail_(a.contact_email), AGREEMENT_REVIEW_SUBJECT, AGREEMENT_REVIEW_BODY, vars);
  }
  if(row.agreement_no_input) appendRow_(ssOps_(), 'Login_Challenges', row);
  return { login_id: id };
}

/** 6桁の確認コード（UUID の乱数を SHA-256 にかけ、先頭4バイトから作る） */
function loginCode_(){
  const d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + '|' + Date.now());
  let n = 0;
  for(let i = 0; i < 4; i++) n = n * 256 + (d[i] & 255);
  return String(n % 1000000).padStart(6, '0');
}

/**
 * 確認コードでログインする。成功で { token, expires_at, agreement_no }。
 * コードは10分で失効、5回まちがえると使えない（確認コードを求め直す）。理由は区別せず同じ言葉で断る。
 */
function web_verifyLoginCode(loginId, code, clientKey){
  const id = String(loginId || '').slice(0, 64);
  const c = String(code || '').replace(/\s/g, '');
  const client = hash_('client|' + String(clientKey || ''));
  if(!rateLimit_('loginVerifyClient:' + client, 30, 3600)) throw new Error('短い時間に何度も入力されました。1時間ほどたってからお試しください。');
  const NG = '確認コードが正しくないか、有効期限が切れています。';
  if(!/^LG-/.test(id) || !/^\d{6}$/.test(c)) throw new Error(NG);
  return withLicenseLock_(function(){
    const ch = readRows_(ssOps_(), 'Login_Challenges').find(function(r){ return r.challenge_id === id; });
    if(!ch || ch.status !== 'PENDING') throw new Error(NG);
    if(new Date(ch.expires_at) < new Date()){
      updateRow_(ssOps_(), 'Login_Challenges', 'challenge_id', id, { status: 'EXPIRED' });
      throw new Error(NG);
    }
    const tries = num_(ch.attempts) + 1;
    if(hash_(id + '|' + c) !== ch.code_hash){
      updateRow_(ssOps_(), 'Login_Challenges', 'challenge_id', id,
        { attempts: tries, status: tries >= LOGIN_CODE_MAX_TRIES ? 'LOCKED' : 'PENDING' });
      if(tries >= LOGIN_CODE_MAX_TRIES) throw new Error('確認コードを' + LOGIN_CODE_MAX_TRIES + '回まちがえたため、このコードは使えなくなりました。もう一度確認コードを求めてください。');
      throw new Error(NG);
    }
    const a = agreementByNo_(ch.agreement_no_input);
    if(!a || a.status !== 'ACTIVE'){
      updateRow_(ssOps_(), 'Login_Challenges', 'challenge_id', id, { attempts: tries, status: 'NOT_ACTIVE' });
      throw new Error('この利用許諾契約ではログインできません。事務局へお問い合わせください。');
    }
    updateRow_(ssOps_(), 'Login_Challenges', 'challenge_id', id, { attempts: tries, status: 'USED', used_at: new Date().toISOString() });
    const s = issueMyPageSession_(a.agreement_no);
    logEvent_('agreement', a.agreement_no, 'system', null, { my_page_login: true });
    return { token: s.token, expires_at: s.expires_at, agreement_no: a.agreement_no };
  });
}

/** ログアウト（このブラウザのセッションだけ終わらせる）。無効なトークンでもエラーにしない */
function web_logoutMyPage(token){
  const tok = resolveToken_(token, MY_PAGE_PURPOSE);
  if(tok) updateRow_(ssOps_(), 'Access_Tokens', 'token_id', tok.token_id, { status: 'REVOKED', revoked_at: new Date().toISOString() });
  return { ok: true };
}

const LOGIN_CODE_SUBJECT = '【SPLL】専用ページの確認コード（契約番号 {{agreement_no}}）';
const LOGIN_CODE_BODY = [
  '{{party_name}} 様', '',
  'SPLL事業TRPG事務局です。契約番号 {{agreement_no}} の専用ページへのログインのため、確認コードをお送りします。', '',
  '確認コード：{{code}}', '',
  '・ログインの画面にこのコードを入力してください。{{minutes}}分で使えなくなります。',
  '・このコードは他の人に教えないでください。事務局がコードをおたずねすることはありません。',
  '・事務局がメールで振込先をお知らせすることはありません。振込先は別紙に付した請求書にだけ記載しています。', '',
  'ログインに心当たりのない場合は、このメールを破棄してください（コードを入力しなければログインされません）。',
  'お問い合わせ：{{office_contact}}'
].join('\n');
const AGREEMENT_ENDED_SUBJECT = '【SPLL】ご契約の状況について（契約番号 {{agreement_no}}）';
const AGREEMENT_ENDED_BODY = [
  '{{party_name}} 様', '',
  'SPLL事業TRPG事務局です。専用ページへのログインのお申し出を受け付けましたが、契約番号 {{agreement_no}} の利用許諾契約は終了しています。',
  '新たにご利用になる場合は、入口のページの「はじめての方」から利用許諾契約をお申し込みください。', '',
  'お心当たりのない場合は、このメールを破棄してください。',
  'お問い合わせ：{{office_contact}}'
].join('\n');
const AGREEMENT_REVIEW_SUBJECT = '【SPLL】ご契約の確認中です（契約番号 {{agreement_no}}）';
const AGREEMENT_REVIEW_BODY = [
  '{{party_name}} 様', '',
  'SPLL事業TRPG事務局です。専用ページへのログインのお申し出を受け付けましたが、契約番号 {{agreement_no}} の利用許諾契約は、事務局で内容を確認しています。',
  '確認が済みしだい、メールでお知らせします。それまでは専用ページをお使いいただけません。', '',
  'お心当たりのない場合は、このメールを破棄してください。',
  'お問い合わせ：{{office_contact}}'
].join('\n');
const MYPAGE_WELCOME_SUBJECT = '【SPLL】専用ページのご案内（契約番号 {{agreement_no}}）';
const MYPAGE_WELCOME_BODY = [
  '{{party_name}} 様', '',
  'SPLL事業TRPG事務局です。利用許諾契約（契約番号 {{agreement_no}}）がご利用いただける状態になりました。',
  '専用ページでは、二次創作物ごとの申込（対象原作の選択）と、申込の状況の確認ができます。', '',
  '■ 専用ページへのログイン',
  '{{login_url}}',
  '1. 契約番号（{{agreement_no}}）と、このメールを受け取ったメールアドレスを入力します。',
  '2. このメールアドレスに6桁の確認コードが届きます。コードを入力するとログインできます。', '',
  '・契約番号は、締結した利用許諾契約書にも記載しています。このメールは保存しておいてください。',
  '・事務局がメールで振込先をお知らせすることはありません。振込先は別紙に付した請求書にだけ記載しています。', '',
  'お心当たりのない場合は、事務局へお知らせください。',
  'お問い合わせ：{{office_contact}}'
].join('\n');

function sendPlainMail_(to, subjectTpl, bodyTpl, vars){
  const opts = { to: to, subject: renderTemplate_(subjectTpl, vars), body: renderTemplate_(bodyTpl, vars),
    name: getConfig_('MAIL_FROM_NAME', 'TRPGライツ事務局') };
  const reply = normalizeEmail_(getConfig_('MAIL_REPLY_TO', ''));
  if(reply) opts.replyTo = reply;
  MailApp.sendEmail(opts);
}
/** 専用ページの案内（契約番号とログインの入口）を登録メールへ送る。トークン・コードは載せない */
function sendMyPageGuide_(agreementNo){
  const a = agreementByNo_(agreementNo);
  if(!a || a.status !== 'ACTIVE') throw new Error('STATE_ERROR: 有効な利用許諾契約ではありません: ' + agreementNo);
  const to = normalizeEmail_(a.contact_email);
  if(!to) throw new Error('VALIDATION_ERROR: 登録メールアドレスがありません: ' + agreementNo);
  sendPlainMail_(to, getConfig_('MYPAGE_GUIDE_EMAIL_SUBJECT', MYPAGE_WELCOME_SUBJECT), getConfig_('MYPAGE_GUIDE_EMAIL_BODY', MYPAGE_WELCOME_BODY), {
    agreement_no: a.agreement_no, party_name: a.party_display_name || 'ご契約者', login_url: myPageLoginUrl_(),
    office_contact: getConfig_('OFFICE_CONTACT', '') });
  logEvent_('agreement', a.agreement_no, 'system', null, { my_page_guide_sent: true, to_domain: to.split('@')[1] || '' });
  return true;
}

/**
 * 専用ページの案内の送付予約を処理する（5分ごと）。締結・確認済み・事務局からの再送（enqueueMyPageGuide_）。
 */
function processMyPageGuides_(){
  const out = { processed: 0, sent: 0, errors: 0 };
  readRows_(ssOps_(), 'Link_Requests').filter(function(r){ return r.status === 'RECEIVED' && r.client_key === 'system'; }).forEach(function(r){
    let result = '';
    try{
      const a = agreementByNo_(r.agreement_no_input);
      if(!a) result = 'NO_MATCH';
      else if(a.status === 'ACTIVE'){ sendMyPageGuide_(a.agreement_no); result = 'SENT'; out.sent++; }
      else result = 'NOT_ACTIVE:' + a.status;
      updateRow_(ssOps_(), 'Link_Requests', 'request_id', r.request_id, { status: 'DONE', result: result, processed_at: new Date().toISOString() });
    }catch(e){
      out.errors++;
      updateRow_(ssOps_(), 'Link_Requests', 'request_id', r.request_id, { status: 'ERROR', result: String(e && e.message || e).slice(0, 200), processed_at: new Date().toISOString() });
      logError_('PROCESSING_ERROR', 'myPageGuide', e, { request_id: r.request_id });
    }
    out.processed++;
  });
  return out;
}

// ============================================================
// 受付表の処理（P4-1）：SPLL番号の採番と条件の確定 → 承認待ち
// ============================================================
const APPLY_MAX_ATTEMPTS = 3;
function processApplyQueue_(){
  const tried = {};
  return runQueueWorker_('applyQueue', function(){
    return readRows_(ssOps_(), 'Apply_Queue').find(function(q){
      return !tried[q.queue_id] && (q.status === 'QUEUED' || (q.status === 'ERROR' && num_(q.attempts) < APPLY_MAX_ATTEMPTS)); }) || null;
  }, function(q){
    tried[q.queue_id] = true;
    try{ applyQueueItem_(q); }
    catch(e){
      const attempts = num_(q.attempts) + 1;
      updateRow_(ssOps_(), 'Apply_Queue', 'queue_id', q.queue_id, { status: 'ERROR', attempts: attempts, last_error: String(e && e.message || e).slice(0, 300) });
      throw e;
    }
  });
}
/** 受付1件の処理。途中で止まっても、同じ受付から案件を二つ作らない（application_ref = queue_id で探す） */
function applyQueueItem_(q){
  const done = function(patch){
    updateRow_(ssOps_(), 'Apply_Queue', 'queue_id', q.queue_id, Object.assign({ processed_at: new Date().toISOString() }, patch));
  };
  const a = agreementByNo_(q.agreement_no);
  if(!a || a.status !== 'ACTIVE'){ done({ status: 'CANCELLED', last_error: '利用許諾契約が有効ではありません' }); return null; }
  let licenseId = (readRows_(ssOps_(), 'License_Cases').find(function(k){ return k.application_ref === q.queue_id; }) || {}).license_id || '';
  if(!licenseId){
    updateRow_(ssOps_(), 'Apply_Queue', 'queue_id', q.queue_id, { status: 'PROCESSING' });
    const ids = parseJson_(q.work_ids_json, []);
    if(!ids.length){ done({ status: 'CANCELLED', last_error: '対象原作がありません' }); return null; }
    licenseId = createLicenseCase_('', q.queue_id, q.usage_category, ids, 'INDIVIDUAL');
    const timing = paymentTimingFor_(q.usage_category);
    updateLicenseCaseInfo_(licenseId, { agreement_no: a.agreement_no, party_display_name: a.party_display_name || '',
      contact_email: normalizeEmail_(a.contact_email), creation_title: q.creation_title || '',
      payment_timing: timing, payment_status: timing === 'OFFSET' ? 'OFFSET' : 'UNPAID' });
  }
  const k = readRows_(ssOps_(), 'License_Cases').find(function(x){ return x.license_id === licenseId; });
  if(normalizeCaseStatus_(k.case_status) === 'APPLICATION_RECEIVED'){
    const unresolved = readRows_(ssOps_(), 'License_Works').filter(function(w){
      return w.license_id === licenseId && w.partner_id_snapshot === 'UNRESOLVED'; });
    if(unresolved.length){
      transitionLicenseCase_(licenseId, 'MANUAL_REVIEW_REQUIRED', { actor: 'system',
        reason: '権利者が決まっていない原作: ' + unresolved.map(function(w){ return w.work_name_snapshot; }).join('、') });
    }else{
      transitionLicenseCase_(licenseId, 'APPROVAL_REQUESTED', { actor: 'system', reason: q.queue_id });
    }
  }
  done({ status: 'DONE', license_id: licenseId, last_error: '' });
  return licenseId;
}

// ============================================================
// 別紙の作成・送信（P4-2・P4-3）：承認済み（APPROVED）の案件を CloudSign で送る
// ============================================================
function besshiSendable_(k){
  return normalizeCaseStatus_(k.case_status) === 'APPROVED' && !!k.agreement_no && !k.besshi_sent_at;
}
function processBesshiSend_(){
  const tried = {};
  return runQueueWorker_('besshiSend', function(){
    return readRows_(ssOps_(), 'License_Cases').find(function(k){ return !tried[k.license_id] && besshiSendable_(k); }) || null;
  }, function(k){
    tried[k.license_id] = true;
    sendBesshi_(k.license_id);
  });
}
/**
 * 別紙1件を作って送る。CloudSign の書類IDは送信前に台帳へ書く（途中で止まったら、次回は下書きを捨てて作り直す）。
 * 前払いで請求書の設定（登録番号・住所・振込先）がそろわないときは送らない。
 */
function sendBesshi_(licenseId){
  const k = readRows_(ssOps_(), 'License_Cases').find(function(x){ return x.license_id === String(licenseId); });
  if(!k || !besshiSendable_(k)) return { sent: false, reason: '送信できる状態ではありません' };
  const a = agreementByNo_(k.agreement_no);
  if(!a || a.status !== 'ACTIVE') throw new Error('STATE_ERROR: 利用許諾契約が有効ではありません: ' + k.agreement_no);
  const to = normalizeEmail_(a.contact_email);
  if(!to) throw new Error('VALIDATION_ERROR: 送付先のメールアドレスがありません: ' + k.agreement_no);
  const timing = k.payment_timing || paymentTimingFor_(k.usage_category);
  if(timing === 'PREPAID' && !invoiceConfigReady_())
    throw new Error('CONFIG_ERROR: 請求書の設定（INVOICE_REG_NUMBER・INVOICE_ISSUER_ADDRESS・INVOICE_BANK_ACCOUNT）がそろっていないため、前払いの別紙を送れません');
  const now = new Date().toISOString();
  // 途中で止まった下書きは捨てる（同じ別紙が二通届かないように）
  if(k.besshi_document_id){
    let st = null;
    try{ st = cs_fetch_('GET', '/documents/' + encodeURIComponent(k.besshi_document_id), null, {}); }catch(e){}
    if(st && String(st.status) === '1'){
      // 送信は済んでいた（台帳への記録だけが漏れた）
      updateLicenseCaseInfo_(k.license_id, { besshi_sent_at: now });
      transitionLicenseCase_(k.license_id, 'CLOUDSIGN_SENT', { actor: 'system', reason: k.besshi_document_id });
      return { sent: true, document_id: k.besshi_document_id, recovered: true };
    }
    try{ cs_fetch_('DELETE', '/documents/' + encodeURIComponent(k.besshi_document_id), null, {}); }catch(e){}
  }
  const t = besshiTermsFor_(k.license_id, { assignInvoice: true, issuedAt: now });
  if(!t.works.length) throw new Error('VALIDATION_ERROR: 対象原作がありません: ' + k.license_id);
  const code = besshiHash_(t);
  const blob = besshiPdfBlob_(t);
  const folder = getOrCreateChildFolder_(DriveApp.getFolderById(createCaseFolder_(k.license_id)), '01_Contract');
  const file = folder.createFile(blob);
  const title = 'SPLL別紙（許諾作品通知書）' + k.license_id + '「' + String(t.creation_title).slice(0, 40) + '」';
  const message = '契約番号 ' + t.agreement_no + ' の利用許諾契約に追加する別紙です。内容を確認し、同意してください。' +
    '送信から' + besshiExpiryMonths_() + 'か月以内に同意がない場合、本別紙は効力を失います。' +
    (timing === 'PREPAID' ? '利用許諾料の請求書は別紙の後ろに付いています（振込先は請求書にだけ記載しています）。' : '');
  const doc = cs_createDocument_(title, message);
  const docId = String(doc && (doc.id || doc.document_id) || '');
  if(!docId) throw new Error('EXTERNAL_API_ERROR: CloudSign の書類を作れませんでした');
  updateLicenseCaseInfo_(k.license_id, { besshi_document_id: docId, besshi_pdf_file_id: file.getId(), besshi_hash: code });
  cs_attachFile_(docId, blob, 'SPLL別紙_' + k.license_id + '.pdf');
  cs_addParticipant_(docId, to, t.party_name);
  cs_sendDocument_(docId);
  updateLicenseCaseInfo_(k.license_id, { besshi_sent_at: now });
  appendRow_(ssOps_(), 'Contract_Documents', { contract_document_id: Utilities.getUuid(), license_id: k.license_id,
    document_type: 'BESSHI', version: BESSHI_DOC_NO + ' ' + BESSHI_VERSION, cloudsign_document_id: docId, status: 'SENT',
    signed_at: '', file_id: file.getId(), file_hash: code, created_at: now });
  transitionLicenseCase_(k.license_id, 'CLOUDSIGN_SENT', { actor: 'system', reason: docId });
  return { sent: true, document_id: docId, besshi_hash: code, invoice_no: t.invoice_no };
}

// ============================================================
// 別紙の同意・却下（P4-4）：CloudSign の通知から
// ============================================================
function caseByBesshiDocument_(docId){
  if(!docId) return null;
  return readRows_(ssOps_(), 'License_Cases').find(function(k){ return String(k.besshi_document_id) === String(docId); }) || null;
}
/** CloudSign の status が取消・却下（3）か */
function cs_isRejectedEvent_(s){ s = String(s); return s === '3' || s === 'CANCELED' || s === 'CANCELLED' || s === 'rejected' || s === 'REJECTED'; }

/**
 * 別紙の書類に関する通知（processCloudSignEvent_ から呼ぶ）。
 *   同意（締結完了）：API で締結を確かめ、台帳から組み立て直した条件の照合コードが送信時と一致すれば CLOUDSIGN_SIGNED。
 *                     一致しなければ TERMS_MISMATCH（HOLD）で止めて事務局へ
 *   却下・取消：同意待ちなら取消（APPLICATION_CANCELLED）
 */
function processBesshiEvent_(k, body, event){
  const docId = String(k.besshi_document_id);
  if(cs_isRejectedEvent_(event)){
    if(normalizeCaseStatus_(k.case_status) !== 'SIGNING') return 'ignored';
    transitionLicenseCase_(k.license_id, 'APPLICATION_CANCELLED', { actor: 'cloudsign', reason: '別紙が CloudSign 上で却下・取消された: ' + docId });
    return 'ok-besshi-cancelled';
  }
  if(!cs_isCompletedEvent_(event)) return 'ignored';
  if(k.besshi_agreed_at) return 'dup';
  if(prop_('CLOUDSIGN_CLIENT_ID')){
    const d = cs_fetch_('GET', '/documents/' + encodeURIComponent(docId), null, {});
    if(!cs_isCompletedEvent_(d && d.status))
      throw new Error('CloudSign照会結果が締結完了ではありません（document=' + docId + ', status=' + (d && d.status) + '）');
  }else if(isProd_()){
    throw new Error('CloudSign資格情報が未設定のため別紙の同意を検証できません');
  }
  const now = new Date().toISOString();
  const code = besshiHash_(besshiTermsFor_(k.license_id));
  updateLicenseCaseInfo_(k.license_id, { besshi_agreed_at: now });
  readRows_(ssOps_(), 'Contract_Documents').filter(function(d){ return d.cloudsign_document_id === docId; }).forEach(function(d){
    updateRow_(ssOps_(), 'Contract_Documents', 'contract_document_id', d.contract_document_id, { status: 'SIGNED', signed_at: now });
  });
  if(code !== String(k.besshi_hash)){
    transitionLicenseCase_(k.license_id, 'TERMS_MISMATCH', { actor: 'cloudsign', reason: '照合コード不一致（送信時 ' + k.besshi_hash + ' / 台帳 ' + code + '）' });
    enqueueLicenseNotification_(k.license_id, 'TERMS_MISMATCH', k.license_id + ':besshi',
      { document_id: docId, detail: '別紙の照合コードが台帳と一致しません', action: '法務・運営が内容を確認してください（自動処理は停止中）' });
    return 'manual-review:別紙の照合コード不一致';
  }
  const prepaid = k.payment_timing === 'PREPAID' && k.payment_status !== 'PAID';
  if(!prepaid) updateLicenseCaseInfo_(k.license_id, { license_effective_at: now });   // 後払い・相殺は追加の時点で効力が生じる
  transitionLicenseCase_(k.license_id, 'CLOUDSIGN_SIGNED', { actor: 'cloudsign', reason: docId });
  return 'ok-besshi';
}

// ============================================================
// 期限（P4-5・日次）
// ============================================================
/**
 * 同意待ち：送信から3か月で取消（別紙は未成立）。CloudSign 上の書類の取消は事務局の作業として通知に積む。
 * 前払いの入金待ち：追加（同意）から3か月で取消（別紙は効力を失う）。
 */
function expireBesshi_(){
  const m = besshiExpiryMonths_();
  const nowMs = Date.now();
  const out = { processed: 0, expired_signing: 0, expired_payment: 0, errors: 0 };
  readRows_(ssOps_(), 'License_Cases').forEach(function(k){
    if(!k.agreement_no) return;
    const st = normalizeCaseStatus_(k.case_status);
    let base = '';
    if(st === 'SIGNING') base = k.besshi_sent_at;
    else if(st === 'PAYMENT_PENDING' && k.payment_status !== 'PAID') base = k.besshi_agreed_at;
    else return;
    if(!base || new Date(addMonthsIso_(new Date(base), m)).getTime() > nowMs) return;
    out.processed++;
    try{
      withLicenseLock_(function(){
        transitionLicenseCase_(k.license_id, 'APPLICATION_EXPIRED', { actor: 'batch',
          reason: st === 'SIGNING' ? '別紙の同意期限（送信から' + m + 'か月）' : '前払いの入金期限（追加から' + m + 'か月）' });
      });
      if(st === 'SIGNING'){
        out.expired_signing++;
        enqueueLicenseNotification_(k.license_id, 'BESSHI_CANCEL_REQUIRED', k.license_id + ':expired',
          { document_id: k.besshi_document_id, action: 'CloudSign で同意待ちの別紙を取り消してください（同意期限切れ）' });
      }else out.expired_payment++;
    }catch(e){ out.errors++; logError_('PROCESSING_ERROR', 'expireBesshi', e, { license_id: k.license_id }); }
  });
  return out;
}
