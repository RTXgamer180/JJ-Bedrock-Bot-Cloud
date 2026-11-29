#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKSPACE="$ROOT/.bedboo"

command -v git >/dev/null 2>&1 || { echo 'Git is required.' >&2; exit 1; }
command -v corepack >/dev/null 2>&1 || { echo 'Node.js 24+ with Corepack is required.' >&2; exit 1; }

rm -rf "$WORKSPACE"
git clone --depth 1 https://github.com/LiteLDev/bedboo.git "$WORKSPACE"
mkdir -p "$WORKSPACE/packages/jj-bedrock-bot-cloud"
cp -R "$ROOT/backend/." "$WORKSPACE/packages/jj-bedrock-bot-cloud/"
cd "$WORKSPACE"
corepack pnpm install --no-frozen-lockfile
