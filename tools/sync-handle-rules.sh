#!/bin/sh
# Copies the shared name/PIN rules into the Worker (it must be self-contained
# for Cloudflare's deploy button). Run after editing js/core/handle-rules.js.
cd "$(dirname "$0")/.." || exit 1
{ printf '%s\n' "// GENERATED COPY of js/core/handle-rules.js — do not edit here." \
  "// (The Worker must be self-contained for Cloudflare's deploy button;" \
  "// tests/backend_test.mjs fails if the two copies ever differ.)"; cat js/core/handle-rules.js; } > backend/handles/src/handle-rules.js
