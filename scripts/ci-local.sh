#!/usr/bin/env bash
# CI(.github/workflows/ci.yml의 verify job)와 같은 순서로 로컬에서 검사한다.
# 사용: bash scripts/ci-local.sh [--skip-install]
#   --skip-install  npm ci와 playwright install을 건너뛴다.
# wasm-pack은 이미 설치된 것을 쓴다(CI는 0.15.2를 cargo install 한다).
set -euo pipefail

SKIP_INSTALL=0
for arg in "$@"; do
  case "$arg" in
    --skip-install) SKIP_INSTALL=1 ;;
    *)
      echo "알 수 없는 인자: $arg" >&2
      echo "사용: bash scripts/ci-local.sh [--skip-install]" >&2
      exit 2
      ;;
  esac
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# 프로젝트 페이지의 base 경로(/저장소이름/) 아래에서 빌드와 스모크를 그대로 시험한다.
export GITHUB_REPOSITORY="local/opc3d-simulation"
export E2E_BASE_PATH="/opc3d-simulation/"

step() { printf '\n==> %s\n' "$*"; }

step "cargo fmt"
cargo fmt --all --check

step "cargo clippy"
cargo clippy --workspace --all-targets --locked -- -D warnings

step "cargo test"
cargo test --workspace --release --locked

step "README 검증 표 검사"
node scripts/update-readme-validation.mjs --check

if ! command -v wasm-pack >/dev/null 2>&1; then
  echo "wasm-pack이 없다. cargo install wasm-pack --version 0.15.2 --locked 로 설치한다." >&2
  exit 1
fi

cd "$ROOT/web"

if [ "$SKIP_INSTALL" -eq 0 ]; then
  step "npm ci"
  npm ci --ignore-scripts
fi

step "WASM 빌드"
npm run build:wasm

step "Biome"
npm run lint

step "타입 검사"
npm run typecheck

step "Vitest"
npx vitest run

step "웹 빌드"
npm run build

step "검증 요약을 사이트에 포함"
mkdir -p "$ROOT/web/dist/validation"
cp "$ROOT/target/validation/summary.json" "$ROOT/web/dist/validation/summary.json"

if [ "$SKIP_INSTALL" -eq 0 ]; then
  step "Playwright 브라우저 설치"
  npx playwright install chromium
fi

step "Playwright"
npx playwright test

printf '\nci-local: 모든 검사가 통과했다.\n'
