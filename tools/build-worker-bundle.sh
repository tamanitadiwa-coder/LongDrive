#!/bin/sh
# Builds backend/handles/dist/worker.js: the whole Worker in ONE file, for
# pasting into Cloudflare's online code editor (plan B, no deploy button).
# Needs `npm install` in backend/handles. Tests: LONGDRIVE_WORKER=dist node tests/backend_test.mjs
cd "$(dirname "$0")/../backend/handles" || exit 1
rm -rf /tmp/ld-bundle && npx wrangler deploy --dry-run --outdir /tmp/ld-bundle >/dev/null 2>&1 || { echo 'bundle failed'; exit 1; }
{ echo '// LongDrive registry Worker — single-file build of src/worker.js + src/handle-rules.js'
  echo '// (tools/build-worker-bundle.sh). Paste into Cloudflare → Workers → Edit code. Do not edit here.'
  sed '/^\/\/# sourceMappingURL/d' /tmp/ld-bundle/worker.js; } > dist/worker.js
echo "dist/worker.js: $(wc -c < dist/worker.js) bytes"
