# OPC 3D Lithography Simulation

브라우저에서 도는 3D 리소그래피·OPC 시뮬레이션이다. 마스크 패턴이 노광 장비의 광학 경로를 지나 웨이퍼 위 레지스트 패턴이 되기까지를 한 장면으로 이어 보여주고, OPC를 켜고 끄면 웨이퍼 결과가 실제 계산으로 바뀐다. 처음에는 포트폴리오 데모이자 교육용 도구로 공개하고, 장기적으로는 레이아웃을 넣어 수치를 뽑는 실제 시뮬레이션 도구까지 간다.

## Live demo

https://simkoon.github.io/opc3d-simulation/

`main` 브랜치에 푸시되면 GitHub Actions가 검사를 모두 통과시킨 뒤 이 주소로 배포한다.

## 로컬 실행

필요한 것: Node 22.12 이상, Rust stable 1.85 이상, `wasm32-unknown-unknown` 타깃, wasm-pack 0.15.2.

| 목적 | 명령 |
|---|---|
| Rust 테스트 한 묶음 | `cargo test -p litho-core --release --test <file> <filter>` |
| WASM 빌드 | `cd web && npm run build:wasm` |
| 웹 단위 테스트 | `cd web && npx vitest run <file>` |
| 전체 스택 로컬 실행 | `cd web && npm run build:wasm && npm run build && npm run preview` 후 `http://localhost:4173/` |
| 스모크 | `cd web && npx playwright test e2e/smoke.spec.ts` |
| CI와 같은 순서로 로컬 실행 | `bash scripts/ci-local.sh` |

처음 한 번은 `cd web && npm ci --ignore-scripts`로 의존성을 설치하고 `npx playwright install chromium`으로 브라우저를 받는다.

## 개발 검사

```sh
bash scripts/ci-local.sh
```

GitHub Actions의 `verify` job과 같은 순서(`cargo fmt`, `clippy`, `cargo test`, WASM 빌드, Biome, 타입 검사, Vitest, 웹 빌드, Playwright)로 돈다. 이미 의존성을 설치했다면 `--skip-install`을 붙인다. 테스트가 모두 통과해야만 Pages에 배포된다.
