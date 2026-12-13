# SPLL 入口サイト（AWS S3 + CloudFront）

申込の入口だけを受け持つ静的サイト。処理はすべて GAS で行い、このサイトは GAS を直接呼ばない
（設計書 §10。呼ぶのは Lambda だけ）。

| ファイル | 内容 |
|---|---|
| `index.html` | トップ。入口の分岐（はじめての方／すでに契約している方）、契約手続きの流れ、支払い方法、よくある質問 |
| `start.html` | はじめての方：申込前の確認 → `POST /api/intake` → 返ってきた formrun の URL へ移動 |
| `login.html` | すでに契約している方：契約番号＋登録メール → `POST /api/login`（request）→ 登録メールに6桁の確認コード → コードを入力（verify）→ セッションを localStorage に期限つきで置いて `my.html` へ。番号・メールが一致しなくても同じ画面に進む（登録の有無を出さない） |
| `my.html` | 専用ページ（契約番号ごと）：申込の状況、二次創作物ごとの申込（名称 → 利用区分 → 対象原作の検索・選択 → 確認）、許諾が有効な作品の提出へ、ログアウト。セッションがない・切れたときは `login.html` へ戻す |
| `config.js` | 環境ごとの設定（API の場所、formrun のオリジン、公開文書のリンク）。秘密の値は置かない |
| `assets/` | `style.css`・`app.js`（共通）・`login.js`（ログイン）・`my.js`（専用ページ） |
| `deploy.sh` | S3 への同期と CloudFront の無効化 |

まだ置いていないもの：`docs/spll-license-agreement.pdf`（契約書ひな形）、`docs/spll-guideline.pdf`、
`fees.html`（料金表）、`partners.html`（パートナー・参加作品一覧）、`privacy.html`。場所は `config.js` の `LINKS` で変えられる。

## Lambda に用意する API

| API | 受け取る | 返す | 処理 |
|---|---|---|---|
| `POST /api/intake` | `{consents:[...]}` | `200 {redirect_url}`／`429` | GAS② の `web_reserveAgreementNo(client_key)` を呼び、契約番号と受付番号（推測できない乱数）の組を予約する。formrun の URL に hidden 項目 `agreement_no`・`intake_ref` を付けて返す（契約番号は締結書類に印字される）。`redirect_url` のオリジンは `config.js` の `FORM_ORIGINS` と一致させる（違うと画面は移動しない）。回数制限は同じ接続元で1時間5回、全体で1日 `INTAKE_DAILY_LIMIT`（既定300） |
| `POST /api/login` | `{action:'request', agreement_no, email}`／`{action:'verify', login_id, code}` | GAS の `{ok, result}` または `{ok:false, error}` をそのまま返す（200）。回数超過は `429` | GAS② の `web_requestLoginCode(agreement_no, email, client_key)`／`web_verifyLoginCode(login_id, code, client_key)` へ中継（`client_key` は接続元IP。GAS 側でハッシュにする）。request は一致の有無にかかわらず `{login_id}` を返す。verify の成功で `{token, expires_at, agreement_no}`（既定24時間、Config `MY_PAGE_SESSION_HOURS`）。GAS 側の制限：同じ契約番号で1時間5回・同じ接続元で1時間10回、コードは10分・5回まで。Lambda でも同じ接続元で1分10回に絞る |
| `POST /api/my` | `{action:'get', token}`／`{action:'apply', token, data:{creation_title, usage_category, work_ids, request_id}}`／`{action:'submit_link', token, license_id}`／`{action:'logout', token}` | GAS の `{ok, result}` または `{ok:false, error}` をそのまま返す（200）。セッション切れは error が `LOGIN_REQUIRED:` で始まる | GAS② の RPC（`?rpc=1`、共有鍵 `PUBLIC_WEB_KEY`）へ中継：`web_getMyPage`／`web_applyWorks`／`web_getSubmitLinkFromMyPage`／`web_logoutMyPage`。`action` はこの4つだけ通す。回数制限（同じ接続元で1分30回） |
| `GET /api/works` | なし | `{ok, result:[{id,name,pub,cat,credit,media}]}` | `web_listPublishedWorks` を中継し、10分キャッシュする（公開中の原作だけ。内部の項目は返らない） |

## CloudFront の設定

- オリジン：S3（OAC で非公開バケット）と Lambda 関数URL（パス `/api/*`）。同じドメインにすれば CORS は要らない
- 既定のルートオブジェクト：`index.html`
- レスポンスヘッダー（ポリシーで付ける）：
  - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'`
  - `Strict-Transport-Security`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`
- インラインのスクリプトは使っていない（CSP で `'unsafe-inline'` を許さなくてよい）
- `/api/*` はキャッシュしない

## 配備

```bash
BUCKET=spll-entry-prod DISTRIBUTION_ID=E123ABC CONFIG=config.prod.js ./deploy.sh
```
