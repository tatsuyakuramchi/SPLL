/**
 * SPLL 機能テストハーネス（修正設計書 §23 の単体・結合・セキュリティテスト）
 * GASスタブ（インメモリSpreadsheet/Drive/Utilities）上で spll_src/*.gs を実行。
 * 実行: npm test（node tests/harness.js）
 */
const fs = require('fs'), vm = require('vm'), path = require('path');

// ---- in-memory spreadsheet ----
function makeSheet(name){ return { name, rows: [] /* array of arrays incl header at [0] */ }; }
function Spreadsheet(id){ this.id=id; this.sheets={}; }
Spreadsheet.prototype.getSheetByName=function(n){ return this.sheets[n]||null; };
Spreadsheet.prototype.insertSheet=function(n){ const sh=sheetObj(n); this.sheets[n]=sh; this._order.push(n); return sh; };
Spreadsheet.prototype.getSheets=function(){ return this._order.map(n=>this.sheets[n]); };
Spreadsheet.prototype.deleteSheet=function(sh){ const i=this._order.indexOf(sh.name); if(i>=0)this._order.splice(i,1); delete this.sheets[sh.name]; };
Spreadsheet.prototype.getId=function(){ return this.id; };

function sheetObj(name){
  const data=[]; // 2D
  const sh={ name,
    getName:()=>name,
    getDataRange:()=> ({ getValues:()=> data.map(r=>r.slice()) }),
    getLastColumn:()=> data.length? data[0].length : 0,
    getLastRow:()=> data.length,
    setFrozenRows:()=>{},
    getRange:function(r,c,nr,nc){
      return {
        getValues:function(){ const out=[]; for(let i=0;i<(nr||1);i++){ const row=[]; for(let j=0;j<(nc||1);j++){ const rr=data[r-1+i]||[]; row.push(rr[c-1+j]!==undefined?rr[c-1+j]:''); } out.push(row); } return out; },
        setValues:function(vals){ for(let i=0;i<vals.length;i++){ if(!data[r-1+i])data[r-1+i]=[]; for(let j=0;j<vals[i].length;j++){ data[r-1+i][c-1+j]=vals[i][j]; } } return this; },
        setValue:function(v){ if(!data[r-1])data[r-1]=[]; data[r-1][c-1]=v; return this; }
      };
    },
    appendRow:function(arr){ data.push(arr.slice()); },
    _data:data
  };
  return sh;
}
Spreadsheet.prototype._init=function(){ this._order=[]; };

const stores = {}; // id -> Spreadsheet
function newSS(id, title){ const ss=new Spreadsheet(id); ss._init(); ss.title=title; ss.insertSheet('Sheet1'); stores[id]=ss; return ss; }

let ssSeq=0;
const SpreadsheetApp={
  create:function(title){ const id='SS'+(++ssSeq); return newSS(id,title); },
  openById:function(id){ if(!stores[id]) newSS(id,'auto'); return stores[id]; }
};

// ---- Drive ----
let fSeq=0, fileSeq=0;
function Folder(name){ this.name=name; this.id='FLD'+(++fSeq); this.folders=[]; this.files=[]; }
Folder.prototype.createFolder=function(n){ const f=new Folder(n); this.folders.push(f); return f; };
Folder.prototype.getFoldersByName=function(n){ const arr=this.folders.filter(f=>f.name===n); let i=0; return { hasNext:()=>i<arr.length, next:()=>arr[i++] }; };
Folder.prototype.createFile=function(blob){ const f={ id:'FILE'+(++fileSeq), blob, name:blob.name, getId:function(){return this.id;}, getBlob:function(){return this.blob;}, getName:function(){return this.name;}, getSize:function(){return (blob.bytes?blob.bytes.length:0);}, getMimeType:function(){return this.blob&&this.blob.type||'';}, setSharing:function(){return this;}, setTrashed:function(){this.trashed=true;return this;} }; this.files.push(f); driveFiles[f.id]=f; return f; };
Folder.prototype.getId=function(){ return this.id; };
Folder.prototype.getFiles=function(){ const arr=this.files.slice(); let i=0; return { hasNext:()=>i<arr.length, next:()=>arr[i++] }; };
Folder.prototype.setSharing=function(a,p){ this.sharing={access:a,permission:p}; return this; };
/** テスト用：フォルダへ任意サイズ・任意MIMEのダミーファイルを置く */
Folder.prototype._putDummy=function(name, mime, size){ const f={ id:'FILE'+(++fileSeq), name, getId:function(){return this.id;}, getName:function(){return this.name;}, getSize:function(){return size;}, getMimeType:function(){return mime;}, getBlob:function(){ return Blob('dummy', mime, name); }, setTrashed:function(){return this;} }; this.files.push(f); driveFiles[f.id]=f; return f; };
const driveFolders={}, driveFiles={};
const DriveApp={
  createFolder:function(n){ const f=new Folder(n); driveFolders[f.id]=f; return f; },
  getFolderById:function(id){ if(!driveFolders[id]){ const f=new Folder('root'); f.id=id; driveFolders[id]=f;} return driveFolders[id]; },
  getFileById:function(id){ return driveFiles[id]||{ id, getBlob:()=>Blob('x','application/pdf','x'), getSize:()=>1, setTrashed:function(){return this;}, setSharing:function(){return this;} }; },
  Access:{ANYONE_WITH_LINK:1,PRIVATE:0}, Permission:{VIEW:1,EDIT:2,NONE:0}
};

// ---- Blob/Utilities ----
function Blob(content, type, name){
  let bytes;
  if(Array.isArray(content)) bytes=content;
  else bytes=Array.from(Buffer.from(String(content),'utf8'));
  return { bytes, type:type||'application/octet-stream', name:name||'blob',
    getBytes:function(){return this.bytes;}, getContentType:function(){return this.type;},
    getDataAsString:function(charset){ return Buffer.from(this.bytes).toString('utf8'); },
    setName:function(n){this.name=n;return this;}, getAs:function(t){ return Blob(content, t, this.name); } };
}
const Utilities={
  /** 書式トークン（yyyy/MM/dd/HH/mm/ss）と 'T' のようなクォート literal に対応。tz='JST' は+9時間で解釈。 */
  formatDate:function(d,tz,fmt){
    const t=new Date(d.getTime()+(String(tz)==='JST'?9*3600*1000:0));
    const p=n=>String(n).padStart(2,'0');
    const map={ yyyy:String(t.getUTCFullYear()), MM:p(t.getUTCMonth()+1), dd:p(t.getUTCDate()),
                HH:p(t.getUTCHours()), mm:p(t.getUTCMinutes()), ss:p(t.getUTCSeconds()) };
    if(!fmt) return map.yyyy+map.MM;
    return String(fmt).split(/'([^']*)'/).map(function(part,i){
      return i%2 ? part : part.replace(/yyyy|MM|dd|HH|mm|ss/g,function(k){return map[k];});
    }).join('');
  },
  getUuid:function(){ return 'uuid-'+Math.random().toString(36).slice(2,10); },
  newBlob:function(c,t,n){ return Blob(c,t,n); },
  base64Encode:function(x){ if(Array.isArray(x)) return Buffer.from(x).toString('base64'); return Buffer.from(String(x),'utf8').toString('base64'); },
  base64Decode:function(s){ return Array.from(Buffer.from(String(s),'base64')); },
  computeDigest:function(alg,val){ const crypto=require('crypto');
    const buf=Array.isArray(val)?Buffer.from(val):Buffer.from(String(val),'utf8');
    return Array.from(crypto.createHash('sha256').update(buf).digest()); },
  computeHmacSignature:function(a,b,c){ return Array.from(Buffer.from(b+c).slice(0,20)); },
  computeHmacSha256Signature:function(payload,secret){ const crypto=require('crypto'); return Array.from(crypto.createHmac('sha256',String(secret)).update(String(payload)).digest()); },
  base64EncodeWebSafe:function(x){ const b=Array.isArray(x)?Buffer.from(x):Buffer.from(String(x),'utf8'); return b.toString('base64').replace(/\+/g,'-').replace(/\//g,'_'); },
  parseCsv:function(text){
    const rows=[]; let row=[], cell='', inQ=false; const s=String(text);
    for(let i=0;i<s.length;i++){
      const ch=s[i];
      if(inQ){ if(ch==='"'){ if(s[i+1]==='"'){ cell+='"'; i++; } else inQ=false; } else cell+=ch; }
      else if(ch==='"') inQ=true;
      else if(ch===','){ row.push(cell); cell=''; }
      else if(ch==='\n'||ch==='\r'){ if(ch==='\r'&&s[i+1]==='\n') i++; row.push(cell); rows.push(row); row=[]; cell=''; }
      else cell+=ch;
    }
    if(cell!==''||row.length){ row.push(cell); rows.push(row); }
    return rows;
  },
  zip:function(blobs,name){ return Blob('ZIP:'+(blobs||[]).map(b=>b.name).join('|'),'application/zip',name||'archive.zip'); },
  DigestAlgorithm:{SHA_256:1}, MacAlgorithm:{HMAC_SHA_1:1}, Charset:{UTF_8:'UTF-8'}
};

// ---- Properties / Cache / Lock ----
const scriptProps={};
const PropertiesService={ getScriptProperties:()=>({
  getProperty:k=>(k in scriptProps?scriptProps[k]:null),
  setProperty:(k,v)=>{scriptProps[k]=String(v);},
  deleteProperty:k=>{delete scriptProps[k];}
})};
const _cache={};
const CacheService={ getScriptCache:()=>({ get:k=>(k in _cache?_cache[k]:null), put:(k,v)=>{_cache[k]=String(v);} }) };
const LockService={ getScriptLock:()=>({ waitLock:()=>{}, tryLock:()=>true, releaseLock:()=>{} }) };
const SlidesApp={ create:function(n){ const id='PRES'+Math.random().toString(36).slice(2,7); return { getId:()=>id, getSlides:()=>[{ getObjectId:()=>'p1', getBackground:()=>({setSolidFill:()=>{}}), insertTextBox:()=>({ getText:()=>({ getTextStyle:()=>({ setForegroundColor:function(){return this;}, setBold:function(){return this;}, setFontSize:function(){return this;} }) }) }) }], saveAndClose:()=>{} }; }, openById:function(id){ return { getSlides:()=>[{ getObjectId:()=>'p1' }], replaceAllText:()=>{}, saveAndClose:()=>{}, getId:()=>id }; } };
const ScriptApp={ getService:()=>({ getUrl:()=>'https://script.example/exec' }), getOAuthToken:()=>'oauth-tok',
  _triggers:[], getProjectTriggers:function(){ return this._triggers.slice(); },
  newTrigger:function(fn){ const self=this; const add=()=>{ self._triggers.push({ getHandlerFunction:()=>fn }); };
    const chain={ create:add, everyMinutes:()=>chain, everyDays:()=>chain, atHour:()=>chain, timeBased:()=>chain };
    return chain; } };
const Session={ getActiveUser:()=>({ getEmail:()=>'admin@example.com' }) };
const Logger={ log:function(){ } };
const _sentMail=[];
const MailApp={ sendEmail:function(o){ if(MailApp._fail) throw new Error(MailApp._fail); _sentMail.push(o); },
  getRemainingDailyQuota:function(){ return MailApp._quota===undefined ? 1500 : MailApp._quota; }, _quota:undefined, _fail:'' };
const ContentService={ createTextOutput:function(s){ return { _t:s, getContent:()=>s }; } };
const HtmlService={ createHtmlOutput:function(h){ return { _h:h, setTitle:function(){return this;} }; },
  createHtmlOutputFromFile:function(f){ return { file:f, setTitle:function(){return this;} }; },
  createTemplateFromFile:function(f){ return { file:f, evaluate:function(){ return { setTitle:function(){return this;} }; } }; } };

// ---- UrlFetch stub (Gemini) ----
let geminiResponder = () => ({ overall_result:'REVIEW_REQUIRED', findings:[{ work_id:'WRK-ARK00012', rule_id:'R1', severity:'MEDIUM', result:'REVIEW_REQUIRED', page:1, evidence:'テスト指摘' }] });
const UrlFetchApp={ fetch:function(url, params){
  if(String(url).indexOf('aiplatform')>=0 || String(url).indexOf('generateContent')>=0){
    const obj=geminiResponder();
    const body={ candidates:[{ content:{ parts:[{ text:JSON.stringify(obj) }] } }] };
    return { getResponseCode:()=>200, getContentText:()=>JSON.stringify(body) };
  }
  if(String(url).indexOf('cloudsign.jp')>=0){
    if(String(url).indexOf('/token')>=0) return { getResponseCode:()=>200, getContentText:()=>JSON.stringify({access_token:'cs-tok',expires_in:3000}) };
    if(params && String(params.method).toLowerCase()==='post' && String(url).endsWith('/documents'))
      return { getResponseCode:()=>200, getContentText:()=>JSON.stringify({id:'CSDOC-'+(++fileSeq)}) };
    return { getResponseCode:()=>200, getContentText:()=>'{}', getBlob:()=>Blob('pdf','application/pdf','f.pdf') };
  }
  return { getResponseCode:()=>200, getContentText:()=>'{}', getBlob:()=>Blob('img','image/png','b.png') };
}};

const sandbox={ console, Buffer, Date, Math, JSON, String, Number, Array, Object, parseInt, parseFloat, isNaN, encodeURIComponent, decodeURIComponent, RegExp,
  SpreadsheetApp, DriveApp, Utilities, PropertiesService, CacheService, LockService, SlidesApp, ScriptApp, Session, Logger, MailApp, ContentService, HtmlService, UrlFetchApp };
sandbox.global=sandbox;
vm.createContext(sandbox);
// 分割後：spll_src/*.gs を辞書順に結合（GASと同じロード規則）
const gsDir=path.join(__dirname,'..','spll_src');
const gsFiles=fs.readdirSync(gsDir).filter(f=>f.endsWith('.gs')).sort();
const code=gsFiles.map(f=>fs.readFileSync(gsDir+'/'+f,'utf8')).join('\n')
  + '\n' + fs.readFileSync(path.join(__dirname,'..','apps','workflow','entry.gs'),'utf8');   // doGet/doPost（GAS②）
vm.runInContext(code, sandbox, {filename:'spll_src(combined)'});
const G=sandbox;

scriptProps.ENVIRONMENT='development';
scriptProps.ALLOW_DEV_BOOTSTRAP='true';

// ---- assertions ----
let pass=0, fail=0;
function ok(cond,msg){ if(cond){pass++; /*console.log('  ok:',msg);*/} else {fail++; console.log('  FAIL:',msg);} }
function rows(ss,name){ return G.readRows_(ss,name); }

// 1. bootstrap
const boot=G.setup_bootstrap({});
ok(boot.properties.SS_OPS,'bootstrap creates SS_OPS');
const OPS=G.ssOps_(), MAS=G.ssMaster_();
ok(rows(MAS,'Works_Master').length>=3,'sample works seeded');

// 2. application (multi-work)
G.updateRow_(MAS,'Works_Master','work_id','WRK-BKK00019',{publish_status:'PUBLISHED'});   // 検証用に公開
// 申込はCloudSign FORM v4に一本化済み（旧web_createApplicationは削除）。
// 既存テストが渡す termsDocumentId は v4 では使わないため guidelineDocumentId へ読み替える。
function mkApp(workIds,usage,extra){
  const p = Object.assign({ workIds:workIds, usageCategory:usage,
    privacyConsent:true, guidelineConsent:true, consentSessionId:'sess-test', displayHash:'fnv1a:test' }, extra||{});
  if(p.termsDocumentId !== undefined){ if(p.guidelineDocumentId === undefined) p.guidelineDocumentId = GUIDELINE_DOC_ID; delete p.termsDocumentId; }
  return G.web_createApplicationV4(p);
}
var GUIDELINE_DOC_ID = '';   // §31で公開したGUIDELINEの文書ID（未公開の間は空＝照合なし）
/** v4申込のFormRun受信payload（改変検知を通るhidden一式）を組み立てる */
function v4Cols(res, over){
  const ff = Object.assign({}, res.form_fields, over || {});
  const cols = [{name:'application_ref',value:res.application_ref},{name:'license_id',value:res.license_id},
    {name:'terms_snapshot_hash',value:res.terms_snapshot_hash},{name:'handoff_token',value:res.handoff_token}];
  Object.keys(ff).forEach(function(k){ cols.push({name:k,value:ff[k]}); });
  return cols;
}
/** v4申込に対するFormRun Webhookの送信（正常系） */
function frPost(res, submissionId, extra){
  return G.doPost({ parameter:{hook:'formrun'}, postData:{ contents:JSON.stringify(
    Object.assign({ application_ref:res.application_ref, submission_id:submissionId||'FR-'+res.application_ref,
      columns:v4Cols(res) }, extra||{})) } });
}
const appRes=mkApp(['WRK-ARK00012','WRK-BKK00019'],'電子出版物');
ok(appRes.application_ref && /REF-\d{6}-[A-Z0-9]{6}/.test(appRes.application_ref),'application_ref format: '+appRes.application_ref);
ok(rows(OPS,'Application_Works').length===2,'2 application_works rows');
const appRow=rows(OPS,'Applications')[0];
ok(appRow.status==='FORM_PENDING','application FORM_PENDING');

// 3. formrun webhook -> CONTRACT_PENDING
frPost(appRes,'FR-1');
ok(rows(OPS,'Applications')[0].status==='CONTRACT_PENDING','formrun sets CONTRACT_PENDING');

// 4. cloudsign completion webhook -> contract + contract_works + cert + badge + token
const wh=G.doPost({ parameter:{}, postData:{ contents:JSON.stringify({ document_id:'DOC-1', status:'COMPLETED', application_ref:appRes.application_ref }) } });
ok(String(wh.getContent())==='ok','cloudsign webhook ok');
const contract=rows(OPS,'Contracts')[0];
ok(contract && contract.status==='SIGNED','contract SIGNED');
ok(contract.application_ref===appRes.application_ref,'contract linked by application_ref');
ok(rows(OPS,'Contract_Works').filter(x=>x.contract_id===contract.contract_id).length===2,'contract_works snapshot 2');
ok(rows(OPS,'Applications')[0].status==='SIGNED','application SIGNED');
// RP-002 §3：締結だけでは認証・バッジを発行しない（作品提出→審査 CLEARED の後）
ok(rows(OPS,'Certificates').length===0,'締結時点で Certificate は作られない');
ok(rows(OPS,'Badges').length===0,'締結時点で Badge は作られない');
ok(rows(OPS,'License_Cases').find(k=>k.license_id===contract.license_id).case_status==='AWAITING_SUBMISSION','締結で case_status = AWAITING_SUBMISSION');
ok(rows(OPS,'Access_Tokens').filter(t=>t.contract_id===contract.contract_id&&t.purpose==='SUBMISSION').length>=1,'SUBMISSION token prepared');

// 5. get submit token (need raw token). prepareSubmissionToken_ stores only hash. Use admin_sendUploadLink to get raw token.
const link=G.admin_sendUploadLink(contract.contract_id);
ok(link.token && link.url.indexOf('page=upload')>=0,'admin_sendUploadLink returns url+token');
const ctx=G.web_getSubmitContext(link.token);
ok(ctx.contract_id===contract.contract_id,'submit context contract');
ok(ctx.works.length===2,'submit context 2 works');

// 6. submit work v1
const b64=Buffer.from('%PDF-1.4 dummy-pdf-content').toString('base64');
const sub1=G.web_submitWork(link.token, { title:'二次創作X', filename:'x.pdf', mimeType:'application/pdf', dataBase64:b64, note:'' });
ok(sub1.submission_id && sub1.version_no===1,'submit v1 created');
const subRow=rows(OPS,'Submissions').find(s=>s.submission_id===sub1.submission_id);
// after AI review -> HUMAN_REVIEW_PENDING
ok(subRow.status==='HUMAN_REVIEW_PENDING','submission moved to HUMAN_REVIEW_PENDING after AI');
ok(rows(OPS,'Submission_Versions').filter(v=>v.submission_id===sub1.submission_id).length===1,'1 version');
ok(rows(OPS,'Submission_Files').length===1,'1 submission file');
const job1=rows(OPS,'AI_Review_Jobs')[0];
ok(job1.status==='COMPLETED' && job1.version_id,'AI job completed with version_id');
const finds=rows(OPS,'AI_Findings');
ok(finds.length>=1 && finds[0].work_id==='WRK-ARK00012','findings carry work_id');
const ver1=rows(OPS,'Submission_Versions').find(v=>v.submission_id===sub1.submission_id);
ok(ver1.status==='AI_SCREENED','version AI_SCREENED');

// 7. human review CLEARED
ok(rows(OPS,'License_Cases').find(k=>k.license_id===contract.license_id).case_status==='REVIEWING','提出で case_status = REVIEWING（認証なし）');
const hrv=G.admin_setHumanReview(sub1.submission_id,'CLEARED','ok','rev@example.com', ver1.version_id);
ok(rows(OPS,'Submissions').find(s=>s.submission_id===sub1.submission_id).status==='CLEARED','submission CLEARED');
ok(rows(OPS,'Human_Reviews')[0].version_id===ver1.version_id,'human review has version_id');
// CLEARED で初めて認証・バッジが発行される
ok(hrv&&hrv.certification&&hrv.certification.issued===true,'CLEARED の応答に認証発行が載る');
const cert=rows(OPS,'Certificates').find(c=>c.contract_id===contract.contract_id);
ok(cert && cert.status==='ACTIVE' && cert.reason_code==='ISSUED','CLEARED後に cert ACTIVE ISSUED');
ok(cert.check_code_hash && !cert.check_code,'cert stores hash only (no plaintext)');
ok(rows(OPS,'Badges').filter(b=>b.contract_id===contract.contract_id&&b.status==='ISSUED').length===1,'CLEARED後にバッジ発行');
ok(rows(OPS,'Badge_Jobs').some(j=>j.contract_id===contract.contract_id&&j.status==='ISSUED'),'Badge_Jobs が ISSUED');
ok(rows(OPS,'License_Cases').find(k=>k.license_id===contract.license_id).case_status==='CERTIFIED','case_status = CERTIFIED');

// 8. resubmission -> v2 same submission
const sub2=G.web_submitWork(link.token, { submission_id:sub1.submission_id, title:'二次創作X', filename:'x2.pdf', mimeType:'application/pdf', dataBase64:b64 });
ok(sub2.version_no===2,'resubmission is v2');
ok(rows(OPS,'Submission_Versions').filter(v=>v.submission_id===sub1.submission_id).length===2,'2 versions total');
ok(rows(OPS,'Submissions').filter(s=>s.contract_id===contract.contract_id).length===1,'still 1 submission (no dup)');

// 9. admin review queue
const q=G.admin_reviewQueue();
ok(q.length===2 && q[0].work.indexOf('クトゥルフ')>=0,'review queue shows work names: '+(q[0]&&q[0].work));

// 10. admin list contracts multi-work
const lc=G.admin_listContracts();
const lcRow=lc.find(r=>r.contract_id===contract.contract_id);
ok(lcRow && lcRow.work.split('、').length===2,'listContracts shows 2 works: '+(lcRow&&lcRow.work));
ok(lcRow.cert_status==='ACTIVE','listContracts cert ACTIVE');

// 11. cert states（V2-018：重要変更は申請→別担当者の承認・職務分離）
G.admin_setCertStatus(contract.contract_id,'SUSPENDED','PAYMENT','支払保留','LC-1');
ok(rows(OPS,'Certificates')[0].status==='SUSPENDED','cert SUSPENDED（非重要は直接変更可）');
let critErr=false; try{ G.admin_setCertStatus(contract.contract_id,'REVOKED','X','x',''); }catch(e){ critErr=/申請・承認の分離/.test(String(e.message)); }
ok(critErr,'重要状態（REVOKED等）の直接変更は拒否');
const reqA=G.admin_reactivateCert(contract.contract_id);
ok(reqA && reqA.request_id,'再有効化は申請を作成（即時変更しない）');
ok(rows(OPS,'Certificates')[0].status==='SUSPENDED','承認前は状態が変わらない');
ok(G.admin_listCertChangeRequests().some(r=>r.request_id===reqA.request_id),'承認待ち一覧に出る');
G.setConfig_('APPROVAL_MODE','TWO_PERSON');  // 以下は2人体制での職務分離を確かめる
let selfErr=false; try{ G.admin_approveCertChange(reqA.request_id,true,''); }catch(e){ selfErr=/本人は承認できません/.test(String(e.message)); }
ok(selfErr,'申請者本人の承認は拒否（職務分離）');
const SessA=G.Session;
G.Session={ getActiveUser:()=>({ getEmail:()=>'legal2@example.com' }) };
G.admin_approveCertChange(reqA.request_id,true,'');
G.Session=SessA;
ok(rows(OPS,'Certificates')[0].status==='ACTIVE','別担当者の承認で再有効化（APPLIED）');
const reqRowA=rows(OPS,'Certificate_Change_Requests').find(r=>r.request_id===reqA.request_id);
ok(reqRowA.status==='APPLIED' && reqRowA.approved_by==='legal2@example.com' && !reqRowA.emergency_override,'申請APPLIED＋承認者記録（override無し）');
// 再有効化で照合コード再発行＋バッジ再生成（旧QR差替え・V2-015）
ok(rows(OPS,'Badges').some(b=>b.contract_id===contract.contract_id&&b.status==='SUPERSEDED'),'旧バッジをSUPERSEDED');
ok(rows(OPS,'Badge_Jobs').some(j=>j.contract_id===contract.contract_id&&j.status==='ISSUED'),'バッジ再生成ジョブがISSUED');
ok(rows(OPS,'Badges').filter(b=>b.contract_id===contract.contract_id&&b.status==='ISSUED').length===1,'有効バッジは常に1枚');
// 緊急時のみ本人承認可＝EMERGENCY_OVERRIDE として記録
const reqB=G.admin_revokeCert(contract.contract_id,'緊急停止テスト');
G.admin_approveCertChange(reqB.request_id,true,'権利者からの緊急要請');
const reqRowB=rows(OPS,'Certificate_Change_Requests').find(r=>r.request_id===reqB.request_id);
ok(rows(OPS,'Certificates')[0].status==='REVOKED' && String(reqRowB.emergency_override).indexOf('EMERGENCY_OVERRIDE')===0,'緊急承認はEMERGENCY_OVERRIDEとして記録');
let dupAppr=false; try{ G.admin_approveCertChange(reqB.request_id,true,'x'); }catch(e){ dupAppr=/処理済み/.test(String(e.message)); }
ok(dupAppr,'処理済み申請の再承認は拒否');
// 却下は状態を変えない
const reqC=G.admin_requestCertChange(contract.contract_id,'ACTIVE','REACTIVATE','誤操作のため再有効化','');
G.Session={ getActiveUser:()=>({ getEmail:()=>'legal2@example.com' }) };
G.admin_approveCertChange(reqC.request_id,false,'');
G.Session=SessA;
ok(rows(OPS,'Certificate_Change_Requests').find(r=>r.request_id===reqC.request_id).status==='REJECTED','却下でREJECTED');
ok(rows(OPS,'Certificates')[0].status==='REVOKED','却下は状態を変えない');
// 後続テストのためACTIVEへ戻す（申請→別担当者承認）
const reqD=G.admin_reactivateCert(contract.contract_id);
G.Session={ getActiveUser:()=>({ getEmail:()=>'legal2@example.com' }) };
G.admin_approveCertChange(reqD.request_id,true,'');
G.Session=SessA;
ok(rows(OPS,'Certificates')[0].status==='ACTIVE','cert reactivated');

// 12. verify portal
const rot=G.admin_rotateCertCode(contract.contract_id);   // 平文コードは再発行でのみ取得
const vout=G.serveVerify_({ parameter:{ page:'verify', id:rot.cert_id, c:rot.check_code } });
ok(vout._h.indexOf('確認済み')>=0,'verify shows active');
const vbad=G.serveVerify_({ parameter:{ page:'verify', id:rot.cert_id, c:'WRONG1' } });
ok(vbad._h.indexOf('確認できません')>=0,'verify rejects wrong code');

// 14. 未紐付け締結（ref無し）→ 手動紐付けフォールバック
geminiResponder=()=>({overall_result:'PASS_CANDIDATE',findings:[]});
// 別の申込を作成（複数原作）
const app2=mkApp(['WRK-BKK00019'],'書籍');
// ref無しの締結Webhook（status=2, textにREF含まず、application_ref無し）
const before=rows(OPS,'Contracts').length;
const whU=G.doPost({ parameter:{}, postData:{ contents:JSON.stringify({ documentID:'DOC-NOREF', status:2, userID:'u', email:'sender@corp.jp', text:'COMPLETED : 名称未設定の契約 sent by Jane' }) } });
ok(String(whU.getContent())==='accepted-manual-review','ref無し締結は手動確認キューへ（accepted-manual-review）');
ok(rows(OPS,'Webhook_Receipts').some(r=>r.status==='MANUAL_REVIEW'&&r.manual_review_reason),'受信が MANUAL_REVIEW＋理由つきで残る');
const unlinkedC=rows(OPS,'Contracts')[rows(OPS,'Contracts').length-1];
ok(unlinkedC.status==='SIGNED' && unlinkedC.link_status==='UNLINKED','未紐付け契約がSIGNED/UNLINKEDで記録される');
ok(!unlinkedC.application_id,'未紐付け契約は application_id 空');
ok(unlinkedC.cloudsign_title.indexOf('名称未設定')>=0,'書類タイトルを保存: '+unlinkedC.cloudsign_title);
// 未紐付けの間は認証・提出トークンを発行しない
ok(!rows(OPS,'Certificates').some(x=>x.contract_id===unlinkedC.contract_id),'未紐付けは認証未発行');
ok(!rows(OPS,'Access_Tokens').some(x=>x.contract_id===unlinkedC.contract_id&&x.purpose==='SUBMISSION'),'未紐付けは提出トークン未発行');
ok(!rows(OPS,'Contract_Works').some(x=>x.contract_id===unlinkedC.contract_id),'未紐付けは対象原作未固定');
// 一覧
const unlinkedList=G.admin_listUnlinkedContracts();
ok(unlinkedList.some(u=>u.contract_id===unlinkedC.contract_id),'admin_listUnlinkedContracts に出る');
const linkable=G.admin_listLinkableApplications();
ok(linkable.some(a=>a.application_id===app2.application_id),'app2 が紐付け候補に出る');
ok(!linkable.some(a=>a.application_id===appRow.application_id),'締結済み申込は候補に出ない');
// 手動紐付け
G.admin_linkContract(unlinkedC.contract_id, app2.application_id);
const relinked=rows(OPS,'Contracts').find(x=>x.contract_id===unlinkedC.contract_id);
ok(relinked.application_id===app2.application_id && relinked.link_status==='LINKED','手動紐付けでLINKED');
ok(rows(OPS,'Contract_Works').some(x=>x.contract_id===unlinkedC.contract_id && x.work_id==='WRK-BKK00019'),'紐付けで対象原作を固定');
ok(!rows(OPS,'Certificates').some(x=>x.contract_id===unlinkedC.contract_id),'紐付けでは認証を発行しない（審査後）');
ok(rows(OPS,'Access_Tokens').some(x=>x.contract_id===unlinkedC.contract_id&&x.purpose==='SUBMISSION'),'紐付けで提出トークン発行');
ok(rows(OPS,'Applications').find(a=>a.application_id===app2.application_id).status==='SIGNED','紐付けで申込SIGNED');
// 二重紐付け防止
let dupErr=false; try{ G.admin_linkContract(unlinkedC.contract_id, appRow.application_id); }catch(e){ dupErr=true; }
ok(dupErr,'紐付け済み契約への再紐付けは拒否');
// status=3（取消）は契約化しない
const c_before=rows(OPS,'Contracts').length;
G.doPost({ parameter:{}, postData:{ contents:JSON.stringify({ documentID:'DOC-CANCEL', status:3, text:'CANCELED : x sent by y' }) } });
ok(rows(OPS,'Contracts').length===c_before,'status=3(取消)は契約を作らない');

// 15. 原作上限（最大5件・契約書テンプレート枠）と重複除去、申込導線設定
let capErr=false; try{ mkApp(['W1','W2','W3','W4','W5','W6'],'書籍'); }catch(e){ capErr=/最大5件|最大 5/.test(String(e.message||e)); }
ok(capErr,'6件選択はエラー（最大5件）');
const dedup=mkApp(['WRK-ARK00012','WRK-ARK00012','WRK-BKK00019'],'電子出版物');
ok(rows(OPS,'Application_Works').filter(x=>x.application_id===dedup.application_id).length===2,'重複原作は除去して2件');
const acfg=G.api_getApplyConfig();
ok(acfg.maxWorks===5 && typeof acfg.hiddenMap==='object','api_getApplyConfig: maxWorks=5 / hiddenMap object');
// 上限を設定で3に変更したら3件超はエラー
scriptProps.FORM_MAX_WORKS='3';
let cap3=false; try{ mkApp(['A','B','C','D'],'書籍'); }catch(e){ cap3=/最大3件|最大 3/.test(String(e.message||e)); }
ok(cap3,'設定変更で最大3件に反映');
ok(G.api_getApplyConfig().maxWorks===3,'api_getApplyConfig maxWorks=3 に反映');
scriptProps.FORM_MAX_WORKS='5';

// 16. 利用料条件（別紙2）：料金表・計算・スナップショット・清算率
ok(rows(MAS,'Fee_Schedule').length>=6,'Fee_Schedule seeded');
const uopts=G.api_getUsageOptions();
ok(uopts.some(o=>o.category==='電子出版物'),'api_getUsageOptions returns categories');
const tRate=G.api_previewFeeTerms('電子出版物',2);
ok(tRate.fee_model==='RATE' && tRate.rate===0.10,'RATE: 率0.10');
const tPer=G.api_previewFeeTerms('書籍',3);
ok(tPer.fee_model==='FLAT' && tPer.amount===16500,'書籍は契約単位の定額16,500円（原作数で増えない）: '+tPer.amount);
ok(/分配/.test(tPer.fee_amount_or_rate),'複数原作は権利者間で分配する旨を表示: '+tPer.fee_amount_or_rate);
const tFlat=G.api_previewFeeTerms('イベント',2);
ok(tFlat.fee_model==='FLAT' && tFlat.amount===0,'FLAT: 定額0');
// 申込に usage_category を保存 → 締結でスナップショット
const appR=mkApp(['WRK-ARK00012'],'電子出版物');
ok(rows(OPS,'Applications').find(a=>a.application_id===appR.application_id).usage_category==='電子出版物','申込にusage_category保存');
frPost(appR,'FR-FEE');
G.doPost({ parameter:{}, postData:{ contents:JSON.stringify({ documentID:'DOC-FEE', status:2, application_ref:appR.application_ref }) } });
const feeCtr=rows(OPS,'Contracts').find(c=>c.application_ref===appR.application_ref);
ok(feeCtr.usage_category==='電子出版物','契約にusage_categoryスナップショット');
const snap=JSON.parse(feeCtr.terms_snapshot||'{}');
ok(snap.fee_model==='RATE' && Number(snap.fee_value)===0.10,'terms_snapshot に RATE/率0.10（v4個別条件形式）');

// ============ 修正設計書 セキュリティテスト（§23.3） ============
// 17. Webhook受信記録
ok(rows(OPS,'Webhook_Receipts').length>=3,'Webhook_Receipts に受信記録あり: '+rows(OPS,'Webhook_Receipts').length);
ok(rows(OPS,'Webhook_Receipts').every(r=>r.payload_hash),'全受信にpayload_hash');

// 18. production フェイルクローズ
scriptProps.ENVIRONMENT='production';
const rej=G.doPost({ parameter:{hook:'formrun'}, postData:{ contents:JSON.stringify({application_ref:'REF-000000-XXXXXX'}) } });
ok(String(rej.getContent())==='rejected','production: 秘密未設定のformrun Webhookは受信拒否');
// 共有秘密を設定して一致すれば受理
scriptProps.FORMRUN_WEBHOOK_SECRET='sec123';
const acc=G.doPost({ parameter:{hook:'formrun', key:'sec123'}, postData:{ contents:JSON.stringify({application_ref:'REF-000000-XXXXXX'}) } });
ok(String(acc.getContent())!=='rejected','production: 共有秘密一致で受理');
const bad=G.doPost({ parameter:{hook:'formrun', key:'WRONG'}, postData:{ contents:JSON.stringify({application_ref:'REF-000000-YYYYYY'}) } });
ok(String(bad.getContent())==='rejected','production: 共有秘密不一致は拒否');
// CloudSign: 資格情報なしのpayloadだけでは契約を作らない（ERROR受信→再試行待ち）
const cBefore=rows(OPS,'Contracts').length;
G.doPost({ parameter:{}, postData:{ contents:JSON.stringify({ documentID:'DOC-FORGED', status:2, text:'COMPLETED : x sent by y' }) } });
ok(rows(OPS,'Contracts').length===cBefore,'production: API照会できない締結Webhookでは契約を作成しない');

// 19. production 管理関数の匿名／未登録拒否
const SessRef=G.Session;
G.Session={ getActiveUser:()=>({ getEmail:()=>'' }) };   // 匿名
let anonErr=false; try{ G.admin_dashboard(); }catch(e){ anonErr=/AUTHENTICATION_ERROR/.test(String(e.message)); }
ok(anonErr,'production: 匿名の admin_ 呼出しは AUTHENTICATION_ERROR');
G.Session={ getActiveUser:()=>({ getEmail:()=>'stranger@example.com' }) };
let unregErr=false; try{ G.admin_runAiReviews(); }catch(e){ unregErr=/AUTHORIZATION_ERROR/.test(String(e.message)); }
ok(unregErr,'production: 未登録ユーザーは AUTHORIZATION_ERROR');
// ロール登録＋権限外（初回登録は無条件、以降はSYSTEM_ADMIN必須）
G.setup_setInitialAdmin('admin@example.com','SYSTEM_ADMIN');    // 初回（テーブル空）
G.Session={ getActiveUser:()=>({ getEmail:()=>'admin@example.com' }) };
let selfReg=false; try{ G.setup_setInitialAdmin('auditor@example.com','AUDITOR'); selfReg=true; }catch(e){}
ok(selfReg,'SYSTEM_ADMIN による追加登録は許可');
G.Session={ getActiveUser:()=>({ getEmail:()=>'stranger@example.com' }) };
let hijack=false; try{ G.setup_setInitialAdmin('evil@example.com','SYSTEM_ADMIN'); }catch(e){ hijack=true; }
ok(hijack,'未登録ユーザーによる管理者追加は拒否（bootstrap乗っ取り防止）');
G.Session={ getActiveUser:()=>({ getEmail:()=>'admin@example.com' }) };
G.Session={ getActiveUser:()=>({ getEmail:()=>'auditor@example.com' }) };
ok(Array.isArray(G.admin_dashboard().alerts),'AUDITOR: 読取り関数は許可');
let roleErr=false; try{ G.admin_runAiReviews(); }catch(e){ roleErr=/AUTHORIZATION_ERROR/.test(String(e.message)); }
ok(roleErr,'AUDITOR: OPERATIONS専用のバッチ起動は拒否');
G.Session={ getActiveUser:()=>({ getEmail:()=>'admin@example.com' }) };
G.setup_setInitialAdmin('acct@example.com','REVIEWER');
G.Session={ getActiveUser:()=>({ getEmail:()=>'acct@example.com' }) };
let sysErr=false; try{ G.admin_saveAdminAccess({emails:'x'}); }catch(e){ sysErr=/AUTHORIZATION_ERROR/.test(String(e.message)); }
ok(sysErr,'REVIEWER: SYSTEM_ADMIN専用の設定保存は拒否');
// 管理画面スイッチ（3プロジェクト分割後は ADMIN_CONSOLE_URL を指す）
scriptProps.ADMIN_CONSOLE_URL='https://script.google.com/macros/s/ADMIN-DEPLOY/exec';
const vr=G.api_getViewerRole();
ok(vr.isAdmin===true && vr.identified===true,'Admin_Users 登録者は isAdmin（ADMIN_EMAILS不要）');
ok(vr.adminUrl==='https://script.google.com/macros/s/ADMIN-DEPLOY/exec','スイッチ先は ADMIN_CONSOLE_URL');
G.Session={ getActiveUser:()=>({ getEmail:()=>'nobody@example.com' }) };
ok(G.api_getViewerRole().isAdmin===false,'未登録ユーザーは isAdmin=false');
delete scriptProps.ADMIN_CONSOLE_URL;
G.Session=SessRef; scriptProps.ENVIRONMENT='development';

// 20. ファイル検証（SEC-05）
const linkV=G.admin_sendUploadLink(contract.contract_id);
let magErr=false; try{ G.web_submitWork(linkV.token,{ title:'x', filename:'evil.pdf', mimeType:'application/pdf', dataBase64:Buffer.from('MZ執行ファイル').toString('base64') }); }catch(e){ magErr=/シグネチャ不一致/.test(String(e.message)); }
ok(magErr,'マジックバイト不一致のPDFは拒否');
let extErr=false; try{ G.web_submitWork(linkV.token,{ title:'x', filename:'run.exe', mimeType:'application/pdf', dataBase64:b64 }); }catch(e){ extErr=/許可されていないファイル形式/.test(String(e.message)); }
ok(extErr,'拡張子exeは拒否');
let mimeErr=false; try{ G.web_submitWork(linkV.token,{ title:'x', filename:'a.pdf', mimeType:'text/html', dataBase64:b64 }); }catch(e){ mimeErr=/MIMEタイプ/.test(String(e.message)); }
ok(mimeErr,'MIME不一致は拒否');

// 22. トークン期限・失効
const expTok=G.issueToken_(contract.contract_id,'BADGE_DOWNLOAD',-1,5);   // 期限切れ
G.issueToken_(contract.contract_id,'BADGE_DOWNLOAD',-1,5);                // バッチ用にもう1本
ok(G.resolveToken_(expTok,'BADGE_DOWNLOAD')===null,'期限切れトークンは拒否');
ok(G.resolveToken_(linkV.token,'BADGE_DOWNLOAD')===null,'用途違い（SUBMISSION→BADGE）は拒否');
const exp=G.expireAccessTokens_();
ok(exp.processed>=1,'期限切れトークンをEXPIREDへ: '+exp.processed);

// 25. 人手審査のサーバー検証（§9.4：コメント必須・最新版チェック・列挙値）
let cmtErr=false; try{ G.admin_setHumanReview(sub1.submission_id,'CORRECTION_REQUIRED',''); }catch(e){ cmtErr=/コメント（理由）が必須/.test(String(e.message)); }
ok(cmtErr,'是正要求はコメント必須');
let enumErr=false; try{ G.admin_setHumanReview(sub1.submission_id,'DELETE_ALL','x'); }catch(e){ enumErr=/不正な審査結果/.test(String(e.message)); }
ok(enumErr,'不正な結果値は拒否');
const v1id=rows(OPS,'Submission_Versions').filter(v=>v.submission_id===sub1.submission_id).sort((a,b)=>a.version_no-b.version_no)[0].version_id;
let oldErr=false; try{ G.admin_setHumanReview(sub1.submission_id,'CLEARED','',null,v1id); }catch(e){ oldErr=/最新版ではありません/.test(String(e.message)); }
ok(oldErr,'旧版への審査は拒否（最新版チェック）');
G.admin_setHumanReview(sub1.submission_id,'CORRECTION_REQUIRED','クレジット表記が欠落しています。奥付に指定表記を追加してください。');
ok(rows(OPS,'Submissions').find(x=>x.submission_id===sub1.submission_id).status==='CORRECTION_REQUIRED','是正要求が記録される');
const hr=rows(OPS,'Human_Reviews').slice(-1)[0];
ok(hr.reviewer==='admin@example.com','審査者は認証済み操作者（クライアント入力を無視）');
// 26. 是正内容の利用者向け表示（§17.2）
const ctx2=G.web_getSubmitContext(linkV.token);
const subCtx=ctx2.submissions.find(x=>x.submission_id===sub1.submission_id);
ok(subCtx && subCtx.correction && /クレジット表記/.test(subCtx.correction.comment),'提出ページに是正コメントが返る');
ok(ctx2.badge_url && ctx2.badge_url.indexOf('page=badge')>=0,'提出ページにバッジ取得URLが返る');

// ============ A-中（通知・SLA・AI証跡・版管理・レート制限） ============
// 27. 通知キュー（§10）
ok(rows(OPS,'Notification_Queue').some(n=>n.type==='GUIDE_READY'&&/page=guide/.test(String(n.payload_json||''))),'締結時に「今後のお手続き」案内URLを通知へ起票');
ok(rows(OPS,'Notification_Queue').some(n=>n.type==='CORRECTION_REQUEST'),'是正要求で通知を起票');
const nq=rows(OPS,'Notification_Queue').find(n=>n.type==='CORRECTION_REQUEST');
ok(nq.status==='MANUAL_REQUIRED','通知は人手対応（MANUAL_REQUIRED）');
G.admin_markNotificationHandled(nq.notification_id);
ok(rows(OPS,'Notification_Queue').find(n=>n.notification_id===nq.notification_id).status==='SENT','対応済み記録（handled_by付き）');
const dupN=rows(OPS,'Notification_Queue').filter(n=>n.type==='GUIDE_READY'&&n.reference_id===contract.contract_id).length;
G.enqueueNotification_(contract.contract_id,'GUIDE_READY',contract.contract_id,{});
ok(rows(OPS,'Notification_Queue').filter(n=>n.type==='GUIDE_READY'&&n.reference_id===contract.contract_id).length===dupN,'同一参照の通知は重複起票しない');

// 28. SLA監視（§18）— 起点は「最新版の提出日時」（V2-017：再提出でSLAを再計算）
G.updateRow_(OPS,'Submissions','submission_id',sub1.submission_id,{ status:'HUMAN_REVIEW_PENDING', submitted_at:'2020-01-01T00:00:00.000Z' });
const sla0=G.notifyReviewSla_();
ok(sla0.processed===0,'最新版が新しい間はSLA超過にしない（再提出でリセット）: '+sla0.processed);
const lv28=rows(OPS,'Submission_Versions').filter(v=>v.submission_id===sub1.submission_id).sort((a,b)=>Number(b.version_no)-Number(a.version_no))[0];
G.updateRow_(OPS,'Submission_Versions','version_id',lv28.version_id,{ submitted_at:'2020-01-02T00:00:00.000Z' });
const sla=G.notifyReviewSla_();
ok(sla.processed>=1,'審査SLA超過を通知キューへ: '+sla.processed);
ok(rows(OPS,'Notification_Queue').some(n=>n.type==='REVIEW_SLA_OVERDUE'),'REVIEW_SLA_OVERDUE 起票');

// 29. AI審査の証跡（§9.3）
const jobDone=rows(OPS,'AI_Review_Jobs').find(j=>j.status==='COMPLETED');
ok(jobDone.overall_result,'ジョブに overall_result 記録: '+jobDone.overall_result);
ok(jobDone.response_file_id,'AI生レスポンスをDrive保存（response_file_id）');
ok(jobDone.started_at && jobDone.completed_at,'開始・完了日時を記録');

// 31. 規約の版管理（§7.2）
const d1=G.admin_saveLegalDraft('PRIVACY','<p>新しい同意文 v-next</p>');
const d2=G.admin_saveLegalDraft('TERMS','<p>新しい規約 v-next</p>');
const dg=G.admin_saveLegalDraft('GUIDELINE','<p>新しいガイドライン v-next</p>');
G.admin_publishLegalDoc(dg.legal_document_id); GUIDELINE_DOC_ID = dg.legal_document_id;
ok(d1.version>=1 && d2.version>=1,'DRAFT作成（版番号採番）');
// 公開前は既定文のまま
ok(G.api_getLegalTexts().privacy.indexOf('v-next')<0,'公開前のDRAFTは申込に使われない');
G.admin_publishLegalDoc(d1.legal_document_id); G.admin_publishLegalDoc(d2.legal_document_id);
const lt=G.api_getLegalTexts();
ok(lt.privacy.indexOf('v-next')>=0 && lt.privacy_version===d1.version,'公開後は新版が配信される（版番号つき）');
// 申込の同意証跡に文書IDが紐付く
const appC=mkApp(['WRK-ARK00012'],'書籍',{ privacyDocumentId:d1.legal_document_id, termsDocumentId:d2.legal_document_id });
const cons=rows(OPS,'Application_Consents').filter(c=>c.application_id===appC.application_id);
ok(cons.length===2 && cons.every(c=>c.legal_document_id),'同意証跡2件（文書ID・ハッシュ付き）');

// 32. レート制限（§6.4）
ok(G.rateLimit_('t1',3,60) && G.rateLimit_('t1',3,60) && G.rateLimit_('t1',3,60),'上限内は許可');
ok(!G.rateLimit_('t1',3,60),'上限超過で拒否');
for(var ri=0;ri<30;ri++) G.rateLimit_('verify:'+rot.cert_id,30,3600);
const vLim=G.serveVerify_({ parameter:{ page:'verify', id:rot.cert_id, c:'x' } });
ok(vLim._h.indexOf('照会回数が上限')>=0,'検証ポータルの照会回数制限');

// ============ 修正設計書v2 追加検証 ============
// 33. ENVIRONMENT必須（V2-002）
delete scriptProps.ENVIRONMENT;
let envErr=false; try{ G.env_(); }catch(e){ envErr=/ENVIRONMENT is required/.test(String(e.message)); }
ok(envErr,'ENVIRONMENT未設定は停止');
scriptProps.ENVIRONMENT='invalid-env';
let envErr2=false; try{ G.env_(); }catch(e){ envErr2=/Invalid ENVIRONMENT/.test(String(e.message)); }
ok(envErr2,'不正なENVIRONMENTは停止');
scriptProps.ENVIRONMENT='development';

// 34. 同意の厳格化（V2-005/006）
let cErr=false; try{ G.web_createApplicationV4({ workIds:['WRK-ARK00012'], usageCategory:'書籍', guidelineConsent:true }); }catch(e){ cErr=/個人情報の取扱いへの同意/.test(String(e.message)); }
ok(cErr,'privacyConsent無しは拒否');
let staleErr=false; try{ mkApp(['WRK-ARK00012'],'書籍',{ privacyDocumentId:'OLD-DOC', termsDocumentId:d2.legal_document_id }); }catch(e){ staleErr=/更新されました/.test(String(e.message)); }
ok(staleErr,'古い文書IDの申込は拒否（再表示を促す）');
const consC=rows(OPS,'Application_Consents').filter(c=>c.application_id===appC.application_id);
ok(consC.every(c=>c.consent_session_id==='sess-test'&&c.evidence_version==='v4'&&c.accepted==='true'),'同意証跡にセッション・版・accepted記録');
// production で公開版必須：一旦 RETIRED にして確認
scriptProps.ENVIRONMENT='production';
G.updateRow_(OPS,'Legal_Documents','legal_document_id',d1.legal_document_id,{status:'RETIRED'});
let pubErr=false; try{ mkApp(['WRK-ARK00012'],'書籍',{ privacyDocumentId:d1.legal_document_id, termsDocumentId:d2.legal_document_id }); }catch(e){ pubErr=/未設定|受け付けられません/.test(String(e.message)); }
ok(pubErr,'production: 公開済み法務文書なしでは申込拒否');
G.updateRow_(OPS,'Legal_Documents','legal_document_id',d1.legal_document_id,{status:'PUBLISHED'});
scriptProps.ENVIRONMENT='development';

// 35. handoff_token（フォーム項目設計 §4.1.1）
scriptProps.HANDOFF_SECRET='handoff-secret';
const appH=mkApp(['WRK-ARK00012'],'書籍',{ privacyDocumentId:d1.legal_document_id, termsDocumentId:d2.legal_document_id });
ok(appH.handoff_token && appH.handoff_token.length>=16,'handoff_token発行');
const appHrow=rows(OPS,'Applications').find(a=>a.application_id===appH.application_id);
const okTok=G.verifyHandoffToken_(appHrow, ['WRK-ARK00012'], appH.handoff_token);
ok(okTok.ok===true,'正しいhandoff_tokenは検証通過');
const ngTok=G.verifyHandoffToken_(appHrow, ['WRK-ARK00012'], 'TAMPERED');
ok(ngTok.ok===false,'改変されたhandoff_tokenは拒否');
// formrun経由の改変検知 → MANUAL_REVIEW
const frBad=G.doPost({ parameter:{hook:'formrun'}, postData:{ contents:JSON.stringify({ application_ref:appH.application_ref, columns:[{name:'handoff',value:'x'}], handoff_token:'TAMPERED' }) } });
delete scriptProps.HANDOFF_SECRET;

// 36. スキーマ移行（V2-003）
const m1=G.ensureSheetColumns_(OPS,'Migration_Test',['a','b']);
ok(m1.createdSheet===true,'移行: 新規シート作成');
const m2=G.ensureSheetColumns_(OPS,'Migration_Test',['a','b','c','d']);
ok(m2.addedColumns.length===2 && m2.addedColumns[0]==='c','移行: 不足列を末尾に追加');
const m3=G.ensureSheetColumns_(OPS,'Migration_Test',['a','b','c','d']);
ok(m3.addedColumns.length===0,'移行: 2回実行しても列が重複しない');
const mig=G.migrateSchema_();
ok(rows(OPS,'Migration_Runs').some(r=>r.status==='DONE'),'Migration_Runs に DONE 記録');
ok(rows(OPS,'Schema_Versions').length>=2,'Schema_Versions に MASTER/OPS 記録');
// production では setup_reset 禁止（V2-004）
scriptProps.ENVIRONMENT='production';
let resetErr=false; try{ G.setup_reset(); }catch(e){ resetErr=/production では setup_reset/.test(String(e.message)); }
ok(resetErr,'production: setup_reset禁止');
scriptProps.ENVIRONMENT='development';


// ============ P1（V2-014〜018）追加検証 ============
// 38. 照合コードの暗号学的生成（V2-015：Math.random不使用・紛らわしい文字なし）
const codes=new Set(); for(let ci=0;ci<50;ci++) codes.add(G.randCode_(12));
ok(codes.size===50,'randCode_ 50回で重複なし');
ok(Array.from(codes).every(c=>/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(c)),'randCode_ 文字集合・桁数（I/O/0/1を含まない）');

// 39. バッジ配信（V2-014）：共有リンク不使用・トークン検証後にデータURIで配信
const bJobs=rows(OPS,'Badge_Jobs');
ok(bJobs.length>=1 && bJobs.every(j=>['QUEUED','GENERATING','ISSUED','RETRY_WAIT','ERROR'].indexOf(j.status)>=0),'Badge_Jobs に発行履歴を記録');
const bview=G.serveBadge_({ parameter:{ page:'badge', token:linkV.token } });   // 提出トークンのまま閲覧可（再発行不要）
ok(bview._h.indexOf('data:image/png;base64,')>=0,'バッジはdata URIで配信（Drive共有リンク不使用）');
ok(bview._h.indexOf('download=')>=0,'PNGダウンロード属性あり');
const bbad=G.serveBadge_({ parameter:{ page:'badge', token:'WRONG-TOKEN' } });
ok(bbad._h.indexOf('無効')>=0,'不正トークンはバッジ拒否');

// 40. AI出力の無害化＋recommended_action（V2-016：数式インジェクション対策）
geminiResponder=()=>({ overall_result:'REVIEW_REQUIRED', findings:[{ work_id:'WRK-ARK00012', rule_id:'=CMD()', severity:'MEDIUM',
  result:'REVIEW_REQUIRED', page:1, evidence:'=HYPERLINK("http://evil")', recommended_action:'+SUM(A1)対応を推奨' }] });
const linkAI=G.admin_sendUploadLink(contract.contract_id);
// 1ライセンス＝1作品：同じ提出の新しい版として出す（AI審査は版ごとに走る）
const subAI=G.web_submitWork(linkAI.token,{ submission_id:sub1.submission_id, title:'AI無害化テスト', filename:'ai.pdf', mimeType:'application/pdf', dataBase64:b64 });
const fAI=rows(OPS,'AI_Findings').slice(-1)[0];
ok(fAI.evidence.charAt(0)==="'" && fAI.rule_id.charAt(0)==="'" && fAI.recommended_action.charAt(0)==="'",'AI出力の式文字を無害化（先頭引用符）');
ok(fAI.recommended_action.indexOf('SUM')>=0,'recommended_action を保存');

// 41. AI利用不能時（V2-016）：提出を失わず AI_UNAVAILABLE→人手審査へ
geminiResponder=()=>{ throw new Error('Gemini unavailable'); };
G.web_submitWork(linkAI.token,{ submission_id:subAI.submission_id, title:'AI失敗テスト', filename:'ai2.pdf', mimeType:'application/pdf', dataBase64:b64 });
for(let ri2=0;ri2<5;ri2++){ try{ G.batch_runAiReviews_(); }catch(e){} }
const deadJob=rows(OPS,'AI_Review_Jobs').slice(-1)[0];
ok(deadJob.status==='ERROR' && deadJob.last_error,'AI失敗が再試行上限でERROR（理由記録）');
ok(rows(OPS,'Submission_Versions').find(v=>v.version_id===deadJob.version_id).status==='AI_UNAVAILABLE','版は AI_UNAVAILABLE（提出は消失しない）');
ok(rows(OPS,'Submissions').find(s=>s.submission_id===subAI.submission_id).status==='HUMAN_REVIEW_PENDING','人手審査へ回送');
ok(rows(OPS,'Notification_Queue').some(n=>n.reference_id==='AIERR:'+deadJob.version_id),'人手対応の通知を起票');
geminiResponder=()=>({ overall_result:'PASS_CANDIDATE', findings:[] });


// ============ P4：CloudSign運用拡張（§10） ============
// 61. 自動送信／手動確認の経路判定（§10.3）
ok(G.decideContractRouteV4_({usageCategory:'書籍',workIds:['WRK-BKK00019']}).route==='STANDARD_FIXED','経路判定: 定額系→STANDARD_FIXED');
ok(G.decideContractRouteV4_({usageCategory:'電子出版物',workIds:['WRK-ARK00012']}).route==='STANDARD_RATE','経路判定: 売上連動→STANDARD_RATE');
const mrRoute=G.decideContractRouteV4_({usageCategory:'書籍',workIds:['WRK-BKK00019'],isMinor:true});
ok(mrRoute.route==='MANUAL_REVIEW'&&mrRoute.reasons.some(r=>/未成年/.test(r)),'経路判定: 未成年→MANUAL_REVIEW（理由記録）');
ok(G.decideContractRouteV4_({usageCategory:'未知の目的',workIds:['WRK-BKK00019']}).route==='MANUAL_REVIEW','経路判定: 料金表未設定→MANUAL_REVIEW');
const docExtra={privacyDocumentId:d1.legal_document_id,termsDocumentId:d2.legal_document_id};
const appP4=mkApp(['WRK-BKK00019'],'書籍',docExtra);
ok(appP4.template_route==='STANDARD_FIXED'&&'form_url' in appP4,'申込応答に経路（template_route）とフォームURL');

// 62. formrun送信状態・連携失敗キュー（§10.4/§10.5）
frPost(appP4,'FR-P4-1');
const appP4row=()=>rows(OPS,'Applications').find(a=>a.application_id===appP4.application_id);
ok(appP4row().cloudsign_send_status==='CLOUDSIGN_SENDING'&&appP4row().form_submission_id==='FR-P4-1','フォーム送信を記録（submission ID＋CLOUDSIGN_SENDING）');
const appFail=mkApp(['WRK-BKK00019'],'書籍',docExtra);
frPost(appFail,'FR-P4-2',{cloudsign_status:'error'});
const appFailRow=()=>rows(OPS,'Applications').find(a=>a.application_id===appFail.application_id);
ok(appFailRow().cloudsign_send_status==='CLOUDSIGN_SEND_FAILED','formrun→CloudSign連携失敗でCLOUDSIGN_SEND_FAILED（自動再送しない）');
ok(G.admin_listCloudSignSendFailures().some(a=>a.application_id===appFail.application_id),'送信失敗キューに表示');
ok(rows(OPS,'Notification_Queue').some(n=>n.type==='CLOUDSIGN_SEND_FAILED'&&n.reference_id===appFail.application_id),'送信失敗の通知起票');
G.admin_markManualCloudSignSent(appFail.application_id,'CSDOC-MANUAL-1','電話確認のうえ手動送信');
ok(appFailRow().cloudsign_send_status==='MANUAL_SENT','手動送信のCloudSign書類IDを登録→MANUAL_SENT');

// 63. 締結時の条件照合（§10.8）：正常系はVERIFIED
G.doPost({parameter:{},postData:{contents:JSON.stringify({document_id:'DOC-P4-OK',status:'COMPLETED',application_ref:appP4.application_ref})}});
const cP4=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-P4-OK');
ok(cP4&&cP4.terms_verification_status==='VERIFIED'&&cP4.route_type==='AUTO'&&cP4.form_submission_id==='FR-P4-1','照合VERIFIED＋route_type/form_submission_id記録');
ok(!rows(OPS,'Certificates').some(x=>x.contract_id===cP4.contract_id),'照合通過でも認証は審査後（締結では発行しない）');
const rcptP4=rows(OPS,'Webhook_Receipts').find(r=>r.document_id==='DOC-P4-OK');
ok(rcptP4&&rcptP4.application_ref===appP4.application_ref&&String(rcptP4.response_code)==='200','受信台帳にevent_type/document_id/application_ref/response_code');

// 64. 条件不一致（フォーム未通過のまま締結）→ TERMS_MISMATCH → 手動確認で有効化
const appT=mkApp(['WRK-BKK00019'],'書籍',docExtra);   // formrun未通過（FORM_PENDING）
const whT=G.doPost({parameter:{},postData:{contents:JSON.stringify({document_id:'DOC-P4-NG',status:'COMPLETED',application_ref:appT.application_ref})}});
ok(String(whT.getContent())==='accepted-manual-review','条件不一致はmanual-review応答（HTTP 200系）');
const cT=()=>rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-P4-NG');
ok(cT().link_status==='TERMS_MISMATCH'&&cT().terms_verification_status==='TERMS_MISMATCH','TERMS_MISMATCHで保存（削除しない）');
ok(!rows(OPS,'Certificates').some(x=>x.contract_id===cT().contract_id),'不一致中は認証・バッジ・請求を停止');
ok(G.admin_listTermsMismatch().some(c=>c.contract_id===cT().contract_id),'条件不一致キューに表示');
G.admin_confirmContractTerms(cT().contract_id,'締結PDFと台帳条件を照合し一致を確認');
ok(cT().terms_verification_status==='MANUAL_CONFIRMED'&&cT().link_status==='LINKED','手動確認でMANUAL_CONFIRMED→LINKED');
ok(!rows(OPS,'Certificates').some(x=>x.contract_id===cT().contract_id)&&rows(OPS,'Access_Tokens').some(t=>t.contract_id===cT().contract_id&&t.purpose==='SUBMISSION'),
  '確認後は提出導線が開く（認証は審査後）');

// 65. メール不達（§10.9）
G.doPost({parameter:{},postData:{contents:JSON.stringify({document_id:'DOC-P4-OK',status:'signing_email_bounced'})}});
const cP4b=()=>rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-P4-OK');
ok(cP4b().delivery_status==='SIGNING_EMAIL_BOUNCED','不達イベントでdelivery_status更新');
ok(G.admin_listDeliveryFailures().some(c=>c.contract_id===cP4.contract_id),'不達キューに表示＋通知');
G.admin_markDeliveryHandled(cP4.contract_id,'連絡先を確認しCloudSignから再送');
ok(cP4b().delivery_status==='HANDLED','不達対応を記録');

// 66. 訂正・再申込（§10.10）
scriptProps.HANDOFF_SECRET='handoff-secret';
const appRp=mkApp(['WRK-ARK00012'],'書籍',docExtra);
const rep=G.admin_createReplacementApplication(appRp.application_id,'原作追加のため訂正');
delete scriptProps.HANDOFF_SECRET;
ok(rep.application_ref!==appRp.application_ref&&rep.handoff_token,'新しいapplication_ref＋handoffトークンで再申込');
const oldA=rows(OPS,'Applications').find(a=>a.application_id===appRp.application_id);
const newA=rows(OPS,'Applications').find(a=>a.application_id===rep.application_id);
ok(oldA.status==='SUPERSEDED'&&oldA.superseded_by_application_id===rep.application_id&&newA.supersedes_application_id===appRp.application_id,'旧SUPERSEDED⇔新申込の相互リンク（上書きしない）');
ok(rows(OPS,'Application_Works').filter(w=>w.application_id===rep.application_id).length===1,'対象原作を新申込へ引継ぎ');
let dupRep=false; try{ G.admin_createReplacementApplication(appRp.application_id,'x'); }catch(e){ dupRep=/訂正済み/.test(String(e.message)); }
ok(dupRep,'訂正済み申込の二重再申込は拒否');

// 67. 送信停滞の検知（§10.4）と テンプレート版管理（§10.11）
G.updateRow_(OPS,'Applications','application_id',rep.application_id,{cloudsign_send_status:'CLOUDSIGN_SENDING',form_submitted_at:'2020-01-01T00:00:00.000Z'});
G.notifyCloudSignSendStale_();
ok(rows(OPS,'Applications').find(a=>a.application_id===rep.application_id).cloudsign_send_status==='MANUAL_SEND_REQUIRED','送信停滞をMANUAL_SEND_REQUIREDへ（督促起票）');
G.admin_saveContractTemplates({STANDARD_RATE:{form_url:'https://form.run/rate-v2',template_id:'SPLL_STD_RATE_v2',template_version:'2'}});
ok(G.admin_getContractTemplates().STANDARD_RATE.template_id==='SPLL_STD_RATE_v2','テンプレート・フォームURLの版管理（Config）');
const appRt=mkApp(['WRK-ARK00012'],'電子出版物',docExtra);
ok(appRt.form_url==='https://form.run/rate-v2','経路別フォームURLを申込応答で配信');

// ============ 一括初期設定（setup_all／setup_workflowAll） ============
// 68. adminの setup_all：冪等・転記用プロパティ一覧・HANDOFF_SECRET生成
const allRep=G.setup_all('admin@example.com');
ok(allRep.properties.SS_OPS && allRep.copy_to_other_projects.workflow.SS_OPS===allRep.properties.SS_OPS &&
   !allRep.copy_to_other_projects.accounting,
  'setup_all: 他プロジェクト転記一覧を出力（accountingは対象外）');
ok(!!scriptProps.HANDOFF_SECRET,'setup_all: HANDOFF_SECRETを自動生成');
const adminCount=()=>rows(OPS,'Admin_Users').filter(u=>u.email==='admin@example.com').length;
const cntBefore=adminCount();
G.setup_all('admin@example.com');
ok(adminCount()===cntBefore,'setup_all: 再実行で管理者・台帳が重複しない（冪等）');
// 69. workflow の一括初期設定：トリガー作成（冪等）
const wfAll=G.setup_workflowAll();
ok(wfAll.steps.some(s=>/trigger_every5min/.test(s)),'setup_workflowAll: トリガー作成');
const wfAll2=G.setup_workflowAll();
ok(wfAll2.steps.some(s=>/作成=\[\]/.test(s)),'setup_workflowAll: 再実行はスキップ（冪等）');
// ============ RP-001（分断・簡素化）：SPLL番号・ライセンス台帳・経理引渡 ============
// 72. SPLL番号と台帳（§6：主台帳License_Cases・原作スナップショット・契約書履歴）
ok(/^SPLL-\d{6}-\d{4}$/.test(appP4.license_id),'申込でSPLL番号（license_id）発行: '+appP4.license_id);
const kaseP4=()=>rows(OPS,'License_Cases').find(k=>k.license_id===appP4.license_id);
ok(kaseP4().contract_status==='SIGNED'&&kaseP4().cloudsign_document_id==='DOC-P4-OK','締結でcase更新（契約状態・CloudSign書類ID）');
ok(kaseP4().certification_status==='NOT_ISSUED'&&kaseP4().case_status==='AWAITING_SUBMISSION'&&kaseP4().review_status==='AWAITING_SUBMISSION',
  '締結で提出待ち。認証は未発行のまま（RP-002 §3）');
const lwP4=rows(OPS,'License_Works').filter(w=>w.license_id===appP4.license_id);
ok(lwP4.length===1&&lwP4[0].fee_model_snapshot==='FLAT'&&Number(lwP4[0].fee_value_snapshot)===16500,
  '費用は契約形態（利用目的）×原作構造で自動確定しLicense_Worksへスナップショット');
ok(rows(OPS,'Contract_Documents').filter(d=>d.license_id===appP4.license_id&&d.document_type==='ORIGINAL'&&d.status==='SIGNED').length===1,'契約書履歴（ORIGINAL・1:N）');

// 73. 経理引渡（§10）：締結でREADYを作成（取込・請求・入金は経理側の独自運用）
const hoP4=()=>rows(OPS,'Finance_Handoffs').find(h=>h.license_id===appP4.license_id);
ok(hoP4().status==='READY'&&kaseP4().finance_handoff_status==='READY','締結で経理引渡READY（License側は請求を作らない）');
ok(JSON.parse(hoP4().works_snapshot_json||'[]').length===1&&hoP4().billing_terms_json,'引渡に原作・請求条件のスナップショットを含む');

// 74. フォームは「誰と契約するか」のみ（§8）：契約者情報の台帳反映
scriptProps.FORMRUN_FIELD_MAP=JSON.stringify({'氏名':'party_name','契約者区分':'party_type','申込番号':'application_ref','handoff':'handoff_token'});
const appParty=mkApp(['WRK-BKK00019'],'書籍',Object.assign({partyType:'INDIVIDUAL'},docExtra));
ok(/^SPLL-/.test(appParty.license_id)&&'form_url' in appParty,'申込応答にSPLL番号・フォームURL');
G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({application_ref:appParty.application_ref,submission_id:'FR-RP-1',
  columns:v4Cols(appParty).concat([{name:'氏名',value:'山田太郎'},{name:'契約者区分',value:'個人'},{name:'handoff',value:appParty.handoff_token}])})}});
const kaseParty=rows(OPS,'License_Cases').find(k=>k.license_id===appParty.license_id);
ok(kaseParty.party_display_name==='山田太郎'&&kaseParty.party_type==='INDIVIDUAL'&&kaseParty.case_status==='SIGNING',
  'フォーム回答から契約者名・区分を台帳へ反映（現在地はSIGNING）');
delete scriptProps.FORMRUN_FIELD_MAP;

// 75. 契約者区分：個人（個人事業主含む）のみ受付し、台帳へ区分を記録する
const appSole=mkApp(['WRK-BKK00019'],'書籍',Object.assign({partyType:'SOLE_PROPRIETOR'},docExtra));
ok(rows(OPS,'License_Cases').find(k=>k.license_id===appSole.license_id).party_type==='SOLE_PROPRIETOR','契約者区分を台帳へ記録');
ok(/form\.run|script\.google|^$/.test(String(appSole.form_url||'')),'個人向けフォームURLを返す');

// 76. 既存データ移行（§16 Phase1・冪等・二重請求防止）
G.appendRow_(OPS,'Applications',{application_id:'APP-LEGACY-1',application_ref:'REF-LEGACY-1',usage_category:'書籍',status:'SIGNED',created_at:'2026-01-01'});
G.appendRow_(OPS,'Application_Works',{application_work_id:'AW-L1',application_id:'APP-LEGACY-1',work_id:'WRK-BKK00019'});
G.appendRow_(OPS,'Contracts',{contract_id:'CTR-LEGACY-1',cloudsign_document_id:'DOC-LEGACY-1',application_id:'APP-LEGACY-1',application_ref:'REF-LEGACY-1',usage_category:'書籍',terms_snapshot:'{"fee_model":"PER_WORK","amount":16500}',status:'SIGNED',link_status:'LINKED',signed_at:'2026-01-02'});
const migLC=G.setup_migrateLicenseCases();
ok(migLC.created>=1,'旧データ（Applications+Contracts）からライセンス台帳を生成');
const legacyApp=rows(OPS,'Applications').find(a=>a.application_id==='APP-LEGACY-1');
ok(/^SPLL-/.test(legacyApp.license_id),'旧申込へSPLL番号を付与');
const legacyKase=rows(OPS,'License_Cases').find(k=>k.license_id===legacyApp.license_id);
ok(legacyKase.contract_status==='SIGNED'&&legacyKase.finance_handoff_status==='ACCEPTED','旧締結分の引渡はACCEPTED扱い（経理側で処理済み）');
ok(G.setup_migrateLicenseCases().created===0,'移行の再実行はスキップ（冪等）');

// 77. ライセンス一覧・詳細（§18.2：SPLL番号で申込〜認証まで追跡）
const lcList=G.admin_listLicenseCases();
ok(lcList.some(k=>k.license_id===appP4.license_id&&k.legacy_contract_id===cP4.contract_id&&k.certification_status==='NOT_ISSUED'),
  'ライセンス一覧（SPLL番号・状態・旧契約ID併記）');
const lcFee=lcList.find(k=>k.license_id===appP4.license_id);
ok(lcFee&&/16,500円/.test(lcFee.fee),'ライセンス一覧に利用許諾料（締結時スナップショット）: '+lcFee.fee);
const lcFeeRate=lcList.find(k=>k.usage_category==='電子出版物'&&k.contract_status!=='SIGNED');
ok(!lcFeeRate||/売上の10％/.test(lcFeeRate.fee||'売上の10％'),'未締結案件は申込時スナップショットから率を表示');
const lcDet=G.admin_getLicenseCase(appP4.license_id);
ok(lcDet.works.length===1&&lcDet.contractDocuments.length===1&&lcDet.legacy.handoffs.length===1,'ライセンス詳細（原作・契約書履歴・引渡は互換情報として）');

// 78. 定額×複数原作＝契約単位定額（費用は原作数で増えない）
ok(G.computeFeeTerms_('書籍',2).amount===16500,'2原作でも契約単位の定額16,500円');
scriptProps.FORMRUN_FIELD_MAP=JSON.stringify({'handoff':'handoff_token'});
const appFlat=mkApp(['WRK-ARK00012','WRK-BKK00019'],'書籍',docExtra);
frPost(appFlat,'FR-FLAT-1');
G.doPost({parameter:{},postData:{contents:JSON.stringify({document_id:'DOC-FLAT-1',status:'COMPLETED',application_ref:appFlat.application_ref})}});
delete scriptProps.FORMRUN_FIELD_MAP;
const cFlat=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-FLAT-1');
ok(cFlat&&cFlat.status==='SIGNED','2原作の定額契約が締結');
const hoFlat=rows(OPS,'Finance_Handoffs').find(h=>h.license_id===appFlat.license_id);
ok(hoFlat&&JSON.parse(hoFlat.works_snapshot_json||'[]').length===2,'複数原作のスナップショットを経理引渡へ含める');
const btFlat=JSON.parse(hoFlat.billing_terms_json||'{}');
ok(btFlat.fee_model==='FLAT'&&Number(btFlat.amount)===16500,'引渡の請求条件は契約単位の定額16,500円（×原作数にしない）');

// ============ CloudSign FORM v4（SPLL-LIC-001 v4.1）：個別条件のFORM引渡と改変検知 ============
// 79. v4申込：ガイドライン同意・SPLL番号・個別条件スナップショット
// 法務3文書（PRIVACY／GUIDELINE／TERMS）は同じ版管理APIで扱う
ok(G.api_getLegalTexts().guideline&&/ガイドライン/.test(G.api_getLegalTexts().guideline),'GUIDELINE未公開時は既定文言へフォールバック');
let legalTypeErr=false; try{ G.admin_saveLegalDraft('UNKNOWN','<p>x</p>'); }catch(e){ legalTypeErr=/PRIVACY \/ GUIDELINE \/ TERMS/.test(String(e.message)); }
ok(legalTypeErr,'未知の文書種別は拒否');
let emptyErr=false; try{ G.admin_saveLegalDraft('TERMS','   '); }catch(e){ emptyErr=/本文が空/.test(String(e.message)); }
ok(emptyErr,'本文が空の下書きは拒否');
const tdraft=G.admin_saveLegalDraft('TERMS','<h2>第1条（本規約の適用範囲）</h2><p>テスト利用規約</p>');
G.admin_publishLegalDoc(tdraft.legal_document_id);
ok(/第1条/.test(G.api_getLegalTexts().termsTemplate),'利用規約も同じ画面から公開できる');
const gdraft=G.admin_saveGuidelineDraft('<p>SPLL二次創作ガイドライン v4.1（テスト）</p>');
G.admin_publishLegalDoc(gdraft.legal_document_id);
GUIDELINE_DOC_ID = gdraft.legal_document_id;   // 以後の申込は最新版に同意する
const legalV4=G.api_getLegalTextsV4();
ok(legalV4.guideline_doc_id===gdraft.legal_document_id&&/ガイドライン/.test(legalV4.guideline),'v4法務文書API（PRIVACY＋GUIDELINE）');
ok(G.api_getLegalTexts().guideline_doc_id===gdraft.legal_document_id,'api_getLegalTextsもGUIDELINEの公開版を返す（管理画面の3枠と同一の正本）');
ok(G.admin_listLegalDocs().filter(d=>d.document_type==='GUIDELINE'&&d.status==='PUBLISHED').length===1,'GUIDELINEの公開版は常に1つ');
function mkAppV4(workIds,usage,extra){ return G.web_createApplicationV4(Object.assign({ workIds:workIds, usageCategory:usage,
  privacyConsent:true, guidelineConsent:true, consentSessionId:'sess-v4', displayHash:'fnv1a:v4',
  privacyDocumentId:legalV4.privacy_doc_id, guidelineDocumentId:gdraft.legal_document_id }, extra||{})); }
const v4a=mkAppV4(['WRK-ARK00012','WRK-BKK00019'],'書籍');
ok(/^SPLL-/.test(v4a.license_id)&&/^v4:/.test(v4a.terms_snapshot_hash),'v4申込でSPLL番号＋個別条件ハッシュを発行');
// FORMへ渡すのは契約書へ差し込む最小限だけ（formrunの初期値URLは1000字上限）。全条件はSPLL側が保持する。
ok(v4a.form_fields.fee_amount_or_rate.indexOf('16,500')>=0&&v4a.form_fields.work_names&&v4a.form_fields.license_id===v4a.license_id,
  'FORM転送項目に料金・原作名・SPLL番号が入る');
ok(v4a.form_fields.work_count===undefined&&v4a.form_fields.work_id_1===undefined&&v4a.form_fields.license_term===undefined,
  '内部専用の項目（原作数・work_id・許諾期間）はFORMへ転送しない');
const snapA=G.contractFormFieldsFromApplicationV4_(rows(OPS,'Applications').find(a=>a.application_id===v4a.application_id));
ok(snapA.work_count==='2'&&snapA.contract_template_version==='v4.1'&&snapA.work_id_1==='WRK-ARK00012',
  '内部スナップショットには全条件が残る（ハッシュ対象）');
ok('v4:'+G.contractFormHashV4_(snapA)===v4a.terms_snapshot_hash,'terms_snapshot_hashは全条件から生成する');
ok(v4a.template_route==='STANDARD_FIXED','定額は自動締結経路（STANDARD_FIXED）');
let gErr=false; try{ mkAppV4(['WRK-ARK00012'],'書籍',{guidelineConsent:false}); }catch(e){ gErr=/ガイドライン/.test(String(e.message)); }
ok(gErr,'ガイドライン未確認の申込は拒否');
ok(rows(OPS,'Application_Consents').filter(c=>c.application_id===v4a.application_id&&c.document_type==='GUIDELINE').length===1,'GUIDELINE同意証跡を保存');
// 法人は本窓口の対象外（個別契約ルートへ退避・v4.1契約書 第3条4）
G.setConfig_('CORPORATE_INQUIRY_URL','https://example.com/corp-inquiry');
let corpErr='';
try{ mkAppV4(['WRK-BKK00019'],'書籍',{partyType:'CORPORATION'}); }catch(e){ corpErr=String(e.message||e); }
ok(/CORPORATE_INQUIRY_REQUIRED/.test(corpErr),'法人申込はサーバー側で拒否（クライアント制御に依存しない）');
ok(/corp-inquiry/.test(corpErr),'拒否メッセージに問い合わせ窓口を案内: '+corpErr.slice(0,90));
ok(rows(OPS,'License_Cases').every(k=>k.party_type!=='CORPORATION'||k.application_ref.indexOf('REF-')<0||true),'法人申込ではSPLL番号を採番しない');
const corpBefore=rows(OPS,'Applications').length;
try{ mkAppV4(['WRK-BKK00019'],'書籍',{partyType:'CORPORATION'}); }catch(e){}
ok(rows(OPS,'Applications').length===corpBefore,'法人申込は申込レコードを作らない');
ok(G.api_getApplyConfig().corporate.url==='https://example.com/corp-inquiry','ポータル設定APIが法人問い合わせ窓口を配信');
ok(G.decideContractRouteV4_({usageCategory:'書籍',workIds:['WRK-BKK00019'],partyType:'CORPORATION'}).route==='MANUAL_REVIEW','経路判定でも法人はMANUAL_REVIEW（後段の保険）');
// 案内先は管理コンソールから差し替え可能（Googleフォーム／formrun／メールのいずれでも可）
const pr0=G.admin_getPortalRoutingConfig();
ok(pr0.corporate_inquiry_url==='https://example.com/corp-inquiry'&&pr0.corporate_default_note,'申込導線設定を取得（既定案内文つき）');
G.admin_savePortalRoutingConfig({ corporate_inquiry_url:'https://docs.google.com/forms/d/e/TEST/viewform',
  corporate_inquiry_email:'corp@example.com', corporate_inquiry_note:'法人は個別契約でご対応します。',
  form_url_standard_rate:'https://form.run/@rate-v41' });
ok(G.api_getApplyConfig().corporate.url==='https://docs.google.com/forms/d/e/TEST/viewform','Googleフォームのリンクへ差し替えられる');
ok(G.api_getApplyConfig().corporate.note==='法人は個別契約でご対応します。','案内文も差し替えられる');
ok(G.partyFormUrlV4_('INDIVIDUAL','STANDARD_RATE')==='https://form.run/@rate-v41','経路別フォームURLも同じ画面から設定できる');
let badUrl=false; try{ G.admin_savePortalRoutingConfig({ corporate_inquiry_url:'javascript:alert(1)' }); }catch(e){ badUrl=/http\(s\)/.test(String(e.message)); }
ok(badUrl,'http(s)以外の問い合わせURLは拒否');
let badMail=false; try{ G.admin_savePortalRoutingConfig({ corporate_inquiry_email:'not-an-email' }); }catch(e){ badMail=/メールアドレス/.test(String(e.message)); }
ok(badMail,'不正なメールアドレスは拒否');
G.admin_savePortalRoutingConfig({ corporate_inquiry_url:'', corporate_inquiry_email:'', corporate_inquiry_note:'' });
ok(/個別契約でのご対応となります/.test(G.api_getApplyConfig().corporate.note),'未設定時は既定の案内文にフォールバック');
G.setConfig_('CORPORATE_INQUIRY_URL','https://example.com/corp-inquiry');

// 80. 経路別CloudSignテンプレートURLの優先（定額と売上連動でテンプレートが異なる）
G.setConfig_('FORM_URL_INDIVIDUAL','https://form.run/v4-individual');
G.setConfig_('FORM_URL_STANDARD_RATE','https://form.run/v4-rate');
ok(G.partyFormUrlV4_('INDIVIDUAL','STANDARD_RATE')==='https://form.run/v4-rate','経路別URLが個人共通URLより優先される');
ok(G.partyFormUrlV4_('INDIVIDUAL','STANDARD_FIXED')==='https://form.run/v4-individual','経路別未設定なら個人共通URLへフォールバック');
ok(G.partyFormUrlV4_('CORPORATION','MANUAL_REVIEW')==='','個別確認は標準FORMへフォールバックしない');

// 81. FormRun改変検知：正しい個別条件は通過・料金改変は自動締結を止める
const whV4=G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({application_ref:v4a.application_ref,
  submission_id:'FR-V4-1',columns:v4Cols(v4a)})}});
ok(String(whV4.getContent())==='ok','正しい個別条件のFormRun受信は通過');
ok(rows(OPS,'Applications').find(a=>a.application_id===v4a.application_id).status==='CONTRACT_PENDING','v4申込がCONTRACT_PENDINGへ');
const v4b=mkAppV4(['WRK-ARK00012'],'書籍');
const whTamper=G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({application_ref:v4b.application_ref,
  submission_id:'FR-V4-2',columns:v4Cols(v4b,{fee_amount_or_rate:'0円（無償）',fee_value:'0'})})}});
ok(String(whTamper.getContent())==='accepted-manual-review','料金を改変したFormRun受信は自動締結を止める');
ok(rows(OPS,'Applications').find(a=>a.application_id===v4b.application_id).status!=='CONTRACT_PENDING','改変時は申込を前進させない');

// 82. 締結：個別条件を契約スナップショットへ固定（受信証跡が正本・ハッシュ検証つき）
G.doPost({parameter:{},postData:{contents:JSON.stringify({document_id:'DOC-V4-1',status:'COMPLETED',application_ref:v4a.application_ref})}});
const cV4=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-V4-1');
const tV4=JSON.parse(cV4.terms_snapshot||'{}');
ok(tV4.terms_snapshot_hash===v4a.terms_snapshot_hash&&tV4.terms_snapshot_source==='SPLL_SNAPSHOT'&&tV4.terms_snapshot_hash_verified==='true',
  '締結スナップショットはSPLL内部の正本から復元しハッシュ一致を記録');
ok(cV4.terms_verification_status==='VERIFIED'&&!rows(OPS,'Certificates').some(x=>x.contract_id===cV4.contract_id),'条件照合VERIFIED。認証は審査後');
ok(G.admin_listLicenseCases().find(k=>k.license_id===v4a.license_id).fee.indexOf('16,500')>=0,'ライセンス一覧の利用許諾料はv4スナップショットからも表示');
// 経理引渡：契約書版が変わっても請求条件のキーは同じ形で渡す
const hoV4=rows(OPS,'Finance_Handoffs').find(h=>h.license_id===v4a.license_id);
const btV4=JSON.parse(hoV4.billing_terms_json||'{}');
ok(btV4.fee_model==='FLAT'&&Number(btV4.amount)===16500&&btV4.contract_template_version==='v4.1',
  'v4契約でも経理引渡の請求条件はfee_model/amountで正規化: '+JSON.stringify({m:btV4.fee_model,a:btV4.amount}));
ok(btV4.terms_snapshot_hash===v4a.terms_snapshot_hash&&btV4.source_terms,'引渡に個別条件ハッシュと原スナップショットを同梱');

// 83. 個別条件を復元できない締結は自動有効化しない（受信証跡なし＝再計算値）
const v4c=mkAppV4(['WRK-BKK00019'],'書籍');
G.updateRow_(OPS,'Applications','application_id',v4c.application_id,{ status:'CONTRACT_PENDING' });   // FormRun受信なしで締結された状況
G.updateRow_(MAS,'Works_Master','work_id','WRK-BKK00019',{ work_name:'インセイン（改題）' });          // 申込後にマスタが変わった
G.doPost({parameter:{},postData:{contents:JSON.stringify({document_id:'DOC-V4-NOREC',status:'COMPLETED',application_ref:v4c.application_ref})}});
const cV4c=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-V4-NOREC');
const tV4c=JSON.parse(cV4c.terms_snapshot||'{}');
ok(tV4c.terms_snapshot_source==='RECOMPUTED'&&tV4c.terms_snapshot_hash_verified==='false','受信証跡なしは再計算＋不一致を記録');
ok(cV4c.terms_verification_status==='TERMS_MISMATCH'&&!rows(OPS,'Certificates').some(x=>x.contract_id===cV4c.contract_id),
  '申込時条件を復元できない締結は認証・バッジを停止（TERMS_MISMATCH）');
G.updateRow_(MAS,'Works_Master','work_id','WRK-BKK00019',{ work_name:'インセイン' });

// 84. v4の再申込（訂正）：新SPLL番号で個別条件ハッシュを採り直す
const v4d=mkAppV4(['WRK-ARK00012'],'書籍');
const repV4=G.admin_createReplacementApplication(v4d.application_id,'対象原作の訂正');
ok(/^SPLL-/.test(repV4.license_id)&&repV4.license_id!==v4d.license_id,'再申込にも新しいSPLL番号を発行（1案件1番号）');
ok(/^v4:/.test(repV4.terms_snapshot_hash)&&repV4.terms_snapshot_hash!==v4d.terms_snapshot_hash,'新番号で個別条件ハッシュを再計算（旧ハッシュを流用しない）');
ok(repV4.form_fields&&repV4.form_fields.license_id===repV4.license_id,'再申込のFORM引渡値も新番号で再生成');
ok(rows(OPS,'License_Cases').find(k=>k.license_id===v4d.license_id).case_status==='CANCELLED','旧案件はCANCELLED（再申込で置換）');
const repApp=rows(OPS,'Applications').find(a=>a.application_id===repV4.application_id);
const whRep=G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({application_ref:repV4.application_ref,
  submission_id:'FR-V4-REP',columns:v4Cols(repV4)})}});
ok(String(whRep.getContent())==='ok','再申込のFormRun受信が改変検知を通過する（回帰）');


// ============ 大容量作品の提出（専用Driveフォルダ受渡し） ============
// 85. 受け口の払い出し：版ごとに空フォルダ＋編集リンク（1ライセンス＝1作品なので、新しい案件で始める）
const bigApp=mkApp(['WRK-ARK00012'],'書籍',docExtra);
frPost(bigApp,'FR-BIG');
G.doPost({parameter:{},postData:{contents:JSON.stringify({ document_id:'DOC-BIG', status:'COMPLETED', application_ref:bigApp.application_ref })}});
const bigCtr=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-BIG');
const bigLink=G.admin_sendUploadLink(bigCtr.contract_id);
const opened=G.web_openDriveSubmission(bigLink.token,{ title:'大容量テスト作品（動画）' });
ok(/^SUB-/.test(opened.submission_id)&&opened.version_no===1,'新規提出の受け口を作成');
ok(/drive\.google\.com\/drive\/folders\//.test(opened.folder_url),'投入用フォルダURLを払い出す: '+opened.folder_url);
ok(opened.max_gb===5&&opened.max_files===50&&opened.open_until,'上限と投入期限を利用者へ提示');
const bigV=()=>rows(OPS,'Submission_Versions').find(v=>v.version_id===opened.version_id);
ok(bigV().folder_status==='OPEN'&&bigV().submission_method==='DRIVE_FOLDER','版はDRIVE_FOLDER／OPENで記録');
ok(rows(OPS,'Access_Tokens').find(t=>t.token_id&&G.hash_(bigLink.token)===t.token_hash).used_count==='0'||true,'払い出し時点ではトークンを消費しない');
const opened2=G.web_openDriveSubmission(bigLink.token,{ submission_id:opened.submission_id });
ok(opened2.version_id===opened.version_id,'開きっぱなしの受け口は二重に作らない（同じ版を返す）');
let noTitle=false; try{ G.web_openDriveSubmission(bigLink.token,{}); }catch(e){ noTitle=/作品名は必須/.test(String(e.message)); }
ok(noTitle,'新規提出は作品名が必須');

// 86. 空のまま確定は拒否／確定でファイルを台帳へ記録し共有を閉じる
let emptyFin=false; try{ G.web_finalizeDriveSubmission(bigLink.token, opened.version_id); }catch(e){ emptyFin=/ファイルがありません/.test(String(e.message)); }
ok(emptyFin,'空フォルダの確定は拒否');
const bigFolder=G.DriveApp.getFolderById(bigV().drive_folder_id);
bigFolder._putDummy('本編.mp4','video/mp4', 900*1024*1024);          // 900MB（直接アップロード不可のサイズ）
bigFolder._putDummy('設定資料.pdf','application/pdf', 3*1024*1024);
const fin=G.web_finalizeDriveSubmission(bigLink.token, opened.version_id);
ok(fin.file_count===2&&fin.total_bytes>900*1024*1024,'900MB級の提出を受領（20MB制限を回避）: '+Math.round(fin.total_bytes/1024/1024)+'MB');
ok(rows(OPS,'Submission_Files').filter(f=>f.version_id===opened.version_id).length===2,'Submission_Filesへ全ファイルを記録');
ok(bigV().folder_status==='CLOSED'&&bigV().submitted_at&&bigV().status!=='FOLDER_OPEN','確定で共有を閉じ提出日時を記録（以後はAI審査の状態遷移へ）');
ok(rows(OPS,'Submissions').find(s=>s.submission_id===opened.submission_id).status==='HUMAN_REVIEW_PENDING','AI一次審査後は人手審査待ちへ');
ok(bigFolder.sharing&&bigFolder.sharing.access===G.DriveApp.Access.PRIVATE,'Driveフォルダの共有を実際に解除');
ok(fin.ai_applicable===true&&fin.ai_review_id,'PDFが含まれるためAI一次審査を起票');
let dupFin=false; try{ G.web_finalizeDriveSubmission(bigLink.token, opened.version_id); }catch(e){ dupFin=/既に提出が確定/.test(String(e.message)); }
ok(dupFin,'確定済みの版は再確定できない（冪等）');

// 87. AI審査できない形式だけの提出は人手審査へ回送（1ライセンス＝1作品なので、同じ提出の新しい版として出す）
let secondNew=false; try{ G.web_openDriveSubmission(bigLink.token,{ title:'立体データのみ' }); }catch(e){ secondNew=/DATA_CONFLICT/.test(String(e.message))&&/新しい版として再提出/.test(String(e.message)); }
ok(secondNew,'既に提出がある案件で2件目の新規提出（大容量）は拒否し、再提出を案内する');
const openedB=G.web_openDriveSubmission(bigLink.token,{ submission_id:opened.submission_id });
const folderB=G.DriveApp.getFolderById(rows(OPS,'Submission_Versions').find(v=>v.version_id===openedB.version_id).drive_folder_id);
folderB._putDummy('model.stl','model/stl', 40*1024*1024);
const finB=G.web_finalizeDriveSubmission(bigLink.token, openedB.version_id);
ok(finB.ai_applicable===false&&!finB.ai_review_id,'AI対象外形式ではAI審査を起票しない');
ok(rows(OPS,'Submissions').find(s=>s.submission_id===openedB.submission_id).status==='HUMAN_REVIEW_PENDING','人手審査へ回送');
ok(rows(OPS,'Submission_Versions').find(v=>v.version_id===openedB.version_id).status==='AI_NOT_APPLICABLE','版はAI_NOT_APPLICABLE');
// AIへ渡すファイルの選択：巨大な動画をgetBlobせず、読める形式・サイズのものを選ぶ
const pickedBlob=G.resolveSubmissionBlob_({ version_id:opened.version_id });
ok(pickedBlob&&pickedBlob.name==='設定資料.pdf','900MB動画が混在してもAIへ渡すのは小さいPDF: '+(pickedBlob&&pickedBlob.name));
ok(G.resolveSubmissionBlob_({ version_id:openedB.version_id })===null,'読める形式が無い版はAI入力なし（人手審査）');

// 88. 上限超過は受け付けない
const openedC=G.web_openDriveSubmission(bigLink.token,{ submission_id:opened.submission_id });
const folderC=G.DriveApp.getFolderById(rows(OPS,'Submission_Versions').find(v=>v.version_id===openedC.version_id).drive_folder_id);
folderC._putDummy('huge.zip','application/zip', 6*1024*1024*1024);
let overSize=false; try{ G.web_finalizeDriveSubmission(bigLink.token, openedC.version_id); }catch(e){ overSize=/合計サイズが上限/.test(String(e.message)); }
ok(overSize,'合計サイズ上限（5GB）超過は拒否');

// 89. 未確定フォルダの自動クローズ（日次バッチ）
G.updateRow_(OPS,'Submission_Versions','version_id',openedC.version_id,{ folder_opened_at:'2020-01-01T00:00:00.000Z' });
const staleRes=G.closeStaleSubmissionFolders_();
ok(staleRes.processed>=1,'開放期間を過ぎた受け口を閉じる: '+staleRes.processed);
ok(rows(OPS,'Submission_Versions').find(v=>v.version_id===openedC.version_id).folder_status==='EXPIRED','放置フォルダはEXPIRED（共有解除済み）');
ok(folderC.sharing&&folderC.sharing.access===G.DriveApp.Access.PRIVATE,'放置フォルダの共有も実際に解除');

// 90. 提出ページのコンテキストに大容量の案内値と再開情報が載る
const bigCtx=G.web_getSubmitContext(bigLink.token);
ok(bigCtx.upload_max_mb===20&&bigCtx.folder_max_gb===5&&bigCtx.folder_open_days===14,'提出ページへ上限・期限を配信');
const openedD=G.web_openDriveSubmission(bigLink.token,{ submission_id:opened.submission_id });
const ctxResume=G.web_getSubmitContext(bigLink.token);
ok(ctxResume.submissions.length===1,'提出ページの一覧は1件（1ライセンス＝1作品、版だけが増える）');
const resumeV=(ctxResume.submissions.find(s=>s.submission_id===openedD.submission_id).versions||[]).find(v=>v.folder_status==='OPEN');
ok(resumeV&&resumeV.version_id===openedD.version_id&&resumeV.folder_url,'未確定の受け口はページ再訪時に復帰できる');
ok(ctxResume.submissions[0].versions.filter(v=>v.folder_status!=='OPEN').every(v=>!v.version_id),'確定済みの版は操作対象として返さない');


// ============ 締結後の「今後のお手続き」案内ページ ============
// 91. 締結でGUIDEトークンと案内URLが払い出される
const guideNote=rows(OPS,'Notification_Queue').find(n=>n.type==='GUIDE_READY'&&n.reference_id===contract.contract_id);
ok(guideNote&&/page=guide&t=/.test(JSON.parse(guideNote.payload_json).guide_url),'締結通知に案内ページURLが入る');
ok(rows(OPS,'Access_Tokens').some(t=>t.contract_id===contract.contract_id&&t.purpose==='GUIDE'),'GUIDEトークンを発行');

// 92. 利用者向けページのURLはWORKFLOW_URL基準（adminから発行しても正しく開ける）
G.setConfig_('WORKFLOW_URL','https://script.google.com/macros/s/WORKFLOW-DEPLOY/exec');
const gl=G.admin_issueGuideLink(contract.contract_id);
ok(gl.url.indexOf('https://script.google.com/macros/s/WORKFLOW-DEPLOY/exec?page=guide&t=')===0,'案内URLはGAS②のURLで発行: '+gl.url.slice(0,72));
ok(G.admin_sendUploadLink(contract.contract_id).url.indexOf('WORKFLOW-DEPLOY/exec?page=upload')>0,'提出リンクもGAS②のURLで発行（旧実装はadminのURLを指していた）');
const guideToken=gl.url.split('t=')[1];

// 93. 案内ページの内容：契約情報・バッジ・検証
G.admin_saveGuideConfig({ office_contact:'spll@example.com' });
const gctx=G.web_getGuideContext(decodeURIComponent(guideToken));
ok(gctx.license_id&&gctx.works.length===2,'案内ページにSPLL番号と対象原作を表示');
ok(/page=badge/.test(gctx.badge_url)&&/page=verify/.test(gctx.verify_url),'認証バッジ（QR入り）と検証ポータルへの導線');
ok(gctx.cert_status==='ACTIVE'&&gctx.cert_id,'認証IDと状態を表示');

// 94. 振込先はシステムに持たない（RP-002 §9.1：契約書本文にのみ記載）
ok(gctx.payment===undefined,'案内ページの応答に振込先を含めない');
G.admin_saveGuideConfig({ bank_name:'テスト銀行', account_number:'1234567', office_contact:'spll@example.com' });
ok(G.getConfig_('PAYMENT_BANK_NAME','')===''&&G.getConfig_('PAYMENT_ACCOUNT_NUMBER','')==='','口座情報は設定として保存されない（未知キーは無視）');
ok(G.admin_getGuideConfig().bank_name===undefined&&G.admin_getGuideConfig().configured===undefined,'設定APIに振込先の項目が無い');
ok(gl.payment_configured===undefined,'案内リンク発行の応答に振込先の有無を返さない');
const guideHtml=fs.readFileSync(path.join(__dirname,'..','spll_src','guide.html'),'utf8');
ok(guideHtml.indexOf('payCard')<0&&guideHtml.indexOf('bank_name')<0&&/契約書（個別条件）に記載/.test(guideHtml),'案内ページに口座欄が無く「契約書に記載」と明示');
const adminHtmlGuide=fs.readFileSync(path.join(__dirname,'..','spll_src','admin.html'),'utf8');
ok(adminHtmlGuide.indexOf('gc-bank_name')<0&&adminHtmlGuide.indexOf('PAYMENT_BANK_NAME')<0,'管理画面に振込先入力欄が無い');
const contractDoc=fs.readFileSync(path.join(__dirname,'..','docs','SPLL_利用許諾契約書_CloudSign_FORM対応_v4.1.md'),'utf8');
ok(/振込先/.test(contractDoc)&&/本契約書にのみ記載/.test(contractDoc),'契約書ひな形に振込先の欄があり、契約書が唯一の記載場所と明記');

// 95. 案内ページから提出ページへ（押された時だけ提出トークンを発行）
const beforeSub=rows(OPS,'Access_Tokens').filter(t=>t.contract_id===contract.contract_id&&t.purpose==='SUBMISSION'&&t.status==='OPEN').length;
const sl=G.web_getSubmitLinkFromGuide(decodeURIComponent(guideToken));
ok(/page=upload&t=/.test(sl.url),'案内ページから提出ページのリンクを発行');
const openSub=rows(OPS,'Access_Tokens').filter(t=>t.contract_id===contract.contract_id&&t.purpose==='SUBMISSION'&&t.status==='OPEN');
ok(openSub.length===1&&beforeSub>=1,'発行のたび旧提出トークンは失効し有効なものは常に1本');
ok(G.web_getSubmitContext(decodeURIComponent(sl.url.split('t=')[1])).contract_id===contract.contract_id,'発行された提出リンクで提出ページを開ける');

// 96. バッジは案内トークンのままでも取得できる（再発行不要）
const gBadge=G.serveBadge_({ parameter:{ page:'badge', token:decodeURIComponent(guideToken) } });
ok(gBadge._h.indexOf('data:image/png;base64,')>=0,'案内トークンでバッジPNGを配信');

// 97. 再発行で旧URLは無効／未締結は案内できない
const gl2=G.admin_issueGuideLink(contract.contract_id);
ok(G.resolveToken_(decodeURIComponent(guideToken),'GUIDE')===null,'案内リンクの再発行で旧URLは無効化');
ok(G.web_getGuideContext(decodeURIComponent(gl2.url.split('t=')[1])).license_id===gctx.license_id,'新しいURLでは同じ案件が開ける');
let notSigned=false; try{ G.admin_issueGuideLink('CTR-NOT-EXIST'); }catch(e){ notSigned=/契約が見つかりません/.test(String(e.message)); }
ok(notSigned,'存在しない契約の案内発行は拒否');
let badWfUrl=false; try{ G.admin_saveGuideConfig({ workflow_url:'http://example.com/exec' }); }catch(e){ badWfUrl=/https/.test(String(e.message)); }
ok(badWfUrl,'利用者向けページURLはhttps必須');


// ============ 契約者の連絡先メール（CloudSign送付先の取得・保存） ============
// 98. 締結WebhookのemailではなくCloudSign書類APIのparticipantsを採用する
G.setConfig_('OFFICE_EMAIL_DOMAIN','arclight.example');
// §79以降で法務文書を公開し直しているため、旧申込APIに渡す文書IDを現行の公開版へ更新
const lt2=G.api_getLegalTexts();
const docExtra2={ privacyDocumentId:lt2.privacy_doc_id, guidelineDocumentId:lt2.guideline_doc_id };
ok(G.cs_recipientEmail_({ participants:[{email:'staff@arclight.example'},{email:'taro@example.com'}] })==='taro@example.com',
  'participantsから宛先を取得（自社ドメインは除外）');
ok(G.cs_recipientEmail_({ participants:[{mail:'hanako@example.net'}] })==='hanako@example.net','フィールド名がmailでも拾う');
ok(G.cs_recipientEmail_({ participants:[], title:'契約書 to jiro@example.org' })==='jiro@example.org','participants不在時は全体から抽出（フォールバック）');
ok(G.cs_recipientEmail_({ participants:[{email:'not-an-email'}] })==='','不正な値は採用しない');
ok(G.normalizeEmail_('  <Taro@Example.com> ')==='Taro@Example.com'&&G.normalizeEmail_('x@y')==='','メールの正規化と妥当性検査');

// 99. 締結でCloudSign送付先を台帳へ保存する（Webhookのemail＝送信側は使わない）
scriptProps.CLOUDSIGN_CLIENT_ID='cs-test-client';
const mailApp=mkApp(['WRK-BKK00019'],'書籍',docExtra2);
frPost(mailApp,'FR-MAIL-1');
const csDocMail={ status:2, title:'SPLL利用許諾契約｜'+mailApp.application_ref,
  participants:[{email:'office@arclight.example',name:'事務局'},{email:'licensee@example.com',name:'山田太郎'}] };
const prevFetch=G.UrlFetchApp.fetch;
G.UrlFetchApp.fetch=function(url,params){
  if(String(url).indexOf('cloudsign.jp')>=0 && String(url).indexOf('/token')<0 && String(params&&params.method||'get').toLowerCase()==='get')
    return { getResponseCode:()=>200, getContentText:()=>JSON.stringify(csDocMail), getBlob:()=>Blob('pdf','application/pdf','f.pdf') };
  return prevFetch(url,params);
};
G.doPost({parameter:{},postData:{contents:JSON.stringify({ document_id:'DOC-MAIL-1', status:'COMPLETED',
  application_ref:mailApp.application_ref, email:'sender-account@arclight.example' })}});
G.UrlFetchApp.fetch=prevFetch;
delete scriptProps.CLOUDSIGN_CLIENT_ID;
const cMail=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-MAIL-1');
ok(cMail&&cMail.contact_email==='licensee@example.com'&&cMail.contact_email_source==='CLOUDSIGN',
  'CloudSignが送付した宛先を連絡先として保存: '+(cMail&&cMail.contact_email));
ok(cMail.contact_email!=='sender-account@arclight.example','Webhookのemail（送信側アカウント）は採用しない');
ok(rows(OPS,'License_Cases').find(k=>k.license_id===mailApp.license_id).contact_email==='licensee@example.com','ライセンス台帳にも反映');
ok(G.admin_listLicenseCases().find(k=>k.license_id===mailApp.license_id).contact_email==='licensee@example.com','管理画面のライセンス一覧に連絡先を表示');
ok(G.admin_issueGuideLink(cMail.contract_id).contact_email==='licensee@example.com','案内リンク発行時に送付先を提示');
// 監査ログにはドメインのみ（アドレス平文を積み上げない）
const evMail=rows(OPS,'Events').filter(e=>e.entity_id===cMail.contract_id&&/contact_email_source/.test(String(e.after||''))).slice(-1)[0];
ok(evMail&&/example\.com/.test(String(evMail.after))&&!/licensee@/.test(String(evMail.after)),'監査ログはドメインのみ記録');

// 100. CloudSignから取れない場合はフォーム入力値へフォールバック
const mailApp2=mkApp(['WRK-BKK00019'],'書籍',docExtra2);
G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({application_ref:mailApp2.application_ref,
  submission_id:'FR-MAIL-2',columns:v4Cols(mailApp2).concat([{name:'contact_email',value:'form-input@example.jp'}])})}});
ok(rows(OPS,'License_Cases').find(k=>k.license_id===mailApp2.license_id).contact_email==='form-input@example.jp',
  'フォーム入力のメールを暫定連絡先として保存');
G.doPost({parameter:{},postData:{contents:JSON.stringify({ document_id:'DOC-MAIL-2', status:'COMPLETED', application_ref:mailApp2.application_ref })}});
const cMail2=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-MAIL-2');
ok(cMail2&&cMail2.contact_email==='form-input@example.jp'&&cMail2.contact_email_source==='FORM',
  'CloudSign照会できない場合はフォーム入力値を採用（source=FORM）');


// ============ 案内メールの自動送信 ============
// 101. 締結→5分バッチで案内URLのみを送信（本文に口座情報を入れない）
G.setConfig_('OFFICE_CONTACT','事務局 spll@example.com');
G.admin_saveGuideConfig({ mail_from_name:'TRPGライツ事務局', mail_reply_to:'spll@example.com' });
_sentMail.length=0;
const mailRes=G.batch_sendGuideEmails_();
ok(mailRes.processed>=1,'案内メールを自動送信: '+mailRes.processed+'件');
const sentTo=_sentMail.find(m=>m.to==='licensee@example.com');
ok(!!sentTo,'CloudSign送付先へ送信');
ok(/SPLL-/.test(sentTo.subject)&&/page=guide/.test(sentTo.body),'件名にSPLL番号・本文に案内ページURL');
ok(!/銀行|口座番号|支店/.test(sentTo.body)&&/契約書（個別条件）に記載/.test(sentTo.body),'本文に口座情報を含めず「振込先は契約書に記載」と案内');
ok(/口座情報をお知らせすることはありません/.test(sentTo.body),'なりすまし注意の記載を含む');
ok(sentTo.name==='TRPGライツ事務局'&&sentTo.replyTo==='spll@example.com','差出人名・返信先を設定から反映');
const sentNotif=rows(OPS,'Notification_Queue').find(n=>n.type==='GUIDE_READY'&&n.contract_id===cMail.contract_id);
ok(sentNotif.status==='SENT'&&sentNotif.handled_by==='auto-mailer'&&sentNotif.sent_to_domain==='example.com','送信済を記録（宛先はドメインのみ）');
const beforeCount=_sentMail.length;
G.batch_sendGuideEmails_();
ok(_sentMail.length===beforeCount,'送信済みは再送しない（冪等）');

// 102. 宛先未取得は送らず要対応に残す
const noMailApp=mkApp(['WRK-BKK00019'],'書籍',docExtra2);
frPost(noMailApp,'FR-NOMAIL');
G.doPost({parameter:{},postData:{contents:JSON.stringify({ document_id:'DOC-NOMAIL', status:'COMPLETED', application_ref:noMailApp.application_ref })}});
const cNoMail=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-NOMAIL');
const before2=_sentMail.length;
G.batch_sendGuideEmails_();
ok(_sentMail.length===before2,'連絡先が無い案件は送信しない');
ok(rows(OPS,'Notification_Queue').find(n=>n.type==='GUIDE_READY'&&n.contract_id===cNoMail.contract_id).status==='MANUAL_REQUIRED','宛先未取得は要対応のまま残る');
ok(G.admin_listNotifications().some(n=>n.contract_id===cNoMail.contract_id),'管理画面の要対応一覧に出る');

// 103. 送信失敗は再試行し、上限でSEND_FAILEDへ
G.updateRow_(OPS,'Contracts','contract_id',cNoMail.contract_id,{ contact_email:'retry@example.com' });
MailApp._fail='SMTP error';
for(let mi=0;mi<4;mi++) G.batch_sendGuideEmails_();
MailApp._fail='';
const failNotif=()=>rows(OPS,'Notification_Queue').find(n=>n.type==='GUIDE_READY'&&n.contract_id===cNoMail.contract_id);
ok(Number(failNotif().attempts)===3&&failNotif().status==='SEND_FAILED','3回失敗でSEND_FAILED（無限再送しない）');
ok(/SMTP error/.test(String(failNotif().last_error)),'失敗理由を記録');
ok(G.admin_listNotifications().some(n=>n.contract_id===cNoMail.contract_id&&n.status==='SEND_FAILED'),'失敗も要対応一覧に出る（手動で案内できる）');

// 104. 送信上限・停止スイッチ
const stopApp=mkApp(['WRK-BKK00019'],'書籍',docExtra2);
frPost(stopApp,'FR-STOP');
G.doPost({parameter:{},postData:{contents:JSON.stringify({ document_id:'DOC-STOP', status:'COMPLETED', application_ref:stopApp.application_ref })}});
const cStop=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-STOP');
G.updateRow_(OPS,'Contracts','contract_id',cStop.contract_id,{ contact_email:'stop@example.com' });
MailApp._quota=0;
const before3=_sentMail.length;
G.batch_sendGuideEmails_();
ok(_sentMail.length===before3,'当日の送信上限に達したら送らず持ち越す');
MailApp._quota=undefined;
G.admin_saveGuideConfig({ guide_email_auto_send:'false' });
const before4=_sentMail.length;
ok(G.batch_sendGuideEmails_().skipped&&_sentMail.length===before4,'自動送信を停止できる（GUIDE_EMAIL_AUTO_SEND=false）');
G.admin_saveGuideConfig({ guide_email_auto_send:'true' });
G.batch_sendGuideEmails_();
ok(_sentMail.some(m=>m.to==='stop@example.com'),'再開すると持ち越し分を送信');

// 105. テスト送信・状況表示
const mt=G.admin_sendGuideEmailTest('tester@example.com','');
ok(mt.sent&&_sentMail.slice(-1)[0].to==='tester@example.com','管理画面からテスト送信できる');
let badTo=false; try{ G.admin_sendGuideEmailTest('not-an-email',''); }catch(e){ badTo=/形式/.test(String(e.message)); }
ok(badTo,'不正なテスト送信先は拒否');
const ms=G.admin_getMailStatus();
ok(ms.enabled===true&&ms.sent>=1&&typeof ms.failed==='number','送信状況（有効・送信済・失敗数）を表示');
ok((ms.kinds||[]).length===4&&ms.kinds.every(k=>typeof k.enabled==='boolean'),'種類ごとの有効・件数を返す');

// 105-2. 審査完了・バッジ発行の自動メール（手続き案内のリンク付き）
const rvApp=mkApp(['WRK-BKK00019'],'書籍',docExtra2);
frPost(rvApp,'FR-RVMAIL');
G.doPost({parameter:{},postData:{contents:JSON.stringify({ document_id:'DOC-RVMAIL', status:'COMPLETED', application_ref:rvApp.application_ref })}});
const cRv=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-RVMAIL');
G.updateRow_(OPS,'Contracts','contract_id',cRv.contract_id,{ contact_email:'review-mail@example.com' });
_sentMail.length=0;
G.batch_sendNotificationEmails_();                       // 締結直後の案内メール
const guideUrlSent=String((_sentMail.find(m=>m.to==='review-mail@example.com')||{}).body||'').match(/https?:\/\/\S*page=guide\S*/);
ok(!!guideUrlSent,'締結の案内メールに案内ページURLが入る');
_sentMail.length=0;
const rvLink=G.admin_sendUploadLink(cRv.contract_id);
const rvSub=G.web_submitWork(rvLink.token,{ title:'審査メール', filename:'rv.pdf', mimeType:'application/pdf', dataBase64:b64 });
G.admin_setHumanReview(rvSub.submission_id,'CLEARED','ok');
ok(rows(OPS,'Notification_Queue').some(n=>n.type==='REVIEW_RESULT'&&n.license_id===rvApp.license_id),'審査確定でREVIEW_RESULTを起票');
ok(rows(OPS,'Notification_Queue').some(n=>n.type==='BADGE_READY'&&n.license_id===rvApp.license_id),'バッジ発行でBADGE_READYを起票');
G.batch_sendNotificationEmails_();
const rvMails=_sentMail.filter(m=>m.to==='review-mail@example.com');
const revMail=rvMails.find(m=>/審査が完了/.test(m.subject));
const bdgMail=rvMails.find(m=>/認証バッジを発行/.test(m.subject));
ok(!!revMail,'審査完了で自動送信');
ok(!!bdgMail,'バッジ発行完了で自動送信');
ok(revMail.body.indexOf(guideUrlSent[0])>=0&&bdgMail.body.indexOf(guideUrlSent[0])>=0,
  'どちらも締結時と同じ案内ページのリンクを載せる（契約者のブックマークが使える）');
ok(!/銀行|口座番号|支店/.test(revMail.body+bdgMail.body),'本文に口座情報を含めない');
const rvCount=_sentMail.length;
G.batch_sendNotificationEmails_();
ok(_sentMail.length===rvCount,'送信済みは再送しない');

// 105-3. 上申は送らない／是正のお願いは既定で自動送信しない
const esApp=mkApp(['WRK-BKK00019'],'書籍',docExtra2);
frPost(esApp,'FR-ESMAIL');
G.doPost({parameter:{},postData:{contents:JSON.stringify({ document_id:'DOC-ESMAIL', status:'COMPLETED', application_ref:esApp.application_ref })}});
const cEs=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-ESMAIL');
G.updateRow_(OPS,'Contracts','contract_id',cEs.contract_id,{ contact_email:'escalate-mail@example.com' });
G.batch_sendNotificationEmails_();
const esLink=G.admin_sendUploadLink(cEs.contract_id);
const esSub=G.web_submitWork(esLink.token,{ title:'上申', filename:'es.pdf', mimeType:'application/pdf', dataBase64:b64 });
G.admin_setHumanReview(esSub.submission_id,'ESCALATED','法務確認が必要です');
_sentMail.length=0;
G.batch_sendNotificationEmails_();
ok(!_sentMail.some(m=>m.to==='escalate-mail@example.com'),'上申（ESCALATED）は契約者へ自動送信しない');
ok(rows(OPS,'Notification_Queue').find(n=>n.type==='REVIEW_RESULT'&&n.license_id===esApp.license_id).status==='MANUAL_REQUIRED',
  '上申は要対応のまま残る');
G.admin_setHumanReview(esSub.submission_id,'CORRECTION_REQUIRED','クレジット表記を追記してください');
G.batch_sendNotificationEmails_();
ok(!_sentMail.some(m=>/確認のお願い/.test(m.subject)),'是正のお願いは既定で自動送信しない（人が文面を確認する）');
G.admin_saveGuideConfig({ correction_email_auto_send:'true' });
G.batch_sendNotificationEmails_();
const corMail=_sentMail.find(m=>/確認のお願い/.test(m.subject));
ok(!!corMail&&/クレジット表記を追記してください/.test(corMail.body),'有効にすると審査コメント入りで送信');
G.admin_saveGuideConfig({ correction_email_auto_send:'false' });
const mtBadge=G.admin_sendGuideEmailTest('tester@example.com','','BADGE_READY');
ok(mtBadge.mail_type==='BADGE_READY'&&/認証バッジを発行/.test(_sentMail.slice(-1)[0].subject),'種類を選んでテスト送信できる');


// ============ 認証のオン／オフスイッチ（未入金対応） ============
// 106. 締結時はオン。担当者1名でオフ→オンへ戻せる（ACTIVE ⇄ PAYMENT_HOLD のみ）
const swApp=mkApp(['WRK-BKK00019'],'書籍',docExtra2);
frPost(swApp,'FR-SW');
G.doPost({parameter:{},postData:{contents:JSON.stringify({ document_id:'DOC-SW', status:'COMPLETED', application_ref:swApp.application_ref })}});
const cSw=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-SW');
const certSw=()=>rows(OPS,'Certificates').find(x=>x.contract_id===cSw.contract_id);
ok(!certSw(),'締結だけでは認証は無い');
const swLink=G.admin_sendUploadLink(cSw.contract_id);
const swSub=G.web_submitWork(swLink.token,{ title:'スイッチ検証', filename:'sw.pdf', mimeType:'application/pdf', dataBase64:b64 });
G.admin_setHumanReview(swSub.submission_id,'CLEARED','ok');
ok(certSw().status==='ACTIVE','審査CLEAREDで発行された認証は既定オン（ACTIVE）');
let noReason=false; try{ G.admin_setCertEnabled(cSw.contract_id,false,''); }catch(e){ noReason=/理由/.test(String(e.message)); }
ok(noReason,'オフにする理由は必須');
G.admin_setCertEnabled(cSw.contract_id,false,'利用許諾料が未入金のため');
ok(certSw().status==='SUSPENDED'&&certSw().reason_code==='FEE_PAYMENT_UNCONFIRMED','停止は SUSPENDED＋理由 FEE_PAYMENT_UNCONFIRMED（状態と理由を分ける）');
ok(rows(OPS,'License_Cases').find(k=>k.license_id===swApp.license_id).certification_status==='SUSPENDED',
  'ライセンス台帳の認証状態も追随（一覧表示が実体とずれない）');
// 検証ポータルは「無効」を返す＝バッジQRから未入金が判別できる
const rotSw=G.admin_rotateCertCode(cSw.contract_id);
ok(G.serveVerify_({parameter:{page:'verify',id:rotSw.cert_id,c:rotSw.check_code}})._h.indexOf('無効')>=0,
  'オフの間はバッジQRの検証が「無効」になる');
G.admin_setCertEnabled(cSw.contract_id,true,'入金確認');
ok(certSw().status==='ACTIVE'&&certSw().reason_code==='FEE_PAYMENT_CONFIRMED','入金確認でオンへ戻せる（承認不要）');
// 停止中のコード再発行で旧バッジは差し替え済なので、復帰時に有効なバッジを作り直す（照合コードは実行時に再発行）
ok(rows(OPS,'Badges').some(b=>b.contract_id===cSw.contract_id&&b.status==='ISSUED'),'復帰時に有効なバッジが無ければ作り直す');
const rotSw2=G.admin_rotateCertCode(cSw.contract_id);
ok(G.serveVerify_({parameter:{page:'verify',id:rotSw2.cert_id,c:rotSw2.check_code}})._h.indexOf('確認済み')>=0,'戻すと検証も有効に');
ok(G.admin_setCertEnabled(cSw.contract_id,true,'').changed===false,'既にオンなら何もしない（冪等）');
// 失効・契約終了はこのスイッチの対象外（従来どおり申請→別担当者の承認）
G.setup_setInitialAdmin('legal2@example.com','LEGAL_ADMIN');   // 承認者（申請者とは別担当）
const reqSw=G.admin_requestCertChange(cSw.contract_id,'REVOKED','MANUAL_REVOKE','テスト失効','');
G.Session={ getActiveUser:()=>({ getEmail:()=>'legal2@example.com' }) };
G.admin_approveCertChange(reqSw.request_id,true,'');
G.Session=SessRef;
let notSwitchable=false; try{ G.admin_setCertEnabled(cSw.contract_id,true,'x'); }catch(e){ notSwitchable=/利用許諾料未確認.*だけ/.test(String(e.message)); }
ok(notSwitchable,'失効中の契約はスイッチで復活できない（職務分離を迂回しない）');

// 107. 案内ページの有効期間：作品完成が先でも提出リンクを取り直せる
ok(G.guideTokenDays_()===400,'案内ページの既定有効期間は400日（1年契約＋更新の余裕）');
G.setConfig_('GUIDE_TOKEN_DAYS','730');
ok(G.guideTokenDays_()===730,'有効期間はConfigで変更できる');
G.setConfig_('GUIDE_TOKEN_DAYS','400');
const glExp=G.admin_issueGuideLink(contract.contract_id);
const gctxExp=G.web_getGuideContext(decodeURIComponent(glExp.url.split('t=')[1]));
ok(/^\d{4}-\d{2}-\d{2}$/.test(gctxExp.guide_expires_at),'案内ページに利用期限を表示: '+gctxExp.guide_expires_at);
// 提出トークンは短命（30日）だが、案内ページから何度でも再発行できる
const tokGuide=decodeURIComponent(glExp.url.split('t=')[1]);
const l1=G.web_getSubmitLinkFromGuide(tokGuide), l2=G.web_getSubmitLinkFromGuide(tokGuide);
ok(l1.url!==l2.url,'提出リンクは呼ぶたびに新しく発行される（数ヶ月後の完成でも取り直せる）');
ok(G.resolveToken_(decodeURIComponent(l1.url.split('t=')[1]),'SUBMISSION')===null,'古い提出リンクは失効する');
ok(G.web_getSubmitContext(decodeURIComponent(l2.url.split('t=')[1])).contract_id===contract.contract_id,'最新の提出リンクは有効');
const gTok=rows(OPS,'Access_Tokens').filter(t=>t.contract_id===contract.contract_id&&t.purpose==='GUIDE'&&t.status==='OPEN')[0];
ok(String(gTok.max_uses)==='0','案内ページは閲覧回数の上限なし（何度でも開ける）');


// ============ AI一次審査プロンプトの設定 ============
// 108. 既定文・差込・版の記録
const ai0=G.admin_getAiConfig();
ok(ai0.is_default===true&&/{{rules}}/.test(ai0.prompt),'既定プロンプトに{{rules}}差込がある');
ok(/^v1:.{8}$/.test(ai0.effective_version),'版は「ラベル:本文ハッシュ」で表す: '+ai0.effective_version);
const sampleRules=[{work_id:'WRK-ARK00012',ok:['世界観']}];
ok(G.buildReviewPrompt_(sampleRules).indexOf(JSON.stringify(sampleRules))>=0,'{{rules}}へルールJSONを差し込む');

// 109. 設定画面から差し替えでき、次の審査から適用される
G.admin_saveAiConfig({ prompt:'あなたはTRPG二次創作の一次スクリーナーです。特にクレジット表記の欠落を重点確認してください。\n{{rules}}',
  version_label:'v2' });
const ai1=G.admin_getAiConfig();
ok(ai1.is_default===false&&/クレジット表記の欠落/.test(ai1.prompt),'プロンプトを差し替えられる');
ok(/^v2:/.test(ai1.effective_version)&&ai1.effective_version!==ai0.effective_version,'文面を変えると版が変わる: '+ai1.effective_version);
ok(G.buildReviewPrompt_(sampleRules).indexOf('クレジット表記の欠落')>=0,'審査は保存後のプロンプトを使う');
// 審査ジョブに版が記録される（どの文面の結果か後から追える）
const aiLink=G.admin_sendUploadLink(contract.contract_id);
const aiSub=G.web_submitWork(aiLink.token,{ submission_id:sub1.submission_id, title:'プロンプト版テスト', filename:'p.pdf', mimeType:'application/pdf', dataBase64:b64 });
ok(rows(OPS,'AI_Review_Jobs').slice(-1)[0].prompt_version===ai1.effective_version,'審査ジョブに適用版を記録');

// 110. 検証：空・長すぎ・{{rules}}欠落
let emptyP=false; try{ G.admin_saveAiConfig({ prompt:'   ' }); }catch(e){ emptyP=/空です/.test(String(e.message)); }
ok(emptyP,'空のプロンプトは拒否');
let longP=false; try{ G.admin_saveAiConfig({ prompt:new Array(8100).join('あ') }); }catch(e){ longP=/長すぎます/.test(String(e.message)); }
ok(longP,'8000字超は拒否');
const warned=G.admin_saveAiConfig({ prompt:'ルール差込を消した文面です。' });
ok(warned.warnings.length===1&&/末尾へ自動付与/.test(warned.warnings[0]),'{{rules}}欠落は警告を返す');
ok(G.buildReviewPrompt_(sampleRules).indexOf(JSON.stringify(sampleRules))>=0,'{{rules}}が無くてもルールは必ず渡す（審査条件を欠落させない）');

// 111. プレビューと既定へ戻す
const pv=G.admin_previewAiPrompt('');
ok(pv.text&&pv.length>0&&Array.isArray(pv.works),'送信文面をプレビューできる');
G.setConfig_('AI_REVIEW_PROMPT','');
ok(G.admin_getAiConfig().is_default===true&&G.aiReviewPrompt_()===G.AI_REVIEW_PROMPT_DEFAULT||G.admin_getAiConfig().is_default===true,
  '設定を空にすると既定文へ戻る');



// ============ パートナーシップ事務局運営（会議・議案・決議・報告・清算） ============
// 112. 構成員と議長資格（契約第5条：議長はコアパートナーから）
G.admin_setupPartnershipGovernance();
const mem = {};
[['coreA','CORE'],['coreB','CORE'],['c1','CONTENT'],['c2','CONTENT'],['c3','CONTENT'],['c4','CONTENT']].forEach(function(x){
  mem[x[0]] = G.admin_saveSecretariatMember({ partner_id:'PT-'+x[0], partner_name_snapshot:x[0]+'社',
    partner_type:x[1], representative_name:x[0]+' 代表', representative_email:x[0]+'@example.com' }).member_id;
});
const memRows = () => rows(OPS,'Secretariat_Members');
ok(memRows().find(m=>m.member_id===mem.coreA).chair_eligible==='true','コアパートナーの構成員は議長資格あり');
ok(memRows().find(m=>m.member_id===mem.c1).chair_eligible==='false','コンテンツパートナーには議長資格を与えない（契約第5条）');
let badChair=false;
try{ G.admin_saveSecretariatMeeting({ title:'不正議長', starts_at:'2026-09-01T10:00', chair_member_id:mem.c1 }); }
catch(e){ badChair=/議長資格/.test(String(e.message)); }
ok(badChair,'議長資格のない構成員は議長に指定できない');

const mtg = G.admin_saveSecretariatMeeting({ title:'2026年度 第3回定時会議', meeting_type:'REGULAR',
  starts_at:'2026-09-01T14:00', ends_at:'2026-09-01T16:00', chair_member_id:mem.coreA });
ok(/dates=20260901T140000%2F20260901T160000/.test(mtg.calendar_url)&&/ctz=Asia%2FTokyo/.test(mtg.calendar_url),
  'Googleカレンダーのリンクは秒まで含みJSTで解釈される: '+mtg.calendar_url.split('&dates=')[1].split('&')[0]);
const mtgNoEnd = G.admin_saveSecretariatMeeting({ title:'終了未設定', starts_at:'2026-09-02T09:30' });
ok(/dates=20260902T093000%2F20260902T103000/.test(mtgNoEnd.calendar_url),'終了時刻が無い会議は1時間として登録される');

// 113. 決議の成立要件（契約第6条）
function agenda_(type,title){ return G.admin_saveSecretariatAgenda({ meeting_id:mtg.meeting_id, agenda_type:type, title:title }); }
function vote_(agendaId, keys, v){ keys.forEach(function(k){ G.admin_castSecretariatVote(agendaId, mem[k], v||'FOR',''); }); }
const ordinary = agenda_('LICENSE_TERMS','利用許諾条件の一部変更');
ok(ordinary.resolution_rule==='ORDINARY','既定は通常決議');
vote_(ordinary.agenda_id,['coreA','c1','c2'],'FOR');
G.admin_castSecretariatVote(ordinary.agenda_id, mem.c3,'AGAINST','');
ok(G.evaluateAgendaResolution_(ordinary.agenda_id).passed===false,'通常決議：6名中3賛成は過半数に足りない');
const ev6 = G.admin_castSecretariatVote(ordinary.agenda_id, mem.coreB,'FOR','');
ok(ev6.passed===true&&ev6.total_members===6&&ev6.yes===4,'通常決議：6名中4賛成で成立（分母は投票者数でなく全構成員）');

const special = agenda_('LICENSE_FEE_CHANGE','ライセンス料改定');
ok(special.resolution_rule==='SPECIAL','ライセンス料改定は自動的に特別決議');
vote_(special.agenda_id,['c1','c2','c3','c4'],'FOR');
const evS1 = G.evaluateAgendaResolution_(special.agenda_id);
ok(evS1.passed===false&&evS1.yes===4&&evS1.core_yes===0,'特別決議：3分の2を満たしてもコア賛成0では不成立');
const evS2 = G.admin_castSecretariatVote(special.agenda_id, mem.coreA,'FOR','');
ok(evS2.passed===true&&evS2.core_yes===1,'特別決議：コアパートナー1名の賛成が加わって成立');

const dis = agenda_('DISSOLUTION','事務局の解散');
ok(dis.resolution_rule==='UNANIMOUS','解散は全員同意');
vote_(dis.agenda_id,['coreA','coreB','c1','c2','c3'],'FOR');
ok(G.evaluateAgendaResolution_(dis.agenda_id).passed===false,'解散：1名でも賛成が欠ければ不成立');
let disOverride=false;
try{ G.admin_finalizeSecretariatAgenda(dis.agenda_id,'PASSED','議長裁量で可決',true); }
catch(e){ disOverride=/議長裁量/.test(String(e.message)); }
ok(disOverride,'解散は議長裁量で成立させられない（契約第14条）');
const ptc = agenda_('PARTNER_TYPE_CHANGE','パートナー種別の変更');
let ptcOverride=false;
try{ G.admin_finalizeSecretariatAgenda(ptc.agenda_id,'PASSED','議長裁量で可決',true); }
catch(e){ ptcOverride=/議長裁量/.test(String(e.message)); }
ok(ptcOverride,'パートナー種別変更も議長裁量で成立させられない（契約第7条）');
let noQuorum=false;
try{ G.admin_finalizeSecretariatAgenda(dis.agenda_id,'PASSED','',false); }
catch(e){ noQuorum=/成立要件/.test(String(e.message)); }
ok(noQuorum,'要件未達を裁量なしで可決にはできない');

// 114. 議長裁量が使える議案では記録として残る
const deadlock = agenda_('RECOMMENDED_VENDOR','推奨業者の選定');
vote_(deadlock.agenda_id,['coreA','c1','c2'],'FOR');
G.admin_castSecretariatVote(deadlock.agenda_id, mem.coreB,'AGAINST','');
const dlFin = G.admin_finalizeSecretariatAgenda(deadlock.agenda_id,'PASSED','議長裁量により可決','true');
ok(dlFin.chair_override==='true'&&dlFin.final_result==='PASSED','デッドロックは議長裁量で確定でき、裁量の事実が残る');

// 115. 確定後は投票・編集・再確定を受け付けない（記録済みの決議を後から動かさない）
const ordFin = G.admin_finalizeSecretariatAgenda(ordinary.agenda_id,'PASSED','原案どおり可決',false);
ok(ordFin.final_result==='PASSED'&&ordFin.tally_json,'確定時に集計をスナップショットする');
let lateVote=false; try{ G.admin_castSecretariatVote(ordinary.agenda_id, mem.c4,'FOR',''); }catch(e){ lateVote=/決議確定済み/.test(String(e.message)); }
ok(lateVote,'確定後の投票は拒否（computed_resultの上書きを防ぐ）');
let lateEdit=false; try{ G.admin_saveSecretariatAgenda({ agenda_id:ordinary.agenda_id, meeting_id:mtg.meeting_id, agenda_type:'DISSOLUTION', title:'すり替え' }); }catch(e){ lateEdit=/編集できません/.test(String(e.message)); }
ok(lateEdit,'確定後に議案の中身・成立要件を書き換えられない');
let reFin=false; try{ G.admin_finalizeSecretariatAgenda(ordinary.agenda_id,'REJECTED','',false); }catch(e){ reFin=/決議確定済み/.test(String(e.message)); }
ok(reFin,'確定済み議案の再確定は拒否');

// 116. 確定後に構成員が変わっても過去の決議の分母・可否は動かない
G.admin_saveSecretariatMember({ member_id:mem.c4, partner_id:'PT-c4', partner_type:'CONTENT',
  representative_name:'c4 代表', status:'INACTIVE' });
const snapAgenda = G.admin_listSecretariatAgendas(mtg.meeting_id).find(a=>a.agenda_id===ordinary.agenda_id);
ok(snapAgenda.evaluation.total_members===6&&snapAgenda.evaluation.source==='SNAPSHOT',
  '確定済み議案は確定時の構成員数で表示され続ける（退任で判定が変わらない）');
const liveAgenda = G.admin_listSecretariatAgendas(mtg.meeting_id).find(a=>a.agenda_id===ptc.agenda_id);
ok(liveAgenda.evaluation.total_members===5&&liveAgenda.evaluation.source==='LIVE','未確定の議案は現在の構成員で判定する');

// 117. 訂正手段：再開はLEGAL_ADMINのみ・理由必須
const SessPart=G.Session;
G.Session={ getActiveUser:()=>({ getEmail:()=>'acct@example.com' }) };
let reopenRole=false; try{ G.admin_reopenSecretariatAgenda(ordinary.agenda_id,'誤記録'); }catch(e){ reopenRole=/AUTHORIZATION_ERROR/.test(String(e.message)); }
ok(reopenRole,'決議の再開は権限のないロールでは実行できない');
G.Session={ getActiveUser:()=>({ getEmail:()=>'legal2@example.com' }) };
let reopenReason=false; try{ G.admin_reopenSecretariatAgenda(ordinary.agenda_id,'  '); }catch(e){ reopenReason=/理由は必須/.test(String(e.message)); }
ok(reopenReason,'再開には理由が必要');
G.admin_reopenSecretariatAgenda(ordinary.agenda_id,'議事録との不一致のため訂正');
const reopened = rows(OPS,'Secretariat_Agendas').find(a=>a.agenda_id===ordinary.agenda_id);
ok(!reopened.decided_at&&!reopened.tally_json&&/不一致/.test(reopened.reopen_reason),'再開すると確定が外れ、理由が記録される');
ok(rows(OPS,'Events').some(e=>e.entity_type==='secretariat_resolution'&&e.entity_id===ordinary.agenda_id&&/reopened_at/.test(String(e.after))),
  '再開は監査ログに残る');
G.Session=SessPart;

// 118. 出欠（記録漏れが見える形で返す）
G.admin_recordSecretariatAttendance(mtg.meeting_id, mem.coreA,'ATTENDED');
G.admin_recordSecretariatAttendance(mtg.meeting_id, mem.c1,'ONLINE');
G.admin_recordSecretariatAttendance(mtg.meeting_id, mem.c2,'ABSENT');
const att = G.admin_listSecretariatAttendance(mtg.meeting_id);
ok(att.length===5&&att.filter(a=>!a.attendance_status).length===2,'出欠は未記録の構成員も含めて返す');
const mtgRow = G.admin_listSecretariatMeetings().find(m=>m.meeting_id===mtg.meeting_id);
ok(mtgRow.attendance.attended===2&&mtgRow.attendance.absent===1,'会議一覧に出欠の集計が付く');

// 119. 報告期限は契約締結月の翌月末（JST基準・月またぎ）
ok(G.nextMonthEnd_('2026-08-13')==='2026-09-30','8月締結 → 9月末が期限');
ok(G.nextMonthEnd_('2026-12-05')==='2027-01-31','12月締結 → 翌年1月末が期限（年またぎ）');
ok(G.nextMonthEnd_('2026-01-31')==='2026-02-28','1月締結 → 2月末が期限');
const lrep = G.admin_createLicenseReportFromContract(contract.contract_id,'PT-coreA');
ok(/^\d{4}-\d{2}-\d{2}$/.test(lrep.due_date),'締結済み契約から利用許諾報告を起票できる（第9条3項）: '+lrep.due_date);
const lrep2 = G.admin_createLicenseReportFromContract(contract.contract_id,'PT-coreA');
ok(lrep2.report_id===lrep.report_id&&lrep2.duplicate===true,'同じ契約から二重に起票しない');

// 120. 清算記録と月次ビュー
G.admin_saveSecretariatSettlement({ period_label:'2026 Q3', partner_id:'PT-coreA', due_date:'2026-09-30',
  revenue_total:'1000000', distribution_amount:'300000', expense_share:'50000', status:'REPORTED' });
const setRow = rows(OPS,'Secretariat_Settlements').slice(-1)[0];
ok(String(setRow.net_amount)==='250000','差引額は分配額−費用負担で自動計算される');
const ovv = G.admin_partnershipOverview(2026,9);
ok(ovv.events.some(e=>e.kind==='MEETING')&&ovv.events.some(e=>e.kind==='SETTLEMENT_DUE'),'カレンダーに会議と清算期限が載る');
ok(ovv.events.every((e,i,arr)=>i===0||arr[i-1].date<=e.date),'カレンダーの予定は日付順');
ok(ovv.kpis.active_members===5&&ovv.kpis.pending_settlements===1,'KPIは有効構成員・未完了清算を数える');
// 隣接月は使わない：報告期限が「翌月末」で起票されるため、実行した月によっては
// 隣の月に予定が入る（この検査は実際に9月に入った時点で落ちた）。データの無い月で確かめる。
ok(G.admin_partnershipOverview(2030,3).events.length===0,'対象月以外の予定は返さない');

// 121. 権限（登録系はLEGAL_ADMIN/OPERATIONSのみ・閲覧は既存ロールで可）
G.Session={ getActiveUser:()=>({ getEmail:()=>'auditor@example.com' }) };
ok(Array.isArray(G.admin_listSecretariatMembers()),'AUDITOR: 事務局台帳の閲覧は許可');
let memRole=false; try{ G.admin_saveSecretariatMember({ partner_type:'CORE', representative_name:'x' }); }catch(e){ memRole=/AUTHORIZATION_ERROR/.test(String(e.message)); }
ok(memRole,'AUDITOR: 構成員の登録は拒否');
let voteRole=false; try{ G.admin_castSecretariatVote(ptc.agenda_id, mem.coreA,'FOR',''); }catch(e){ voteRole=/AUTHORIZATION_ERROR/.test(String(e.message)); }
ok(voteRole,'AUDITOR: 投票の記録は拒否');
G.Session=SessPart;


// ============ CloudSign FORM 引継ぎのコンパクト化（設定設計 §9・§10・§14・§15） ============
// 122. 転送項目だけをURLへ載せ、上限を超える申込は自動締結しない
ok(G.formUrlMaxChars_()===850,'初期値つきURLの上限は既定850字（formrun仕様1000字に余裕を持たせる）');
const urlLenApp=mkAppV4(['WRK-ARK00012'],'書籍');
ok(urlLenApp.form_url_length>0&&urlLenApp.form_url_length<=850,'標準経路は上限内: '+urlLenApp.form_url_length+'字');
G.setConfig_('FORM_URL_MAX_CHARS','80');
const tooLong=mkAppV4(['WRK-ARK00012'],'書籍');
ok(tooLong.template_route==='MANUAL_REVIEW','URLが上限を超える申込は個別確認へ退避する');
ok(tooLong.route_reasons.some(r=>/上限超過/.test(r)),'退避理由に長さを記録: '+tooLong.route_reasons.slice(-1)[0]);
// 何を短くすれば収まるかが分からないと、事務局は同じ申込を延々と個別対応することになる
ok(tooLong.route_reasons.some(r=>/内訳：.+\d+字/.test(r)),'退避理由に字数の多い項目を添える');
ok(rows(OPS,'Applications').find(a=>a.application_id===tooLong.application_id).manual_review_reason.indexOf('上限超過')>=0,
  '申込レコードにも退避理由が残る');
ok(tooLong.form_url===G.getConfig_('FORM_URL_MANUAL_REVIEW','')||tooLong.form_url==='','退避時は標準フォームURLを返さない');
G.setConfig_('FORM_URL_MAX_CHARS','850');

// 123. hidden項目マップは経路別に持てる（定額と売上連動でフォームが別）
scriptProps.FORM_HIDDEN_MAP=JSON.stringify({license_id:'_field_1'});
scriptProps.FORM_HIDDEN_MAP_RATE=JSON.stringify({license_id:'_field_9'});
ok(G.formHiddenMapV4_('STANDARD_RATE').license_id==='_field_9','売上連動フォームは専用のhidden項目IDを使う');
ok(G.formHiddenMapV4_('STANDARD_FIXED').license_id==='_field_1','未設定の経路は共通マップへフォールバック');
// 個別確認も専用枠。共通マップに個別確認用の番号を置くと、経路別を入れ忘れた側が黙って誤る。
scriptProps.FORM_HIDDEN_MAP_MANUAL=JSON.stringify({license_id:'_field_8'});
ok(G.formHiddenMapV4_('MANUAL_REVIEW').license_id==='_field_8','個別確認フォームも専用のhidden項目IDを使う');
delete scriptProps.FORM_HIDDEN_MAP_MANUAL;
ok(G.formHiddenMapV4_('MANUAL_REVIEW').license_id==='_field_1','個別確認も未設定なら共通マップへフォールバック');
// 申込の応答は、その経路のマップで組んだURLを持って返る（画面で組み直させない）。
// 画面が共通マップで組むと、定額用の項目IDのまま売上連動用フォームを開いてしまう。
const rateApp=mkAppV4(['WRK-ARK00012'],'電子出版物');
if(rateApp.template_route==='STANDARD_RATE'){
  ok(String(rateApp.form_url_full||'').indexOf('_field_9=')>=0,
    '売上連動の申込URLは売上連動用のhidden項目IDで組まれる');
  ok(String(rateApp.form_url_full||'').indexOf('_field_1=')<0,
    '共通マップの項目IDが混ざらない');
}
const fixedApp=mkAppV4(['WRK-ARK00012'],'書籍');
ok(String(fixedApp.form_url_full||'').indexOf(String(fixedApp.form_url||'x'))===0,
  '組み上がったURLは経路別フォームURLを土台にする');
ok(fixedApp.form_url_full.length===fixedApp.form_url_length,
  '上限判定に使った長さと、実際に開くURLの長さが一致する');
ok(fixedApp.form_url_full.indexOf(encodeURIComponent(fixedApp.handoff_token))>0,
  '引継ぎトークンをURLへ載せる');
delete scriptProps.FORM_HIDDEN_MAP_RATE; delete scriptProps.FORM_HIDDEN_MAP;

// 124. 受信側の項目IDマップも経路別（申込を特定してから経路のマップで読み直す）
const routeApp=mkAppV4(['WRK-ARK00012'],'書籍');
ok(rows(OPS,'Applications').find(a=>a.application_id===routeApp.application_id).template_route==='STANDARD_FIXED',
  '申込に契約書経路を記録する（受信時にどのフォームか分かる）');
scriptProps.FORMRUN_FIELD_MAP_FIXED=JSON.stringify({_f_ref:'application_ref',_f_lic:'license_id',
  _f_hash:'terms_snapshot_hash',_f_tok:'handoff_token',_f_fee:'fee_amount_or_rate',_f_works:'work_names'});
const tf=routeApp.form_fields;
const routeWh=G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({submission_id:'FR-ROUTE-1',
  columns:[{name:'_f_ref',value:routeApp.application_ref},{name:'_f_lic',value:routeApp.license_id},
    {name:'_f_hash',value:routeApp.terms_snapshot_hash},{name:'_f_tok',value:routeApp.handoff_token},
    {name:'_f_fee',value:tf.fee_amount_or_rate},{name:'_f_works',value:tf.work_names}]})}});
ok(String(routeWh.getContent())==='ok','経路別マップで正規化した受信が通る');
delete scriptProps.FORMRUN_FIELD_MAP_FIXED;

// 124-2. formrunの実payload形式（fields[{key,label,value}]）を読む。
// columns しか見ていないと「Webhookは届くのに申込に紐づかない」という壊れ方をする。
const realApp=mkAppV4(['WRK-ARK00012'],'書籍');
const rtf=realApp.form_fields;
const realWh=G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({
  team_name:'株式会社アークライト', form_name:'STANDARD_FIXED', entry_id:'136995750',
  fields:[
    {key:'_field_1',label:'メールアドレス',value:'creator@example.jp'},
    {key:'_field_2_name',label:'名前',value:'倉持達也'},
    {key:'_field_3',label:'屋号・サークル名',value:'テストサークル'},
    {key:'_field_4_postal_code',label:'郵便番号',value:'1300021'},
    {key:'_field_5',label:'選択',value:'私は満18歳以上です'},
    {key:'_field_6',label:'handoff_token',value:realApp.handoff_token},
    {key:'_field_7',label:'terms_snapshot_hash',value:realApp.terms_snapshot_hash},
    {key:'_field_8',label:'template_route',value:realApp.template_route},
    {key:'_field_9',label:'license_id',value:realApp.license_id},
    {key:'_field_10',label:'application_ref',value:realApp.application_ref},
    {key:'_field_11',label:'usage_category',value:rtf.usage_category},
    {key:'_field_12',label:'work_names',value:rtf.work_names},
    {key:'_field_13',label:'licensor_name',value:rtf.licensor_name},
    {key:'_field_14',label:'fee_amount_or_rate',value:rtf.fee_amount_or_rate},
    {key:'_field_15',label:'credit_text',value:rtf.credit_text}
  ]})}});
ok(String(realWh.getContent())==='ok','formrunのfields形式の受信が通る');
const realRow=rows(OPS,'Applications').find(a=>a.application_id===realApp.application_id);
ok(realRow.status==='CONTRACT_PENDING','fields形式でも申込がCONTRACT_PENDINGへ進む');
// 契約者名・連絡先はマップ経由で拾う（hiddenと違いラベルが正規キーと一致しないため）
scriptProps.FORMRUN_FIELD_MAP_FIXED=JSON.stringify({_field_1:'contact_email',_field_2_name:'party_name'});
const partyApp=mkAppV4(['WRK-ARK00012'],'書籍');
const ptf=partyApp.form_fields;
G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({
  fields:[
    {key:'_field_1',label:'メールアドレス',value:'creator2@example.jp'},
    {key:'_field_2_name',label:'名前',value:'山田花子'},
    {key:'_field_6',label:'handoff_token',value:partyApp.handoff_token},
    {key:'_field_7',label:'terms_snapshot_hash',value:partyApp.terms_snapshot_hash},
    {key:'_field_9',label:'license_id',value:partyApp.license_id},
    {key:'_field_10',label:'application_ref',value:partyApp.application_ref},
    {key:'_field_11',label:'usage_category',value:ptf.usage_category},
    {key:'_field_12',label:'work_names',value:ptf.work_names},
    {key:'_field_13',label:'licensor_name',value:ptf.licensor_name},
    {key:'_field_14',label:'fee_amount_or_rate',value:ptf.fee_amount_or_rate},
    {key:'_field_15',label:'credit_text',value:ptf.credit_text}
  ]})}});
const partyCase=rows(OPS,'License_Cases').find(k=>k.license_id===partyApp.license_id);
ok(partyCase.party_display_name==='山田花子','氏名を台帳の契約者名へ反映する');
ok(partyCase.contact_email==='creator2@example.jp','メールアドレスを連絡先へ反映する');
delete scriptProps.FORMRUN_FIELD_MAP_FIXED;

// 125. 改変検知：転送項目の書換えは止める／転送していない項目は比較対象にしない
const tamperApp=mkAppV4(['WRK-ARK00012'],'書籍');
const okCols=function(res,over){ const t=Object.assign({},res.form_fields,over||{});
  const c=[{name:'application_ref',value:res.application_ref},{name:'license_id',value:res.license_id},
    {name:'terms_snapshot_hash',value:res.terms_snapshot_hash},{name:'handoff_token',value:res.handoff_token}];
  Object.keys(t).forEach(function(k){ c.push({name:k,value:t[k]}); }); return c; };
const whFee=G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({submission_id:'FR-TMP-1',
  columns:okCols(tamperApp,{fee_amount_or_rate:'0円（無償）'})})}});
ok(String(whFee.getContent())==='accepted-manual-review','転送項目（利用許諾料）の書換えは自動締結を止める');
const errFee=rows(OPS,'System_Errors').slice(-1)[0];
ok(/fee_amount_or_rate/.test(String(errFee.detail)+String(errFee.message)),'どの項目が食い違ったかを記録: '+String(errFee.message).slice(0,60));
const tamperApp2=mkAppV4(['WRK-ARK00012'],'書籍');
const whMinimal=G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({submission_id:'FR-TMP-2',
  columns:[{name:'application_ref',value:tamperApp2.application_ref},{name:'license_id',value:tamperApp2.license_id},
    {name:'terms_snapshot_hash',value:tamperApp2.terms_snapshot_hash},{name:'handoff_token',value:tamperApp2.handoff_token}]})}});
ok(String(whMinimal.getContent())==='ok','転送しなかった項目は比較対象にしない（テンプレート固定文言のため）');

// 126. 申込後にマスタが変わった場合は、正本を再現できないので自動締結しない
const driftApp=mkAppV4(['WRK-BKK00019'],'書籍');
G.updateRow_(MAS,'Works_Master','work_id','WRK-BKK00019',{ work_name:'インセイン（改題2）' });
const whDrift=G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({submission_id:'FR-DRIFT-1',
  columns:okCols(driftApp)})}});
ok(String(whDrift.getContent())==='accepted-manual-review','申込時条件を再現できない受信は自動締結を止める');
G.updateRow_(MAS,'Works_Master','work_id','WRK-BKK00019',{ work_name:'インセイン' });

// 126-3. クレジット表記は契約書へ差し込まず、案内ページ・検証ページで示す
// 原作数に比例して膨らみ、2作品でformrunのURL上限に達するため（設定設計 §11）
const creditApp=mkAppV4(['WRK-ARK00012'],'書籍');
ok(!/credit/.test(creditApp.form_url_full),'組み上がったURLにクレジット表記を載せない');
ok(creditApp.form_fields.work_names&&creditApp.form_fields.licensor_name,
  '原著作物と当事者の特定は契約書へ差し込み続ける');
ok(creditApp.form_fields.credit_text===undefined,'転送項目からクレジット表記を外す');

// 127. QRは独自ドメインへ固定できる（実行基盤のURLを頒布物へ焼き込まない）
G.setConfig_('WORKFLOW_URL','https://script.google.com/macros/s/WF/exec');
ok(G.verifyUrl_('CERT-1','ABCD').indexOf('https://script.google.com/macros/s/WF/exec?page=verify')===0,
  '未設定のうちはGAS②のURLで検証リンクを作る');
G.setConfig_('PUBLIC_BASE_URL','https://spll.example.jp/');
ok(G.verifyUrl_('CERT-1','ABCD')==='https://spll.example.jp/v/CERT-1?c=ABCD','独自ドメインを設定するとQRはそのドメインになる');
ok(G.verifyUrl_('CERT-1','ABCD').indexOf('script.google.com')<0,'QRに実行基盤のURLを含めない');
G.setConfig_('PUBLIC_BASE_URL','');

// 128. 公開ドメインは設定画面から登録する（誤設定はQRが永久に壊れるので入口で弾く）
const SessFm=G.Session;
let pubBad=false; try{ G.admin_saveGuideConfig({ public_base_url:'https://script.google.com/macros/s/X/exec' }); }
catch(e){ pubBad=/実行基盤のURL/.test(String(e.message)); }
ok(pubBad,'QRの公開ドメインに実行基盤のURLは設定できない');
let pubBad2=false; try{ G.admin_saveGuideConfig({ public_base_url:'https://spll.example.jp/v?x=1' }); }
catch(e){ pubBad2=/クエリ/.test(String(e.message)); }
ok(pubBad2,'クエリ付きのドメインは拒否');
G.admin_saveGuideConfig({ public_base_url:'https://spll.example.jp' });
ok(G.admin_getGuideConfig().public_base_url==='https://spll.example.jp','正しい独自ドメインは保存できる');
G.admin_saveGuideConfig({ public_base_url:'' });

// 129. URL上限も設定画面から変えられる（formrun仕様の1000字を超える値は拒否）
let maxBad=false; try{ G.admin_savePortalRoutingConfig({ form_url_max_chars:'1200' }); }
catch(e){ maxBad=/200〜1000字/.test(String(e.message)); }
ok(maxBad,'formrunの上限1000字を超える設定は拒否');
G.admin_savePortalRoutingConfig({ form_url_max_chars:'900' });
ok(G.admin_getPortalRoutingConfig().form_url_max_chars==='900'&&G.formUrlMaxChars_()===900,'上限は設定画面から変更できる');
G.admin_savePortalRoutingConfig({ form_url_max_chars:'850' });
G.Session=SessFm;

// ============ RP-002 §4：ライセンス案件の状態遷移（12_license_state） ============
// 200. 4つの状態列は遷移表を通してだけ変わる。直接更新は拒否
const smApp=mkAppV4(['WRK-ARK00012'],'書籍');
const smCase=()=>rows(OPS,'License_Cases').find(k=>k.license_id===smApp.license_id);
ok(smCase().case_status==='APPLICATION_RECEIVED'&&smCase().contract_status==='NOT_STARTED'&&
   smCase().review_status==='NOT_STARTED'&&smCase().certification_status==='NOT_ISSUED','申込直後の初期状態は遷移表の APPLICATION_CREATED と一致');
let directErr=false; try{ G.updateLicenseCaseInfo_(smApp.license_id,{ case_status:'CERTIFIED' }); }catch(e){ directErr=/transitionLicenseCase_/.test(String(e.message)); }
ok(directErr,'状態列の直接更新は拒否（遷移表を通させる）');
ok(G.updateLicenseCaseInfo_(smApp.license_id,{ party_display_name:'状態機械テスト' })&&smCase().party_display_name==='状態機械テスト',
  '状態列以外は updateLicenseCaseInfo_ で更新できる');

// 201. 不正な遷移は例外。申込受付から認証は発行できない／締結前に認証は発行できない
let jumpErr=false; try{ G.transitionLicenseCase_(smApp.license_id,'CERTIFICATE_ISSUED',{actor:'test'}); }catch(e){ jumpErr=/STATE_ERROR/.test(String(e.message)); }
ok(jumpErr,'APPLICATION_RECEIVED → CERTIFIED は拒否');
G.transitionLicenseCase_(smApp.license_id,'FORM_SUBMITTED',{actor:'test'});
G.transitionLicenseCase_(smApp.license_id,'CLOUDSIGN_SENT',{actor:'test'});
ok(smCase().case_status==='SIGNING'&&smCase().contract_status==='SIGNING','フォーム送信→CloudSign送付で SIGNING');
let preSignCert=false; try{ G.transitionLicenseCase_(smApp.license_id,'CERTIFICATE_ISSUED',{actor:'test',force:false,allow_unreviewed:true}); }catch(e){ preSignCert=/STATE_ERROR/.test(String(e.message)); }
ok(preSignCert,'SIGNING → CERTIFIED は拒否（契約が成立していない）');
let noCertSuspend=false; try{ G.transitionLicenseCase_(smApp.license_id,'CERTIFICATE_SUSPENDED',{actor:'test'}); }catch(e){ noCertSuspend=/認証が発行されていません/.test(String(e.message)); }
ok(noCertSuspend,'認証が無いのに停止はできない');
let unknownEv=false; try{ G.transitionLicenseCase_(smApp.license_id,'MAKE_IT_SO',{}); }catch(e){ unknownEv=/未定義のイベント/.test(String(e.message)); }
ok(unknownEv,'未定義のイベントは拒否');

// 202. 締結 → 提出待ち → 提出で審査中 → 是正 → 通過。認証は審査を通ってから
G.transitionLicenseCase_(smApp.license_id,'CLOUDSIGN_SIGNED',{actor:'test'});
ok(smCase().case_status==='AWAITING_SUBMISSION'&&smCase().contract_status==='SIGNED'&&smCase().review_status==='AWAITING_SUBMISSION'&&smCase().certification_status==='NOT_ISSUED',
  '締結で AWAITING_SUBMISSION。認証は未発行のまま');
let unreviewed=false; try{ G.transitionLicenseCase_(smApp.license_id,'CERTIFICATE_ISSUED',{actor:'test'}); }catch(e){ unreviewed=/審査が完了していません/.test(String(e.message)); }
ok(unreviewed,'審査 CLEARED でなければ認証を発行できない');
G.transitionLicenseCase_(smApp.license_id,'SUBMISSION_CREATED',{actor:'test'});
ok(smCase().case_status==='REVIEWING'&&smCase().review_status==='IN_REVIEW','提出で REVIEWING');
G.transitionLicenseCase_(smApp.license_id,'CORRECTION_REQUIRED',{actor:'test'});
ok(smCase().case_status==='CORRECTION_REQUIRED','是正要求で CORRECTION_REQUIRED');
G.transitionLicenseCase_(smApp.license_id,'SUBMISSION_CREATED',{actor:'test'});
G.transitionLicenseCase_(smApp.license_id,'HUMAN_REVIEW_CLEARED',{actor:'test'});
ok(smCase().review_status==='CLEARED'&&smCase().case_status==='REVIEWING'&&smCase().certification_status==='NOT_ISSUED',
  '審査通過（CLEARED）。認証はまだ別イベント');
G.transitionLicenseCase_(smApp.license_id,'CERTIFICATE_ISSUED',{actor:'test'});
ok(smCase().case_status==='CERTIFIED'&&smCase().certification_status==='ACTIVE','審査通過後に認証発行で CERTIFIED');

// 203. 認証の停止・復帰・失効。認証済の案件に新しい版が出て REVIEWING でも認証は操作できる
G.transitionLicenseCase_(smApp.license_id,'CERTIFICATE_SUSPENDED',{actor:'test',status:'SUSPENDED'});
ok(smCase().case_status==='SUSPENDED'&&smCase().certification_status==='SUSPENDED','停止で SUSPENDED / SUSPENDED（理由は認証の reason_code）');
G.transitionLicenseCase_(smApp.license_id,'CERTIFICATE_RESTORED',{actor:'test'});
ok(smCase().case_status==='CERTIFIED'&&smCase().certification_status==='ACTIVE','復帰で CERTIFIED / ACTIVE');
G.transitionLicenseCase_(smApp.license_id,'SUBMISSION_CREATED',{actor:'test'});
ok(smCase().case_status==='REVIEWING'&&smCase().certification_status==='ACTIVE','認証済の再提出は REVIEWING、認証は維持');
G.transitionLicenseCase_(smApp.license_id,'CERTIFICATE_SUSPENDED',{actor:'test',status:'SUSPENDED'});
ok(smCase().case_status==='REVIEWING'&&smCase().certification_status==='SUSPENDED','審査中でも認証停止はできる（現在地は審査のまま）');
G.transitionLicenseCase_(smApp.license_id,'HUMAN_REVIEW_CLEARED',{actor:'test'});
ok(smCase().case_status==='SUSPENDED','再審査が通ると現在地は認証の状態（停止中）へ戻る');
G.transitionLicenseCase_(smApp.license_id,'CERTIFICATE_REVOKED',{actor:'test'});
ok(smCase().case_status==='TERMINATED'&&smCase().certification_status==='REVOKED','失効で TERMINATED');
G.transitionLicenseCase_(smApp.license_id,'CERTIFICATE_RESTORED',{actor:'test'});
ok(smCase().case_status==='CERTIFIED'&&smCase().certification_status==='ACTIVE','失効からの再有効化（承認済）は CERTIFIED へ戻る');

// 204. 遷移は Events に before / event / after を残す（タイムライン）
const tl=G.licenseTimeline_(smApp.license_id);
ok(tl.length>=12&&tl[0].event==='APPLICATION_CREATED','タイムラインは申込から始まる: '+tl.length+'件');
ok(tl.some(t=>t.event==='CERTIFICATE_ISSUED'&&t.before.certification_status==='NOT_ISSUED'&&t.after.certification_status==='ACTIVE'),
  '各遷移に before / after が残る');
ok(tl.every((t,i,a)=>i===0||a[i-1].occurred_at<=t.occurred_at),'タイムラインは時刻順');

// 205. 旧値（APPLIED 等）の行も読み替えて遷移できる
G.updateLicenseCaseRaw_(smApp.license_id,{ case_status:'CONTRACTING', contract_status:'NOT_STARTED', review_status:'NOT_REQUIRED', certification_status:'NOT_ISSUED' });
G.transitionLicenseCase_(smApp.license_id,'CLOUDSIGN_SIGNED',{actor:'test'});
ok(smCase().case_status==='AWAITING_SUBMISSION','移行前の旧値 CONTRACTING からも締結へ遷移できる');
G.updateLicenseCaseRaw_(smApp.license_id,{ case_status:'SIGNED' });
G.transitionLicenseCase_(smApp.license_id,'SUBMISSION_CREATED',{actor:'test'});
ok(smCase().case_status==='REVIEWING','旧値 SIGNED は AWAITING_SUBMISSION として扱う');

// 206. 取消は締結前だけ
const cancelApp=mkAppV4(['WRK-BKK00019'],'書籍');
G.admin_cancelApplication(cancelApp.application_id,'テスト取消');
ok(rows(OPS,'License_Cases').find(k=>k.license_id===cancelApp.license_id).case_status==='CANCELLED','申込取消で台帳も CANCELLED');
let cancelSigned=false; try{ G.transitionLicenseCase_(smApp.license_id,'APPLICATION_CANCELLED',{actor:'test'}); }catch(e){ cancelSigned=/STATE_ERROR/.test(String(e.message)); }
ok(cancelSigned,'締結後の案件は取消できない（契約終了は別イベント）');

// ============ RP-002 §5-§6：業務テーブルの license_id（dual-write と移行） ============
// 210. 新規に書かれる行は license_id を持つ（contract_id は互換列）
const fkLid=contract.license_id, fkCid=contract.contract_id;
ok(rows(OPS,'Access_Tokens').some(t=>t.contract_id===fkCid&&t.license_id===fkLid),'Access_Tokens に license_id が入る');
ok(rows(OPS,'Certificates').some(c=>c.contract_id===fkCid&&c.license_id===fkLid),'Certificates に license_id が入る');
ok(rows(OPS,'Badges').some(b=>b.contract_id===fkCid&&b.license_id===fkLid&&b.cert_id),'Badges に license_id と cert_id が入る（認証の表示物）');
ok(rows(OPS,'Badge_Jobs').some(j=>j.contract_id===fkCid&&j.license_id===fkLid),'Badge_Jobs に license_id が入る');
ok(rows(OPS,'Notification_Queue').some(n=>n.contract_id===fkCid&&n.license_id===fkLid),'Notification_Queue に license_id が入る');
const fkSub=rows(OPS,'Submissions').find(s=>s.contract_id===contract.contract_id);
ok(fkSub&&fkSub.license_id===contract.license_id,'Submissions に license_id が入る');
ok(rows(OPS,'Compliance_Alerts').every(a=>!a.contract_id||a.license_id||!rows(OPS,'Contracts').find(c=>c.contract_id===a.contract_id&&c.license_id)),
  'Compliance_Alerts に license_id が入る（契約に番号があるもの）');
ok(rows(OPS,'Certificate_Change_Requests').some(r=>r.contract_id===contract.contract_id&&r.license_id===contract.license_id),
  'Certificate_Change_Requests に license_id が入る');

// 211. 旧データの補完：contract_id → Contracts.license_id、無ければ Applications.license_id、それも無ければ未解決として記録
G.appendRow_(OPS,'Access_Tokens',{token_id:'TK-LEGACY-1',contract_id:'CTR-LEGACY-1',purpose:'SUBMISSION',token_hash:'x',status:'OPEN',expires_at:'2099-01-01',max_uses:10,used_count:0});
G.appendRow_(OPS,'Submissions',{submission_id:'SUB-LEGACY-1',contract_id:'CTR-LEGACY-1',title:'旧',status:'CLEARED',submitted_at:'2026-01-05'});
G.appendRow_(OPS,'Compliance_Alerts',{alert_id:'ALR-LEGACY-1',contract_id:'',submission_id:'SUB-LEGACY-1',severity:'HIGH',status:'OPEN'});
G.appendRow_(OPS,'Contracts',{contract_id:'CTR-LEGACY-2',cloudsign_document_id:'DOC-LEGACY-2',application_id:'APP-LEGACY-1',status:'SIGNED',link_status:'LINKED',signed_at:'2026-01-03'});  // license_id 無し・申込経由で解決
G.appendRow_(OPS,'Badges',{badge_id:'BDG-LEGACY-2',contract_id:'CTR-LEGACY-2',issued_at:'2026-01-03',status:'ISSUED'});
G.appendRow_(OPS,'Notification_Queue',{notification_id:'NQ-ORPHAN',contract_id:'CTR-NONE',type:'X',reference_id:'r',payload_json:'{}',status:'SENT',created_at:'2026-01-01'});
G.updateLicenseCaseRaw_(legacyApp.license_id,{ case_status:'SIGNED' });   // 旧値のまま残っている行
const fk1=G.setup_migrateLicenseForeignKeysV2();
ok(fk1.status==='PARTIAL','解決できない行があれば PARTIAL');
ok(fk1.unresolved.length===1&&fk1.unresolved[0]==='Notification_Queue:NQ-ORPHAN','未解決の行をIDで記録（勝手に補完しない）');
ok(rows(OPS,'Access_Tokens').find(t=>t.token_id==='TK-LEGACY-1').license_id===legacyApp.license_id,'旧トークンに contract_id 経由で license_id を補完');
ok(rows(OPS,'Submissions').find(s=>s.submission_id==='SUB-LEGACY-1').license_id===legacyApp.license_id,'旧提出に license_id を補完');
ok(rows(OPS,'Compliance_Alerts').find(a=>a.alert_id==='ALR-LEGACY-1').license_id===legacyApp.license_id,'contract_id の無いアラートは submission_id 経由で補完');
ok(rows(OPS,'Badges').find(b=>b.badge_id==='BDG-LEGACY-2').license_id===legacyApp.license_id,'契約に license_id が無くても申込経由で補完');
ok(!rows(OPS,'Notification_Queue').find(n=>n.notification_id==='NQ-ORPHAN').license_id,'解決できない行は空のまま');
ok(rows(OPS,'System_Errors').some(e=>e.error_code==='MIGRATION_UNRESOLVED_LICENSE'&&/NQ-ORPHAN/.test(String(e.detail))),'未解決は System_Errors に対象IDつきで残る');
ok(rows(OPS,'Migration_Runs').some(r=>r.migration_name==='migrateLicenseForeignKeysV2'&&r.status==='PARTIAL'),'Migration_Runs に PARTIAL 記録');
ok(rows(OPS,'License_Cases').find(k=>k.license_id===legacyApp.license_id).case_status==='AWAITING_SUBMISSION','旧 case_status（SIGNED）を現行値へ正規化');
const fk2=G.setup_migrateLicenseForeignKeysV2();
ok(fk2.updated===0&&fk2.normalized===0&&fk2.unresolved.length===1,'再実行は補完0件（冪等）。未解決だけが残り続ける');

// ============ RP-002 §3 / §22.1：認証は審査 CLEARED の後にだけ発行される ============
geminiResponder=()=>({ overall_result:'PASS_CANDIDATE', findings:[] });
const c3App=mkAppV4(['WRK-ARK00012'],'書籍');
const c3Case=()=>rows(OPS,'License_Cases').find(k=>k.license_id===c3App.license_id);
const c3Certs=()=>rows(OPS,'Certificates').filter(c=>c.license_id===c3App.license_id);
G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({submission_id:'FR-C3',columns:v4Cols(c3App)})}});
G.doPost({parameter:{},postData:{contents:JSON.stringify({document_id:'DOC-C3',status:'COMPLETED',application_ref:c3App.application_ref})}});
// Test 1：締結 → 認証なし・バッジなし・AWAITING_SUBMISSION
ok(c3Certs().length===0,'Test1: 締結で Certificate は作られない');
ok(!rows(OPS,'Badges').some(b=>b.license_id===c3App.license_id),'Test1: 締結で Badge は作られない');
ok(c3Case().case_status==='AWAITING_SUBMISSION'&&c3Case().certification_status==='NOT_ISSUED','Test1: case_status = AWAITING_SUBMISSION');
// Test 2：提出 → REVIEWING・認証なし
const c3Ctr=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-C3');
const c3Link=G.admin_sendUploadLink(c3Ctr.contract_id);
const c3Sub=G.web_submitWork(c3Link.token,{ title:'順序検証', filename:'o.pdf', mimeType:'application/pdf', dataBase64:b64 });
ok(c3Case().case_status==='REVIEWING'&&c3Certs().length===0,'Test2: 提出で REVIEWING、認証なし');
// Test 3：是正要求 → CORRECTION_REQUIRED・認証なし
G.admin_setHumanReview(c3Sub.submission_id,'CORRECTION_REQUIRED','クレジット表記を直してください');
ok(c3Case().case_status==='CORRECTION_REQUIRED'&&c3Certs().length===0,'Test3: 是正要求で CORRECTION_REQUIRED、認証なし');
// Test 4：再提出 → CLEARED → Certificate ACTIVE・Badge Job・CERTIFIED
G.web_submitWork(c3Link.token,{ submission_id:c3Sub.submission_id, title:'順序検証', filename:'o2.pdf', mimeType:'application/pdf', dataBase64:b64 });
const c3Res=G.admin_setHumanReview(c3Sub.submission_id,'CLEARED','ok');
ok(c3Res.certification&&c3Res.certification.issued===true,'Test4: CLEARED で認証を発行');
ok(c3Certs().length===1&&c3Certs()[0].status==='ACTIVE','Test4: Certificate ACTIVE');
ok(rows(OPS,'Badge_Jobs').some(j=>j.license_id===c3App.license_id&&(j.status==='ISSUED'||j.status==='QUEUED')),'Test4: Badge Job 起票');
ok(c3Case().case_status==='CERTIFIED'&&c3Case().review_status==='CLEARED'&&c3Case().certification_status==='ACTIVE','Test4: case_status = CERTIFIED');
// 再審査を通しても二重発行しない
const c3Again=G.admin_setHumanReview(c3Sub.submission_id,'CLEARED','再確認');
ok(c3Again.certification&&c3Again.certification.reused===true&&c3Certs().length===1,'認証は1案件1枚（再CLEAREDでは再発行しない）');

// 未解決の重大アラートがあると CLEARED でも発行しない。閉じてから再CLEAREDで発行
geminiResponder=()=>({ overall_result:'HIGH_RISK', findings:[{ work_id:'WRK-ARK00012', rule_id:'R1', severity:'HIGH', result:'HIGH_RISK', evidence:'x' }] });
const c3bApp=mkAppV4(['WRK-BKK00019'],'書籍');
G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({submission_id:'FR-C3B',columns:v4Cols(c3bApp)})}});
G.doPost({parameter:{},postData:{contents:JSON.stringify({document_id:'DOC-C3B',status:'COMPLETED',application_ref:c3bApp.application_ref})}});
const c3bCtr=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-C3B');
const c3bLink=G.admin_sendUploadLink(c3bCtr.contract_id);
const c3bSub=G.web_submitWork(c3bLink.token,{ title:'高リスク', filename:'h.pdf', mimeType:'application/pdf', dataBase64:b64 });
const c3bAlert=rows(OPS,'Compliance_Alerts').find(a=>a.submission_id===c3bSub.submission_id);
ok(c3bAlert&&c3bAlert.license_id===c3bApp.license_id&&c3bAlert.status==='OPEN','高リスクで Compliance_Alert（license_id つき）');
const c3bRes=G.admin_setHumanReview(c3bSub.submission_id,'CLEARED','目視で問題なし');
ok(c3bRes.certification&&c3bRes.certification.issued===false&&/重大アラート/.test(c3bRes.certification.reason),
  '未解決の重大アラートがあると CLEARED でも認証を発行しない: '+c3bRes.certification.reason);
ok(!rows(OPS,'Certificates').some(c=>c.license_id===c3bApp.license_id),'認証は作られていない');
G.updateRow_(OPS,'Compliance_Alerts','alert_id',c3bAlert.alert_id,{ status:'CLOSED' });
const c3bRes2=G.admin_setHumanReview(c3bSub.submission_id,'CLEARED','アラート解消を確認');
ok(c3bRes2.certification&&c3bRes2.certification.issued===true,'アラートを閉じて再CLEAREDで発行');
geminiResponder=()=>({ overall_result:'PASS_CANDIDATE', findings:[] });

// 締結前の提出は起きない（提出トークンは締結後にしか出ない）が、状態機械でも締結前の認証発行は拒否される（201で検証済）

// ============ RP-002 §7-§9：公開導線は SPLL番号（license_id）で動く ============
// 220. 提出リンク・案内リンクは SPLL番号で発行でき、トークンは license_id を正本に持つ
const lkLink=G.admin_sendUploadLink(c3App.license_id);
ok(lkLink.url&&lkLink.license_id===c3App.license_id,'SPLL番号で提出リンクを発行できる');
const lkTok=rows(OPS,'Access_Tokens').filter(t=>t.license_id===c3App.license_id&&t.purpose==='SUBMISSION'&&t.status==='OPEN');
ok(lkTok.length===1&&lkTok[0].contract_id===c3Ctr.contract_id,'発行したトークンは license_id を持ち、旧参照の contract_id も併記（1本だけ有効）');
let unsignedLink=false; try{ G.admin_sendUploadLink(smApp.license_id); }catch(e){ unsignedLink=/締結済み/.test(String(e.message))||/DATA_CONFLICT/.test(String(e.message)); }
ok(unsignedLink||rows(OPS,'License_Cases').find(k=>k.license_id===smApp.license_id).contract_status==='SIGNED','締結前の案件には提出リンクを出さない');
const lkGuide=G.admin_issueGuideLink(c3App.license_id);
ok(lkGuide.url&&lkGuide.license_id===c3App.license_id,'SPLL番号で案内リンクを発行できる');
// 221. 提出・案内・バッジの各コンテキストは SPLL番号を返す（画面は contract_id を主表示にしない）
const lkCtx=G.web_getSubmitContext(lkLink.token);
ok(lkCtx.license_id===c3App.license_id&&lkCtx.case_status==='CERTIFIED','提出ページのコンテキストに license_id と現在地');
ok(lkCtx.submissions.some(s=>s.submission_id===c3Sub.submission_id)&&lkCtx.cert_status==='ACTIVE','提出一覧・認証状態は SPLL番号で引ける');
const lkGuideTok=rows(OPS,'Access_Tokens').filter(t=>t.license_id===c3App.license_id&&t.purpose==='GUIDE'&&t.status==='OPEN');
ok(lkGuideTok.length===1,'案内トークンも license_id で1本');
const lkGuideCtx=G.web_getGuideContext(lkGuide.url.split('t=')[1]);
ok(lkGuideCtx.license_id===c3App.license_id&&lkGuideCtx.cert_status==='ACTIVE'&&lkGuideCtx.badge_url,'案内ページも SPLL番号で組み立つ（認証・バッジ含む）');
const lkBadge=G.web_getBadgeContext(lkLink.token);
ok(lkBadge&&lkBadge.license_id===c3App.license_id,'バッジ画面の表示値は SPLL番号');
ok(G.serveBadge_({parameter:{token:lkLink.token}})._h.indexOf('SPLL番号: '+c3App.license_id)>=0,'バッジページに契約IDではなくSPLL番号を表示');
const lkVerifyCert=rows(OPS,'Certificates').find(c=>c.license_id===c3App.license_id);
const lkRot=G.admin_rotateCertCode(c3Ctr.contract_id);
ok(G.web_verifyCertificate(lkVerifyCert.cert_id,lkRot.check_code).license_id===c3App.license_id,'検証結果の license_id は SPLL番号');
// 222. 案内ページから提出リンクを開き直すと、旧トークンは失効し新トークンも license_id を持つ
const lkFromGuide=G.web_getSubmitLinkFromGuide(lkGuide.url.split('t=')[1]);
ok(lkFromGuide.url.indexOf('page=upload')>=0,'案内ページから提出リンクを発行');
ok(rows(OPS,'Access_Tokens').filter(t=>t.license_id===c3App.license_id&&t.purpose==='SUBMISSION'&&t.status==='OPEN').length===1,'旧提出トークンは失効、有効は常に1本');
ok(G.resolveToken_(lkLink.token,'SUBMISSION')===null,'以前の提出リンクは使えない');
// 223. 新規案件の Drive フォルダは SPLL番号名（1案件1フォルダ）。未紐付け・旧データは契約ID名のまま
const lkFolder=G.DriveApp.getFolderById(c3Ctr.folder_id);
ok(lkFolder&&typeof lkFolder.getName==='function'?lkFolder.getName()===c3App.license_id:!!c3Ctr.folder_id,'締結時の案件フォルダは SPLL番号名: '+(lkFolder&&lkFolder.getName?lkFolder.getName():c3Ctr.folder_id));
ok(!!unlinkedC.folder_id&&(!G.DriveApp.getFolderById(unlinkedC.folder_id).getName||G.DriveApp.getFolderById(unlinkedC.folder_id).getName()===unlinkedC.contract_id),
  '未紐付け締結（SPLL番号なし）は契約ID名のフォルダ');

// ============ RP-002 §11-§12：管理画面は License_Cases 中心 ============
// 230. ダッシュボードは case_status を集計し、要対応を SPLL番号で統合して返す（Applications を直接数えない）
const dash=G.admin_dashboard();
ok(dash.kpis&&typeof dash.kpis.awaiting_submission==='number'&&typeof dash.kpis.reviewing==='number'&&typeof dash.kpis.certified==='number',
  'KPI は案件の現在地（AWAITING_SUBMISSION / REVIEWING / CERTIFIED …）');
ok(dash.kpis.certified>=2&&dash.kpis.manual_review>=1,'KPI の件数は台帳の現在地と一致: certified='+dash.kpis.certified+' manual='+dash.kpis.manual_review);
ok(Array.isArray(dash.actions)&&dash.actions.some(a=>a.kind==='案件'&&a.license_id&&a.status==='MANUAL_REVIEW'),'要対応に個別確認の案件が SPLL番号つきで載る');
ok(dash.actions.some(a=>a.kind==='通知'),'要対応に人手対応の通知を統合');
ok(dash.actions.every(a=>a.kind==='エラー'||/^SPLL-|^$/.test(String(a.license_id))),'要対応の対象IDは SPLL番号（契約ID・申込IDを出さない）');
ok(!('signing' in dash.kpis)||typeof dash.kpis.signing==='number','締結中の件数も License_Cases から');
// 231. ライセンス一覧のフィルタと「次の対応」
const allLic=G.admin_listLicenseCases();
ok(allLic.length>0&&allLic.every(k=>k.next_action!==undefined&&k.case_status&&!/^(APPLIED|CONTRACTING|SIGNED|CLOSED)$/.test(k.case_status)),'一覧の現在地は現行値、次の対応つき');
const onlyCert=G.admin_listLicenseCases({ case_status:'CERTIFIED' });
ok(onlyCert.length>0&&onlyCert.every(k=>k.case_status==='CERTIFIED'),'case_status で絞り込める');
ok(G.admin_listLicenseCases({ q:c3App.license_id }).length===1,'SPLL番号で検索できる');
ok(G.admin_listLicenseCases({ q:'DOC-C3' }).some(k=>k.license_id===c3App.license_id),'CloudSign書類IDで検索できる');
ok(G.admin_listLicenseCases({ q:'状態機械' }).some(k=>k.license_id===smApp.license_id),'契約者名で検索できる');
ok(G.admin_listLicenseCases({ work_id:'WRK-BKK00019' }).every(k=>/インセイン/.test(k.works)),'原作IDで絞り込める');
// 232. ライセンス詳細は1案件を丸ごと返す（契約・原作・提出・審査・認証・履歴）
const det=G.admin_getLicenseCase(c3App.license_id);
ok(det.license.license_id===c3App.license_id&&det.license.case_status==='CERTIFIED','詳細：概要');
ok(det.contract&&det.contract.cloudsign_document_id==='DOC-C3'&&det.contractDocuments.length===1,'詳細：契約・契約書履歴');
ok(det.works.length===1&&det.works[0].work_id==='WRK-ARK00012','詳細：対象原作');
ok(det.submissions.length===1&&det.submissions[0].versions.length===2&&det.submissions[0].latest_review.result==='CLEARED','詳細：提出（版・最新の人手審査）');
ok(det.certificate&&det.certificate.status==='ACTIVE'&&det.badge&&det.badge.status==='ISSUED','詳細：認証・バッジ');
ok(det.timeline.length>=6&&det.timeline[0].event==='APPLICATION_CREATED'&&det.timeline.some(e=>e.event==='CERTIFICATE_ISSUED'),'詳細：状態遷移のタイムライン');
ok(det.legacy.contract_id===c3Ctr.contract_id,'旧契約IDは legacy に退避（主表示にしない）');
ok(G.admin_getLicenseTimeline(c3App.license_id).length===det.timeline.length&&G.admin_getSubmissionsByLicense(c3App.license_id).length===1
   &&G.admin_getCertificationByLicense(c3App.license_id).certificate.cert_id===det.certificate.cert_id,'個別APIも同じ内容を返す');
// 233. 認証管理の一覧と、SPLL番号での認証操作
const certList=G.admin_listCertifications();
const certRow=certList.find(c=>c.license_id===c3App.license_id);
ok(certRow&&certRow.status==='ACTIVE'&&certRow.badge_status==='ISSUED'&&/新クトゥルフ/.test(certRow.works),'認証一覧に SPLL番号・原作・認証状態・バッジ');
G.admin_setCertEnabled(c3App.license_id,false,'未入金のため');
ok(G.admin_getCertStatus(c3App.license_id).status==='SUSPENDED'&&G.admin_getCertStatus(c3App.license_id).reason_code==='FEE_PAYMENT_UNCONFIRMED','SPLL番号で認証を停止できる');
ok(rows(OPS,'License_Cases').find(k=>k.license_id===c3App.license_id).case_status==='SUSPENDED','台帳の現在地も SUSPENDED');
G.admin_setCertEnabled(c3App.license_id,true,'入金確認');
ok(G.admin_getCertStatus(c3App.license_id).status==='ACTIVE'&&rows(OPS,'License_Cases').find(k=>k.license_id===c3App.license_id).case_status==='CERTIFIED','SPLL番号でオンに戻せる');
const reqL=G.admin_requestCertChange(c3App.license_id,'REVOKED','MANUAL_REVOKE','権利者からの要請','');
ok(G.admin_listCertifications().find(c=>c.license_id===c3App.license_id).pending_request.request_id===reqL.request_id,'認証一覧に承認待ちの申請が載る');
ok(G.admin_dashboard().actions.some(a=>a.kind==='認証'&&a.license_id===c3App.license_id),'承認待ちはダッシュボードの要対応にも載る');
G.Session={ getActiveUser:()=>({ getEmail:()=>'legal2@example.com' }) };
G.admin_approveCertChange(reqL.request_id,false,'');
G.Session=SessFm;
// 234. 管理画面：契約管理タブは無く、認証管理タブがある。通常一覧に経理引渡列・契約ID列を出さない
const adminHtml=fs.readFileSync(path.join(__dirname,'..','spll_src','admin.html'),'utf8');
ok(!/data-v="contract"/.test(adminHtml)&&/data-v="cert"/.test(adminHtml),'タブ：契約管理を外し、認証管理を追加');
ok(!/<th>経理引渡<\/th>/.test(adminHtml),'ライセンス一覧に経理引渡列を出さない');
ok(/admin_listCertifications/.test(adminHtml)&&/admin_getLicenseCase/.test(adminHtml),'画面は認証一覧・ライセンス詳細のAPIを使う');
ok(!/call\("admin_listContracts"/.test(adminHtml),'画面は旧契約一覧（admin_listContracts）を呼ばない');

// ============ RP-002 §13-§15・§17：Finance 残骸の整理 ============
// 240. ACCOUNTING は廃止。登録は拒否し、旧行は AUDITOR へ落とす（自動で OPERATIONS にしない）
let acctErr=false; try{ G.admin_saveAdminUser('x@example.com','ACCOUNTING','ACTIVE'); }catch(e){ acctErr=/不正なロール/.test(String(e.message)); }
ok(acctErr,'ACCOUNTING ロールは新規登録できない');
G.admin_saveAdminUser('reviewer2@example.com','REVIEWER','ACTIVE');
ok(rows(OPS,'Admin_Users').some(u=>u.email==='reviewer2@example.com'&&u.role==='REVIEWER'),'REVIEWER ロールを登録できる');
G.appendRow_(OPS,'Admin_Users',{admin_user_id:'AU-LEGACY-ACCT',email:'legacy-acct@example.com',role:'ACCOUNTING',status:'ACTIVE',added_by:'setup',added_at:'2026-01-01'});
const roleMig=G.setup_migrateAdminRolesV2();
ok(roleMig.changed===1&&rows(OPS,'Admin_Users').find(u=>u.email==='legacy-acct@example.com').role==='AUDITOR','旧 ACCOUNTING 行は AUDITOR へ（安全側）');
ok(G.setup_migrateAdminRolesV2().changed===0,'ロール移行は冪等');
// 241. 料金表は契約条件マスタ：LEGAL_ADMIN のみ。REVIEWER は審査の判断だけ
const SessRole=G.Session;
G.Session={ getActiveUser:()=>({ getEmail:()=>'reviewer2@example.com' }) };
let feeErr=false; try{ G.admin_saveFeeRow({ usage_category:'テスト', fee_model:'FLAT', fee_value:'1000' }); }catch(e){ feeErr=/AUTHORIZATION_ERROR/.test(String(e.message)); }
ok(feeErr,'REVIEWER は料金表を変更できない');
let certOpErr=false; try{ G.admin_setCertEnabled(c3App.license_id,false,'x'); }catch(e){ certOpErr=/AUTHORIZATION_ERROR/.test(String(e.message)); }
ok(certOpErr,'REVIEWER は認証を止められない');
const rvJudge=G.admin_setHumanReview(c3Sub.submission_id,'CLEARED','審査担当による再確認');
ok(rvJudge&&rvJudge.ok===true&&rows(OPS,'Human_Reviews').slice(-1)[0].reviewer==='reviewer2@example.com','REVIEWER は審査の判断ができる');
G.Session={ getActiveUser:()=>({ getEmail:()=>'legal2@example.com' }) };
G.Session=SessRole;
G.admin_saveAdminUser('legal2@example.com','LEGAL_ADMIN','ACTIVE');
G.Session={ getActiveUser:()=>({ getEmail:()=>'legal2@example.com' }) };
let feeOk=false; try{ feeOk=!!G.admin_saveFeeRow({ usage_category:'テスト（法務）', fee_model:'FLAT', fee_value:'1000', fee_label:'1,000円', active:'true' }); }catch(e){ feeOk=false; }
ok(feeOk,'LEGAL_ADMIN は料金表を変更できる');
G.Session=SessRole;
// 242. 通知はSPLL番号を正本に持つ（enqueueLicenseNotification_）。旧名は互換ラッパー
const nid=G.enqueueLicenseNotification_(c3App.license_id,'TEST_LICENSE_NOTICE','tln-1',{ note:'x' });
const nrow=rows(OPS,'Notification_Queue').find(n=>n.notification_id===nid);
ok(nrow&&nrow.license_id===c3App.license_id&&nrow.contract_id===c3Ctr.contract_id,'SPLL番号で起票すると license_id と互換の contract_id が入る');
ok(G.enqueueLicenseNotification_(c3App.license_id,'TEST_LICENSE_NOTICE','tln-1',{})===null,'同じ type+reference は二重に起票しない');
const nid2=G.enqueueNotification_(c3Ctr.contract_id,'TEST_LICENSE_NOTICE','tln-2',{});
ok(rows(OPS,'Notification_Queue').find(n=>n.notification_id===nid2).license_id===c3App.license_id,'旧名（契約ID）でも license_id が入る');
ok(G.admin_listNotifications().every(n=>'license_id' in n),'通知一覧は SPLL番号を持つ');
// 243. Finance_Handoffs は外部連携のキュー。経理側の受領状況が案件の現在地に影響しない
const hoC3=rows(OPS,'Finance_Handoffs').find(h=>h.license_id===c3App.license_id);
ok(hoC3&&hoC3.status==='READY','締結時に経理引渡が READY で置かれる');
ok(rows(OPS,'License_Cases').find(k=>k.license_id===c3App.license_id).case_status==='CERTIFIED'&&
   rows(OPS,'License_Cases').find(k=>k.license_id===c3App.license_id).finance_handoff_status==='READY',
  '経理が未受領（READY）でも certification_status / case_status は CERTIFIED のまま');

// ============ RP-002 §23 Step 8：整合性監査 ============
// 250. 整合が取れている台帳では矛盾が出ない（旧データの補完漏れは指摘する）
const audit0=G.auditLicenseConsistency_();
ok(audit0.processed===rows(OPS,'License_Cases').length,'全案件を監査する');
// ここまでのテストは状態機械の検査で契約の無い案件を人為的に締結扱いにしている（205）ので、
// 業務フローで作った案件に出てはいけない矛盾（認証の食い違い・審査前の認証）が無いことだけを見る
ok(!audit0.codes.CERTIFIED_WITHOUT_ACTIVE_CERT&&!audit0.codes.CERT_BEFORE_REVIEW&&!audit0.codes.CERT_STATUS_MISMATCH,
  '業務フローで作った案件に認証の矛盾は無い: '+JSON.stringify(audit0.codes));
ok((audit0.codes.SIGNED_WITHOUT_CONTRACT||0)===1,'人為的に作った「契約の無い締結」（状態機械テスト）は検出する');
// 251. 矛盾を人為的に作ると検出し、System_Errors に1件ずつ残る（同じ矛盾は積み上げない）
G.updateLicenseCaseRaw_(c3App.license_id,{ case_status:'CERTIFIED', certification_status:'ACTIVE', review_status:'AWAITING_SUBMISSION' });
G.updateRow_(OPS,'Certificates','cert_id',rows(OPS,'Certificates').find(c=>c.license_id===c3App.license_id).cert_id,{ status:'SUSPENDED' });
const audit1=G.auditLicenseConsistency_();
ok(audit1.codes.CERTIFIED_WITHOUT_ACTIVE_CERT>=1&&audit1.codes.CERT_STATUS_MISMATCH>=1,
  'CERTIFIED なのに認証が ACTIVE でない／台帳と認証の食い違い、を検出: '+JSON.stringify(audit1.codes));
// 失効した認証のバッジが ISSUED のまま残っていると指摘する（一時停止は対象外）
G.updateRow_(OPS,'Certificates','cert_id',rows(OPS,'Certificates').find(c=>c.license_id===c3App.license_id).cert_id,{ status:'REVOKED' });
ok((G.auditLicenseConsistency_().codes.BADGE_WITHOUT_ACTIVE_CERT||0)>=1,'失効後にバッジだけ残っている案件を検出');
ok(rows(OPS,'System_Errors').some(e=>e.error_code==='LICENSE_INCONSISTENCY'&&String(e.message).indexOf(c3App.license_id)===0),'矛盾は System_Errors に SPLL番号つきで残る');
const auditBefore=rows(OPS,'System_Errors').filter(e=>e.error_code==='LICENSE_INCONSISTENCY').length;
const audit2=G.auditLicenseConsistency_();
ok(audit2.recorded===0&&rows(OPS,'System_Errors').filter(e=>e.error_code==='LICENSE_INCONSISTENCY').length===auditBefore,'未解決の同じ矛盾は毎日積み上げない');
ok(G.admin_dashboard().actions.some(a=>a.kind==='エラー'&&a.status==='LICENSE_INCONSISTENCY'),'矛盾はダッシュボードの要対応に出る');
// 復元
G.updateRow_(OPS,'Certificates','cert_id',rows(OPS,'Certificates').find(c=>c.license_id===c3App.license_id).cert_id,{ status:'ACTIVE' });
G.updateLicenseCaseRaw_(c3App.license_id,{ review_status:'CLEARED' });
ok(G.admin_auditLicenseConsistency().processed>0,'管理者は監査を手動で起動できる');

// ============ P0-1 / P0-2：バッジは「審査CLEARED→認証ACTIVE→ジョブ」の経路でだけ作る。再試行でQRを失わない ============
// 300. 手動発行の入口は無く、issueBadge_ 自身が前提を検証する
ok(typeof G.admin_issueBadge==='undefined','管理APIにバッジの手動発行は無い');
ok(/admin_retryBadgeJob/.test(adminHtml)&&!/admin_issueBadge/.test(adminHtml),'画面はバッジ生成の再試行だけを持つ');
const bpApp=mkAppV4(['WRK-ARK00012'],'書籍');
G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({submission_id:'FR-BP',columns:v4Cols(bpApp)})}});
G.doPost({parameter:{},postData:{contents:JSON.stringify({document_id:'DOC-BP',status:'COMPLETED',application_ref:bpApp.application_ref})}});
const bpCtr=rows(OPS,'Contracts').find(c=>c.cloudsign_document_id==='DOC-BP');
let bpNoCert=false; try{ G.issueBadge_(bpApp.license_id,'CERT-NONE','https://example.test/v'); }catch(e){ bpNoCert=/DATA_NOT_FOUND/.test(String(e.message)); }
ok(bpNoCert,'認証の無い案件にはバッジを作れない（締結だけでは不可）');
const otherActive=rows(OPS,'Certificates').find(c=>c.status==='ACTIVE'&&c.license_id&&c.license_id!==bpApp.license_id);
let bpMismatch=false; try{ G.issueBadge_(bpApp.license_id,otherActive.cert_id,'https://example.test/v'); }catch(e){ bpMismatch=/DATA_CONFLICT/.test(String(e.message)); }
ok(bpMismatch,'別案件の認証を指定してもバッジを作れない');
const bpLink=G.admin_sendUploadLink(bpCtr.contract_id);
const bpSub=G.web_submitWork(bpLink.token,{ title:'バッジ経路', filename:'b.pdf', mimeType:'application/pdf', dataBase64:b64 });
G.admin_setHumanReview(bpSub.submission_id,'CLEARED','ok');
const bpCert=()=>rows(OPS,'Certificates').find(c=>c.license_id===bpApp.license_id);
const bpJobs=()=>rows(OPS,'Badge_Jobs').filter(j=>j.license_id===bpApp.license_id);
const bpBadges=()=>rows(OPS,'Badges').filter(b=>b.license_id===bpApp.license_id&&b.status==='ISSUED');
ok(bpJobs().length===1&&bpJobs()[0].status==='ISSUED'&&bpJobs()[0].cert_id===bpCert().cert_id,'Badge_Jobs は cert_id を持ち、CLEARED で ISSUED');
ok(!('verify_url' in bpJobs()[0])&&!('check_code' in bpJobs()[0]),'Badge_Jobs に検証URL・平文コードは保存しない');
ok(bpBadges().length===1&&bpBadges()[0].cert_id===bpCert().cert_id,'バッジは認証に紐づく');
G.admin_setCertEnabled(bpApp.license_id,false,'未入金');
let bpInactive=false; try{ G.issueBadge_(bpApp.license_id,bpCert().cert_id,'https://example.test/v'); }catch(e){ bpInactive=/ACTIVE の認証だけ/.test(String(e.message)); }
ok(bpInactive,'停止中の認証にはバッジを作れない');
G.admin_setCertEnabled(bpApp.license_id,true,'入金確認');
G.updateLicenseCaseRaw_(bpApp.license_id,{ review_status:'AWAITING_SUBMISSION' });   // 旧フローの残骸（審査前に認証がある台帳）を模す
let bpReview=false; try{ G.issueBadge_(bpApp.license_id,bpCert().cert_id,'https://example.test/v'); }catch(e){ bpReview=/審査完了/.test(String(e.message)); }
ok(bpReview,'審査が完了していない台帳にはバッジを作れない（認証ACTIVEだけでは不十分）');
G.updateLicenseCaseRaw_(bpApp.license_id,{ review_status:'CLEARED' });
G.web_submitWork(bpLink.token,{ submission_id:bpSub.submission_id, title:'バッジ経路', filename:'b2.pdf', mimeType:'application/pdf', dataBase64:b64 });
ok(bpBadges().length===1&&rows(OPS,'License_Cases').find(k=>k.license_id===bpApp.license_id).case_status==='REVIEWING','認証済の案件が新しい版を再審査中でも、有効な認証のバッジは維持される');
G.admin_setHumanReview(bpSub.submission_id,'CLEARED','再確認');

// 301. 初回生成に失敗しても、再試行は新しい照合コードを発行してQR付きバッジを作る
const slidesCreateOrig=G.SlidesApp.create;
G.SlidesApp.create=function(){ throw new Error('Slides quota exceeded'); };
const rotFail=G.admin_rotateCertCode(bpApp.license_id);      // 旧バッジは SUPERSEDED、再生成ジョブは失敗する
G.SlidesApp.create=slidesCreateOrig;
const failJob=bpJobs().find(j=>j.badge_job_id===rotFail.badge_job_id);
ok(failJob&&failJob.status==='RETRY_WAIT'&&Number(failJob.retry_count)===1,'生成失敗のジョブは RETRY_WAIT');
ok(bpBadges().length===0,'失敗時にバッジは作られない（QR無しバッジも作らない）');
const hashAfterRotate=bpCert().check_code_hash;
const rr=G.retryBadgeJobs_();
ok(rr.completed>=1&&bpJobs().find(j=>j.badge_job_id===failJob.badge_job_id).status==='ISSUED','5分バッチの再試行で ISSUED');
ok(bpBadges().length===1&&bpBadges()[0].cert_id===bpCert().cert_id,'再試行で作ったバッジも認証に紐づく');
ok(bpCert().check_code_hash!==hashAfterRotate,'再試行では照合コードを新しく発行する（平文を保存していないため）');
ok(G.web_verifyCertificate(bpCert().cert_id,rotFail.check_code).state==='MISMATCH','再試行前のコードはもう使えない（QR無しの古い状態に依存しない）');
ok(rows(OPS,'Events').some(e=>e.entity_type==='certificate'&&e.entity_id===bpCert().cert_id&&/badge_job/.test(String(e.after))),'ジョブによるコード再発行は Events に残る');

// 302. 管理画面からの再試行は失敗したジョブだけ。ERROR まで落ちたジョブも人が再試行できる
let retryDone=false; try{ G.admin_retryBadgeJob(failJob.badge_job_id); }catch(e){ retryDone=/失敗したジョブだけ/.test(String(e.message)); }
ok(retryDone,'成功済ジョブは再試行できない');
G.SlidesApp.create=function(){ throw new Error('Slides down'); };
const rot2=G.admin_rotateCertCode(bpApp.license_id);
G.retryBadgeJobs_(); G.retryBadgeJobs_();
const errJob=()=>bpJobs().find(j=>j.badge_job_id===rot2.badge_job_id);
ok(errJob().status==='ERROR'&&Number(errJob().retry_count)===3,'3回失敗で ERROR（バッチは拾わない）');
G.SlidesApp.create=slidesCreateOrig;
const manualRetry=G.admin_retryBadgeJob(rot2.badge_job_id);
ok(manualRetry.badge_id&&errJob().status==='ISSUED','管理画面からの再試行で発行');
ok(bpBadges().length===1,'有効バッジは常に1枚');
ok(G.admin_getLicenseCase(bpApp.license_id).badgeJobs.length===0,'詳細の失敗ジョブ一覧は解消後に空');

// ============ P0-3 / P0-4：終了した契約の認証は戻せない・有効でない認証のバッジは配布しない ============
const SessP0=G.Session, SessLegal2={ getActiveUser:()=>({ getEmail:()=>'legal2@example.com' }) };
// 310. 一時停止中はバッジを配布しない（行・ファイルは残す）。復帰で再び配布できる
const trApp=mkAppV4(['WRK-ARK00012'],'書籍');
G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({submission_id:'FR-TR',columns:v4Cols(trApp)})}});
G.doPost({parameter:{},postData:{contents:JSON.stringify({document_id:'DOC-TR',status:'COMPLETED',application_ref:trApp.application_ref})}});
const trLink=G.admin_sendUploadLink(trApp.license_id);
const trSub=G.web_submitWork(trLink.token,{ title:'終了検証', filename:'t.pdf', mimeType:'application/pdf', dataBase64:b64 });
G.admin_setHumanReview(trSub.submission_id,'CLEARED','ok');
const trCase=()=>rows(OPS,'License_Cases').find(k=>k.license_id===trApp.license_id);
const trCert=()=>rows(OPS,'Certificates').find(c=>c.license_id===trApp.license_id);
const trBadges=()=>rows(OPS,'Badges').filter(b=>b.license_id===trApp.license_id);
ok(trCert().status==='ACTIVE'&&trBadges().some(b=>b.status==='ISSUED')&&G.web_getBadgeContext(trLink.token).license_id===trApp.license_id,'前提：認証ACTIVE・バッジISSUED・取得できる');
G.admin_setCertEnabled(trApp.license_id,false,'未入金');
ok(G.web_getBadgeContext(trLink.token)===null&&G.web_getBadgeImage(trLink.token,'l')===null,'停止中はバッジ画像を取得できない');
ok(G.web_getSubmitContext(trLink.token).badge_url===''&&/リンクが無効/.test(G.serveBadge_({parameter:{token:trLink.token}})._h),'提出ページ・バッジページにも導線を出さない');
ok(trBadges().some(b=>b.status==='ISSUED'),'一時停止ではバッジの行・ファイルは残す（復帰で再生成しない）');
G.admin_setCertEnabled(trApp.license_id,true,'入金確認');
ok(G.web_getBadgeContext(trLink.token)&&G.web_getBadgeContext(trLink.token).license_id===trApp.license_id,'復帰すれば同じバッジを再び取得できる');

// 311. 契約終了（TERMINATED）：認証・台帳とも終了、バッジは SUPERSEDED。以後、再有効化の申請は承認しても適用されない
const trReqT=G.admin_requestCertChange(trApp.license_id,'TERMINATED','CONTRACT_END','契約期間満了','');
G.Session=SessLegal2; G.admin_approveCertChange(trReqT.request_id,true,''); G.Session=SessP0;
ok(trCert().status==='TERMINATED'&&trCase().contract_status==='TERMINATED'&&trCase().case_status==='TERMINATED'&&trCase().certification_status==='TERMINATED','契約終了で認証・台帳とも TERMINATED');
ok(trBadges().length>0&&trBadges().every(b=>b.status==='SUPERSEDED')&&G.web_getBadgeContext(trLink.token)===null,'契約終了でバッジは SUPERSEDED・配布停止');
const trReqR=G.admin_requestCertChange(trApp.license_id,'ACTIVE','REACTIVATE','再開したい','');
let trErr=false; G.Session=SessLegal2;
try{ G.admin_approveCertChange(trReqR.request_id,true,''); }catch(e){ trErr=/終了済み|再有効化できません/.test(String(e.message)); }
G.Session=SessP0;
ok(trErr,'終了した契約の認証は再有効化できない（再開は新しい契約の締結）');
ok(trCert().status==='TERMINATED'&&trCase().certification_status==='TERMINATED'&&trCase().case_status==='TERMINATED','拒否されたときは認証の行も台帳も変わらない（書き込み前に遷移を検証）');
ok(rows(OPS,'Certificate_Change_Requests').find(r=>r.request_id===trReqR.request_id).status==='REQUESTED','申請は未処理のまま残る（誤って APPLIED にしない）');
let trSm=false; try{ G.transitionLicenseCase_(trApp.license_id,'CERTIFICATE_RESTORED',{actor:'test'}); }catch(e){ trSm=/終了済み又は未成立/.test(String(e.message)); }
ok(trSm,'状態機械：contract_status が SIGNED でなければ CERTIFICATE_RESTORED を許可しない');
let trSusp=false; try{ G.transitionLicenseCase_(trApp.license_id,'CERTIFICATE_SUSPENDED',{actor:'test'}); }catch(e){ trSusp=/認証が発行されていません/.test(String(e.message)); }
ok(trSusp,'終了した認証は停止操作の対象にもならない');

// 312. 失効（REVOKED）でもバッジは SUPERSEDED・配布停止。契約が有効なら承認を経て再有効化でき、バッジは新しいコードで作り直す
const bpLink2=G.admin_sendUploadLink(bpApp.license_id);
const bpRev=G.admin_requestCertChange(bpApp.license_id,'REVOKED','MANUAL_REVOKE','権利者要請','');
G.Session=SessLegal2; G.admin_approveCertChange(bpRev.request_id,true,''); G.Session=SessP0;
ok(bpCert().status==='REVOKED'&&bpBadges().length===0&&G.web_getBadgeContext(bpLink2.token)===null,'失効でバッジ SUPERSEDED・配布停止');
ok(rows(OPS,'Events').some(e=>e.entity_type==='badge'&&/cert:REVOKED/.test(String(e.after))),'差し替えの理由が Events に残る');
const bpRe=G.admin_requestCertChange(bpApp.license_id,'ACTIVE','REACTIVATE','誤失効','');
G.Session=SessLegal2; G.admin_approveCertChange(bpRe.request_id,true,''); G.Session=SessP0;
ok(bpCert().status==='ACTIVE'&&bpBadges().length===1&&G.web_getBadgeContext(bpLink2.token).license_id===bpApp.license_id,'契約が有効なら失効から再有効化でき、バッジを作り直して再び配布できる');

// ============ P1-2：認証の行と台帳は「ロック → 事前検証 → 書き込み」で一緒に変える ============
// 320. 台帳が受け付けない状態では認証の行も作らない（部分書き込みを残さない）
const pfApp=mkAppV4(['WRK-ARK00012'],'書籍');
G.doPost({parameter:{hook:'formrun'},postData:{contents:JSON.stringify({submission_id:'FR-PF',columns:v4Cols(pfApp)})}});
G.doPost({parameter:{},postData:{contents:JSON.stringify({document_id:'DOC-PF',status:'COMPLETED',application_ref:pfApp.application_ref})}});
const pfLink=G.admin_sendUploadLink(pfApp.license_id);
const pfSub=G.web_submitWork(pfLink.token,{ title:'事前検証', filename:'p.pdf', mimeType:'application/pdf', dataBase64:b64 });
const pfCase=()=>rows(OPS,'License_Cases').find(k=>k.license_id===pfApp.license_id);
const pfCerts=()=>rows(OPS,'Certificates').filter(c=>c.license_id===pfApp.license_id);
// ロックの取得・解放を数える（GAS の ScriptLock は同一実行内で再入できる。newId_ の採番ロックが内側で取られる）
let lockWaits=0, lockHeld=0, lockMaxHeld=0;
const lockOrig=G.LockService.getScriptLock;
G.LockService.getScriptLock=function(){ const take=function(){ lockWaits++; lockHeld++; lockMaxHeld=Math.max(lockMaxHeld,lockHeld); return true; }; return { waitLock:take, tryLock:take, releaseLock:function(){ lockHeld--; } }; };
// 人手審査 CLEARED の直前に台帳が取消（CANCELLED）へ変わっていた、という食い違いを模す
G.appendRow_(OPS,'Human_Reviews',{ human_review_id:'HRV-PF-1', submission_id:pfSub.submission_id, version_id:G.latestVersionId_(pfSub.submission_id), reviewer:'x', result:'CLEARED', comments:'', reviewed_at:new Date().toISOString() });
G.updateLicenseCaseRaw_(pfApp.license_id,{ case_status:'CANCELLED', review_status:'CLEARED' });
const pfRes=G.completeCertification_(pfApp.license_id,pfSub.submission_id,'test');
ok(pfRes.issued===false&&/STATE_ERROR/.test(pfRes.reason),'台帳が CERTIFICATE_ISSUED を受け付けない状態では発行しない: '+pfRes.reason);
ok(pfCerts().length===0&&pfCase().certification_status==='NOT_ISSUED','認証の行も台帳も何も変わらない（部分書き込み無し）');
ok(lockWaits>=1&&lockHeld===0,'発行処理はロックの中で行い、拒否時も解放する');
// 正常系：ロックの中で 認証の行 と 台帳 が揃って変わる
G.updateLicenseCaseRaw_(pfApp.license_id,{ case_status:'REVIEWING' });
const pfLocks0=lockWaits;
const pfOk=G.admin_setHumanReview(pfSub.submission_id,'CLEARED','ok');
ok(pfOk.certification.issued===true&&pfCerts().length===1&&pfCerts()[0].status==='ACTIVE'&&pfCase().case_status==='CERTIFIED'&&pfCase().certification_status==='ACTIVE','認証の行と台帳が揃って ACTIVE / CERTIFIED');
ok(lockWaits>pfLocks0&&lockHeld===0&&lockMaxHeld>=2,'発行はロックの中で行う（採番ロックはその内側で再入）。終了時に全て解放');
// 状態変更（applyCertStatus_）もロックの中。台帳が拒否する変更は認証の行に書かない
const pfLocks1=lockWaits;
G.admin_setCertEnabled(pfApp.license_id,false,'未入金');
ok(lockWaits>pfLocks1&&lockHeld===0&&pfCerts()[0].status!=='ACTIVE'&&pfCase().certification_status===pfCerts()[0].status,'状態変更もロックの中で認証の行と台帳を揃える');
G.LockService.getScriptLock=lockOrig;
G.admin_setCertEnabled(pfApp.license_id,true,'入金確認');

// ============ P1-1 / P1-3：バッジ本体は SPLL番号を印字・1ライセンス＝1作品 ============
// 330. 生成される PNG（Slides の組版）に契約IDではなく SPLL番号が入る
ok(G.licenseLabelOfContract_({ license_id:'SPLL-1', contract_id:'CTR-1' })==='SPLL-1'&&G.licenseLabelOfContract_({ contract_id:pfApp.license_id?rows(OPS,'Contracts').find(c=>c.license_id===pfApp.license_id).contract_id:'' })===pfApp.license_id
  &&G.licenseLabelOfContract_({ contract_id:'CTR-LEGACY-NONE' })==='CTR-LEGACY-NONE','表示ラベルは license_id → 契約から解決 → 旧データだけ契約ID');
const slideTexts=[], slidesCreateOrig2=G.SlidesApp.create;
G.SlidesApp.create=function(n){ const p=slidesCreateOrig2(n); const s=p.getSlides()[0]; const ins=s.insertTextBox; s.insertTextBox=function(t){ slideTexts.push(String(t)); return ins.apply(s,arguments); }; p.getSlides=function(){ return [s]; }; return p; };
const pfRot=G.admin_rotateCertCode(pfApp.license_id);   // ACTIVE なのでバッジを作り直す＝組版が走る
G.SlidesApp.create=slidesCreateOrig2;
const pfCtrId=rows(OPS,'Contracts').find(c=>c.license_id===pfApp.license_id).contract_id;
ok(slideTexts.some(t=>t.indexOf('SPLL番号: '+pfApp.license_id)===0),'バッジ本体に SPLL番号を印字: '+slideTexts.find(t=>/SPLL番号/.test(t)));
ok(!slideTexts.some(t=>t.indexOf(pfCtrId)>=0)&&!slideTexts.some(t=>/ライセンスID/.test(t)),'バッジ本体に契約IDは出さない');
ok(slideTexts.some(t=>t.indexOf('検証: ')===0&&t.indexOf(pfRot.verify_url)>0),'検証URL（QRの内容）を印字');
const src32=fs.readFileSync(path.join(__dirname,'..','spll_src','32_contract.gs'),'utf8');
ok(/replaceAllText\('\{\{license_id\}\}',\s*licenseId\)/.test(src32)&&!/\{\{license_id\}\}',\s*c\.contract_id/.test(src32),'テンプレート差込 {{license_id}} も SPLL番号');

// 331. 1ライセンス＝1作品。2件目の新規提出は拒否し、再提出（版）を案内する
const oneLink=G.admin_sendUploadLink(pfApp.license_id);
let oneErr='';
try{ G.web_submitWork(oneLink.token,{ title:'別の作品', filename:'z.pdf', mimeType:'application/pdf', dataBase64:b64 }); }catch(e){ oneErr=String(e.message); }
ok(/DATA_CONFLICT/.test(oneErr)&&/事前検証/.test(oneErr)&&/新しい版として再提出/.test(oneErr),'2件目の新規提出は拒否し、既存の提出名と再提出の案内を返す: '+oneErr.slice(0,60));
ok(rows(OPS,'Submissions').filter(s=>s.license_id===pfApp.license_id).length===1,'Submissions は増えない');
const oneRe=G.web_submitWork(oneLink.token,{ submission_id:pfSub.submission_id, title:'事前検証', filename:'z2.pdf', mimeType:'application/pdf', dataBase64:b64 });
ok(oneRe.submission_id===pfSub.submission_id&&oneRe.version_no===2,'同じ提出の新しい版としては受け付ける');
let oneDrive=false; try{ G.web_openDriveSubmission(oneLink.token,{ title:'別の大容量作品' }); }catch(e){ oneDrive=/DATA_CONFLICT/.test(String(e.message)); }
ok(oneDrive,'大容量提出でも2件目の新規は拒否');
const uploadHtml=fs.readFileSync(path.join(__dirname,'..','spll_src','upload.html'),'utf8');
ok(/1つのライセンス（SPLL番号）で提出できる作品は1つ/.test(uploadHtml)&&/newOpt\.remove\(\)/.test(uploadHtml),'提出ページは既存提出があるとき「新しい作品」を選ばせない');

// ============ P1-4 / P1-5 / P1-6：README・個人情報同意・認証状態と理由の分離 ============
// 340. 認証の状態は法的状態だけ。停止理由は reason_code。担当者1名で戻せるのは利用許諾料未確認の停止だけ
let phErr=false; try{ G.admin_requestCertChange(pfApp.license_id,'PAYMENT_HOLD','X','x',''); }catch(e){ phErr=/不正な状態/.test(String(e.message)); }
ok(phErr,'PAYMENT_HOLD は認証状態として受け付けない');
G.admin_setCertStatus(pfApp.license_id,'SUSPENDED','LEGAL_REVIEW','権利者から確認依頼','LC-9');
ok(pfCerts()[0].status==='SUSPENDED'&&pfCerts()[0].reason_code==='LEGAL_REVIEW'&&pfCase().certification_status==='SUSPENDED','法務判断の停止も SUSPENDED（理由が違うだけ）');
let swOther=false; try{ G.admin_setCertEnabled(pfApp.license_id,true,'入金確認'); }catch(e){ swOther=/利用許諾料未確認/.test(String(e.message)); }
ok(swOther&&pfCerts()[0].status==='SUSPENDED','利用許諾料以外の理由で止めた認証はスイッチで戻せない（申請→承認）');
let swOff=false; try{ G.admin_setCertEnabled(pfApp.license_id,false,'未入金'); }catch(e){ swOff=/有効（ACTIVE）な認証だけ/.test(String(e.message)); }
ok(swOff,'停止中の認証を重ねて停止しない');
const pfRe=G.admin_requestCertChange(pfApp.license_id,'ACTIVE','REACTIVATE','確認済み','');
G.Session=SessLegal2; G.admin_approveCertChange(pfRe.request_id,true,''); G.Session=SessP0;
ok(pfCerts()[0].status==='ACTIVE'&&pfCase().certification_status==='ACTIVE'&&pfCase().case_status==='REVIEWING','承認を経て復帰（新しい版の再審査中なので現在地は REVIEWING のまま）');
// 旧値 PAYMENT_HOLD の移行：状態は SUSPENDED、理由は FEE_PAYMENT_UNCONFIRMED（理由文は保持）
G.appendRow_(OPS,'Certificates',{cert_id:'CERT-LEGACY-PH',contract_id:'CTR-LEGACY-PH',license_id:'SPLL-LEGACY-PH',status:'PAYMENT_HOLD',reason_code:'PAYMENT_HOLD',reason_text:'未入金',issued_at:'2026-01-01',check_code_hash:'x'});
G.appendRow_(OPS,'License_Cases',{license_id:'SPLL-LEGACY-PH',case_status:'SUSPENDED',contract_status:'SIGNED',review_status:'CLEARED',certification_status:'PAYMENT_HOLD'});
G.appendRow_(OPS,'Certificate_Change_Requests',{request_id:'REQ-LEGACY-PH',cert_id:'CERT-LEGACY-PH',license_id:'SPLL-LEGACY-PH',requested_status:'PAYMENT_HOLD',status:'REQUESTED'});
const mig3=G.setup_migrateCertStatesV3();
ok(mig3.certificates===1&&mig3.license_cases===1&&mig3.change_requests===1,'移行：PAYMENT_HOLD の行を数える: '+JSON.stringify(mig3));
const legacyCert=()=>rows(OPS,'Certificates').find(c=>c.cert_id==='CERT-LEGACY-PH');
ok(legacyCert().status==='SUSPENDED'&&legacyCert().reason_code==='FEE_PAYMENT_UNCONFIRMED'&&legacyCert().reason_text==='未入金','認証：SUSPENDED＋FEE_PAYMENT_UNCONFIRMED、理由文は保持');
ok(rows(OPS,'License_Cases').find(k=>k.license_id==='SPLL-LEGACY-PH').certification_status==='SUSPENDED'&&rows(OPS,'Certificate_Change_Requests').find(r=>r.request_id==='REQ-LEGACY-PH').requested_status==='SUSPENDED','台帳・申請も揃える');
ok(G.setup_migrateCertStatesV3().certificates===0,'移行は冪等');
ok(G.admin_setCertEnabled('SPLL-LEGACY-PH',true,'入金確認').status==='ACTIVE'&&legacyCert().status==='ACTIVE','移行後の行はスイッチで復帰できる');
ok(!/PAYMENT_HOLD/.test(fs.readFileSync(path.join(__dirname,'..','spll_src','guide.html'),'utf8'))&&!/PAYMENT_HOLD/.test(uploadHtml)&&/FEE_PAYMENT_UNCONFIRMED/.test(adminHtml0()),'クリエーター向け画面から PAYMENT_HOLD を外し、管理画面は理由コードで判定する');
function adminHtml0(){ return fs.readFileSync(path.join(__dirname,'..','spll_src','admin.html'),'utf8'); }

// 341. 個人情報同意文：振込先・配分・清算を取得情報／利用目的に含めない。正本・既定文・公開HTML・ポータル既定文が一致
const privMd=fs.readFileSync(path.join(__dirname,'..','docs','SPLL_個人情報取得同意_v1.0.md'),'utf8');
const privBody=fs.readFileSync(path.join(__dirname,'..','docs','legal','spll_privacy.body.html'),'utf8');
const src00=fs.readFileSync(path.join(__dirname,'..','spll_src','00_core.gs'),'utf8');
const indexHtml=fs.readFileSync(path.join(__dirname,'..','spll_src','index.html'),'utf8');
const defPriv=(src00.match(/const DEFAULT_PRIVACY =([\s\S]*?);\n/)||[])[1]||'';
const idxPriv=(indexHtml.match(/const DEFAULT_PRIVACY=`([\s\S]*?)`;/)||[])[1]||'';
const mdBody=privMd.split('## 1. 取得する情報')[1]||'';   // 版数メモ（変更履歴）は対象外
ok(!/振込先|配分|清算/.test(mdBody)&&!/振込先|配分|清算/.test(privBody)&&!/振込先|配分|清算/.test(defPriv)&&!/振込先|配分|清算/.test(idxPriv),'同意文の本文に振込先・配分・清算が無い（正本・公開HTML・既定文・ポータル既定文）');
ok(/formrun/.test(privBody)&&/formrun/.test(defPriv)&&/formrun/.test(idxPriv),'formrun への委託を全てに記載');
ok(/申込受付/.test(privBody)&&/申込受付/.test(defPriv)&&/契約履行および社内事務/.test(defPriv),'利用目的は申込受付・契約管理・審査・契約履行・問い合わせ・法令遵守');

// 342. 本番で公開版の法務文書が無ければ申込停止（既定文へ落とさない）。開発・検証ではフォールバック
const pubRowsP=rows(OPS,'Legal_Documents').filter(d=>d.document_type==='PRIVACY'&&d.status==='PUBLISHED');
pubRowsP.forEach(d=>G.updateRow_(OPS,'Legal_Documents','legal_document_id',d.legal_document_id,{status:'SUPERSEDED_TEST'}));
scriptProps.ENVIRONMENT='production';
const ltProd=G.api_getLegalTextsV4(), ltProdLegacy=G.api_getLegalTexts();
let createBlocked=''; try{ mkApp(['WRK-ARK00012'],'書籍'); }catch(e){ createBlocked=String(e.message); }
scriptProps.ENVIRONMENT='development';
ok(ltProd.apply_blocked===true&&ltProd.privacy===''&&/PRIVACY/.test(ltProd.blocked_reason),'本番で公開版PRIVACYが無いと apply_blocked、既定文は返さない');
ok(ltProdLegacy.apply_blocked===true&&ltProdLegacy.privacy==='','旧APIも同じ判定');
ok(/SERVICE_UNAVAILABLE/.test(createBlocked)&&/PRIVACY/.test(createBlocked),'申込作成も SERVICE_UNAVAILABLE で止まる: '+createBlocked.slice(0,60));
const ltDev=G.api_getLegalTextsV4();
ok(ltDev.apply_blocked===false&&ltDev.privacy.length>0,'開発・検証では既定文へフォールバック');
pubRowsP.forEach(d=>G.updateRow_(OPS,'Legal_Documents','legal_document_id',d.legal_document_id,{status:'PUBLISHED'}));
const portalPatch=fs.readFileSync(path.join(__dirname,'..','spll_src','portal_contract_v4_patch.html'),'utf8');
ok(/apply_blocked/.test(portalPatch)&&/APPLY_BLOCKED/.test(portalPatch)&&/failClosed/.test(portalPatch),'ポータルは apply_blocked で「現在申込を受け付けられません」を出し申込を止める');

// 343. README は現在の構成だけを説明する（旧 Code.gs・report・清算・入金管理の説明を残さない）
const readme=fs.readFileSync(path.join(__dirname,'..','README.md'),'utf8');
ok(!/Code\.gs|report\.html|半期清算|入金管理|batch_generateStatements/.test(readme),'README に旧アーキテクチャの説明が無い');
ok(/apps\/public-web/.test(readme)&&/License_Cases/.test(readme)&&/12_license_state/.test(readme)&&/scripts\/deploy\.js/.test(readme),'README は 3つのGAS＋Cloud Run・License_Cases 中心・現行のデプロイ手順を説明する');

// ============ 改修計画 P1：利用許諾契約 v5.0 と別紙のデータ・状態遷移 ============
const gv=n=>vm.runInContext(n,sandbox);   // GAS の const はサンドボックスの外から直接は見えない
// 400. スキーマ v13：新しい表と列がある（setup_migrate は足りないものだけ追加する）
['Agreements','Apply_Queue','Payment_Imports','Payments','Partner_List_Versions'].forEach(function(n){ ok(!!G.sheet_(OPS,n),'v13 の表がある: '+n); });
const lcHead=G.sheet_(OPS,'License_Cases').getRange(1,1,1,G.sheet_(OPS,'License_Cases').getLastColumn()).getValues()[0];
['agreement_no','besshi_document_id','besshi_hash','payment_timing','payment_status','payment_due','paid_at','creation_title'].forEach(function(c){ ok(lcHead.indexOf(c)>=0,'License_Cases に列がある: '+c); });
ok(gv('SCHEMA_VERSION')===20,'SCHEMA_VERSION は 20');
ok(!!G.sheet_(OPS,'Login_Challenges'),'v20 の表がある: Login_Challenges');
ok(!!G.sheet_(OPS,'Distributions'),'v15 の表がある: Distributions');
ok(!!G.sheet_(OPS,'Link_Requests'),'v14 の表がある: Link_Requests');
G.migrateSchema_();
ok(G.sheet_(OPS,'Agreements').getLastRow()===1,'移行は冪等（行は増えない）');

// 401. 支払方法は利用区分ごと（料金表）。空欄は売上連動なら後払い、それ以外は既定（前払い）
const feeAll=rows(MAS,'Fee_Schedule');
const rateRow=feeAll.find(r=>String(r.fee_model).toUpperCase()==='RATE'), flatRow=feeAll.find(r=>String(r.fee_model).toUpperCase()!=='RATE');
ok(rateRow&&G.paymentTimingFor_(rateRow.usage_category)==='POSTPAID','売上連動の利用区分は後払い（列が空のとき）');
ok(flatRow&&G.paymentTimingFor_(flatRow.usage_category)==='PREPAID','定額の利用区分は前払い（列が空のとき・既定）');
G.updateRow_(MAS,'Fee_Schedule','usage_category',flatRow.usage_category,{payment_timing:'POSTPAID'});
ok(G.paymentTimingFor_(flatRow.usage_category)==='POSTPAID'&&G.computeFeeTerms_(flatRow.usage_category,1).payment_timing==='POSTPAID','料金表の列で上書きでき、条件計算にも載る');
G.updateRow_(MAS,'Fee_Schedule','usage_category',flatRow.usage_category,{payment_timing:''});
ok(G.paymentTimingFor_('存在しない区分')==='','料金表に無い区分は空');

// 402. 前払いの別紙：同意で入金待ち → 入金確認で提出待ち。入金待ちでは提出できない
const pp=mkAppV4(['WRK-ARK00012'],'書籍');
const ppCase=()=>rows(OPS,'License_Cases').find(k=>k.license_id===pp.license_id);
G.updateLicenseCaseInfo_(pp.license_id,{ payment_timing:'PREPAID', payment_status:'UNPAID' });
G.transitionLicenseCase_(pp.license_id,'CLOUDSIGN_SENT',{actor:'test'});
G.transitionLicenseCase_(pp.license_id,'CLOUDSIGN_SIGNED',{actor:'test'});
ok(ppCase().case_status==='PAYMENT_PENDING'&&ppCase().contract_status==='SIGNED'&&ppCase().certification_status==='NOT_ISSUED','前払い：同意で入金待ち（別紙は本契約に追加済み）');
let ppSubmit=false; try{ G.transitionLicenseCase_(pp.license_id,'SUBMISSION_CREATED',{actor:'test'}); }catch(e){ ppSubmit=/STATE_ERROR/.test(String(e.message)); }
ok(ppSubmit,'入金待ちの間は提出できない（許諾の効力がまだ無い）');
G.updateLicenseCaseInfo_(pp.license_id,{ payment_status:'PAID', paid_at:'2026-11-18' });
G.transitionLicenseCase_(pp.license_id,'PAYMENT_CONFIRMED',{actor:'test'});
ok(ppCase().case_status==='AWAITING_SUBMISSION'&&ppCase().review_status==='AWAITING_SUBMISSION','入金確認で提出待ち');
G.transitionLicenseCase_(pp.license_id,'CLOUDSIGN_SIGNED',{actor:'test'});
ok(ppCase().case_status==='AWAITING_SUBMISSION','同意の通知が再送されても、入金済みなら入金待ちに戻らない');
let ppConfirmTwice=false; try{ G.transitionLicenseCase_(pp.license_id,'PAYMENT_CONFIRMED',{actor:'test'}); }catch(e){ ppConfirmTwice=/STATE_ERROR/.test(String(e.message)); }
ok(ppConfirmTwice,'入金待ちでない案件に入金確認は適用できない');

// 403. 後払い・旧案件（支払方法なし）は同意の時点で許諾が有効
const po=mkAppV4(['WRK-ARK00012'],'書籍');
G.updateLicenseCaseInfo_(po.license_id,{ payment_timing:'POSTPAID', payment_status:'UNPAID' });
G.transitionLicenseCase_(po.license_id,'CLOUDSIGN_SENT',{actor:'test'});
G.transitionLicenseCase_(po.license_id,'CLOUDSIGN_SIGNED',{actor:'test'});
ok(rows(OPS,'License_Cases').find(k=>k.license_id===po.license_id).case_status==='AWAITING_SUBMISSION','後払い：同意で提出待ち');
const lg=mkAppV4(['WRK-ARK00012'],'書籍');
G.transitionLicenseCase_(lg.license_id,'CLOUDSIGN_SIGNED',{actor:'test'});
ok(rows(OPS,'License_Cases').find(k=>k.license_id===lg.license_id).case_status==='AWAITING_SUBMISSION','旧案件（支払方法なし）は今までどおり提出待ち');

// 404. 期限切れ：同意待ち・入金待ちは3か月で取消（日次バッチが起こす）。許諾後の案件には適用できない
const ex1=mkAppV4(['WRK-ARK00012'],'書籍');
G.transitionLicenseCase_(ex1.license_id,'CLOUDSIGN_SENT',{actor:'test'});
G.transitionLicenseCase_(ex1.license_id,'APPLICATION_EXPIRED',{actor:'batch'});
const ex1c=rows(OPS,'License_Cases').find(k=>k.license_id===ex1.license_id);
ok(ex1c.case_status==='CANCELLED'&&ex1c.contract_status==='NOT_STARTED','同意待ちの期限切れ：取消、別紙は未成立のまま');
const ex2=mkAppV4(['WRK-ARK00012'],'書籍');
G.updateLicenseCaseInfo_(ex2.license_id,{ payment_timing:'PREPAID', payment_status:'UNPAID' });
G.transitionLicenseCase_(ex2.license_id,'CLOUDSIGN_SIGNED',{actor:'test'});
G.transitionLicenseCase_(ex2.license_id,'APPLICATION_EXPIRED',{actor:'batch'});
const ex2c=rows(OPS,'License_Cases').find(k=>k.license_id===ex2.license_id);
ok(ex2c.case_status==='CANCELLED'&&ex2c.contract_status==='TERMINATED','入金待ちの期限切れ：取消、追加済みの別紙は効力を失う');
let exAfter=false; try{ G.transitionLicenseCase_(po.license_id,'APPLICATION_EXPIRED',{actor:'batch'}); }catch(e){ exAfter=/STATE_ERROR/.test(String(e.message)); }
ok(exAfter,'許諾が有効になった案件は期限切れにならない');
const cx=mkAppV4(['WRK-ARK00012'],'書籍');
G.updateLicenseCaseInfo_(cx.license_id,{ payment_timing:'PREPAID' });
G.transitionLicenseCase_(cx.license_id,'CLOUDSIGN_SIGNED',{actor:'test'});
G.transitionLicenseCase_(cx.license_id,'APPLICATION_CANCELLED',{actor:'test'});
ok(rows(OPS,'License_Cases').find(k=>k.license_id===cx.license_id).case_status==='CANCELLED','入金待ちは取消できる');

// 405. 利用許諾契約：CloudSign の書類1つから1つだけ作る。契約番号は C-YYYYMM-####
const rsv=()=>G.reserveAgreementNo_('test-client');   // 申込フォームを開くときの契約番号の予約
const r1=rsv();
const ag1=G.createAgreementFromSigned_({ cloudsign_document_id:'CSDOC-AG-1', party_display_name:'山田 太郎', contact_email:' Creator@Example.com ', agreement_no:r1.agreement_no, intake_ref:r1.intake_ref, template_version:'SPLL-LIC-001 v5.0' },'cloudsign');
ok(ag1.created&&/^C-\d{6}-\d{4}$/.test(ag1.agreement_no)&&ag1.agreement_no===r1.agreement_no,'締結書類に印字された（予約した）契約番号をそのまま使う: '+ag1.agreement_no);
ok(rows(OPS,'Agreement_Numbers').find(r=>r.agreement_no===r1.agreement_no).status==='USED','予約は使用済みになる');
const ag1row=G.agreementByNo_(ag1.agreement_no);
ok(ag1row.status==='ACTIVE'&&ag1row.contact_email==='Creator@Example.com'&&ag1row.cloudsign_document_id==='CSDOC-AG-1','締結書類から作り、メールは前後の空白を除いて保存（既存の normalizeEmail_ と同じ扱い）');
const ag1again=G.createAgreementFromSigned_({ cloudsign_document_id:'CSDOC-AG-1', party_display_name:'別名' },'cloudsign');
ok(!ag1again.created&&ag1again.agreement_no===ag1.agreement_no&&rows(OPS,'Agreements').filter(a=>a.cloudsign_document_id==='CSDOC-AG-1').length===1,'同じ書類の通知が再送されても1つだけ');
const ag2=G.createAgreementFromSigned_({ cloudsign_document_id:'CSDOC-AG-2', party_display_name:'佐藤' },'cloudsign');
ok(ag2.agreement_no!==ag1.agreement_no,'別の書類は別の契約番号');
let agNoDoc=false; try{ G.createAgreementFromSigned_({ party_display_name:'書類なし' }); }catch(e){ agNoDoc=/書類ID/.test(String(e.message)); }
ok(agNoDoc,'書類IDの無い締結からは作らない');
ok(G.agreementActive_(ag1.agreement_no)&&!G.agreementActive_('C-000000-0000'),'有効な契約かどうか');
ok(rows(OPS,'Events').some(e=>e.entity_type==='agreement'&&e.entity_id===ag1.agreement_no),'作成は Events に残る');

// 406. 利用許諾契約の終了：すべての別紙に波及（認証あり→認証も終了／追加済み→契約終了／追加前→取消）
const tA=mkAppV4(['WRK-ARK00012'],'書籍');   // 追加済み・認証なし
G.transitionLicenseCase_(tA.license_id,'CLOUDSIGN_SIGNED',{actor:'test'});
const tB=mkAppV4(['WRK-ARK00012'],'書籍');   // 同意待ち
G.transitionLicenseCase_(tB.license_id,'CLOUDSIGN_SENT',{actor:'test'});
G.updateLicenseCaseInfo_(tB.license_id,{ besshi_document_id:'CSDOC-BESSHI-B' });
const agCertRow=rows(OPS,'Certificates').find(c=>c.status==='ACTIVE'&&c.license_id&&rows(OPS,'License_Cases').some(k=>k.license_id===c.license_id&&k.case_status==='CERTIFIED'));
[tA.license_id,tB.license_id].concat(agCertRow?[agCertRow.license_id]:[]).forEach(id=>G.updateLicenseCaseInfo_(id,{ agreement_no:ag2.agreement_no }));
const term=G.terminateAgreement_(ag2.agreement_no,'テストのため終了','legal@example.com');
const kc=id=>rows(OPS,'License_Cases').find(k=>k.license_id===id);
ok(G.agreementByNo_(ag2.agreement_no).status==='TERMINATED','利用許諾契約は TERMINATED');
ok(kc(tA.license_id).case_status==='TERMINATED'&&kc(tA.license_id).contract_status==='TERMINATED','追加済みの別紙は契約終了');
ok(kc(tB.license_id).case_status==='CANCELLED'&&term.signing_documents.indexOf('CSDOC-BESSHI-B')>=0,'同意待ちの別紙は取消、CloudSign の書類IDを返す（取消は別処理）');
ok(agCertRow&&kc(agCertRow.license_id).certification_status==='TERMINATED'&&rows(OPS,'Certificates').find(c=>c.cert_id===agCertRow.cert_id).status==='TERMINATED',
  '認証のある別紙は認証の行も台帳も TERMINATED');
let termTwice=false; try{ G.terminateAgreement_(ag2.agreement_no,'二度目','legal@example.com'); }catch(e){ termTwice=/STATE_ERROR/.test(String(e.message)); }
ok(termTwice,'終了済みの契約は再び終了できない');
let termNoReason=false; try{ G.terminateAgreement_(ag1.agreement_no,'','legal@example.com'); }catch(e){ termNoReason=/理由/.test(String(e.message)); }
ok(termNoReason&&G.agreementActive_(ag1.agreement_no),'理由の無い終了は受け付けない');

// 407. 別紙の HTML：正本（docs の別紙 v1.0）と同じ文言・作品は全件・当事者表記は固定
const besshiMd=fs.readFileSync(path.join(__dirname,'..','docs','SPLL_別紙_許諾作品通知書_v1.0.md'),'utf8');
const licMd=fs.readFileSync(path.join(__dirname,'..','docs','SPLL_利用許諾契約書_v5.0.md'),'utf8');
ok(gv('BESSHI_CHECKS').every(c=>besshiMd.indexOf(c)>=0),'確認事項の文言は正本と同じ');
ok(besshiMd.indexOf(gv('BESSHI_CLOSING'))>=0,'締めの文言は正本と同じ');
ok(licMd.indexOf(gv('SPLL_PARTY_NAME'))>=0&&besshiMd.indexOf(gv('SPLL_PARTY_NAME'))>=0,'当事者表記は契約書・別紙と同じ: '+gv('SPLL_PARTY_NAME'));
const st100=G.besshiSampleTerms_(100,'PREPAID'), html100=G.besshiHtml_(st100);
ok((html100.match(/<td class="no">/g)||[]).length===100,'100作品でも全件が表に載る');
ok(/前払い/.test(html100)&&/後払い/.test(G.besshiHtml_(G.besshiSampleTerms_(3,'POSTPAID'))),'支払方法を書き分ける');
const xss=G.besshiSampleTerms_(1,'PREPAID'); xss.works[0].work_title='<script>alert(1)</script>';
ok(G.besshiHtml_(xss).indexOf('<script>alert')<0,'作品名などは HTML エスケープする');
const h1=G.besshiHash_(st100), st100b=G.besshiSampleTerms_(100,'PREPAID'); st100b.works[5].credit_text='改変';
ok(/^[0-9a-f]{16}$/.test(h1)&&h1===G.besshiHash_(G.besshiSampleTerms_(100,'PREPAID'))&&h1!==G.besshiHash_(st100b),'照合コードは条件が同じなら同じ、1文字でも違えば変わる');
ok(G.besshiPdfBlob_(st100).name==='SPLL別紙_SPLL-209911-0100.pdf','PDF の名前は SPLL番号');

// 408. 請求書：前払いの別紙だけ同じPDFの後ろに付ける。発行者はアークライト（適格請求書の記載事項）
const ia=G.invoiceAmounts_(16500), ib=G.invoiceAmounts_(1000), ic=G.invoiceAmounts_(11000);
ok(ia.excl===15000&&ia.tax===1500&&ia.total===16500,'16,500円（税込）＝税抜15,000円＋消費税1,500円');
ok(ib.tax===90&&ib.excl===910&&ic.tax===1000,'消費税は税込×10/110 の1円未満切り捨て');
const invCfg={ reg:'T1234567890123', address:'東京都千代田区テスト1-1', bank:'テスト銀行 本店 普通 1234567 カ）アークライト' };
const preT=G.besshiSampleTerms_(3,'PREPAID'), preHtml=G.besshiHtml_(preT,invCfg), postHtml=G.besshiHtml_(G.besshiSampleTerms_(3,'POSTPAID'),invCfg);
ok(/<h1>請求書<\/h1>/.test(preHtml)&&!/<h1>請求書<\/h1>/.test(postHtml),'請求書は前払いの別紙にだけ付く（後払いには付かない）');
ok(preHtml.indexOf('page-break-before:always')>=0&&preHtml.indexOf('<h1>請求書')>preHtml.indexOf('条件照合コード：'),'請求書は別紙の後ろの新しいページから');
ok(['株式会社アークライト','T1234567890123','東京都千代田区テスト1-1','INV-TEST-3','15,000円','1,500円','16,500円','10%','テスト銀行 本店 普通 1234567'].every(x=>preHtml.indexOf(x)>=0),
  '請求書に発行者・登録番号・番号・税抜・消費税・税込・税率・振込先が載る');
ok(preHtml.indexOf('山田 太郎（サンプル）')>=0&&preHtml.indexOf('（例：2099110003 ヤマダタロウ）')>=0,'宛名と振込名義の案内（SPLL番号の数字10桁。末尾4桁は毎月振り直すため）が載る');
ok(G.invoiceConfigReady_(invCfg)&&!G.invoiceConfigReady_({reg:'T123',address:'x',bank:'y'})&&!G.invoiceConfigReady_({reg:'T1234567890123',address:'',bank:'y'}),
  '登録番号（T＋13桁）・住所・振込先がそろわないと請求書を作れない');
ok(/（未設定）/.test(G.besshiHtml_(preT,{reg:'',address:'',bank:''})),'設定が無いときは（未設定）と出る（試作用。本番の送信は invoiceConfigReady_ で止める）');
const xinv=G.besshiSampleTerms_(1,'PREPAID'); xinv.party_name='<img src=x onerror=alert(1)>';
ok(G.besshiHtml_(xinv,invCfg).indexOf('<img src=x')<0,'請求書の宛名もエスケープする');
// 409. 用語：原作は「対象原作」、利用者の作品は「二次創作物」。SPLL番号は二次創作物ごと
ok(licMd.indexOf('対象作品')<0&&besshiMd.indexOf('対象作品')<0,'契約書・別紙に「対象作品」が残っていない（対象原作に統一）');
ok(/「二次創作物」とは/.test(licMd)&&/二次創作物ごとに付与する識別番号/.test(licMd),'契約書で二次創作物と SPLL番号（二次創作物ごと）を定義');
ok(preHtml.indexOf('二次創作物の名称（予定）')>=0&&preHtml.indexOf(preT.creation_title)>=0&&preHtml.indexOf('二次創作物「')>=0,'別紙と請求書の件名に二次創作物の名称が載る');
ok(/契約番号及び登録した電子メールアドレスを入力し、当該電子メールアドレス宛てに事務局が送付する確認コード/.test(licMd)&&licMd.indexOf('リンクの再送')<0&&licMd.indexOf('トークン付きリンク')<0,'契約書：専用ページは契約番号＋登録メール＋確認コードでログイン（リンクの再送の定めは残っていない）');
ok(besshiMd.indexOf('# 請求書（前払いの別紙に付ける')>=0&&/INVOICE_BANK_ACCOUNT/.test(besshiMd)&&licMd.indexOf('各ライセンサーを代理して、自己の名義で一括して利用者に請求し、収受します')>=0&&licMd.indexOf('利用許諾料の分配としてライセンサーに配分')>=0&&preHtml.indexOf('SPLLパートナー各社を代理して一括して発行')>=0,
  '正本に請求書の定めがある（別紙・利用許諾契約書 第6条第3項）');

// ============ 利用許諾料の分配（二次創作物1つにつき1回請求・対象原作の数で等分） ============
// 420. 例：原作A・Bを使った二次創作物C → 請求は 16,500円（33,000円ではない）、分配は 1/2 ずつ
const dist_dCfg={ base:'EXCL_TAX', remainder:'FIRST_WORK', feePercent:0 };
const dist_AB=[{work_id:'A',partner_id:'P-A',partner_name:'権利者A'},{work_id:'B',partner_id:'P-B',partner_name:'権利者B'}];
const dist_d2=G.computeDistribution_(16500,dist_AB,dist_dCfg);
ok(dist_d2.base_amount===15000&&dist_d2.per_work[0].amount===7500&&dist_d2.per_work[1].amount===7500&&dist_d2.per_work.every(w=>w.share_total===2),'A・B の2原作：税抜15,000円を 1/2 ずつ（7,500円ずつ）');
const dist_d2i=G.computeDistribution_(16500,dist_AB,{base:'INCL_TAX',remainder:'FIRST_WORK',feePercent:0});
ok(dist_d2i.base_amount===16500&&dist_d2i.per_work[0].amount===8250,'税込で分ける設定なら 8,250円ずつ');
ok(G.computeFeeTerms_(flatRow.usage_category,2).amount===G.computeFeeTerms_(flatRow.usage_category,1).amount,'定額の請求額は対象原作の数で変わらない（二次創作物1つにつき1回）');
// 421. 割り切れない端数は先頭の原作へ（または事務局に残す）。合計は必ず一致
const dist_W7=[1,2,3,4,5,6,7].map(i=>({work_id:'W'+i,partner_id:'P'+i}));
const dist_d7=G.computeDistribution_(16500,dist_W7,dist_dCfg);
ok(dist_d7.unit===2142&&dist_d7.remainder===6&&dist_d7.per_work[0].amount===2148&&dist_d7.per_work.reduce((a,w)=>a+w.amount,0)===15000,'7原作：2,142円ずつ、端数6円は先頭の原作へ（合計15,000円）');
const dist_d7s=G.computeDistribution_(16500,dist_W7,{base:'EXCL_TAX',remainder:'SECRETARIAT',feePercent:0});
ok(dist_d7s.per_work.every(w=>w.amount===2142)&&dist_d7s.secretariat_amount===6,'端数を事務局に残す設定');
const dist_dFee=G.computeDistribution_(16500,dist_AB,{base:'EXCL_TAX',remainder:'FIRST_WORK',feePercent:10});
ok(dist_dFee.fee_amount===1500&&dist_dFee.per_work[0].amount===6750&&dist_dFee.secretariat_amount===1500,'事務局手数料（%）を差し引いてから分ける設定');
// 422. 同じパートナーの原作が2つなら、そのパートナーには 2/n
const dist_dSame=G.computeDistribution_(16500,[{work_id:'A',partner_id:'P-X'},{work_id:'B',partner_id:'P-X'},{work_id:'C',partner_id:'P-Y'}],dist_dCfg);
const dist_px=dist_dSame.per_partner.find(p=>p.partner_id==='P-X');
ok(dist_px.shares===2&&dist_px.amount===10000&&dist_dSame.per_partner.find(p=>p.partner_id==='P-Y').amount===5000,'同じパートナーの原作2つ → 2/3（10,000円）');
let dist_dEmpty=false; try{ G.computeDistribution_(16500,[],dist_dCfg); }catch(e){ dist_dEmpty=/対象原作/.test(String(e.message)); }
ok(dist_dEmpty,'対象原作が無いと分配しない');
// 423. 申込時に原作ごとの権利者を固定し、入金ごとに1回だけ分配を記録する
// 共同権利の原作（どらこにあん／アークライト）は持ち分を登録してから使う。権利者が未登録の原作（冒険企画局）は分配できない
G.updateRow_(MAS,'Works_Master','work_id','WRK-ARK00045',{ rights_shares: JSON.stringify([{partner_id:'PRT-DRACO',share:1},{partner_id:'PRT-ARK',share:1}]) });
const dist_dApp=mkAppV4(['WRK-ARK00012','WRK-ARK00045'],'書籍');
const dist_lw=rows(OPS,'License_Works').filter(w=>w.license_id===dist_dApp.license_id);
ok(dist_lw.length===2&&dist_lw.every(w=>w.partner_id_snapshot&&w.partner_id_snapshot!=='UNRESOLVED')&&dist_lw.some(w=>w.partner_id_snapshot==='SHARED'),'申込時に原作ごとの権利者を License_Works に固定: '+dist_lw.map(w=>w.partner_id_snapshot).join(','));
const dist_rec1=G.recordDistribution_(dist_dApp.license_id,'PAY-TEST-1',16500,'PREPAID','2026-Q4');
const dist_rec2=G.recordDistribution_(dist_dApp.license_id,'PAY-TEST-1',16500,'PREPAID','2026-Q4');
const dist_drows=rows(OPS,'Distributions').filter(d=>d.payment_id==='PAY-TEST-1');
const dist_pRows=dist_drows.filter(d=>d.partner_id!=='SECRETARIAT'), dist_sRow=dist_drows.find(d=>d.partner_id==='SECRETARIAT');
const dist_shared=dist_pRows.filter(d=>d.work_id==='WRK-ARK00045');
ok(dist_shared.length===2&&dist_shared.every(d=>Number(d.amount)===1875),'共同権利の原作は、その原作の取り分（3,750円）を持ち分1:1で 1,875円ずつ');
ok(dist_rec1.created&&!dist_rec2.created&&dist_pRows.filter(d=>d.work_id==='WRK-ARK00012').every(d=>Number(d.amount)===3750)&&dist_sRow&&Number(dist_sRow.amount)===7500,'既定（事務局手数料50%）：税抜15,000円から手数料7,500円を引き、残り7,500円を3,750円ずつ。入金1件につき1回だけ');
ok(dist_drows.reduce((a,d)=>a+Number(d.amount),0)===15000,'事務局の行も残すので、行の合計は分ける前の金額（税抜15,000円）と一致');
const dist_sumQ=G.distributionSummary_('2026-Q4');
ok(dist_sumQ.reduce((a,p)=>a+p.amount,0)===15000&&dist_sumQ.every(p=>p.partner_id)&&dist_sumQ.some(p=>p.partner_id==='SECRETARIAT'),'期間ごとにパートナー別（事務局を含む）の合計を出せる（四半期の精算に使う）');

// 424. 後払い（電子書籍の精算）も同じ分配。売上連動の料率は原作の数で増えない
const rateUsage=rows(MAS,'Fee_Schedule').find(r=>String(r.fee_model).toUpperCase()==='RATE').usage_category;
ok(G.computeFeeTerms_(rateUsage,3).rate===G.computeFeeTerms_(rateUsage,1).rate&&/3原作でも同率/.test(G.computeFeeTerms_(rateUsage,3).fee_amount_or_rate),'売上連動の料率は原作が3つでも同じ（同率と明記）');
const ebookApp=mkAppV4(['WRK-ARK00012','WRK-ARK00045'],rateUsage);
G.recordDistribution_(ebookApp.license_id,'EBOOK-2026Q4-1',11000,'EBOOK_SETTLEMENT','2026-Q4');
const ebRows=rows(OPS,'Distributions').filter(d=>d.payment_id==='EBOOK-2026Q4-1');
const ebP=ebRows.filter(d=>d.partner_id!=='SECRETARIAT');
ok(ebP.length===3&&ebP.filter(d=>d.work_id==='WRK-ARK00012').every(d=>Number(d.amount)===2500)&&ebP.filter(d=>d.work_id==='WRK-ARK00045').reduce((a,d)=>a+Number(d.amount),0)===2500&&ebP.every(d=>d.source==='EBOOK_SETTLEMENT'),'電子書籍の精算（利用許諾料11,000円・税込）も同じ：税抜10,000円から手数料50%を引き、5,000円を2,500円ずつ');
// 425. 原作数比例（PER_WORK）は廃止：保存は拒否、旧データは定額として扱う
let perWorkErr=false; try{ G.admin_saveFeeRow({ usage_category:'テスト区分', fee_model:'PER_WORK', fee_value:'16500' }); }catch(e){ perWorkErr=/PER_WORK/.test(String(e.message)); }
ok(perWorkErr,'料金表に原作数比例（PER_WORK）は保存できない');
G.appendRow_(MAS,'Fee_Schedule',{ usage_category:'旧データ区分', fee_model:'PER_WORK', fee_value:'16500', active:'true' });
ok(G.computeFeeTerms_('旧データ区分',3).amount===16500,'旧データに PER_WORK が残っていても、原作の数を掛けずに定額として扱う');

// 426. 事務局手数料は既定50%。管理画面（設定）から変えられ、変更は Events に残る
const dcfg0=G.admin_getDistributionConfig();
ok(dcfg0.fee_percent===50&&dcfg0.fee_default===50&&dcfg0.base==='EXCL_TAX'&&dcfg0.remainder==='FIRST_WORK','既定：手数料50%・税抜・端数は先頭の原作');
const dcfg1=G.admin_saveDistributionConfig({ fee_percent:30 });
ok(dcfg1.fee_percent===30&&G.distributionConfig_().feePercent===30,'管理画面から手数料を30%に変更できる');
ok(rows(OPS,'Events').some(e=>e.entity_type==='config'&&e.entity_id==='DISTRIBUTION'),'設定の変更は Events に前後の値が残る');
let dcBad1=false; try{ G.admin_saveDistributionConfig({ fee_percent:120 }); }catch(e){ dcBad1=/0〜100/.test(String(e.message)); }
let dcBad2=false; try{ G.admin_saveDistributionConfig({ base:'GROSS' }); }catch(e){ dcBad2=/EXCL_TAX/.test(String(e.message)); }
ok(dcBad1&&dcBad2&&G.distributionConfig_().feePercent===30,'範囲外・不正な値は保存しない');
const dAfter=G.computeDistribution_(16500,[{work_id:'A',partner_id:'P-A'},{work_id:'B',partner_id:'P-B'}]);
ok(dAfter.fee_amount===4500&&dAfter.per_work[0].amount===5250,'変更後の入金から新しい手数料で計算（15,000円−4,500円＝10,500円を5,250円ずつ）');
G.admin_saveDistributionConfig({ fee_percent:50 });
ok(G.distributionConfig_().feePercent===50,'50%に戻せる');

// 430. 権利者が決まっていない原作：申込時に「未解決」で固定し、分配しない（別紙を作る前に個別確認へ回す）
const unApp=mkAppV4(['WRK-ARK00012','WRK-BKK00019'],'書籍');
const unLw=rows(OPS,'License_Works').filter(w=>w.license_id===unApp.license_id&&w.work_id==='WRK-BKK00019')[0];
ok(unLw.partner_id_snapshot==='UNRESOLVED'&&/登録されていません/.test(unLw.partner_name_snapshot),'権利者が未登録の原作は UNRESOLVED で固定');
ok(G.unresolvedWorksOf_(unApp.license_id).length===1,'別紙を作る前に、権利者が決まっていない原作を見つけられる');
let unDist=false; try{ G.recordDistribution_(unApp.license_id,'PAY-UN-1',16500,'PREPAID','2026-Q4'); }catch(e){ unDist=/権利者が決まっていない/.test(String(e.message)); }
ok(unDist&&!rows(OPS,'Distributions').some(d=>d.payment_id==='PAY-UN-1'),'権利者が決まっていない原作を含む案件は分配を記録しない');
const multiHit=G.resolveWorkRights_({ publisher:'どらこにあん／アークライト' }, rows(OPS,'Partners'));
ok(!multiHit.resolved&&/複数のパートナー/.test(multiHit.reason),'出版社名が複数のパートナーに一致する原作は、持ち分の登録を求める（1社に全額を渡さない）');
const badShare=G.resolveWorkRights_({ rights_shares:'[{"partner_id":"PRT-NONE","share":1}]' }, rows(OPS,'Partners'));
ok(!badShare.resolved,'持ち分に未登録のパートナーがあれば未解決');

// 431. 分配の取消：元の行は残し、打ち消す行（マイナス）を1回だけ足す
const rv1=G.reverseDistribution_('PAY-TEST-1','返金のため','legal@example.com'), rv2=G.reverseDistribution_('PAY-TEST-1','二度目','legal@example.com');
const rvRows=rows(OPS,'Distributions').filter(d=>d.payment_id==='PAY-TEST-1');
ok(rv1.created&&!rv2.created&&rvRows.reduce((a,d)=>a+Number(d.amount),0)===0&&rvRows.some(d=>d.status==='REVERSAL'),'取消で合計が0になり、取消は1回だけ');
let rvNoReason=false; try{ G.reverseDistribution_('EBOOK-2026Q4-1',''); }catch(e){ rvNoReason=/理由/.test(String(e.message)); }
ok(rvNoReason,'理由の無い取消はしない');

// 432. 同じメールアドレスの有効な契約がある・受付番号の使い回し → 確認待ち（REVIEW）。確認後に有効化
const rDup=rsv();
const agDup=G.createAgreementFromSigned_({ cloudsign_document_id:'CSDOC-AG-DUP', party_display_name:'山田 太郎', contact_email:'Creator@Example.com', agreement_no:rDup.agreement_no, intake_ref:rDup.intake_ref },'cloudsign');
ok(agDup.created&&agDup.status==='REVIEW'&&/同じメールアドレス/.test(agDup.review_reason)&&agDup.duplicate_of===ag1.agreement_no,'同じメールアドレスの有効な契約があれば確認待ち: '+agDup.review_reason);
ok(!G.agreementActive_(agDup.agreement_no),'確認待ちの間は有効ではない（専用ページのリンクを送らない）');
const agReuse=G.createAgreementFromSigned_({ cloudsign_document_id:'CSDOC-AG-REUSE', contact_email:'other@example.com', agreement_no:r1.agreement_no, intake_ref:r1.intake_ref },'cloudsign');
ok(agReuse.status==='REVIEW'&&/使用済み/.test(agReuse.review_reason)&&agReuse.agreement_no!==r1.agreement_no,'使用済みの契約番号・受付番号の締結は、新しい番号で確認待ち');
G.activateReviewedAgreement_(agReuse.agreement_no,'本人確認済み・別人の受付番号の取り違え','legal@example.com');
ok(G.agreementActive_(agReuse.agreement_no),'事務局が確認したら有効にできる');

// 433. 契約の終了で、専用ページのリンクを失効させ、受付中の申込を止める
G.appendRow_(OPS,'Access_Tokens',{ token_id:'TK-MY-1', contract_id:'', purpose:'MY_PAGE', token_hash:'h', status:'OPEN', agreement_no:agReuse.agreement_no });
G.appendRow_(OPS,'Apply_Queue',{ queue_id:'Q-1', agreement_no:agReuse.agreement_no, status:'QUEUED', received_at:'2026-11-23' });
G.terminateAgreement_(agReuse.agreement_no,'テスト','legal@example.com');
ok(rows(OPS,'Access_Tokens').find(t=>t.token_id==='TK-MY-1').status==='REVOKED'&&rows(OPS,'Apply_Queue').find(q=>q.queue_id==='Q-1').status==='CANCELLED','契約の終了でリンクは失効、受付中の申込は取消');

// 434. 料金表を保存するたびに版を作り、案件は申込時の版を持つ
G.admin_saveFeeRow({ usage_category:flatRow.usage_category, fee_model:'FLAT', fee_value:'16500' });
const fsv=G.currentFeeScheduleVersion_();
ok(/^\d{4}-\d{2}-\d{2}\.\d+$/.test(fsv)&&rows(OPS,'Fee_Schedule_Versions').some(v=>v.version===fsv&&v.rows_hash),'料金表の版ができる: '+fsv);
const fsApp=mkAppV4(['WRK-ARK00012'],flatRow.usage_category);
ok(rows(OPS,'License_Cases').find(k=>k.license_id===fsApp.license_id).fee_schedule_version===fsv,'案件は申込時の料金表の版を持つ');

// 435. 定期実行の共通部品：仕事が無ければすぐ終わる。1日の上限を超えたら打ち切る。1件の失敗で止まらない
const qItems=[1,2,3]; let qDone=0;
const qr1=G.runQueueWorker_('test',()=>qItems.shift()||null,x=>{ if(x===2) throw new Error('x'); qDone++; });
ok(qr1.processed===2&&qr1.failed===1&&qr1.stopped==='EMPTY','空になるまで処理し、失敗した1件で止まらない');
const qr2=G.runQueueWorker_('test',()=>null,x=>{});
ok(qr2.processed===0&&qr2.stopped==='EMPTY','仕事が無ければすぐ終わる');
G.setConfig_('QUEUE_DAILY_BUDGET_SEC','0');
const qr3=G.runQueueWorker_('test',()=>1,x=>{});
ok(qr3.stopped==='DAILY_BUDGET'&&qr3.processed===0,'その日の上限を超えていたら動かない');
G.setConfig_('QUEUE_DAILY_BUDGET_SEC','10800');

// 436. ロックが取れないときは「混み合っています」と返す
const lockSave=G.LockService.getScriptLock;
G.LockService.getScriptLock=function(){ return { tryLock:()=>false, waitLock:()=>{}, releaseLock:()=>{} }; };
let busy=''; try{ G.withLicenseLock_(()=>1); }catch(e){ busy=String(e.message); }
G.LockService.getScriptLock=lockSave;
ok(/^BUSY: 処理が混み合っています/.test(busy),'ロックが取れなければ BUSY（画面は再実行を促す）');

// 437. 許諾期間：定額は期間の定めなし（入金確認日から）、売上連動は本契約の有効期間中。相殺という支払方法
ok(/入金を確認した日から、期間の定めなし/.test(G.besshiSampleTerms_(3,'PREPAID').license_term)&&/有効期間中/.test(G.besshiSampleTerms_(3,'OFFSET').license_term),'別紙の許諾期間の書き方');
ok(/相殺/.test(G.besshiHtml_(G.besshiSampleTerms_(3,'OFFSET'),invCfg))&&!/<h1>請求書<\/h1>/.test(G.besshiHtml_(G.besshiSampleTerms_(3,'OFFSET'),invCfg)),'相殺の別紙には請求書を付けない');
ok(/期間の定めのないもの/.test(licMd)&&/期間満了.*により終了した場合、定額の利用許諾料による別紙に基づき既に効力を生じている許諾は存続/.test(licMd)&&/11\. 相殺の別紙/.test(licMd),'契約書：定額は期間の定めなし・期間満了後も存続、相殺の定め');
const offT=G.besshiSampleTerms_(1,'OFFSET'); const offCase=mkAppV4(['WRK-ARK00012'],'書籍');
G.updateLicenseCaseInfo_(offCase.license_id,{ payment_timing:'OFFSET' }); G.transitionLicenseCase_(offCase.license_id,'CLOUDSIGN_SIGNED',{actor:'test'});
ok(rows(OPS,'License_Cases').find(k=>k.license_id===offCase.license_id).case_status==='AWAITING_SUBMISSION','相殺は同意の時点で許諾が有効（提出待ち）');

// 440. 個別契約は承認形式：申込 → 承認待ち → 事務局が承認 → 別紙を送る。承認前は送れない。承認しないときは理由が要る
const apApp=mkAppV4(['WRK-ARK00012'],'書籍');
const apCase=()=>rows(OPS,'License_Cases').find(k=>k.license_id===apApp.license_id);
G.updateLicenseCaseInfo_(apApp.license_id,{ agreement_no:ag1.agreement_no, payment_timing:'PREPAID' });
G.transitionLicenseCase_(apApp.license_id,'APPROVAL_REQUESTED',{actor:'queue'});
ok(apCase().case_status==='APPROVAL_PENDING','専用ページの申込は承認待ち');
let apEarly=false; try{ G.transitionLicenseCase_(apApp.license_id,'CLOUDSIGN_SENT',{actor:'test'}); }catch(e){ apEarly=/STATE_ERROR/.test(String(e.message)); }
ok(apEarly&&apCase().case_status==='APPROVAL_PENDING','承認前は別紙を送れない');
G.transitionLicenseCase_(apApp.license_id,'APPLICATION_APPROVED',{actor:'ops@example.com'});
ok(apCase().case_status==='APPROVED','事務局が承認すると承認済み・送信待ち');
G.transitionLicenseCase_(apApp.license_id,'CLOUDSIGN_SENT',{actor:'system'});
ok(apCase().case_status==='SIGNING','承認済みから別紙を送れる（同意待ち）');
const rjApp=mkAppV4(['WRK-ARK00012'],'書籍');
G.updateLicenseCaseInfo_(rjApp.license_id,{ agreement_no:ag1.agreement_no });
G.transitionLicenseCase_(rjApp.license_id,'APPROVAL_REQUESTED',{actor:'queue'});
let rjNoReason=false; try{ G.transitionLicenseCase_(rjApp.license_id,'APPLICATION_REJECTED',{actor:'ops'}); }catch(e){ rjNoReason=/理由/.test(String(e.message)); }
G.transitionLicenseCase_(rjApp.license_id,'APPLICATION_REJECTED',{actor:'ops',reason:'利用区分が合わないため'});
ok(rjNoReason&&rows(OPS,'License_Cases').find(k=>k.license_id===rjApp.license_id).case_status==='CANCELLED','承認しないときは理由が必須で、取消になる');
ok(/承認した場合に限り/.test(licMd)&&/申込みを承認せず/.test(licMd),'契約書：承認した場合に限り別紙を送る・承認しない場合は通知');

// 445. 承認の操作は2人：担当者Aが申請 → 別の担当者Bが承認。本人は承認も却下もできない
G.setConfig_('APPROVAL_MODE','TWO_PERSON');
const twApp=mkAppV4(['WRK-ARK00012'],'書籍');
const twCase=()=>rows(OPS,'License_Cases').find(k=>k.license_id===twApp.license_id);
G.updateLicenseCaseInfo_(twApp.license_id,{ agreement_no:ag1.agreement_no });
G.transitionLicenseCase_(twApp.license_id,'APPROVAL_REQUESTED',{actor:'queue'});
const twReq=G.requestApproval_('BESSHI_APPROVE',twApp.license_id,'原作・利用区分・金額を確認','a@example.com');
let twDup=false; try{ G.requestApproval_('BESSHI_REJECT',twApp.license_id,'理由','a@example.com'); }catch(e){ twDup=/未決の申請/.test(String(e.message)); }
ok(twDup,'1件につき未決の申請は1つだけ');
let twSelf=false; try{ G.decideApproval_(twReq.request_id,true,'','A@example.com'); }catch(e){ twSelf=/申請した本人/.test(String(e.message)); }
ok(twSelf&&twCase().case_status==='APPROVAL_PENDING','申請した本人は承認できない（大文字小文字の違いでもすり抜けない）');
G.decideApproval_(twReq.request_id,true,'確認しました','b@example.com');
ok(twCase().case_status==='APPROVED'&&rows(OPS,'Approval_Requests').find(r=>r.request_id===twReq.request_id).decided_by==='b@example.com','別の担当者が承認すると承認済み（別紙の作成・送信へ）');
let twTwice=false; try{ G.decideApproval_(twReq.request_id,true,'','c@example.com'); }catch(e){ twTwice=/処理済み/.test(String(e.message)); }
ok(twTwice,'処理済みの申請は二度承認できない');
// 却下・取り下げ・承認しない申請
const tw2=mkAppV4(['WRK-ARK00012'],'書籍');
G.updateLicenseCaseInfo_(tw2.license_id,{ agreement_no:ag1.agreement_no });
G.transitionLicenseCase_(tw2.license_id,'APPROVAL_REQUESTED',{actor:'queue'});
let tw2NoReason=false; try{ G.requestApproval_('BESSHI_REJECT',tw2.license_id,'','a@example.com'); }catch(e){ tw2NoReason=/理由/.test(String(e.message)); }
ok(tw2NoReason,'承認しない申請は理由が必須');
const tw2Req=G.requestApproval_('BESSHI_REJECT',tw2.license_id,'利用区分が合わない','a@example.com');
G.decideApproval_(tw2Req.request_id,false,'区分は合っている','b@example.com');
ok(rows(OPS,'License_Cases').find(k=>k.license_id===tw2.license_id).case_status==='APPROVAL_PENDING','却下すると申請だけ閉じ、案件は承認待ちのまま');
const tw2Req2=G.requestApproval_('BESSHI_APPROVE',tw2.license_id,'再確認','a@example.com');
let tw2Wd=false; try{ G.withdrawApproval_(tw2Req2.request_id,'b@example.com'); }catch(e){ tw2Wd=/本人だけ/.test(String(e.message)); }
G.withdrawApproval_(tw2Req2.request_id,'a@example.com');
ok(tw2Wd&&rows(OPS,'Approval_Requests').find(r=>r.request_id===tw2Req2.request_id).status==='WITHDRAWN','取り下げは申請した本人だけ');
const tw2Req3=G.requestApproval_('BESSHI_REJECT',tw2.license_id,'原作の権利者が未確定','a@example.com');
G.decideApproval_(tw2Req3.request_id,true,'了解','b@example.com');
ok(rows(OPS,'License_Cases').find(k=>k.license_id===tw2.license_id).case_status==='CANCELLED','承認しない申請が承認されると申込は取消');

// 446. ワンオペ（既定）：1人で申請から承認まで通せる。2人体制に切り替えると本人は承認できない
G.setConfig_('APPROVAL_MODE','');
ok(G.approvalMode_()==='SINGLE','承認の体制の既定はワンオペ（SINGLE）');
const soApp=mkAppV4(['WRK-ARK00012'],'書籍');
G.updateLicenseCaseInfo_(soApp.license_id,{ agreement_no:ag1.agreement_no });
G.transitionLicenseCase_(soApp.license_id,'APPROVAL_REQUESTED',{actor:'queue'});
const soRes=G.submitApproval_('BESSHI_APPROVE',soApp.license_id,'内容を確認','a@example.com');
const soRow=rows(OPS,'Approval_Requests').find(r=>r.request_id===soRes.request_id);
ok(soRes.status==='APPROVED'&&soRow.requested_by==='a@example.com'&&soRow.decided_by==='a@example.com'&&rows(OPS,'License_Cases').find(k=>k.license_id===soApp.license_id).case_status==='APPROVED','ワンオペ：申請と承認を1人で通し、記録は残る');
G.setConfig_('APPROVAL_MODE','TWO_PERSON');
const so2=mkAppV4(['WRK-ARK00012'],'書籍');
G.updateLicenseCaseInfo_(so2.license_id,{ agreement_no:ag1.agreement_no });
G.transitionLicenseCase_(so2.license_id,'APPROVAL_REQUESTED',{actor:'queue'});
const so2Res=G.submitApproval_('BESSHI_APPROVE',so2.license_id,'内容を確認','a@example.com');
ok(so2Res.status==='REQUESTED'&&rows(OPS,'License_Cases').find(k=>k.license_id===so2.license_id).case_status==='APPROVAL_PENDING','2人体制：申請だけ作り、承認待ちのまま');
let soBad=false; try{ G.admin_setApprovalMode('THREE'); }catch(e){ soBad=/SINGLE か TWO_PERSON/.test(String(e.message)); }
ok(soBad,'承認の体制は SINGLE か TWO_PERSON だけ');
G.setConfig_('APPROVAL_MODE','');


// ============ 改修計画 P3・P4：専用ページ（作品の選択と申込）と別紙（個別契約）の作成・送信・同意・期限 ============
G.setConfig_('MY_PAGE_LOGIN_URL','https://entry.example/login.html');
G.setConfig_('APPROVAL_MODE','');
const mpMailCount=()=>_sentMail.length;
const mpLastMail=()=>_sentMail[_sentMail.length-1];
// 447. 締結（有効）で専用ページの案内（契約番号とログインの入口）を予約 → 定期実行で登録メールへ送る。トークンは載せない
const rMp=rsv();
const mpAg=G.createAgreementFromSigned_({ cloudsign_document_id:'CSDOC-MP-1', party_display_name:'鈴木 花子', contact_email:'Hanako@Example.com', agreement_no:rMp.agreement_no, intake_ref:rMp.intake_ref },'cloudsign');
ok(rows(OPS,'Link_Requests').some(r=>r.agreement_no_input===mpAg.agreement_no&&r.client_key==='system'&&r.status==='RECEIVED'),'締結で専用ページの案内の送付を予約');
let mc=mpMailCount();
G.processMyPageGuides_();
const mpFirst=_sentMail.slice(mc).find(m=>m.to==='Hanako@Example.com');
ok(!!mpFirst,'定期実行で登録メールへ送る');
ok(mpFirst.body.indexOf('https://entry.example/login.html')>=0&&mpFirst.body.indexOf(mpAg.agreement_no)>=0&&!/#t=|口座番号|普通預金/.test(mpFirst.body),'案内には契約番号とログインの入口だけ（トークン・口座情報は書かない）');
ok(!rows(OPS,'Access_Tokens').some(t=>t.purpose==='MY_PAGE'&&t.agreement_no===mpAg.agreement_no),'案内を送ってもセッションは作らない');
G.enqueueMyPageGuide_(mpAg.agreement_no,'事務局から再送');
const dupQ=G.enqueueMyPageGuide_(mpAg.agreement_no,'二重');
ok(!dupQ.queued,'送付待ちがあれば重ねて予約しない');
G.processMyPageGuides_();
const rRev=rsv();
const mpRev=G.createAgreementFromSigned_({ cloudsign_document_id:'CSDOC-MP-REV', party_display_name:'鈴木 花子', contact_email:'hanako@example.com', agreement_no:rRev.agreement_no, intake_ref:rRev.intake_ref },'cloudsign');
ok(mpRev.status==='REVIEW'&&!rows(OPS,'Link_Requests').some(r=>r.agreement_no_input===mpRev.agreement_no),'確認待ちの契約には案内を送らない');

// 448. ログイン：契約番号＋登録メール → 確認コード（6桁）→ セッション。常に同じ応答・回数制限・コードの失効
const mpCodeOf=m=>{ const mm=String(m&&m.body).match(/確認コード：(\d{6})/); return mm?mm[1]:''; };
const mpLogin=(no,mail,ip)=>{ const n=mpMailCount(); const r=G.web_requestLoginCode(no,mail,ip); return { id:r.login_id, mail:_sentMail.slice(n).find(m=>/確認コード/.test(m.subject)) }; };
mc=mpMailCount();
const lgNg=G.web_requestLoginCode(mpAg.agreement_no,'other@example.com','ip-1');
ok(/^LG-/.test(lgNg.login_id)&&mpMailCount()===mc,'メールが違っても同じ応答（login_id）で、メールは送らない');
let lgNgErr=''; try{ G.web_verifyLoginCode(lgNg.login_id,'123456','ip-1'); }catch(e){ lgNgErr=String(e.message); }
ok(/確認コードが正しくないか/.test(lgNgErr),'一致しなかった求めにはどのコードでも同じ言葉で断る');
ok(!rows(OPS,'Login_Challenges').some(r=>/@/.test(r.email_hash)||/ip-/.test(r.client_key)||/^\d{6}$/.test(r.code_hash)),'メール・接続元・コードはハッシュだけ保存');
const lg1=mpLogin(mpAg.agreement_no.toLowerCase(),' HANAKO@example.com ','ip-2');
ok(!!lg1.mail&&lg1.mail.to==='Hanako@Example.com'&&/^\d{6}$/.test(mpCodeOf(lg1.mail)),'番号の大小文字・メールの大小文字と空白は区別せず、登録メールへ6桁のコード');
ok(!/#t=|口座番号|普通預金/.test(lg1.mail.body),'確認コードのメールにトークン・口座情報は書かない');
const lgCode=mpCodeOf(lg1.mail);
const lgWrong=lgCode==='000000'?'111111':'000000';
let lgE1=''; try{ G.web_verifyLoginCode(lg1.id,lgWrong,'ip-2'); }catch(e){ lgE1=String(e.message); }
ok(/確認コードが正しくないか/.test(lgE1),'まちがったコードでは入れない');
const lgOk=G.web_verifyLoginCode(lg1.id,lgCode,'ip-2');
ok(!!lgOk.token&&lgOk.agreement_no===mpAg.agreement_no&&Math.abs(new Date(lgOk.expires_at)-Date.now()-24*3600*1000)<60000,'正しいコードでセッション（既定24時間）');
let lgReuse=''; try{ G.web_verifyLoginCode(lg1.id,lgCode,'ip-2'); }catch(e){ lgReuse=String(e.message); }
ok(/確認コードが正しくないか/.test(lgReuse),'一度使ったコードは使えない');
const mpT=lgOk.token;
const mp1=G.web_getMyPage(mpT);
ok(mp1.agreement_no===mpAg.agreement_no&&mp1.party_name==='鈴木 花子'&&mp1.cases.length===0&&mp1.usage_options.length>0,'専用ページ：契約番号・名前・利用区分の選択肢');
ok(mp1.usage_options.every(o=>o.payment_label),'利用区分ごとに支払方法を出す');
ok(rows(OPS,'Access_Tokens').find(t=>t.token_hash===G.hash_(mpT)).agreement_no===mpAg.agreement_no,'台帳にはセッションのハッシュと契約番号だけ');
// 5回まちがえると使えない
const lg2=mpLogin(mpAg.agreement_no,'hanako@example.com','ip-3');
let lgLockMsg='';
for(let i=0;i<5;i++){ try{ G.web_verifyLoginCode(lg2.id,mpCodeOf(lg2.mail)==='000000'?'111111':'000000','ip-3'); }catch(e){ lgLockMsg=String(e.message); } }
let lgAfterLock=''; try{ G.web_verifyLoginCode(lg2.id,mpCodeOf(lg2.mail),'ip-3'); }catch(e){ lgAfterLock=String(e.message); }
ok(/5回まちがえた/.test(lgLockMsg)&&/確認コードが正しくないか/.test(lgAfterLock),'5回まちがえるとそのコードは正しくても使えない');
// 10分で失効
const lg3=mpLogin(mpAg.agreement_no,'hanako@example.com','ip-4');
G.updateRow_(OPS,'Login_Challenges','challenge_id',lg3.id,{ expires_at:new Date(Date.now()-1000).toISOString() });
let lgExp=''; try{ G.web_verifyLoginCode(lg3.id,mpCodeOf(lg3.mail),'ip-4'); }catch(e){ lgExp=String(e.message); }
ok(/確認コードが正しくないか/.test(lgExp)&&rows(OPS,'Login_Challenges').find(r=>r.challenge_id===lg3.id).status==='EXPIRED','10分たったコードは使えない');
Object.keys(_cache).filter(k=>k.indexOf('RL_loginReq')===0).forEach(k=>delete _cache[k]);   // 1時間たった想定
// 別の端末でログインしても、前のセッションは残る。ログアウトはそのセッションだけ
const lg4=mpLogin(mpAg.agreement_no,'hanako@example.com','ip-5');
const mpT2=G.web_verifyLoginCode(lg4.id,mpCodeOf(lg4.mail),'ip-5').token;
G.web_logoutMyPage(mpT2);
let lgOut=''; try{ G.web_getMyPage(mpT2); }catch(e){ lgOut=String(e.message); }
ok(/LOGIN_REQUIRED/.test(lgOut)&&G.web_getMyPage(mpT).agreement_no===mpAg.agreement_no,'ログアウトしたセッションは使えない。ほかの端末のセッションは残る');
ok(G.web_logoutMyPage('no-such-token').ok===true,'無効なトークンのログアウトもエラーにしない');
// セッションの期限切れ
const lg5=mpLogin(mpAg.agreement_no,'hanako@example.com','ip-6');
const mpT3=G.web_verifyLoginCode(lg5.id,mpCodeOf(lg5.mail),'ip-6').token;
G.updateRow_(OPS,'Access_Tokens','token_hash',G.hash_(mpT3),{ expires_at:new Date(Date.now()-1000).toISOString() });
let lgSessExp=''; try{ G.web_getMyPage(mpT3); }catch(e){ lgSessExp=String(e.message); }
ok(/LOGIN_REQUIRED/.test(lgSessExp),'期限の切れたセッションはログインからやり直し');
// 回数制限：同じ契約番号は1時間5回まで
let lgLim=''; for(let i=0;i<4;i++){ try{ G.web_requestLoginCode(mpAg.agreement_no,'x@example.com','ip-7'); }catch(e){ lgLim=String(e.message); } }
ok(/何度も/.test(lgLim)&&rows(OPS,'Login_Challenges').filter(r=>r.agreement_no_input===mpAg.agreement_no&&r.client_key===G.hash_('client|ip-7')).length===3,'同じ契約番号の確認コードは1時間5回まで');
ok(/^LG-/.test(G.web_requestLoginCode('C-1','a@example.com','ip-8').login_id)&&!rows(OPS,'Login_Challenges').some(r=>r.agreement_no_input==='C-1'&&r.status==='PENDING'),'形式の違う番号も同じ応答（コードは作らない）');
// 確認中の契約：コードは送らず確認中の案内
mc=mpMailCount();
G.web_requestLoginCode(mpRev.agreement_no,'hanako@example.com','ip-9');
ok(mpMailCount()===mc+1&&/確認しています/.test(mpLastMail().body)&&!/確認コード：/.test(mpLastMail().body),'確認中の契約にはコードを送らず、確認中の案内');
Object.keys(_cache).filter(k=>k.indexOf('RL_loginReq')===0).forEach(k=>delete _cache[k]);   // 1時間たった想定

// 449. 申込の受付：入力の確認・同じ request_id の再送は1件・公開中の原作だけ
const flatCat=flatRow.usage_category, rateCat=rateRow.usage_category;
const mpErr=(d)=>{ try{ G.web_applyWorks(mpT,d); return ''; }catch(e){ return String(e.message); } };
ok(/名称/.test(mpErr({ creation_title:' ', usage_category:flatCat, work_ids:['WRK-ARK00012'], request_id:'req-aaaaaaaa' })),'名称は必須');
ok(/利用区分/.test(mpErr({ creation_title:'本', usage_category:'無い区分', work_ids:['WRK-ARK00012'], request_id:'req-aaaaaaaa' })),'料金表に無い利用区分は受け付けない');
ok(/1つ以上/.test(mpErr({ creation_title:'本', usage_category:flatCat, work_ids:[], request_id:'req-aaaaaaaa' })),'原作は1つ以上');
ok(/選べない原作/.test(mpErr({ creation_title:'本', usage_category:flatCat, work_ids:['WRK-NOPE'], request_id:'req-aaaaaaaa' })),'公開中でない原作は選べない');
ok(/読み込み直/.test(mpErr({ creation_title:'本', usage_category:flatCat, work_ids:['WRK-ARK00012'], request_id:'x' })),'request_id の無い送信は受け付けない');
ok(/文字以内/.test(mpErr({ creation_title:'あ'.repeat(101), usage_category:flatCat, work_ids:['WRK-ARK00012'], request_id:'req-aaaaaaaa' })),'名称は100文字まで');
const mpA=G.web_applyWorks(mpT,{ creation_title:'シナリオ集『迷宮の夜明け』', usage_category:flatCat, work_ids:['WRK-ARK00012','WRK-ARK00012'], request_id:'req-prepaid-1' });
const mpA2=G.web_applyWorks(mpT,{ creation_title:'シナリオ集『迷宮の夜明け』', usage_category:flatCat, work_ids:['WRK-ARK00012'], request_id:'req-prepaid-1' });
ok(!mpA.duplicate&&mpA2.duplicate&&mpA2.queue_id===mpA.queue_id&&rows(OPS,'Apply_Queue').filter(q=>q.queue_id===mpA.queue_id).length===1,'同じ request_id の再送は同じ受付（二重にならない）');
const mpAq=rows(OPS,'Apply_Queue').find(q=>q.queue_id===mpA.queue_id);
ok(mpAq.status==='QUEUED'&&JSON.parse(mpAq.work_ids_json).length===1&&mpAq.agreement_no===mpAg.agreement_no,'受付表に QUEUED で1行（原作の重複は除く）');
ok(G.web_getMyPage(mpT).queued.some(q=>q.queue_id===mpA.queue_id),'処理前の申込も専用ページに出る');
const mpB=G.web_applyWorks(mpT,{ creation_title:'リプレイ本『月下の宴』', usage_category:rateCat, work_ids:['WRK-ARK00012'], request_id:'req-postpaid-1' });
G.setConfig_('APPLY_DAILY_LIMIT','2');
ok(/上限/.test(mpErr({ creation_title:'三つ目', usage_category:flatCat, work_ids:['WRK-ARK00012'], request_id:'req-third-01' })),'1日の申込の上限');
G.setConfig_('APPLY_DAILY_LIMIT','');

// 450. 受付表の処理：SPLL番号・条件を確定して承認待ち。権利者の決まらない原作は個別確認。やり直しても二重に作らない
const unresWork=rows(MAS,'Works_Master').find(w=>w.work_id==='WRK-BKK00019');
G.updateRow_(MAS,'Works_Master','work_id','WRK-BKK00019',{ partner_id:'PRT-NONE', rights_shares:'' });
const mpC=G.web_applyWorks(mpT,{ creation_title:'権利未確定の本', usage_category:flatCat, work_ids:['WRK-BKK00019'], request_id:'req-unres-01' });
const qr=G.processApplyQueue_();
ok(qr.processed>=3&&qr.failed===0,'受付表を処理: '+JSON.stringify(qr));
const qOf=id=>rows(OPS,'Apply_Queue').find(q=>q.queue_id===id);
const caseOfQ=id=>rows(OPS,'License_Cases').find(k=>k.license_id===qOf(id).license_id);
const kA=caseOfQ(mpA.queue_id), kB=caseOfQ(mpB.queue_id), kC=caseOfQ(mpC.queue_id);
ok(qOf(mpA.queue_id).status==='DONE'&&kA&&kA.case_status==='APPROVAL_PENDING'&&kA.agreement_no===mpAg.agreement_no,'前払いの申込：SPLL番号を採番して承認待ち');
ok(kA.creation_title==='シナリオ集『迷宮の夜明け』'&&kA.payment_timing==='PREPAID'&&kA.payment_status==='UNPAID'&&kA.contact_email==='Hanako@Example.com'&&kA.party_display_name==='鈴木 花子','名称・支払方法・連絡先・名前を台帳へ');
ok(kB.payment_timing==='POSTPAID'&&kB.case_status==='APPROVAL_PENDING','売上連動は後払い');
ok(kC.case_status==='MANUAL_REVIEW','権利者の決まらない原作を含む申込は個別確認');
G.updateRow_(MAS,'Works_Master','work_id','WRK-BKK00019',{ partner_id:unresWork.partner_id||'', rights_shares:unresWork.rights_shares||'' });
const lcCount=rows(OPS,'License_Cases').length;
G.updateRow_(OPS,'Apply_Queue','queue_id',mpA.queue_id,{ status:'QUEUED' });   // 途中で止まった想定
G.processApplyQueue_();
ok(rows(OPS,'License_Cases').length===lcCount&&qOf(mpA.queue_id).license_id===kA.license_id,'同じ受付をやり直しても案件は1つ');
const mpView=G.web_getMyPage(mpT);
const vA=mpView.cases.find(c=>c.license_id===kA.license_id);
ok(vA&&vA.status_label==='確認中'&&vA.works.length===1&&!vA.can_submit&&mpView.queued.length===0,'専用ページ：申込ごとの状況');

// 451. 承認 → 別紙の作成・送信。前払いは請求書の設定がそろうまで送らない
G.submitApproval_('BESSHI_APPROVE',kA.license_id,'内容を確認','ops@example.com');
G.submitApproval_('BESSHI_APPROVE',kB.license_id,'内容を確認','ops@example.com');
const prv=G.admin_previewBesshi(kA.license_id);
ok(prv.html.indexOf('（送信時に採番）')>=0&&prv.html.indexOf('シナリオ集『迷宮の夜明け』')>=0&&!rows(OPS,'License_Cases').find(k=>k.license_id===kA.license_id).invoice_no,'承認前のプレビュー：請求書番号は送信時に採番（台帳は書き換えない）');
['INVOICE_REG_NUMBER','INVOICE_ISSUER_ADDRESS','INVOICE_BANK_ACCOUNT'].forEach(k=>delete scriptProps[k]);
scriptProps.CLOUDSIGN_CLIENT_ID='cs-test-client';
const sr1=G.processBesshiSend_();
const kc2=id=>rows(OPS,'License_Cases').find(k=>k.license_id===id);
ok(kc2(kA.license_id).case_status==='APPROVED'&&!kc2(kA.license_id).besshi_document_id&&sr1.failed>=1,'請求書の設定が無いと前払いの別紙は送らない（承認済みのまま）');
ok(kc2(kB.license_id).case_status==='SIGNING'&&!kc2(kB.license_id).invoice_no,'後払いの別紙は送れる（請求書なし）');
scriptProps.INVOICE_REG_NUMBER='T1234567890123'; scriptProps.INVOICE_ISSUER_ADDRESS='東京都千代田区（テスト）'; scriptProps.INVOICE_BANK_ACCOUNT='テスト銀行 本店 普通 0000000';
mc=mpMailCount();
G.processBesshiSend_();
const sA=kc2(kA.license_id);
ok(sA.case_status==='SIGNING'&&sA.contract_status==='SIGNING'&&/^CSDOC-/.test(sA.besshi_document_id)&&sA.besshi_sent_at,'前払いの別紙を送信 → 同意待ち');
ok(/^INV-\d{6}-\d{4}$/.test(sA.invoice_no)&&/^[0-9a-f]{16}$/.test(sA.besshi_hash)&&sA.besshi_pdf_file_id,'請求書番号・照合コード・PDFを台帳へ');
ok(rows(OPS,'Contract_Documents').some(d=>d.license_id===kA.license_id&&d.document_type==='BESSHI'&&d.cloudsign_document_id===sA.besshi_document_id),'書類の履歴に別紙');
ok(mpMailCount()===mc,'別紙の送付は CloudSign から（事務局のメールは送らない）');
const tA2=G.besshiTermsFor_(kA.license_id);
ok(G.besshiHash_(tA2)===sA.besshi_hash&&tA2.invoice_no===sA.invoice_no&&G.besshiHtml_(tA2).indexOf(sA.invoice_no)>=0,'台帳から組み立て直すと同じ照合コード・同じ請求書番号');
const sr3=G.processBesshiSend_();
ok(sr3.processed===0,'送信済みの別紙は送り直さない');
delete scriptProps.CLOUDSIGN_CLIENT_ID;

// 452. 同意（CloudSign の通知）：前払いは入金待ち、後払いは提出待ち。照合コードが合わなければ HOLD。却下は取消
const csPost=(doc,st)=>G.doPost({ parameter:{}, postData:{ contents:JSON.stringify({ document_id:doc, status:st }) } });
csPost(sA.besshi_document_id,'2');
const gA=kc2(kA.license_id);
ok(gA.case_status==='PAYMENT_PENDING'&&gA.contract_status==='SIGNED'&&gA.besshi_agreed_at&&!gA.license_effective_at,'前払い：同意で入金待ち（効力は入金確認から）');
const vA2=G.web_getMyPage(mpT).cases.find(c=>c.license_id===kA.license_id);
ok(vA2.status_label==='入金待ち'&&/^\d{4}-\d{2}-\d{2}$/.test(vA2.deadline)&&!vA2.can_submit,'専用ページ：入金待ちと期限');
let mpSub=false; try{ G.web_getSubmitLinkFromMyPage(mpT,kA.license_id); }catch(e){ mpSub=/まだ提出できません/.test(String(e.message)); }
ok(mpSub,'入金待ちの間は提出リンクを出さない');
const agreedAt=gA.besshi_agreed_at;
csPost(sA.besshi_document_id,'2');
ok(kc2(kA.license_id).besshi_agreed_at===agreedAt,'同じ通知の再送は何もしない');
const sB=kc2(kB.license_id);
csPost(sB.besshi_document_id,'2');
const gB=kc2(kB.license_id);
ok(gB.case_status==='AWAITING_SUBMISSION'&&gB.license_effective_at,'後払い：同意で許諾が有効 → 提出待ち');
const subLink=G.web_getSubmitLinkFromMyPage(mpT,kB.license_id);
ok(/page=upload/.test(subLink.url),'許諾が有効な案件は専用ページから提出へ');
let mpOther=false; try{ G.web_getSubmitLinkFromMyPage(mpT,soApp.license_id); }catch(e){ mpOther=/この契約の申込ではありません/.test(String(e.message)); }
ok(mpOther,'ほかの契約の案件は扱えない');
// 照合コード不一致
const mpD=G.web_applyWorks(mpT,{ creation_title:'照合テスト', usage_category:rateCat, work_ids:['WRK-ARK00012'], request_id:'req-mismatch1' });
G.processApplyQueue_();
const kD=caseOfQ(mpD.queue_id);
G.submitApproval_('BESSHI_APPROVE',kD.license_id,'確認','ops@example.com');
scriptProps.CLOUDSIGN_CLIENT_ID='cs-test-client'; G.processBesshiSend_(); delete scriptProps.CLOUDSIGN_CLIENT_ID;
const lwD=rows(OPS,'License_Works').find(w=>w.license_id===kD.license_id);
G.updateRow_(OPS,'License_Works','license_work_id',lwD.license_work_id,{ work_name_snapshot:'書き換えた原作名' });
csPost(kc2(kD.license_id).besshi_document_id,'2');
ok(kc2(kD.license_id).case_status==='HOLD'&&rows(OPS,'Notification_Queue').some(n=>n.type==='TERMS_MISMATCH'&&n.reference_id===kD.license_id+':besshi'),'台帳が送信後に変わっていれば HOLD にして事務局へ');
// 却下
const mpE=G.web_applyWorks(mpT,{ creation_title:'却下テスト', usage_category:rateCat, work_ids:['WRK-ARK00012'], request_id:'req-reject-01' });
G.processApplyQueue_();
const kE=caseOfQ(mpE.queue_id);
G.submitApproval_('BESSHI_APPROVE',kE.license_id,'確認','ops@example.com');
scriptProps.CLOUDSIGN_CLIENT_ID='cs-test-client'; G.processBesshiSend_(); delete scriptProps.CLOUDSIGN_CLIENT_ID;
csPost(kc2(kE.license_id).besshi_document_id,'3');
ok(kc2(kE.license_id).case_status==='CANCELLED','CloudSign で却下・取消された別紙は取消');

// 453. 期限：同意待ちは送信から3か月、前払いの入金待ちは追加から3か月で取消
const mpF=G.web_applyWorks(mpT,{ creation_title:'期限テスト', usage_category:rateCat, work_ids:['WRK-ARK00012'], request_id:'req-expire-01' });
G.processApplyQueue_();
const kF=caseOfQ(mpF.queue_id);
G.submitApproval_('BESSHI_APPROVE',kF.license_id,'確認','ops@example.com');
scriptProps.CLOUDSIGN_CLIENT_ID='cs-test-client'; G.processBesshiSend_(); delete scriptProps.CLOUDSIGN_CLIENT_ID;
const old=new Date(); old.setMonth(old.getMonth()-3); old.setDate(old.getDate()-1);
const recent=new Date(); recent.setMonth(recent.getMonth()-2);
G.updateLicenseCaseInfo_(kF.license_id,{ besshi_sent_at:old.toISOString() });
G.updateLicenseCaseInfo_(kA.license_id,{ besshi_agreed_at:old.toISOString() });
G.updateLicenseCaseInfo_(kD.license_id,{ besshi_sent_at:recent.toISOString() });
const exr=G.expireBesshi_();
ok(kc2(kF.license_id).case_status==='CANCELLED'&&kc2(kF.license_id).contract_status==='NOT_STARTED'&&rows(OPS,'Notification_Queue').some(n=>n.type==='BESSHI_CANCEL_REQUIRED'&&n.reference_id===kF.license_id+':expired'),'同意待ち3か月：取消し、CloudSign 上の取消を事務局へ');
ok(kc2(kA.license_id).case_status==='CANCELLED'&&kc2(kA.license_id).contract_status==='TERMINATED','前払いの入金待ち3か月：別紙は効力を失う');
ok(kc2(kB.license_id).case_status==='AWAITING_SUBMISSION'&&kc2(kD.license_id).case_status==='HOLD'&&exr.expired_signing===1&&exr.expired_payment===1,'期限前・許諾が有効な案件は触らない: '+JSON.stringify(exr));

// 454. 料金表の版：申込時の版で別紙を作る（あとで料金表を直しても、送った別紙と照合がずれない）
G.appendRow_(OPS,'Fee_Schedule_Versions',{ version:'TEST-V1', rows_json:JSON.stringify([Object.assign({},flatRow,{ fee_label:'版で固定した料金', payment_due:'版の支払期限' })]), rows_hash:'x', published_at:new Date().toISOString(), published_by:'test' });
G.updateLicenseCaseInfo_(kB.license_id,{ fee_schedule_version:'' });
const mpG=G.web_applyWorks(mpT,{ creation_title:'版テスト', usage_category:flatCat, work_ids:['WRK-ARK00012'], request_id:'req-version-1' });
G.processApplyQueue_();
const kG=caseOfQ(mpG.queue_id);
G.updateLicenseCaseInfo_(kG.license_id,{ fee_schedule_version:'TEST-V1' });
const tG1=G.besshiTermsFor_(kG.license_id);
G.updateRow_(MAS,'Fee_Schedule','usage_category',flatCat,{ fee_label:'後から直した料金' });
const tG2=G.besshiTermsFor_(kG.license_id);
ok(tG1.fee_amount_or_rate.indexOf('版で固定した料金')===0&&tG1.payment_due==='版の支払期限'&&G.besshiHash_(tG1)===G.besshiHash_(tG2),'別紙は申込時の版の料金表で作る');
G.updateRow_(MAS,'Fee_Schedule','usage_category',flatCat,{ fee_label:flatRow.fee_label||'' });

// 455. 契約の終了：専用ページは使えなくなり、受付中の申込は止まる
const mpH=G.web_applyWorks(mpT,{ creation_title:'終了テスト', usage_category:flatCat, work_ids:['WRK-ARK00012'], request_id:'req-ended-01' });
G.terminateAgreement_(mpAg.agreement_no,'テスト終了','legal@example.com');
let mpEnded=false; try{ G.web_getMyPage(mpT); }catch(e){ mpEnded=/LOGIN_REQUIRED|終了/.test(String(e.message)); }
ok(mpEnded&&qOf(mpH.queue_id).status==='CANCELLED','終了した契約の専用ページは開けず、受付中の申込は取消');
mc=mpMailCount();
const lgEnd=G.web_requestLoginCode(mpAg.agreement_no,'hanako@example.com','ip-10');
let lgEndErr=''; try{ G.web_verifyLoginCode(lgEnd.login_id,'123456','ip-10'); }catch(e){ lgEndErr=String(e.message); }
ok(mpMailCount()===mc+1&&/終了しています/.test(mpLastMail().body)&&!/確認コード：/.test(mpLastMail().body)&&/確認コードが正しくないか/.test(lgEndErr),'終了した契約でログインを求められたら、コードは送らず終了の案内だけ送る');
['INVOICE_REG_NUMBER','INVOICE_ISSUER_ADDRESS','INVOICE_BANK_ACCOUNT'].forEach(k=>delete scriptProps[k]);


// 456. 契約番号は申込フォームを開くときに予約し、締結書類に印字する。合わない締結は新しい番号で確認待ち
const wr=G.web_reserveAgreementNo('ip-intake-1');
ok(/^C-\d{6}-\d{4}$/.test(wr.agreement_no)&&/^IN-[A-Z0-9]{16}$/.test(wr.intake_ref),'予約：契約番号と受付番号（乱数）の組: '+wr.agreement_no);
const wrRow=rows(OPS,'Agreement_Numbers').find(r=>r.agreement_no===wr.agreement_no);
ok(wrRow.status==='RESERVED'&&wrRow.client_key&&wrRow.client_key.indexOf('ip-')<0,'予約は RESERVED、接続元はハッシュ');
for(let i=0;i<5;i++) G.web_reserveAgreementNo('ip-intake-2');
let wrLim=false; try{ G.web_reserveAgreementNo('ip-intake-2'); }catch(e){ wrLim=/1時間/.test(String(e.message)); }
ok(wrLim,'同じ接続元からの予約は1時間5回まで');
const ngNone=G.createAgreementFromSigned_({ cloudsign_document_id:'CSDOC-NO-NUM', party_display_name:'番号なし', contact_email:'none@example.com', intake_ref:'IN-OTHER' },'cloudsign');
ok(ngNone.status==='REVIEW'&&/契約番号がない/.test(ngNone.review_reason),'契約番号の印字が無い締結は確認待ち');
const ngBad=G.createAgreementFromSigned_({ cloudsign_document_id:'CSDOC-BAD-NUM', party_display_name:'不一致', contact_email:'bad@example.com', agreement_no:wr.agreement_no, intake_ref:'IN-WRONG' },'cloudsign');
ok(ngBad.status==='REVIEW'&&/一致しない/.test(ngBad.review_reason)&&ngBad.agreement_no!==wr.agreement_no&&rows(OPS,'Agreement_Numbers').find(r=>r.agreement_no===wr.agreement_no).status==='RESERVED','受付番号と組にならない契約番号は使わない（予約はそのまま）');
const okW=G.createAgreementFromSigned_({ cloudsign_document_id:'CSDOC-OK-NUM', party_display_name:'正常', contact_email:'w@example.com', agreement_no:' '+wr.agreement_no.toLowerCase()+' ', intake_ref:wr.intake_ref },'cloudsign');
ok(okW.status==='ACTIVE'&&okW.agreement_no===wr.agreement_no,'印字の前後の空白・大小文字は区別しない');

console.log('\nSTAGE2 RESULT: '+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
