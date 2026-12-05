#!/bin/sh
# Embeds every migrations/*.sql (in order) in the Worker (src/schema.js), so the
# Worker can create its own tables if a deploy didn't run the migrations.
# tests/backend_test.mjs fails if they ever differ.
cd "$(dirname "$0")/../backend/handles" || exit 1
node -e '
const fs = require("fs");
const files = fs.readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
const sql = files.map((f) => fs.readFileSync("migrations/" + f, "utf8")).join("\n");
fs.writeFileSync("src/schema.js",
  "// GENERATED from migrations/*.sql by tools/sync-schema.sh — do not edit here.\n" +
  "export const SCHEMA_SQL = " + JSON.stringify(sql) + ";\n");
'
