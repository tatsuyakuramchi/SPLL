#!/usr/bin/env bash
# 入口サイトを S3 に上げ、CloudFront のキャッシュを消す
#   BUCKET=spll-entry-prod DISTRIBUTION_ID=E123ABC ./deploy.sh
# config.js は環境ごとに別ファイル（config.prod.js など）を用意し、CONFIG で指定する
set -euo pipefail
cd "$(dirname "$0")"
: "${BUCKET:?BUCKET を指定してください}"
: "${DISTRIBUTION_ID:?DISTRIBUTION_ID を指定してください}"
CONFIG="${CONFIG:-config.js}"

# HTML と config.js は短く（5分）、assets は長く（1日）キャッシュする
aws s3 sync . "s3://$BUCKET/" --delete \
  --exclude "*" --include "assets/*" --include "docs/*" \
  --cache-control "public,max-age=86400"
aws s3 sync . "s3://$BUCKET/" \
  --exclude "*" --include "*.html" \
  --cache-control "public,max-age=300" --content-type "text/html; charset=utf-8"
aws s3 cp "$CONFIG" "s3://$BUCKET/config.js" \
  --cache-control "public,max-age=300" --content-type "application/javascript; charset=utf-8"

aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" --paths "/*.html" "/" "/config.js" >/dev/null
echo "deployed to s3://$BUCKET"
