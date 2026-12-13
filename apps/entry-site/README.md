# SPLL 入口サイト（AWS S3 + CloudFront）

申込の入口だけを受け持つ静的サイト。処理はすべて GAS で行い、このサイトは GAS を直接呼ばない
（設計書 §10。呼ぶのは Lambda だけ）。

| ファイル | 内容 |
|---|---|
| `index.html` | トップ。入口の分岐（はじめての方／すでに契約している方）、契約手続きの流れ、支払い方法、よくある質問 |
| `start.html` | はじめての方：申込前の確認 → `POST /api/intake` → 返ってきた formrun の URL へ移動 |
| `resend.html` | すでに契約している方：契約番号＋登録メール → `POST /api/link-request`。結果にかかわらず同じ案内 |
| `config.js` | 環境ごとの設定（API の場所、formrun のオリジン、公開文書のリンク）。秘密の値は置かない |
| `assets/` | `style.css`・`app.js` |
| `deploy.sh` | S3 への同期と CloudFront の無効化 |

まだ置いていないもの：`docs/spll-license-agreement.pdf`（契約書ひな形）、`docs/spll-guideline.pdf`、
`fees.html`（料金表）、`partners.html`（パートナー・参加作品一覧）、`privacy.html`。場所は `config.js` の `LINKS` で変えられる。

## Lambda に用意する API

| API | 受け取る | 返す | 処理 |
|---|---|---|---|
| `POST /api/intake` | `{consents:[...]}` | `200 {redirect_url}`／`429` | 受付番号（推測できない乱数）を発行し、formrun の URL に hidden 項目 `intake_ref` を付けて返す。GAS は呼ばない。`redirect_url` のオリジンは `config.js` の `FORM_ORIGINS` と一致させる（違うと画面は移動しない） |
| `POST /api/link-request` | `{agreement_no, email}` | 常に `202`（回数超過だけ `429`） | 一致の有無は返さない。GAS の `web_requestMyPageLink` へ中継し、`Link_Requests` に記録するだけ。回数制限は同じ契約番号・接続元で1時間3回 |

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
