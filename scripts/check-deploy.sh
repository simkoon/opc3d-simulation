#!/usr/bin/env bash
# 배포된 주소를 확인한다.
# 사용: bash scripts/check-deploy.sh URL
#   1) URL이 HTTP 200이 될 때까지 15초 간격으로 최대 10분 기다린다.
#   2) 같은 스모크(web/e2e/smoke.spec.ts)를 E2E_BASE_URL로 배포 주소에 돌린다.
#      스모크가 .wasm의 content-type, 콘솔 오류, 히트맵을 확인한다.
#   3) URL/validation/summary.json이 200인지 확인한다.
set -euo pipefail

if [ "$#" -lt 1 ] || [ -z "${1:-}" ]; then
  echo "사용: bash scripts/check-deploy.sh URL" >&2
  exit 2
fi

# 스모크의 page.goto("./")가 기준 주소의 디렉터리를 가리키도록 끝에 /를 보장한다.
URL="${1%/}/"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

INTERVAL=15
MAX_ATTEMPTS=40 # 15초 x 40 = 10분

attempt=1
while true; do
  code="$(curl -s -o /dev/null -w '%{http_code}' "$URL" || true)"
  if [ "$code" = "200" ]; then
    echo "OK: $URL 응답 200"
    break
  fi
  if [ "$attempt" -ge "$MAX_ATTEMPTS" ]; then
    echo "시간 초과: $URL 이(가) 10분 안에 200이 되지 않았다(마지막 응답: ${code:-없음})." >&2
    exit 1
  fi
  echo "대기 중($attempt/$MAX_ATTEMPTS): 응답 ${code:-없음}"
  attempt=$((attempt + 1))
  sleep "$INTERVAL"
done

cd "$ROOT/web"
E2E_BASE_URL="$URL" npx playwright test e2e/smoke.spec.ts

curl -fsS -o /dev/null "${URL}validation/summary.json"
echo "OK: ${URL}validation/summary.json 응답 200"
