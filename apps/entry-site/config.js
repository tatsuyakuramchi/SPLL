/*
 * 入口サイトの設定（S3 に置く。環境ごとにこのファイルだけ差し替える）
 * 秘密の値は置かない（ブラウザから読める）。共有鍵は Lambda 側の環境変数に置く。
 */
window.SPLL_CONFIG = {
  // Lambda（関数URL または CloudFront の /api/* ビヘイビア）。空ならプレビュー動作（送信しない）
  API_BASE: '',
  // formrun（クラウドサインフォーム）の遷移先として許すオリジン。Lambda が返す URL がこれ以外なら移動しない
  FORM_ORIGINS: ['https://form.run'],
  // 専用ページから作品の提出ページへ移るときに許すオリジン（GAS② の Web アプリ）
  SUBMIT_ORIGINS: ['https://script.google.com'],
  // 公開文書（S3 に同梱するか、外部の公開URL）
  LINKS: {
    contract: 'docs/spll-license-agreement.pdf',   // 利用許諾契約書（ひな形）
    guideline: 'docs/spll-guideline.pdf',          // SPLL二次創作ガイドライン
    fees: 'fees.html',                             // 料金表
    partners: 'partners.html',                     // パートナー・参加作品一覧
    privacy: 'privacy.html',                       // プライバシーに関する通知
    contact: 'mailto:〔事務局の問い合わせ先〕'
  }
};
