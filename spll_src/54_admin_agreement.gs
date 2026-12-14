/**
 * SPLL 54_admin_agreement ― 利用許諾契約の終了と、別紙への波及（GAS③ 管理。改修計画 P1-4）
 *
 * 利用許諾契約が終了すると、その契約に追加されたすべての別紙に基づく許諾も終わる（利用許諾契約書 第12条第3項）。
 * 各別紙（SPLL番号）は状態遷移表を通して終わらせる：
 *   認証の行がある → applyCertStatus_（認証の行と台帳を一緒に TERMINATED。バッジも差し替え）
 *   別紙が本契約に追加済み（contract_status=SIGNED）→ CONTRACT_TERMINATED
 *   追加前（申込受付・個別確認・同意待ちなど）→ APPLICATION_CANCELLED
 * 同意待ちの別紙は CloudSign の書類も取り消す必要があるため、書類IDを戻り値で返す（取消は P4 の処理が行う）。
 * 承認の流れ（申請→別担当者の承認）は管理画面のスイッチ S10 で付ける（P6）。
 */
function terminateAgreement_(no, reason, actorEmail){
  const actor = actorEmail || 'system';
  const why = String(reason || '').trim();
  if(!why) throw new Error('VALIDATION_ERROR: 終了の理由を入力してください');
  withLicenseLock_(function(){
    const a = agreementByNo_(no);
    if(!a) throw new Error('DATA_NOT_FOUND: 利用許諾契約がありません: ' + no);
    if(a.status !== 'ACTIVE' && a.status !== 'REVIEW') throw new Error('STATE_ERROR: 有効な利用許諾契約ではありません（status=' + a.status + '）');
    const now = new Date().toISOString();
    updateRow_(ssOps_(), 'Agreements', 'agreement_no', a.agreement_no,
      { status: 'TERMINATED', terminated_at: now, terminated_reason: sanitizeCell_(why.slice(0, 500)), updated_at: now });
    logEvent_('agreement', a.agreement_no, actor, { status: 'ACTIVE' }, { status: 'TERMINATED', reason: why });
  });
  const out = { agreement_no: String(no), terminated: [], cancelled: [], skipped: [], signing_documents: [] };
  // 専用ページのログインを終わらせ、受付中の申込を止める（終了した契約から別紙が作られないように）
  readRows_(ssOps_(), 'Access_Tokens').forEach(function(t){
    if(t.agreement_no === String(no) && t.status === 'OPEN') updateRow_(ssOps_(), 'Access_Tokens', 'token_id', t.token_id, { status: 'REVOKED' });
  });
  readRows_(ssOps_(), 'Apply_Queue').forEach(function(q){
    if(q.agreement_no === String(no) && (q.status === 'QUEUED' || q.status === 'ERROR'))
      updateRow_(ssOps_(), 'Apply_Queue', 'queue_id', q.queue_id, { status: 'CANCELLED', last_error: '利用許諾契約の終了' });
  });
  agreementCases_(no).forEach(function(k){
    const status = normalizeCaseStatus_(k.case_status);
    if(status === 'TERMINATED' || status === 'CANCELLED'){ out.skipped.push(k.license_id); return; }
    const ctx = { actor: actor, reason: '利用許諾契約の終了: ' + why };
    if(certForRef_(k.license_id)){
      applyCertStatus_(k.license_id, 'TERMINATED', 'AGREEMENT_TERMINATED', why, '', actor);
      out.terminated.push(k.license_id);
    }else if(String(k.contract_status) === 'SIGNED'){
      withLicenseLock_(function(){ transitionLicenseCase_(k.license_id, 'CONTRACT_TERMINATED', ctx); });
      out.terminated.push(k.license_id);
    }else{
      if(status === 'SIGNING' && k.besshi_document_id) out.signing_documents.push(k.besshi_document_id);
      withLicenseLock_(function(){ transitionLicenseCase_(k.license_id, 'APPLICATION_CANCELLED', ctx); });
      out.cancelled.push(k.license_id);
    }
  });
  return out;
}

/**
 * 確認待ち（REVIEW）の利用許諾契約を有効にする（事務局が重複や受付番号の使い回しを確認した後）。
 * 有効にしたら、専用ページの案内の送付（P2 の締結処理と同じ）に進める。重複だった場合は terminateAgreement_ で終了させる。
 */
function activateReviewedAgreement_(no, note, actorEmail){
  const why = String(note || '').trim();
  if(!why) throw new Error('VALIDATION_ERROR: 確認の内容を入力してください');
  return withLicenseLock_(function(){
    const a = agreementByNo_(no);
    if(!a) throw new Error('DATA_NOT_FOUND: 利用許諾契約がありません: ' + no);
    if(a.status !== 'REVIEW') throw new Error('STATE_ERROR: 確認待ちの利用許諾契約ではありません（status=' + a.status + '）');
    updateRow_(ssOps_(), 'Agreements', 'agreement_no', a.agreement_no, { status: 'ACTIVE', updated_at: new Date().toISOString() });
    logEvent_('agreement', a.agreement_no, actorEmail || 'system', { status: 'REVIEW' }, { status: 'ACTIVE', note: why });
    if(a.contact_email) enqueueMyPageGuide_(a.agreement_no, '確認済み');
    return true;
  });
}


// ---- 管理画面から（案件ボード・利用許諾契約の画面） ----
/** 専用ページの案内（契約番号とログインの入口）を登録メールへ送り直す（送信は GAS② の定期実行） */
function admin_resendMyPageGuide(no){
  const actor = requireRole_(['OPERATIONS','LEGAL_ADMIN']);
  const r = enqueueMyPageGuide_(no, '事務局から再送');
  logEvent_('agreement', String(no), actor.email, null, { my_page_guide_requested: r.queued });
  return r;
}
/**
 * 別紙（前払いは請求書つき）のプレビュー。承認の前に、送る内容をそのまま確かめる。
 * 請求書番号は送信時に採番するので、ここでは「（送信時に採番）」と出す。台帳は書き換えない。
 */
function admin_previewBesshi(licenseId){
  requireRole_(['OPERATIONS','LEGAL_ADMIN','REVIEWER']);
  const t = besshiTermsFor_(licenseId, { assignInvoice: false });
  if(t.payment_timing === 'PREPAID' && !t.invoice_no) t.invoice_no = '（送信時に採番）';
  return { html: besshiHtml_(t), besshi_hash: besshiHash_(t), payment_timing: t.payment_timing,
    invoice_ready: t.payment_timing !== 'PREPAID' || invoiceConfigReady_(), work_count: t.works.length };
}
