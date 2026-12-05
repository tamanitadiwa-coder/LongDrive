#!/bin/sh
# Embeds migrations/0001_init.sql in the Worker (src/schema.js), so the Worker
# can create its own tables if the deploy didn't run the migration.
# tests/backend_test.mjs fails if the two ever differ.
cd "$(dirname "$0")/../backend/handles" || exit 1
node -e '
const fs = require("fs");
const sql = fs.readFileSync("migrations/0001_init.sql", "utf8");
fs.writeFileSync("src/schema.js",
  "// GENERATED from migrations/0001_init.sql by tools/sync-schema.sh — do not edit here.\n" +
  "export const SCHEMA_SQL = " + JSON.stringify(sql) + ";\n");
'
