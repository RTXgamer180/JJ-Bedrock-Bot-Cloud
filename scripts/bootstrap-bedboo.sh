#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKSPACE="$ROOT/.bedboo"

rm -rf "$WORKSPACE"
git clone --depth 1 https://github.com/LiteLDev/bedboo.git "$WORKSPACE"
mkdir -p "$WORKSPACE/packages/jj-bedrock-bot-cloud"
cp -R "$ROOT/backend/." "$WORKSPACE/packages/jj-bedrock-bot-cloud/"
cd "$WORKSPACE"
corepack enable
pnpm install --no-frozen-lockfile
