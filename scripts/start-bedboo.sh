#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT/.bedboo"
exec corepack pnpm --filter jj-bedrock-bot-cloud start
