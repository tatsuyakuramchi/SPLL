/**
 * SPLL 13_agreement_state ― 利用許諾契約 v5.0（クリエーター1人1本・契約番号）の台帳と状態（改修計画 P1-4）
 *
 * 利用許諾契約は formrun（CloudSign FORM）→ CloudSign で締結し、締結 Webhook で回収した
 * CloudSign の締結書類を台帳（Agreements）のもとにする（設計書 §10.2）。住所は持たない。
 * 作品ごとの許諾は別紙（License_Cases の1行＝SPLL番号）で、Agreements.agreement_no にひも付く。
 *
 * 状態：ACTIVE（有効）→ TERMINATED（終了）。REVIEW（事務局の確認待ち）は、同じメールアドレスの有効な契約が
 * すでにある・受付番号が使用済み のときに作る。確認が済むまで専用ページの案内は送らない（activateReviewedAgreement_）。
 *終了すると、その契約の別紙に基づく許諾もすべて終わる
 * （利用許諾契約書 第12条第3項）。終了の波及は GAS③ の terminateAgreement_（54_admin_agreement）が行う。
 */
const AGREEMENT_STATUSES = ['ACTIVE','REVIEW','TERMINATED'];
/** 契約番号の接頭辞（C-YYYYMM-####） */
const AGREEMENT_NO_PREFIX = 'C';

/**
 * 契約番号の予約（申込フォームを開くとき）。番号と受付番号（推測できない乱数）の組を返す。
 * 入口（Lambda）が formrun の URL の隠し欄 agreement_no・intake_ref に入れ、締結書類に契約番号が印字される。
 * 締結しなかった番号は使われずに残る（欠番）。締結時は createAgreementFromSigned_ が組を照合する。
 */
function reserveAgreementNo_(clientKey){
  return withLicenseLock_(function(){
    const no = newIdUnlocked_(AGREEMENT_NO_PREFIX);
    const intake = 'IN-' + randCode_(16);
    appendRow_(ssOps_(), 'Agreement_Numbers', { agreement_no: no, intake_ref: intake, status: 'RESERVED',
      client_key: clientKey ? hash_('client|' + String(clientKey)) : '', reserved_at: new Date().toISOString(), used_at: '', cloudsign_document_id: '' });
    return { agreement_no: no, intake_ref: intake };
  });
}
function agreementReservation_(no){
  return readRows_(ssOps_(), 'Agreement_Numbers').find(function(r){ return r.agreement_no === String(no || '').trim().toUpperCase(); }) || null;
}

function agreementByNo_(no){
  return readRows_(ssOps_(),'Agreements').find(function(a){ return a.agreement_no === String(no || ''); }) || null;
}
function agreementByDocument_(documentId){
  if(!documentId) return null;
  return readRows_(ssOps_(),'Agreements').find(function(a){ return a.cloudsign_document_id === String(documentId); }) || null;
}
/** その契約にひも付く別紙（案件） */
function agreementCases_(no){
  return readRows_(ssOps_(),'License_Cases').filter(function(k){ return k.agreement_no === String(no || ''); });
}

/**
 * 締結済みの CloudSign 書類から利用許諾契約を作る。同じ書類からは1つだけ作る（冪等）。
 *   d … { cloudsign_document_id（必須）, agreement_no（締結書類に印字された契約番号）, party_display_name, contact_email, intake_ref, template_version,
 *         signed_at, signed_pdf_file_id, signed_pdf_hash, partner_list_version }
 * 戻り値：{ agreement_no, created, status, review_reason, duplicate_of }（created=false は既存を返した）
 * 契約番号が予約の記録（受付番号との組）と合わない・使用済み・印字なし のときは新しい番号を振って REVIEW。
 * 同じメールアドレスの有効な契約がある・受付番号が別の契約で使用済み のときも REVIEW で作る（締結自体は成立しているため記録は残す）。
 * 書類の真正性（CloudSign API での取り直し）と受付番号の検証は呼び出し側（締結処理）が済ませておく。
 */
function createAgreementFromSigned_(d, actor){
  d = d || {};
  const docId = String(d.cloudsign_document_id || '').trim();
  if(!docId) throw new Error('VALIDATION_ERROR: CloudSign の書類IDがありません');
  return withLicenseLock_(function(){
    const existing = agreementByDocument_(docId);
    if(existing) return { agreement_no: existing.agreement_no, created: false, status: existing.status, review_reason: existing.review_reason || '', duplicate_of: existing.duplicate_of || '' };
    const email = normalizeEmail_(d.contact_email || '');
    const intake = String(d.intake_ref || '').trim();
    const all = readRows_(ssOps_(), 'Agreements');
    const sameMail = email ? all.find(function(a){ return a.status === 'ACTIVE' && String(a.contact_email).toLowerCase() === email.toLowerCase(); }) : null;
    const sameIntake = intake ? all.find(function(a){ return a.intake_ref === intake; }) : null;
    // 締結書類に印字された契約番号（予約済み・受付番号と組・未使用）をそのまま使う。合わなければ新しい番号で確認待ち
    const printed = String(d.agreement_no || '').trim().toUpperCase();
    const rsv = printed ? agreementReservation_(printed) : null;
    let numberReason = '';
    if(!printed) numberReason = '締結書類に契約番号がない';
    else if(!rsv || rsv.intake_ref !== intake) numberReason = '締結書類の契約番号（' + printed + '）が発番の記録と一致しない';
    else if(rsv.status !== 'RESERVED' || all.some(function(a){ return a.agreement_no === printed; })) numberReason = '締結書類の契約番号（' + printed + '）は別の締結で使用済み';
    const reviewReason = numberReason ||
      (sameIntake ? '受付番号が別の契約で使用済み（' + sameIntake.agreement_no + '）'
      : (sameMail ? '同じメールアドレスの有効な契約がある（' + sameMail.agreement_no + '）' : ''));
    const duplicateOf = (sameIntake || sameMail) ? (sameIntake || sameMail).agreement_no : '';
    const no = numberReason ? newIdUnlocked_(AGREEMENT_NO_PREFIX) : printed;   // withLicenseLock_ の中なのでロックを取り直さない
    if(!numberReason) updateRow_(ssOps_(), 'Agreement_Numbers', 'agreement_no', printed, { status: 'USED', used_at: new Date().toISOString(), cloudsign_document_id: docId });
    const now = new Date().toISOString();
    const row = {
      agreement_no: no, status: reviewReason ? 'REVIEW' : 'ACTIVE',
      party_display_name: sanitizeCell_(String(d.party_display_name || '').slice(0, 100)),
      contact_email: email,
      intake_ref: sanitizeCell_(String(d.intake_ref || '').slice(0, 200)),
      cloudsign_document_id: docId,
      template_version: sanitizeCell_(String(d.template_version || '')),
      signed_at: d.signed_at || now,
      signed_pdf_file_id: String(d.signed_pdf_file_id || ''),
      signed_pdf_hash: String(d.signed_pdf_hash || ''),
      partner_list_version: String(d.partner_list_version || ''),
      terminated_at: '', terminated_reason: '', created_at: now, updated_at: now,
      duplicate_of: duplicateOf, review_reason: sanitizeCell_(reviewReason)
    };
    appendRow_(ssOps_(), 'Agreements', row);
    // 有効な契約には専用ページの案内（契約番号とログインの入口）を送る（確認待ちは確認が済んでから：activateReviewedAgreement_）
    if(row.status === 'ACTIVE' && row.contact_email) enqueueMyPageGuide_(no, '締結');
    logEvent_('agreement', no, actor || 'system', { status: '' },
      { status: row.status, cloudsign_document_id: docId, intake_ref: row.intake_ref, template_version: row.template_version, review_reason: reviewReason });
    return { agreement_no: no, created: true, status: row.status, review_reason: reviewReason, duplicate_of: duplicateOf };
  });
}

/**
 * 専用ページの案内（契約番号とログインの入口。トークンは載せない）の送付を予約する（送信は GAS② の定期実行 processMyPageGuides_）。
 * 締結（有効になったとき）・確認待ちの解除・事務局からの再送で使う。登録メールへ送る。
 */
function enqueueMyPageGuide_(no, why){
  const a = agreementByNo_(no);
  if(!a) throw new Error('DATA_NOT_FOUND: 利用許諾契約がありません: ' + no);
  if(a.status !== 'ACTIVE') throw new Error('STATE_ERROR: 有効な利用許諾契約ではありません（status=' + a.status + '）');
  const pending = readRows_(ssOps_(), 'Link_Requests').some(function(r){
    return r.client_key === 'system' && r.agreement_no_input === a.agreement_no && r.status === 'RECEIVED'; });
  if(pending) return { queued: false, reason: '送付待ちがあります' };
  appendRow_(ssOps_(), 'Link_Requests', { request_id: 'LR-' + Utilities.getUuid(), agreement_no_input: a.agreement_no,
    email_hash: '', client_key: 'system', status: 'RECEIVED', result: sanitizeCell_(String(why || '').slice(0, 100)),
    received_at: new Date().toISOString(), processed_at: '' });
  return { queued: true };
}

/** 有効な利用許諾契約か（専用ページ・別紙の作成で使う） */
function agreementActive_(no){
  const a = agreementByNo_(no);
  return !!a && a.status === 'ACTIVE';
}
