#!/usr/bin/env bash
set -euo pipefail

: "${YOAO_REPO_PATH:?}" "${YOAO_PLUGINS_REPO_PATH:?}" "${YOAO_PLUGIN_SDK_REPO_PATH:?}"
node scripts/sync-openapi.mjs
pnpm check:all
pnpm check:plugins-codegen
pnpm check:training
pnpm build
