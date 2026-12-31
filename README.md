# OPC 3D Lithography Simulation

브라우저에서 도는 3D 리소그래피·OPC 시뮬레이션이다. 마스크 패턴이 노광 장비의 광학 경로를 지나 웨이퍼 위 레지스트 패턴이 되기까지를 한 장면으로 이어 보여주고, OPC를 켜고 끄면 웨이퍼 결과가 실제 계산으로 바뀐다. 처음에는 포트폴리오 데모이자 교육용 도구로 공개하고, 장기적으로는 레이아웃을 넣어 수치를 뽑는 실제 시뮬레이션 도구까지 간다.

## Live demo

https://simkoon.github.io/opc3d-simulation/

`main` 브랜치에 푸시되면 GitHub Actions가 검사를 모두 통과시킨 뒤 이 주소로 배포한다.

첫 화면은 3D 장면(개념 모델)이고 '2D 분석' 화면으로 바꿀 수 있다. OPC는 아직 없다.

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

GitHub Actions의 `verify` job과 같은 순서(`cargo fmt`, `clippy`, `cargo test`, README 검증 표 검사, WASM 빌드, Biome, 타입 검사, Vitest, 웹 빌드, Playwright)로 돈다. 이미 의존성을 설치했다면 `--skip-install`을 붙인다. 테스트가 모두 통과해야만 Pages에 배포된다. 무엇을 어떤 허용오차로 검증하는지는 아래 [Validation](#validation) 절에 있다.

## Validation

앱의 aerial image는 Rust 크레이트 `litho-core`가 계산한다. 앱 헤더의 "검증됨"과 "검증 근거 보기" 링크는 이 절을 가리킨다. 이 절은 검증이 무엇을 보증하고 무엇을 보증하지 않는지를 적는다. 테스트가 하나라도 실패하면 배포되지 않는다.

### 무엇을 검증하는가

근거는 두 가지다. 해석해는 통과 기준이고, OPC Studio 골든은 계산 경로 하나에 대해서만 통과 기준이다.

1. **해석해 사다리 (통과 기준).** 닫힌 식으로 답을 아는 경우를 엔진과 독립 f64 기준 구현에 모두 시킨다.
   - clear field는 정확히 1.0이다(`clear_field_*`).
   - 투영 광학계의 NA/λ가 막는 피치에서는 영상이 균일하다(`cutoff_*`).
   - 2광속 간섭: 0차와 ±1차 세 빔의 닫힌 식과 엔진의 일치(`two_beam_*`).
   - 대칭, 이동, 방향: 거울 대칭, 격자와 무관한 이동 불변, x와 y 방향(`invariances_*`).
   - 광원 형태: 여섯 형태의 광원점 무게 합이 1이고, 극이 환형 전체를 덮으면(다이폴 180°, 쿼드러폴 90°) 영상이 환형과 구적 허용오차 안에서 같다(`optics_source_*`). 점이 σ와 열림각 안에 있고 x·y 뒤집기에 닫히는 것은 `optics.rs`의 `source` 테스트가 보며 표에는 없다. clear field는 여섯 형태에서 1이다. 초점에서는 NA 0.60·1.00·1.35, 디포커스 ±200 nm에서는 NA 1.35에서 본다(`optics_clear_field_f32`, `optics.defocus_clear_field_f32`).
   - 디포커스: 근축 근사가 없는 위상의 닫힌 식(2광속, 3광속, Talbot 거리, 맞춘 다이폴)과 f64 직접 합에 맞춘다. 부호를 뒤집은 식과 근축식은 같은 검사에서 실패해야 한다(`optics.defocus_*`).
   - 방향별 해상 한계: 원형, 환형, C-quad의 한계가 닫힌 식과 같고, NA 1.35, σ 0.7/0.9, 열림각 35°의 환형, 다이폴 X·Y, Quasar에서 한계보다 0.5% 작은 피치는 균일하며 3% 큰 피치는 대비가 있다(`optics_cutoff_*`).
   - 퓨필 뷰의 차수 통과 비율: 환형 광원에서 원 두 개의 겹침 넓이로 구한 값과 같다(밀집 L/S 피치 80·120·200 nm, `optics_orders_*`).
   - 광원 구적의 수렴: 엔진의 광원점 수가 조밀한 기준과 얼마나 다른지 적힌 시험점에서 잰다(`quadrature_*`). 값과 시험점의 범위는 아래 [검증 범위](#검증-범위)에 있다.
   - 고립 패턴: 고립 라인, 라인 엔드, L의 영상이 타일도 FFT도 없는 연속 주파수 적분과 같다. 광원이 아주 좁아 옆 타일이 가장 잘 비치는 조건에서 본다(`isolation.*`).
   - 서브픽셀 CD: 1 nm의 CD 변화가 영상에 드러난다(`subpixel_cd_sensitivity`, `spectrum_vs_raster.*`, `preset_scan.*`).
   - 기반: FFT 부호와 정규화, 단위와 격자, 광원 가중치, 마스크 톤, 래스터(`fft_conventions_*`, `units_and_grid_*`, `source_*`, `mask_tone_*`, `raster.*`).
   - 인쇄 컨투어의 위치: 2광속, 3광속, 2차원 격자 영상의 컨투어가 닫힌 식의 자리와 같고, 컨투어의 점은 f64 직접 합에서도 임계선 위에 있다(`resist_*`).
2. **OPC Studio 골든 (SOCS 커널 경로의 통과 기준).** OPC Studio가 만든 7종의 aerial image를 같은 SOCS 커널로 계산한 결과와 픽셀 단위로 맞춘다(`golden_socs.*`, `golden_bank.*`). 가드나 커널 수, 행 순서, 전치를 틀리게 한 변형은 같은 비교에서 실패해야 한다(`golden_mutation.*`).

앱 화면이 쓰는 Abbe 경로와 골든의 차이는 수치로 보고만 하고 통과 기준으로 삼지 않는다(`abbe_vs_golden.*`, 아래 보고 전용 표). 서로 다른 두 모델을 한 가정 아래에서 비교한 것이라 그 차이는 Abbe 경로의 오차 막대가 아니다. Abbe 경로의 정확성은 해석해가 판단한다.

값이 어긋나면 해석해, f64 기준 구현, OPC Studio 순서로 믿는다. OPC Studio와만 어긋나면 규약 차이를 먼저 의심해 [docs/CONVENTIONS.md](docs/CONVENTIONS.md)에 기록하고, 골든에 맞추려고 해석해의 허용오차를 넓히지 않는다.

### 검증 범위

숫자를 믿고 쓰려면 다음을 알아야 한다.

- **화면의 Abbe 경로는 해석 스펙트럼을 입력으로 쓴다.** 마스크의 푸리에 계수를 면적 커버리지 래스터의 극한(픽셀 크기 0)인 닫힌 식으로 계산해 넣는다. 래스터를 거치는 경로와의 동치는 `spectrum_vs_raster.*` 항목이 보인다. "화면 경로가 곧 래스터"라고 말하지 않는다. 근거는 [docs/CONVENTIONS.md](docs/CONVENTIONS.md) C-11에 있다.
- **골든 일치는 인덱스 공간의 규약만 검증한다.** FFT 부호, 정규화, 축과 행 순서, 래스터화, 커널 배치가 OPC Studio와 같다는 것이다. 골든 픽스처의 픽셀 nm는 이 저장소가 붙인 라벨이라 계산에 들어가지 않는다. nm 스케일(차단 피치, 간섭 주기)은 골든이 아니라 해석해 항목(`cutoff_*`, `two_beam_*`)이 검증한다([docs/CONVENTIONS.md](docs/CONVENTIONS.md) C-09). 골든 일치는 앱 화면이 쓰는 Abbe 경로가 아니라 SOCS 커널 경로에 대한 것이다.
- **OPC Studio와는 기본 광학 조건에서만 비교한다.** 골든은 ICCAD-13 커널 뱅크 하나로 계산한 SOCS 경로에만 있다. 이 경로는 화면의 광학 값을 받지 않으므로, 조명, NA, 디포커스를 바꾼 결과는 OPC Studio와 비교한 적이 없다. 커널이 전제하는 광원과 타일 길이는 확인하지 못했다([docs/CONVENTIONS.md](docs/CONVENTIONS.md) C-09, A10).
- **광학은 바꿀 수 있고, 항목마다 확인한 조건이 다르다.** 바꿀 수 있는 것은 조명 여섯 형태(원형, 환형, 다이폴 X·Y, 쿼드러폴 C-quad·Quasar), 바깥쪽 σ 0.30~0.95, 안쪽 σ 0~0.90(바깥쪽보다 0.01 이상 작아야 한다), 극 열림각 15~90°, NA 0.60~1.35, 디포커스 −200~200 nm, 도즈 0.50~1.50이다. 파장 193 nm와 액침 굴절률 1.44는 고정이다. 기본값(NA 1.35, 환형 σ 0.7/0.9, 디포커스 0) 밖에서 확인한 것은 위에 적은 광원 형태, 디포커스, 해상 한계, 통과 비율, 고립 패턴, 구적의 시험 조건과 미리보기 비교의 조건이다. 2광속 간섭, 대칭·이동·방향, 서브픽셀 CD, 통계 극값의 정확도, 치수 범위를 훑는 색 범위 항목은 기본 광학에서 잰 것이다.
- **도즈는 영상을 바꾸지 않고 그래프의 임계선(임계값 ÷ 도즈)만 옮긴다.** 임계값 0.3131은 기본 광학 조건의 밀집 선 120/60이 도즈 1.0에서 60 nm로 찍히게 맞춘 값이다. 실제 레지스트를 재서 맞춘 값은 아니다. 광학 조건을 바꾸면 이 기준은 성립하지 않는다([docs/CONVENTIONS.md](docs/CONVENTIONS.md) C-14). 다른 패턴은 이 임계값에 맞춘 것이 아니다. 접점 배열 120/60은 확산 5 nm의 기본 조건에서 도즈 1.0에는 열리지 않고(전면에 레지스트가 남는다) 도즈 약 1.24부터 열린다(`resist_contact_opens_at_dose`).
- **기본 밀집 선에서는 컨투어가 거의 움직이지 않는다.** 임계값이 이 영상의 평균이라, 기본 광학의 밀집 선 120/60은 디포커스가 ±150 nm 안이면 확산 길이(0~50 nm)와 상관없이 컨투어의 이동이 1 nm 미만이고 대비만 줄어든다(`web/src/compute/wasm.isofocal.test.ts`가 잰 최댓값은 약 0.57 nm). 그 밖에서는 움직인다. 디포커스 180 nm, 확산 50 nm에서 약 3 nm이고, 약 ±190 nm를 넘으면 대비가 뒤집혀 레지스트가 남는 쪽과 없어지는 쪽이 바뀐다. 디포커스와 확산으로 폭이 크게 달라지는 것은 고립 라인 같은 다른 패턴에서 보인다.
- **검증한 것은 aerial image 계산과 인쇄 컨투어의 위치다.** 레지스트는 임계값과 가우시안 확산의 단순 모델이다. 확산 뒤 세기가 임계값 ÷ 도즈 이하인 곳에 레지스트가 남는다. 확산 길이(기본 5 nm)와 두께(90 nm)는 재어 맞춘 값이 아니라 예시 값이고, 두께는 계산에 들어가지 않는다. 3D에서 컨투어를 두께만큼 수직으로 세워 그린 측벽도 그림을 위한 예시다. 두께와 측벽은 검증 대상이 아니다. 깊이 방향의 변화, 현상, 쓰러짐은 모델에 없다. 컨투어 위치의 검증은 이 모델 안에서의 계산 정확도(`resist_*`)이고 실제 웨이퍼와 비교한 것이 아니며, 고립 패턴은 가운데 ±600 nm 안에서만 확인했다([docs/CONVENTIONS.md](docs/CONVENTIONS.md) C-16, C-17). 벡터 결상과 편광, 두꺼운 마스크, 렌즈 수차는 모델에 없다.
- **3D 장면은 개념 모델이다.** 장비의 모양은 공개 자료의 원리와 일반 명칭으로 이 저장소의 코드가 만든 것이고, 부품의 비례와 빛의 모양은 예시다([docs/SCENE-ASSETS.md](docs/SCENE-ASSETS.md)). 장면은 계산하지 않고 `litho-core`가 계산한 결과를 그리기만 한다. 장면의 모양은 검증 대상이 아니다. 소프트웨어 렌더러이거나 첫 카메라 이동의 프레임이 느린 기기에서는 화질을 낮춰 그린다. 계산한 데이터는 같다.
- **OPC는 아직 없고 검증 대상도 아니다.**
- **색 범위는 고정이다.** 히트맵은 0부터 상한(`AERIAL_DISPLAY_MAX`)까지의 고정 범위다. 테스트가 매번 **기본 광학에서** 스캔 최댓값이 상한보다 작은지 확인한다. 다른 광학(조명, NA, 디포커스)에서는 상한을 넘는 강도가 나올 수 있다. 예를 들어 구멍이 큰 접점 배열을 좁은 원형 조명으로 비출 때다. 그 값은 `preset_scan.other_optics_max`에 통과 기준 없이 보고만 한다(접점 배열의 기본 치수와 큰 구멍 두 치수에서 여섯 조명 형태, NA 0.60과 1.35, 디포커스 0과 200 nm, 바깥 시그마의 최솟값과 기본값을 조합한 144점을 미리보기 품질로 계산한 값이며, 범위 전체의 최댓값이 아니다). 넘으면 앱은 범례, 통계 칸, 컷라인 그래프에 넘었다고 표시하고, 통계의 최댓값은 잘리지 않은 숫자다. 스캔이 훑은 것은 컨트롤마다 로그 간격 8개 값의 조합, 프리셋마다 그 가운데 가장 밝은 세 점에서 1 nm까지 좁힌 좌표 패턴 탐색, 그리고 코드 리뷰에서 찾은 점 하나다. 그 사이의 모든 치수를 계산한 것은 아니므로 "범위 전체의 최댓값"이 아니라 "이 스캔이 찾은 최댓값"이다. 그 값과 점은 아래 표의 `preset_scan.max_intensity`에 있고, 거친 스캔점에서 출발한 탐색만으로 코드 리뷰가 찾은 점의 값 이상에 닿았는지는 `preset_scan.search_reaches_known_peak`에 있다. 상한을 넘는 강도가 나오는 조건이면 그 픽셀은 범위의 맨 위 색으로 그려진다.
- **아주 작은 접점은 화면에서 거의 검게 보인다.** 이 스캔에서 가장 밝은 픽셀이 색 한 칸(상한 ÷ 255)보다 어두운 점은 접점 배열의 CD 10 nm 전부와 피치 200 nm 이상의 CD 19 nm였다. 구멍이 빛을 거의 통과시키지 않는 실제 결과이고 계산 오류가 아니다. CD 10 nm 점들은 CD를 11 nm로 바꿔도 모든 픽셀이 색 번호 0이라 화면이 달라지지 않는다. 피치 200 nm 이상의 CD 19 nm 점들은 다르다. 화면 색의 반올림은 반 칸부터 다음 색이 되므로 구멍 근처의 일부 픽셀이 색 번호 1이고, CD를 20 nm로 바꾸면 구멍 근처의 일부 픽셀 색이 한 칸 달라진다. 그래서 절대 변화의 하한(`preset_scan.field_sensitivity_min`)은 가장 밝은 픽셀이 색 한 칸 이상인 점에 적용한다. 색 한 칸보다 어둡지만 보이는 점은 색이 바뀌는 픽셀이 있는지를 보고(`preset_scan.dim_point_changed_pixels_min`), 두 영상의 모든 픽셀이 색 번호 0인 점만 뺀다(그 수는 `preset_scan.sub_visible_points`).
- **통계 칸의 최소·최대 강도는 타일 전체 극값을 구한 값이다.** 표시 격자 표본의 극값이 아니라, 패턴 중심 강도와 같은 대역 제한 영상의 계산 타일 전체 극값이다. 정의의 정본은 [docs/CONVENTIONS.md](docs/CONVENTIONS.md) C-13이다. 최소 <= 중심 <= 최대는 구성상 성립하고, 거친 스캔점(다섯 프리셋의 컨트롤마다 로그 간격 8개 값의 조합, 프리셋마다 많아야 60개)과 색 범위 항목의 패턴 탐색이 계산한 점에서의 확인이 `preset_scan.stats_order`에 있다. 정확도는 오라클 시나리오 15개에서 잰 것이다(`stats_extrema.*`). 접점 배열의 네 치수에서는 f64 기준 구현의 극값과도 비교한다(`contact_hard_points_*`). 극값을 구할 때 쓰는 건너뛰기와 주기 축소는 추정과 근사이며, 거친 스캔점 전부에서 전수 다듬기와 비교한 가장 큰 차가 `preset_scan.pruned_vs_exhaustive_max`에 있다. 다듬는 후보 수에는 상한이 있고, 오라클 시나리오 15개와 색 범위 스캔이 계산하는 점에서 거기에 닿지 않음을 테스트가 매번 확인한다. 허용 범위에는 상한에 닿는 치수도 있다(예: 접점 배열 피치 880 nm, CD 10 nm). 앱 화면은 상한에 닿았는지를 보이지 않고, 그런 두 치수에서 값이 전수 다듬기와 같은지는 `preset_scan.capped_points_vs_exhaustive_max`에 있다. 위에 적은 점들 밖의 치수에서 정확도, 건너뛰기·주기 축소의 영향, 상한은 테스트가 확인하지 않는다.
- **읽기값의 강도는 통계 칸과 같은 영상에서 읽는다.** 포인터나 방향키로 고른 점의 강도를 코어가 대역 제한 보간으로 계산한다. 그래서 기준점의 읽기값은 "패턴 중심 강도"와 같다. 마스크의 투과율 읽기값은 표시 격자 래스터의 양선형 보간이다.
- **광원 구적 오차는 조건에 따라 허용오차에 가깝다.** 광원은 점으로 나눠 더한다. 점 수는 y 방향으로 변하지 않는 마스크가 약 6120개, 접점 배열이 약 6120개(피치 480 nm 초과) 또는 12288개, 라인 엔드와 L 형상이 약 1140개다. 적힌 시험점 132개에서 조밀한 풀이와의 차가 가장 컸을 때 3.8e-3이었고 허용오차는 4e-3이다(`quadrature_*`, 가장 큰 곳은 콘택 피치 594 nm CD 446 nm, 원형 σ 0.95, NA 0.60, 디포커스 0). 시험점의 범위는 이렇다. 치수는 밀집 L/S 피치 152·188·393·884 nm(CD는 피치의 절반), 콘택 피치/CD 172/95·264/198·594/446 nm, 고립 라인 CD 60 nm, L 형상 CD 90 nm, 라인 엔드 CD 60 nm와 팁 간격 100 nm다. 조명은 원형 σ 0.30·0.95, 환형 0.70/0.90·0.10/0.30, 다이폴 X·Y, C-quad, Quasar이고, 열림각은 15·35·90°(σ 범위를 넓힌 다이폴 X 0.30/0.95와 Quasar 0/0.95 포함)다. NA는 0.60·1.00·1.35, 디포커스는 0과 200 nm다. 이 값들의 모든 조합이 아니라 [docs/CONVENTIONS.md](docs/CONVENTIONS.md) C-12의 묶음에 적힌 조합이다. 견준 영역은 반복되는 패턴이 타일 전체, 반복되지 않는 패턴이 타일 가운데 ±600 nm다. **시험점 사이의 조건은 재지 않았다.** 조밀한 기준도 완전히 수렴하지 않아서, 기준의 점 수를 바꾸면 이 차가 조건에 따라 1e-3 넘게 달라진다(한 번 잰 값). 산술 오차가 아니라 구적 자체의 오차다.
- **고립 패턴은 가운데 ±600 nm를 보장한다.** 고립 라인, 라인 엔드, L은 옆 타일의 크롬이 간섭하지 않게 따로 푼다([docs/CONVENTIONS.md](docs/CONVENTIONS.md) C-10). 시험 조건 열 개에서 그 패턴 하나만 있는 영상(연속 주파수 적분)과의 차는 가운데 ±600 nm에서 1.7e-3 이하였고 허용오차는 4e-3이다(`isolation.line`, `isolation.plane`). 허용하는 광학과 치수에서 무작위로 고른 1350개와 나쁜 쪽을 찾아간 4800번의 풀이에서는 3.2e-3 이하였다(한 번 잰 값, 가장 큰 곳은 L 형상을 넓은 원형 광원으로 비출 때이고 광원 구적의 오차다). ±600 nm 밖은 보장하지 않는다. "계산 타일 전체" 보기의 가장자리에서는 시험한 조건에서 4.2e-2까지 달랐다. 기본 광학에서는 가장자리도 1e-4 안이다.
- **값을 끄는 동안의 영상은 광원점을 줄인 미리보기다.** 콘택 어레이는 768개, 라인 엔드와 L 형상은 192개의 광원점을 요청한다(밀집 L/S와 고립 라인은 끄는 동안에도 최종을 계산하므로 미리보기가 없다). 시험한 210개 조건에서 최종 영상과의 가장 큰 차는 1.9e-2이고, 한도는 색 다섯 칸(5 × 1.2 / 255)이다(`preview_vs_final_*`, C-12). 시험점 사이의 조건은 재지 않았다. 화면은 미리보기를 "미리보기"로 표시하고, 손을 놓으면 최종 결과로 바꾼다. 아래의 계산 시간 표는 최종 계산의 것이다. 라인 엔드의 최종은 계획할 때 가정한 150 ms를 넘는다(개발 기계에서 191 ms).
- **허용오차는 느슨한 것이 있다.** 골든 비교의 상대 허용오차 1e-4는 실측 최대 차의 약 87배다. 이 허용오차로도 틀린 규약을 걸러내는지는 `golden_mutation.*`가 따로 보인다. x 방향 거울 뒤집기만은 이 뱅크가 x 대칭이라 골든으로 구별되지 않고, x 방향은 `invariances_direction`이 지킨다. 각 허용오차를 정한 근거는 [docs/CONVENTIONS.md](docs/CONVENTIONS.md) C-12에 있다.

### 다시 돌리기

```sh
cargo test -p litho-core --release                                                # 검증 요약 갱신
cd web && npm run build:wasm && npx vitest run src/compute/wasm.presets.test.ts   # WASM 일치와 계산 시간
node scripts/update-readme-validation.mjs                                         # 아래 표 다시 쓰기
node scripts/update-readme-validation.mjs --check                                 # CI가 하는 검사
```

같은 요약 파일이 배포된 사이트의 `validation/summary.json`에도 있다(https://simkoon.github.io/opc3d-simulation/validation/summary.json). 그 파일의 `git_sha`가 배포된 빌드의 커밋 해시다. 아래 표의 실측값은 표를 마지막으로 만든 개발 기계의 값이고, 배포 빌드의 값은 그 파일에서 확인한다. 커널 데이터의 출처와 라이선스는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 있다.

### 항목과 실측값

<!-- validation:start -->

표는 `scripts/update-readme-validation.mjs`가 `target/validation/summary.json`에서 만든다. 손으로 고치지 않는다. 실측값은 유효숫자 2자리이고 기계마다 끝자리가 다를 수 있어서, CI는 항목 id와 허용오차만 요약과 비교한다.

#### 통과 기준 (148개)

| 항목 | 요구사항 | 측정량 | 허용오차 | 실측값 | 근거 |
|---|---|---|---|---|---|
| `clear_field_dark_zero` | PHYS-05 | max \|I\|, all-dark mask, engine and f64 reference | ≤ 1e-12 | 0 | O-1: nothing transmitted gives no light |
| `clear_field_f32` | PHYS-05 | max \|I - 1\|, f32 engine, 3 tiles x 3 source sets | ≤ 1e-6 | 0 | O-1 clear field, f32 rounding |
| `clear_field_f64` | PHYS-05 | max \|I - 1\|, f64 reference, 3 tiles x 3 source sets | ≤ 1e-12 | 0 | O-1 clear field; measured 1.4e-15 in the research prototype |
| `contact_hard_points_f32_vs_f64` | PHYS-05 | max \|f32 engine - f64 reference\| on the computation grid, same 768 source points, contact array at four hard sizes; worst at pitch 156 nm, CD 137 nm | ≤ 1e-5 | 1.3e-7 | f32 FFT, f64 intensity sum; reference shares no code with the engine |
| `contact_hard_points_stats_vs_f64` | IMG-03 | max \|stats.min or stats.max - extremum of the continuous f64 reference\|, contact array at four hard sizes; worst at pitch 100 nm, CD 98 nm | ≤ 1e-5 | 1e-7 | f64 reference searched directly over one unit cell, same 12288 source points (C-13) |
| `cutoff_f64_reference` | PHYS-05 | max \|I - 0.25\| of the f64 reference, P = 60, 70, 75 nm | ≤ 1e-12 | 0 | O-2: contrast measured 2e-14 in the research prototype |
| `cutoff_p60_contrast` | PHYS-05 | max - min of the engine image, P = 60 nm, CD = P/2 | ≤ 1e-6 | 0 | O-2: first order cannot enter the pupil (cutoff 75.24 nm, D-09) |
| `cutoff_p60_mean` | PHYS-05 | \|mean - 0.25\|, P = 60 nm, CD = P/2 | ≤ 1e-6 | 0 | O-2: image equals a0^2 = (1 - CD/P)^2 = 0.25 |
| `cutoff_p70_contrast` | PHYS-05 | max - min of the engine image, P = 70 nm, CD = P/2 | ≤ 1e-6 | 0 | O-2: first order cannot enter the pupil (cutoff 75.24 nm, D-09) |
| `cutoff_p70_mean` | PHYS-05 | \|mean - 0.25\|, P = 70 nm, CD = P/2 | ≤ 1e-6 | 0 | O-2: image equals a0^2 = (1 - CD/P)^2 = 0.25 |
| `cutoff_p75_contrast` | PHYS-05 | max - min of the engine image, P = 75 nm, CD = P/2 | ≤ 1e-6 | 0 | O-2: first order cannot enter the pupil (cutoff 75.24 nm, D-09) |
| `cutoff_p75_mean` | PHYS-05 | \|mean - 0.25\|, P = 75 nm, CD = P/2 | ≤ 1e-6 | 0 | O-2: image equals a0^2 = (1 - CD/P)^2 = 0.25 |
| `cutoff_p80_contrast` | PHYS-05 | max - min of the engine image, P = 80 nm, CD = 40 nm | ≥ 1e-2 | 0.059 | O-2: just above the cutoff the image must show contrast |
| `fft_conventions_normalization` | PHYS-05 | max of \|DC - mean\|, \|inverse(delta) - exponential\|, \|inverse(forward(x)) - x\| | ≤ 1e-5 | 1.2e-7 | C-02: forward 1/(Nx Ny), inverse unscaled; f32 rounding |
| `fft_conventions_peak_index` | PHYS-05 | max deviation of the forward spectrum of a single complex exponential from a unit delta | ≤ 1e-5 | 9.9e-16 | C-01 sign and C-03 [iy][ix] order; f32 rounding |
| `golden_bank.clear_field` | PHYS-05 | \|sum scale_i \|K_i(DC)\|^2 - manifest clear field\| | ≤ 1e-6 | 3.8e-8 | SOCS 경로의 clear field는 1이 아니라 약 0.9515다. 경로는 정규화하지 않고 OPC Studio를 그대로 재현한다(C-09) |
| `golden_mutation.l_shape_asym.column_flip_is_invisible` | PHYS-05 | max \|column-flipped - plain\| / peak | ≤ 1e-5 | 7e-7 | 이 커널 뱅크는 x 거울에 대칭이라 열 뒤집기를 구별하지 못한다. x 방향 오류는 analytic의 방향 테스트(C-03)가 지킨다 |
| `golden_mutation.l_shape_asym.guard_128` | PHYS-05 | max \|guard 128 - OPC Studio\| / peak | ≥ 1e-2 | 0.18 | 변이 검사: 규약을 틀리게 준 결과가 골든 일치 허용오차보다 훨씬 크게 어긋난다 (골든 일치가 이 오류를 실제로 잡는다) |
| `golden_mutation.l_shape_asym.kernels_20` | PHYS-05 | max \|20 kernels - OPC Studio\| / peak | ≥ 5e-4 | 6.5e-3 | 변이 검사: 규약을 틀리게 준 결과가 골든 일치 허용오차보다 훨씬 크게 어긋난다 (골든 일치가 이 오류를 실제로 잡는다) |
| `golden_mutation.l_shape_asym.row_flip` | PHYS-05 | max \|row flip - OPC Studio\| / peak | ≥ 1e-2 | 0.07 | 변이 검사: 규약을 틀리게 준 결과가 골든 일치 허용오차보다 훨씬 크게 어긋난다 (골든 일치가 이 오류를 실제로 잡는다) |
| `golden_mutation.l_shape_asym.transpose` | PHYS-05 | max \|transpose - OPC Studio\| / peak | ≥ 1e-2 | 0.042 | 변이 검사: 규약을 틀리게 준 결과가 골든 일치 허용오차보다 훨씬 크게 어긋난다 (골든 일치가 이 오류를 실제로 잡는다) |
| `golden_mutation.line_end_offcentre.column_flip_is_invisible` | PHYS-05 | max \|column-flipped - plain\| / peak | ≤ 1e-5 | 6.5e-7 | 이 커널 뱅크는 x 거울에 대칭이라 열 뒤집기를 구별하지 못한다. x 방향 오류는 analytic의 방향 테스트(C-03)가 지킨다 |
| `golden_mutation.line_end_offcentre.guard_128` | PHYS-05 | max \|guard 128 - OPC Studio\| / peak | ≥ 1e-2 | 0.2 | 변이 검사: 규약을 틀리게 준 결과가 골든 일치 허용오차보다 훨씬 크게 어긋난다 (골든 일치가 이 오류를 실제로 잡는다) |
| `golden_mutation.line_end_offcentre.kernels_20` | PHYS-05 | max \|20 kernels - OPC Studio\| / peak | ≥ 5e-4 | 5.9e-3 | 변이 검사: 규약을 틀리게 준 결과가 골든 일치 허용오차보다 훨씬 크게 어긋난다 (골든 일치가 이 오류를 실제로 잡는다) |
| `golden_mutation.line_end_offcentre.row_flip` | PHYS-05 | max \|row flip - OPC Studio\| / peak | ≥ 1e-2 | 0.068 | 변이 검사: 규약을 틀리게 준 결과가 골든 일치 허용오차보다 훨씬 크게 어긋난다 (골든 일치가 이 오류를 실제로 잡는다) |
| `golden_mutation.line_end_offcentre.transpose` | PHYS-05 | max \|transpose - OPC Studio\| / peak | ≥ 1e-2 | 0.041 | 변이 검사: 규약을 틀리게 준 결과가 골든 일치 허용오차보다 훨씬 크게 어긋난다 (골든 일치가 이 오류를 실제로 잡는다) |
| `golden_socs.contact_array` | PHYS-05 | max \|SOCS - OPC Studio\| / peak | ≤ 1.01e-4 | 7.6e-7 | 인덱스 공간의 규약 검증(FFT 부호, 정규화, 축, 래스터화, 커널 배치). nm 스케일은 analytic 테스트가 검증 |
| `golden_socs.dense_ls` | PHYS-05 | max \|SOCS - OPC Studio\| / peak | ≤ 1.01e-4 | 6.9e-7 | 인덱스 공간의 규약 검증(FFT 부호, 정규화, 축, 래스터화, 커널 배치). nm 스케일은 analytic 테스트가 검증 |
| `golden_socs.iso_line` | PHYS-05 | max \|SOCS - OPC Studio\| / peak | ≤ 1.01e-4 | 1.2e-6 | 인덱스 공간의 규약 검증(FFT 부호, 정규화, 축, 래스터화, 커널 배치). nm 스케일은 analytic 테스트가 검증 |
| `golden_socs.l_shape` | PHYS-05 | max \|SOCS - OPC Studio\| / peak | ≤ 1.01e-4 | 7.5e-7 | 인덱스 공간의 규약 검증(FFT 부호, 정규화, 축, 래스터화, 커널 배치). nm 스케일은 analytic 테스트가 검증 |
| `golden_socs.l_shape_asym` | PHYS-05 | max \|SOCS - OPC Studio\| / peak | ≤ 1.01e-4 | 7.6e-7 | 인덱스 공간의 규약 검증(FFT 부호, 정규화, 축, 래스터화, 커널 배치). nm 스케일은 analytic 테스트가 검증 |
| `golden_socs.line_end` | PHYS-05 | max \|SOCS - OPC Studio\| / peak | ≤ 1.01e-4 | 9.4e-7 | 인덱스 공간의 규약 검증(FFT 부호, 정규화, 축, 래스터화, 커널 배치). nm 스케일은 analytic 테스트가 검증 |
| `golden_socs.line_end_offcentre` | PHYS-05 | max \|SOCS - OPC Studio\| / peak | ≤ 1.01e-4 | 1.1e-6 | 인덱스 공간의 규약 검증(FFT 부호, 정규화, 축, 래스터화, 커널 배치). nm 스케일은 analytic 테스트가 검증 |
| `invariances_direction` | PHYS-05 | max centroid error in nm of a 200 x 100 chrome rectangle centred at (+300, +150), weights max(0, 0.8 - I) | ≤ 2 | 0.85 | O-4(c): C-03 row 0 is the smallest y, column 0 the smallest x; an x mirror, y mirror or transpose moves the centroid by hundreds of nm |
| `invariances_direction_mirror_about_centre` | PHYS-05 | max \|I(c + u, c + v) - I(c - u, c + v)\| and the y analogue, c = (300, 150) | ≤ 1e-5 | 2.4e-7 | O-4(a) about the rectangle's own centre; f32 rounding |
| `invariances_symmetry_contact` | PHYS-05 | max asymmetry of the contact image (x flip, y flip, transpose) | ≤ 1e-6 | 2.3e-10 | O-4(a): D4-closed source and pixel-centre sampling make the image symmetric |
| `invariances_symmetry_line` | PHYS-05 | max asymmetry of the line image (x flip, y flip) | ≤ 1e-6 | 1.2e-7 | O-4(a): D4-closed source and pixel-centre sampling make the image symmetric |
| `invariances_translation` | PHYS-05 | max \|I_shifted(x + d) - I_base(x)\| over 32 random shifts, off-grid d in +-20 nm | ≤ 1e-5 | 3e-7 | O-4(b): a spectrum phase moves the image by exactly the shift |
| `invariances_translation_control` | PHYS-05 | max \|I_shifted(x) - I_base(x)\| for a 7.3 nm shift (the image must move) | ≥ 1e-2 | 0.11 | negative control of O-4(b) |
| `isolation.clear_field` | IMG-01 | max \|I - 1\| without chrome, sigma 0.95, 6 shapes, the solves of the line end and the L. largest at z -200 | ≤ 1e-6 | 1.8e-7 | C-05: the background goes through the unmodified pupil |
| `isolation.large_tile` | IMG-01 | line end and L shape, display image within +-600 nm against a 16384 nm tile. largest at line end 396/257, dipole x 0.83/0.84 | ≤ 4e-3 | 3.3e-3 | the same patterns on a 16384 nm tile with the unmodified pupil and the same number of source points |
| `isolation.line` | IMG-01 | isolated line, display image within +-600 nm against the tile-free image. largest at iso 471, dipole x 0.90/0.91 | ≤ 4e-3 | 1.7e-3 | integral over continuous frequency, no tile, no FFT, no engine code (support/standalone_f64.rs) |
| `isolation.plane` | IMG-01 | line end and L shape, display image within +-600 nm (every fifth sample) against the tile-free image. largest at line end 270/100, dipole x 0.88/0.89 | ≤ 4e-3 | 2.3e-4 | integral over continuous frequency, no tile, no FFT, no engine code (support/standalone_f64.rs) |
| `isolation.preview` | IMG-01 | preview against final, whole display image, isolated patterns with narrow sources. largest at line end 60/100, default | ≤ 2.352941176470588e-2 | 2.1e-3 | five steps of the colour scale (C-12) |
| `isolation.two_tiles` | IMG-01 | isolated patterns within +-600 nm, on the solve tile and on one 2048 nm larger. largest at iso 673, dipole x 0.90/0.92 | ≤ 1e-3 | 7.5e-4 | the image of an isolated pattern has no tile in it |
| `isolation.two_tiles_slowest` | IMG-01 | isolated patterns within +-600 nm, on the solve tile and on one 2048 nm larger. largest at iso 471, dipole x 0.90/0.91 | ≤ 4e-3 | 1.6e-3 | the one condition where the row tile leaves more than 1e-3 (C-10) |
| `isolation.whole_tile_extremes` | IMG-01 | line end 400/400, stats.min and stats.max against the same region of a 16384 nm tile. largest at max | ≤ 4e-3 | 1.7e-4 | the same patterns on a 16384 nm tile with the unmodified pupil and the same number of source points |
| `mask_tone_complement` | PHYS-05 | max \|a_bright(k) + a_dark(k)\| over five non-DC harmonics | ≤ 1e-6 | 0 | C-07: the two tones are complements, so non-DC coefficients differ by sign |
| `mask_tone_dc` | PHYS-05 | max \|DC - area fraction\| of a bright (1 - f) and a dark (f) mask, f = 2800/14400 | ≤ 1e-6 | 2.6e-8 | C-07: bright field is background 1 with chrome 0, dark field background 0 with holes 1 |
| `optics.defocus_clear_field_f32` | IMG-02 | max \|I - 1\| at z = -200 and 200 nm, 6 shapes x 3 tiles x S 144/768 | ≤ 1e-6 | 1.2e-7 | C-05: the defocus factor of the zero order has unit modulus |
| `optics.defocus_f64_contact` | IMG-02 | max \|f32 engine - f64 direct sum\|, contact, S 768, dipole X and conventional, z = -200 and 120 nm | ≤ 1e-5 | 2.3e-8 | C-05: the whole path with its own phase formula and no FFT |
| `optics.defocus_f64_dense` | IMG-02 | max \|f32 engine - f64 direct sum\|, dense, S 768, dipole X and conventional, z = -200 and 120 nm | ≤ 1e-5 | 7.4e-8 | C-05: the whole path with its own phase formula and no FFT |
| `optics.defocus_f64_line_end` | IMG-02 | max \|f32 engine - f64 direct sum\|, line_end, S 144, dipole X and conventional, z = -200 and 120 nm | ≤ 1e-5 | 1.6e-7 | C-05: the whole path with its own phase formula and no FFT |
| `optics.defocus_matched_dipole` | IMG-02 | max \|I(z) - I(0)\|, source +-1/(2P), L/S 100 nm, z = -200, 100, 200 nm | ≤ 1e-6 | 1.8e-7 | C-05: both orders that pass have the same \|f\| |
| `optics.defocus_talbot` | IMG-02 | max \|I(z_T) - I(0)\|, on-axis point, L/S 160 nm, z_T about 295 nm | ≤ 1e-5 | 3.6e-7 | C-05: the orders gain a whole turn at z_T = lambda / (n - sqrt(n^2 - (lambda/P)^2)) |
| `optics.defocus_talbot_half` | IMG-02 | max \|I(z_T / 2) - I(0)\| | ≥ 1e-2 | 1.3 | C-05: half way the image is not the focused one |
| `optics.defocus_three_beam_paraxial_z100` | IMG-02 | negative control: max \|engine - paraxial closed form\|, L/S 160 nm, z = 100 nm | ≥ 1e-2 | 0.29 | C-05: the paraxial phase must not pass the check |
| `optics.defocus_three_beam_z100` | IMG-02 | max \|engine - closed form\|, on-axis point, L/S 160 nm, z = 100 nm | ≤ 1e-5 | 1.6e-7 | C-05: exact immersion phase between the orders 0 and +-1 |
| `optics.defocus_three_beam_z200` | IMG-02 | max \|engine - closed form\|, on-axis point, L/S 160 nm, z = 200 nm | ≤ 1e-5 | 1.5e-7 | C-05: exact immersion phase between the orders 0 and +-1 |
| `optics.defocus_three_beam_z50` | IMG-02 | max \|engine - closed form\|, on-axis point, L/S 160 nm, z = 50 nm | ≤ 1e-5 | 9.4e-8 | C-05: exact immersion phase between the orders 0 and +-1 |
| `optics.defocus_two_beam_flipped_sign` | IMG-02 | negative control: max \|engine - closed form of the flipped sign\|, z = 100 nm | ≥ 1e-2 | 0.4 | C-05: the opposite sign must not pass the check |
| `optics.defocus_two_beam_oblique` | IMG-02 | max \|engine - closed form\|, source sigma +0.8, L/S 100 nm, z = 100 nm | ≤ 1e-5 | 1.2e-7 | C-01, C-05: the sign of the phase moves the image |
| `optics.defocus_z_symmetry` | IMG-02 | max \|I(+150 nm) - I(-150 nm)\|, L shape, 6 shapes, S 144 | ≤ 1e-6 | 1.2e-7 | C-05: real mask and point-symmetric source |
| `optics.f64_contact_na_060` | IMG-02 | max \|f32 engine - f64 direct sum\|, contact_na_060, Quasar 0.3/0.95, NA 0.60, z = -200 nm, S 768 | ≤ 1e-5 | 4.6e-8 | C-05: the whole path away from NA 1.35, with no FFT |
| `optics.f64_dense_na_085` | IMG-02 | max \|f32 engine - f64 direct sum\|, dense_na_085, Annular 0.5/0.8, NA 0.85, z = 150 nm, S 768 | ≤ 1e-5 | 5.8e-9 | C-05: the whole path away from NA 1.35, with no FFT |
| `optics.f64_l_shape_na_110` | IMG-02 | max \|f32 engine - f64 direct sum\|, l_shape_na_110, DipoleY 0.6/0.9, NA 1.10, z = -90 nm, S 144 | ≤ 1e-5 | 3.7e-8 | C-05: the whole path away from NA 1.35, with no FFT |
| `optics_clear_field_f32` | IMG-01 | max \|I - 1\|, 6 shapes x NA 0.60/1.00/1.35 x 3 tiles x S 144/768 | ≤ 1e-6 | 0 | C-02, C-08: the image is divided by the weight that passes the pupil |
| `optics_cutoff_annular_x_blocked` | IMG-01 | max - min, L/S pitch 0.5% under the Annular limit | ≤ 1e-6 | 0 | C-05: no first order reaches the pupil |
| `optics_cutoff_annular_x_open` | IMG-01 | max - min, L/S pitch 3% over the Annular limit | ≥ 1e-3 | 0.023 | C-05: the outermost source points pass a first order |
| `optics_cutoff_closed_form` | IMG-01 | max \|limit - lambda/(NA(1+sigma_out))\| in nm, conventional, annular, C-quad | ≤ 1e-12 | 0 | C-05: a source that reaches the axis at sigma_out |
| `optics_cutoff_dipole_x_y_blocked` | IMG-01 | max - min, L/S pitch 0.5% under the DipoleX limit | ≤ 1e-6 | 0 | C-05: no first order reaches the pupil |
| `optics_cutoff_dipole_x_y_open` | IMG-01 | max - min, L/S pitch 3% over the DipoleX limit | ≥ 1e-3 | 6.5e-3 | C-05: the outermost source points pass a first order |
| `optics_cutoff_dipole_y_x_blocked` | IMG-01 | max - min, L/S pitch 0.5% under the DipoleY limit | ≤ 1e-6 | 0 | C-05: no first order reaches the pupil |
| `optics_cutoff_dipole_y_x_open` | IMG-01 | max - min, L/S pitch 3% over the DipoleY limit | ≥ 1e-3 | 6.5e-3 | C-05: the outermost source points pass a first order |
| `optics_cutoff_pole_values` | IMG-01 | max \|limit - expected\| in nm, dipole X/Y and Quasar at 0.7/0.9, 35 deg, NA 1.35 | ≤ 1e-2 | 3.7e-3 | C-08: the limit comes from the point of the source that reaches furthest |
| `optics_cutoff_quasar_x_blocked` | IMG-01 | max - min, L/S pitch 0.5% under the Quasar limit | ≤ 1e-6 | 0 | C-05: no first order reaches the pupil |
| `optics_cutoff_quasar_x_open` | IMG-01 | max - min, L/S pitch 3% over the Quasar limit | ≥ 1e-3 | 0.013 | C-05: the outermost source points pass a first order |
| `optics_orders_centre_rule` | IMG-05 | negative control: \|rule on the order centre - disc overlap\|, L/S 120 nm | ≥ 4e-3 | 0.31 | C-15: an order passes in part; its centre does not decide it |
| `optics_orders_continuous_vs_tile_spectrum` | IMG-05 | max \|continuous transform - tile coefficient x tile area\| / peak, origin excluded, 3 patterns | ≤ 1e-6 | 4.3e-8 | C-15: the background delta is left out; the rectangles have the same transform |
| `optics_orders_pass_p120_first` | IMG-05 | \|pass fraction of the order +-1 - disc overlap 31.18%\|, L/S 120 nm, NA 1.35 | ≤ 4e-3 | 1.5e-4 | C-15: weight of the solved source points whose shifted frequency is in the pupil |
| `optics_orders_pass_p120_na080_first` | IMG-05 | \|pass fraction of the order +-1 - disc overlap 0%\|, L/S 120 nm, NA 0.8 | ≤ 4e-3 | 0 | C-15: weight of the solved source points whose shifted frequency is in the pupil |
| `optics_orders_pass_p200_first` | IMG-05 | \|pass fraction of the order +-1 - disc overlap 45.68%\|, L/S 200 nm, NA 1.35 | ≤ 4e-3 | 2.1e-4 | C-15: weight of the solved source points whose shifted frequency is in the pupil |
| `optics_orders_pass_p200_second` | IMG-05 | \|pass fraction of the order +-2 - disc overlap 23.59%\|, L/S 200 nm, NA 1.35 | ≤ 4e-3 | 1.1e-4 | C-15: weight of the solved source points whose shifted frequency is in the pupil |
| `optics_orders_pass_p80_first` | IMG-05 | \|pass fraction of the order +-1 - disc overlap 4.86%\|, L/S 80 nm, NA 1.35 | ≤ 4e-3 | 5.3e-4 | C-15: weight of the solved source points whose shifted frequency is in the pupil |
| `optics_source_cquad90_vs_annular` | IMG-01 | max \|I - annular I\|, Cquad at 90 deg, S 6144, L/S and holes | ≤ 4e-3 | 6.1e-4 | C-08: poles that cover the whole ring are the annulus |
| `optics_source_dipole_x180_vs_annular` | IMG-01 | max \|I - annular I\|, DipoleX at 180 deg, S 6144, L/S and holes | ≤ 4e-3 | 4.5e-4 | C-08: poles that cover the whole ring are the annulus |
| `optics_source_dipole_y180_vs_annular` | IMG-01 | max \|I - annular I\|, DipoleY at 180 deg, S 6144, L/S and holes | ≤ 4e-3 | 4.5e-4 | C-08: poles that cover the whole ring are the annulus |
| `optics_source_quasar90_vs_annular` | IMG-01 | max \|I - annular I\|, Quasar at 90 deg, S 6144, L/S and holes | ≤ 4e-3 | 9.2e-4 | C-08: poles that cover the whole ring are the annulus |
| `optics_source_weight_sum` | IMG-01 | max \|sum of weights - 1\| (compensated), 6 shapes x 5 settings x 4 source counts | ≤ 1e-15 | 1.1e-16 | C-08: the weights of one source add up to 1 |
| `preset_scan.capped_points_vs_exhaustive_max` | IMG-03 | largest \|operating - exhaustive\| of stats.min and stats.max over 2 scenarios where the polish cap is hit; worst at ContactArray, pitch 880 nm, CD 10 nm | ≤ 1e-5 | 0 | 다듬는 후보 수의 상한에 닿는 허용 치수에서의 전수 다듬기 비교. 앱 경로는 상한에 닿았는지를 보이지 않는다 (C-13) |
| `preset_scan.dim_point_changed_pixels_min` | PHYS-05 | over the 5 visible scan points darker than one colour step, the fewest display pixels whose colour index changes for a 1 nm CD change; at ContactArray, pitch 1000 nm, CD 19 nm | ≥ 1 | 64 | 다섯 프리셋의 허용 치수 범위 전체를 로그 간격 8값(컨트롤마다)으로 훑은 결정적 스캔점 |
| `preset_scan.display_max_headroom` | IMG-03 | largest scan intensity at the default optics must stay below the colour ceiling AERIAL_DISPLAY_MAX (lut.ts) | ≤ 1.2 | 1.1 | 다섯 프리셋의 허용 치수 범위를 로그 간격 8값(컨트롤마다)으로 훑고, 프리셋마다 가장 밝은 세 점에서 1 nm까지 좌표 패턴 탐색으로 좁힌 결정적 스캔. 그 사이의 모든 치수를 계산한 것은 아니다 |
| `preset_scan.field_sensitivity_min` | PHYS-05 | over the scan points whose brightest pixel is at least one colour step, the smallest max \|ΔI\| on the display grid for a 1 nm CD change; least sensitive: ContactArray, pitch 120 nm, CD 19 nm | ≥ 1e-3 | 1e-3 | 다섯 프리셋의 허용 치수 범위 전체를 로그 간격 8값(컨트롤마다)으로 훑은 결정적 스캔점 |
| `preset_scan.pruned_vs_exhaustive_max` | IMG-03 | largest \|operating - exhaustive\| of stats.min and stats.max over 164 coarse scan points (clear field = 1); worst at DenseLs, pitch 60 nm, CD 10 nm | ≤ 1e-5 | 0 | 거친 스캔점 전부에서 운영 경로(주기 축소, 건너뛰기, 후보 상한)의 극값을 전수 다듬기(타일 전체의 모든 후보를 다듬는다. 건너뛰기와 상한이 없고 축 불변만 쓴다)와 비교했다. 스캔점 사이의 치수는 비교하지 않았다 |
| `preset_scan.search_reaches_known_peak` | IMG-03 | largest stats.max where the pattern searches from the three brightest coarse contact-array points stopped (1.115065 at ContactArray, pitch 984 nm, CD 593 nm) minus stats.max at the known point of the code review (1.113822 at ContactArray, pitch 1000 nm, CD 590 nm) | ≥ -1e-6 | 1.2e-3 | 다섯 프리셋의 허용 치수 범위를 로그 간격 8값(컨트롤마다)으로 훑고, 프리셋마다 가장 밝은 세 점에서 1 nm까지 좌표 패턴 탐색으로 좁힌 결정적 스캔. 그 사이의 모든 치수를 계산한 것은 아니다. 탐색 최댓값은 거친 스캔점에서 출발한 탐색이 멈춘 점들의 최댓값이고, 알려진 점은 탐색의 시작점으로도 탐색 최댓값에도 넣지 않았다 |
| `preset_scan.stats_order` | IMG-03 | largest max(min - center, center - max) over 164 coarse scan points, 292 pattern-search points and 1 known point; worst at DenseLs, pitch 60 nm, CD 10 nm | ≤ 1e-6 | 0 | 다섯 프리셋의 허용 치수 범위를 로그 간격 8값(컨트롤마다)으로 훑고, 프리셋마다 가장 밝은 세 점에서 1 nm까지 좌표 패턴 탐색으로 좁힌 결정적 스캔. 그 사이의 모든 치수를 계산한 것은 아니다 |
| `preview_vs_final_2d` | APP-02 | max \|preview - final\| over 105 conditions; worst at L 90, annular 0.00/0.95, NA 1.35, z 200 (S 192) | ≤ 2.352941176470588e-2 | 0.016 | C-12: five colour steps of the 0 to 1.2 scale, whole display image |
| `preview_vs_final_contact` | APP-02 | max \|preview - final\| over 105 conditions; worst at contact 414/311, annular 0.00/0.95, NA 1.35, z 200 (S 768) | ≤ 2.352941176470588e-2 | 0.019 | C-12: five colour steps of the 0 to 1.2 scale, whole display image |
| `quadrature_convergence_contact_120_60_dark` | PHYS-05 | max \|engine (S = 12288) - f64 reference (S = 34560)\| at 9 points, contact_120_60_dark | ≤ 4e-3 | 1.3e-4 | C-12: the engine's source count for this mask against a reference with far more points |
| `quadrature_convergence_dense_ls_120_60` | PHYS-05 | max \|engine (S = 6120) - f64 reference (S = 34560)\| at 54 points, dense_ls_120_60 | ≤ 4e-3 | 1.2e-4 | C-12: the engine's source count for this mask against a reference with far more points |
| `quadrature_convergence_isolated_line_60` | PHYS-05 | max \|engine (S = 6120) - f64 reference (S = 34560)\| at 64 points, isolated_line_60 | ≤ 4e-3 | 2.8e-4 | C-12: the engine's source count for this mask against a reference with far more points |
| `quadrature_convergence_l_shape` | PHYS-05 | max \|engine (S = 1140) - f64 reference (S = 34560)\| at 9 points, l_shape | ≤ 4e-3 | 4e-4 | C-12: the engine's source count for this mask against a reference with far more points |
| `quadrature_convergence_line_end_60_gap_100` | PHYS-05 | max \|engine (S = 1140) - f64 reference (S = 34560)\| at 9 points, line_end_60_gap_100 | ≤ 4e-3 | 9.4e-4 | C-12: the engine's source count for this mask against a reference with far more points |
| `quadrature_low_na` | IMG-01 | max \|engine - dense\| over 54 conditions of the low_na group; worst at contact 594/446, conventional 0.95, NA 0.60, z 0 nm (S 6120) | ≤ 4e-3 | 3.8e-3 | C-12: display image against the same engine with 49152 (line end, L: 12288) source points |
| `quadrature_old_count_768` | IMG-01 | \|S 768 - dense\| at dense 393, annular 0.70/0.90, NA 1.35, z 0 nm | ≥ 5e-3 | 0.012 | negative control: the Phase 1 count exceeds the quadrature cap at this pitch |
| `quadrature_pole_angles` | IMG-01 | max \|engine - dense\| over 15 conditions of the pole_angles group; worst at dense 393, quasar 0.00/0.95 90 deg, NA 1.35, z 0 nm (S 6148) | ≤ 4e-3 | 9.6e-4 | C-12: display image against the same engine with 49152 (line end, L: 12288) source points |
| `quadrature_shapes` | IMG-01 | max \|engine - dense\| over 9 conditions of the shapes group; worst at dense 393, cquad, NA 1.35, z 0 nm (S 6136) | ≤ 4e-3 | 4.9e-4 | C-12: display image against the same engine with 49152 (line end, L: 12288) source points |
| `quadrature_sizes` | IMG-01 | max \|engine - dense\| over 48 conditions of the sizes group; worst at L 90, conventional 0.95, NA 1.35, z 200 nm (S 1140) | ≤ 4e-3 | 3.3e-3 | C-12: display image against the same engine with 49152 (line end, L: 12288) source points |
| `quadrature_small_sigma` | IMG-01 | max \|engine - dense\| over 6 conditions of the small_sigma group; worst at contact 264/198, conventional 0.30, NA 1.35, z 0 nm (S 12288) | ≤ 4e-3 | 8.7e-4 | C-12: display image against the same engine with 49152 (line end, L: 12288) source points |
| `raster.subpixel_edge_step` | PHYS-03 | max \|change of boundary-pixel coverage - 0.25\| for a 1 nm edge move on 4 nm pixels | ≤ 1e-6 | 0 | 면적 커버리지 래스터: 4 nm 픽셀에서 에지를 1 nm 옮길 때 경계 픽셀이 정확히 0.25 바뀐다 |
| `resist_anchor_dense_ls_width_nm` | RES-01 | max \|printed width - 60 nm\| of dense L/S 120/60 over diffusion 0, 5, 10, 20 nm, nm | ≤ 5e-2 | 0.015 | D-34: 기본 광학, 도즈 1.0에서 결상부터 컨투어까지 거친 선폭. 임계값이 영상의 평균이라 선폭은 주기의 절반이고 확산은 평균을 바꾸지 않는다 |
| `resist_contour_2d_nm` | RES-01 | max \|I - level\| / \|grad I\| over two-dimensional lattice contours, nm | ≤ 1e-3 | 2.2e-5 | C-17: I = a + b (cos ux + cos uy) 의 컨투어 점에서 닫힌 식의 세기 차를 기울기로 나눈 거리 |
| `resist_contour_end_to_end_nm` | RES-01 | max \|contour x - two-beam closed form\| from mask through imaging, P 90 to 140 nm, nm | ≤ 5e-2 | 0.026 | 마스크 → Abbe → 확산 → 컨투어. 차이는 광원 구적 오차 ÷ 에지의 기울기다 |
| `resist_contour_residual` | RES-01 | max \|I - level\| over contour points by an independent f64 sum, clear field = 1 | ≤ 1e-5 | 4.1e-8 | C-17: 컨투어의 모든 점은 확산한 대역 제한 영상에서 임계선 위에 있다. 시험 파일의 f64 푸리에 합으로 다시 읽는다 |
| `resist_contour_three_beam_nm` | RES-01 | max \|contour x - closed form\| over three-beam images with diffusion, nm | ≤ 1e-3 | 1.3e-5 | C-17: I = \|a0 + 2 a1 cos u\|^2 의 인쇄 에지는 cos u의 2차 방정식의 근이다. 확산은 1차와 2차 고조파를 따로 줄인다 |
| `resist_contour_two_beam_nm` | RES-01 | max \|contour x - closed form\| over two-beam images with diffusion and dose, nm | ≤ 1e-3 | 3.6e-6 | C-17: I = a + b cos 의 인쇄 에지는 acos((t - a) / (b g1))의 자리다. t = 임계값 / 도즈, g1은 확산의 감쇠 |
| `resist_diffusion_attenuation_rel` | RES-01 | max relative error of the diffused amplitude and mean | ≤ 1e-6 | 1.7e-7 | C-16: 확산은 대역 제한 영상에 가우시안을 합성곱한 것이라 주파수 f의 코사인은 exp(-2 pi^2 sigma^2 f^2)배가 되고 평균은 그대로다 |
| `resist_target_vs_raster_rel` | RES-01 | max relative difference of the L target outline area and the chrome of the mask raster | ≤ 1e-7 | 3.5e-9 | C-11: 면적 커버리지 래스터의 크롬 넓이는 도형의 넓이다. 타깃 윤곽이 그려진 도형과 같은지 본다 |
| `resist_threshold_anchor_mean` | RES-01 | \|image mean - RESIST_THRESHOLD\|, clear field = 1 | ≤ 1e-4 | 4.4e-5 | D-34: 기본 광학의 밀집 L/S 120/60 영상 평균이 임계값이다. 도즈 1.0에서 이 패턴이 설계 치수로 찍히는 근거 |
| `resist_threshold_anchor_two_beam` | RES-01 | \|(max + min)/2 - image mean\|, clear field = 1 | ≤ 1e-4 | 4e-9 | D-34: a + b·cos 꼴이면 최댓값과 최솟값의 가운데가 평균이고, 평균에서 자른 선은 주기의 절반이다 |
| `source_second_moment` | PHYS-05 | max \|weighted mean of sigma^2 - (sigma_in^2 + sigma_out^2)/2\| | ≤ 1e-12 | 4e-14 | C-08: equal-area ring midpoints give the annulus second moment exactly |
| `source_weight_sum` | PHYS-05 | max \|sum of weights - 1\| over four source sets | ≤ 1e-12 | 0 | C-08: the weights of one source sum to 1 |
| `spectrum_vs_raster.aerial_iso_line` | PHYS-03 | max \|I_raster_path - I_analytic_path\| over the compute grid, isolated line CD 61, clear field = 1 | ≤ 2e-4 | 2.3e-5 | 앱 화면의 Abbe 경로는 해석 스펙트럼을 입력으로 쓴다. 이 항목은 래스터 경로와의 동치를 잰다(가정 A8) |
| `spectrum_vs_raster.contact_array_cd61` | PHYS-03 | max \|a_raster - a_analytic\| / \|a_0\| over the band, contact array pitch 120 CD 61, 2 nm raster | ≤ 5e-4 | 8.9e-5 | 앱 화면의 Abbe 경로는 해석 스펙트럼을 입력으로 쓴다. 이 항목은 래스터 경로와의 동치를 잰다(가정 A8) |
| `spectrum_vs_raster.dense_ls_cd61` | PHYS-03 | max \|a_raster - a_analytic\| / \|a_0\| over the band, dense L/S pitch 120 CD 61, 2 nm raster | ≤ 5e-4 | 7.4e-5 | 앱 화면의 Abbe 경로는 해석 스펙트럼을 입력으로 쓴다. 이 항목은 래스터 경로와의 동치를 잰다(가정 A8) |
| `spectrum_vs_raster.iso_line_cd61` | PHYS-03 | max \|a_raster - a_analytic\| / \|a_0\| over the band, isolated line CD 61, 2 nm raster | ≤ 5e-4 | 1.1e-6 | 앱 화면의 Abbe 경로는 해석 스펙트럼을 입력으로 쓴다. 이 항목은 래스터 경로와의 동치를 잰다(가정 A8) |
| `spectrum_vs_raster.l_shape_cd61` | PHYS-03 | max \|a_raster - a_analytic\| / \|a_0\| over the band, L shape CD 61, 2 nm raster | ≤ 5e-4 | 1.1e-6 | 앱 화면의 Abbe 경로는 해석 스펙트럼을 입력으로 쓴다. 이 항목은 래스터 경로와의 동치를 잰다(가정 A8) |
| `spectrum_vs_raster.line_end_cd61` | PHYS-03 | max \|a_raster - a_analytic\| / \|a_0\| over the band, line end CD 61 gap 101, 2 nm raster | ≤ 5e-4 | 8.3e-7 | 앱 화면의 Abbe 경로는 해석 스펙트럼을 입력으로 쓴다. 이 항목은 래스터 경로와의 동치를 잰다(가정 A8) |
| `spectrum_vs_raster.raster_path_cd_sensitivity` | PHYS-03 | \|centre intensity change\| of a 1 nm CD change (60 to 61) through the raster path | ≥ 1e-3 | 5.4e-3 | 래스터 경로(면적 커버리지 -> 스펙트럼 -> Abbe)에서도 1 nm CD 변화가 영상에 반영된다. 앱 화면의 Abbe 경로는 해석 스펙트럼을 입력으로 쓴다(가정 A8) |
| `stats_extrema.clamp_only_error_min` | IMG-03 | negative control: smallest error of sample extrema clamped to the anchor against the dense oracle; at 접점 배열 기본 | ≥ 1e-4 | 3.2e-4 | 오라클 시나리오 가운데 다섯에서 끼워 넣기만 하는 구현의 오차 (C-13) |
| `stats_extrema.oracle_error_max` | IMG-03 | largest \|stats.min or stats.max - dense oracle\| over 15 scenarios (clear field = 1); at 접점 배열 피치 622, CD 522 | ≤ 1e-5 | 1.1e-6 | 엔진 코드, FFT, 도함수를 쓰지 않는 조밀 재표본 오라클, 오라클 시나리오 15개 (C-13) |
| `subpixel_cd_sensitivity` | PHYS-05 | \|I_center(CD 61) - I_center(CD 60)\| of an isolated line | ≥ 1e-3 | 5.5e-3 | O-5: measured -5.5e-3 in the research prototype; pixel is 34 nm, so the change is sub-pixel |
| `two_beam_f32_vs_f64_p100_cd50` | PHYS-05 | max \|f32 engine - f64 reference\|, same 768 source points, P = 100 nm | ≤ 1e-5 | 3.9e-8 | f32 FFT rounding, f64 intensity sum; reference shares no code with the engine |
| `two_beam_f32_vs_f64_p120_cd60` | PHYS-05 | max \|f32 engine - f64 reference\|, same 768 source points, P = 120 nm | ≤ 1e-5 | 3.9e-8 | f32 FFT rounding, f64 intensity sum; reference shares no code with the engine |
| `two_beam_f32_vs_f64_p130_cd40` | PHYS-05 | max \|f32 engine - f64 reference\|, same 768 source points, P = 130 nm | ≤ 1e-5 | 1.2e-7 | f32 FFT rounding, f64 intensity sum; reference shares no code with the engine |
| `two_beam_f32_vs_f64_p140_cd70` | PHYS-05 | max \|f32 engine - f64 reference\|, same 768 source points, P = 140 nm | ≤ 1e-5 | 1e-8 | f32 FFT rounding, f64 intensity sum; reference shares no code with the engine |
| `two_beam_f32_vs_f64_p90_cd45` | PHYS-05 | max \|f32 engine - f64 reference\|, same 768 source points, P = 90 nm | ≤ 1e-5 | 3.7e-8 | f32 FFT rounding, f64 intensity sum; reference shares no code with the engine |
| `two_beam_p100_cd50` | PHYS-05 | max \|engine - closed form\|, P = 100 nm, CD = 50 nm, S = 6120 | ≤ 3e-3 | 9.2e-5 | O-3 three-beam closed form; the difference is the source quadrature error |
| `two_beam_p120_cd60` | PHYS-05 | max \|engine - closed form\|, P = 120 nm, CD = 60 nm, S = 6120 | ≤ 3e-3 | 1.3e-4 | O-3 three-beam closed form; the difference is the source quadrature error |
| `two_beam_p130_cd40` | PHYS-05 | max \|engine - closed form\|, P = 130 nm, CD = 40 nm, S = 6120 | ≤ 3e-3 | 1.1e-4 | O-3 three-beam closed form; the difference is the source quadrature error |
| `two_beam_p140_cd70` | PHYS-05 | max \|engine - closed form\|, P = 140 nm, CD = 70 nm, S = 6120 | ≤ 3e-3 | 4.2e-5 | O-3 three-beam closed form; the difference is the source quadrature error |
| `two_beam_p90_cd45` | PHYS-05 | max \|engine - closed form\|, P = 90 nm, CD = 45 nm, S = 6120 | ≤ 3e-3 | 1.8e-4 | O-3 three-beam closed form; the difference is the source quadrature error |
| `two_beam_ref_p100_cd50` | PHYS-05 | max \|f64 reference - closed form\|, P = 100 nm, CD = 50 nm, S = 8640 | ≤ 3e-3 | 1.4e-5 | O-3; measured 1.6e-4 .. 3.8e-4 in the research prototype |
| `two_beam_ref_p120_cd60` | PHYS-05 | max \|f64 reference - closed form\|, P = 120 nm, CD = 60 nm, S = 8640 | ≤ 3e-3 | 4.3e-5 | O-3; measured 1.6e-4 .. 3.8e-4 in the research prototype |
| `two_beam_ref_p130_cd40` | PHYS-05 | max \|f64 reference - closed form\|, P = 130 nm, CD = 40 nm, S = 8640 | ≤ 3e-3 | 2.9e-5 | O-3; measured 1.6e-4 .. 3.8e-4 in the research prototype |
| `two_beam_ref_p140_cd70` | PHYS-05 | max \|f64 reference - closed form\|, P = 140 nm, CD = 70 nm, S = 8640 | ≤ 3e-3 | 1.6e-4 | O-3; measured 1.6e-4 .. 3.8e-4 in the research prototype |
| `two_beam_ref_p90_cd45` | PHYS-05 | max \|f64 reference - closed form\|, P = 90 nm, CD = 45 nm, S = 8640 | ≤ 3e-3 | 3.2e-4 | O-3; measured 1.6e-4 .. 3.8e-4 in the research prototype |
| `units_and_grid_pixel_ratio` | PHYS-05 | max pixel / (lambda / (4 NA)) over eight periodic pitches | ≤ 1 | 1 | C-10: the pixel never exceeds lambda/(4 NA) = 35.74 nm |

#### 보고 전용 (50개)

| 항목 | 측정량 | 실측값 | 근거 |
|---|---|---|---|
| `abbe_vs_golden.contact_array.best_row_shift_px` | row shift of the golden image (4 nm pixels) with the smallest RMS against Abbe | 0 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.contact_array.max_abs` | max \|Abbe - golden / clear field\|, clear field = 1 | 0.11 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.contact_array.rms` | RMS(Abbe - golden / clear field), clear field = 1 | 0.017 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.contact_array.row_centroid_px` | row centroid of \|I - mean\| (Abbe minus golden), 4 nm pixels | -0.24 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.dense_ls.best_row_shift_px` | row shift of the golden image (4 nm pixels) with the smallest RMS against Abbe | 1 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.dense_ls.max_abs` | max \|Abbe - golden / clear field\|, clear field = 1 | 0.13 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.dense_ls.rms` | RMS(Abbe - golden / clear field), clear field = 1 | 0.04 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.dense_ls.row_centroid_px` | row centroid of \|I - mean\| (Abbe minus golden), 4 nm pixels | 0.73 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.iso_line.best_row_shift_px` | row shift of the golden image (4 nm pixels) with the smallest RMS against Abbe | 1 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.iso_line.max_abs` | max \|Abbe - golden / clear field\|, clear field = 1 | 0.15 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.iso_line.rms` | RMS(Abbe - golden / clear field), clear field = 1 | 0.053 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.iso_line.row_centroid_px` | row centroid of \|I - mean\| (Abbe minus golden), 4 nm pixels | 1.1 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.l_shape.best_row_shift_px` | row shift of the golden image (4 nm pixels) with the smallest RMS against Abbe | 1 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.l_shape.max_abs` | max \|Abbe - golden / clear field\|, clear field = 1 | 0.19 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.l_shape.rms` | RMS(Abbe - golden / clear field), clear field = 1 | 0.051 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.l_shape.row_centroid_px` | row centroid of \|I - mean\| (Abbe minus golden), 4 nm pixels | 1.7 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.l_shape_asym.best_row_shift_px` | row shift of the golden image (4 nm pixels) with the smallest RMS against Abbe | 1 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.l_shape_asym.max_abs` | max \|Abbe - golden / clear field\|, clear field = 1 | 0.19 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.l_shape_asym.rms` | RMS(Abbe - golden / clear field), clear field = 1 | 0.053 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.l_shape_asym.row_centroid_px` | row centroid of \|I - mean\| (Abbe minus golden), 4 nm pixels | -0.17 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.line_end.best_row_shift_px` | row shift of the golden image (4 nm pixels) with the smallest RMS against Abbe | 1 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.line_end.max_abs` | max \|Abbe - golden / clear field\|, clear field = 1 | 0.15 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.line_end.rms` | RMS(Abbe - golden / clear field), clear field = 1 | 0.051 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.line_end.row_centroid_px` | row centroid of \|I - mean\| (Abbe minus golden), 4 nm pixels | 1.3 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.line_end_offcentre.best_row_shift_px` | row shift of the golden image (4 nm pixels) with the smallest RMS against Abbe | 1 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.line_end_offcentre.max_abs` | max \|Abbe - golden / clear field\|, clear field = 1 | 0.16 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.line_end_offcentre.rms` | RMS(Abbe - golden / clear field), clear field = 1 | 0.049 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `abbe_vs_golden.line_end_offcentre.row_centroid_px` | row centroid of \|I - mean\| (Abbe minus golden), 4 nm pixels | 0.98 | 보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다 |
| `golden_shift.contact_array.column_px` | column centroid of the image minus that of the mask, px | -2.3e-3 | OPC Studio 영상은 커널 위상 때문에 행 방향(+y)으로 이동해 있다(C-09). 커널 경로는 같은 데이터를 쓰므로 그대로 재현한다. 보고 전용 |
| `golden_shift.contact_array.row_px` | row centroid of the image minus that of the mask, px | 1.5 | OPC Studio 영상은 커널 위상 때문에 행 방향(+y)으로 이동해 있다(C-09). 커널 경로는 같은 데이터를 쓰므로 그대로 재현한다. 보고 전용 |
| `invariances_direction_full_tile_weights` | max centroid error in nm with weights (1 - I) over the whole 4096 nm tile | 5 | report: tile-edge truncation of far ringing, not an orientation error (see mirror check) |
| `optics.defocus_two_beam_shift_nm` | x shift of the image from z = 0 to 100 nm, source sigma +0.8, L/S 100 nm | 11 | C-05: +z moves the image toward the frequency of the source point |
| `preset_scan.max_intensity` | largest stats.max (band-limited tile maximum, C-13) over 164 coarse scan points, 292 pattern-search points and 1 known point of five presets (clear field = 1); 1.1151 at ContactArray, pitch 984 nm, CD 593 nm | 1.1 | 다섯 프리셋의 허용 치수 범위를 로그 간격 8값(컨트롤마다)으로 훑고, 프리셋마다 가장 밝은 세 점에서 1 nm까지 좌표 패턴 탐색으로 좁힌 결정적 스캔. 그 사이의 모든 치수를 계산한 것은 아니다 |
| `preset_scan.other_optics_max` | largest stats.max over 144 contact-array points away from the default optics, preview quality (clear field = 1); 48 of them exceed the colour ceiling; 1.7957 at ContactArray, pitch 600 nm, CD 350 nm, DipoleX sigma_out 0.3 NA 0.6 defocus 0.0 nm | 1.8 | 여섯 조명 형태, NA 0.60과 1.35, 디포커스 0과 200 nm, σ_out 최솟값과 기본값(안쪽 시그마는 0.10 작게), 콘택 세 치수의 점들만 본 것이다. 범위 전체의 최댓값이 아니고 통과 기준도 아니다 |
| `preset_scan.stats_changed_fraction` | fraction of scan points where min, max or centre changed by 1e-4 or more for a 1 nm CD change | 0.96 | 다섯 프리셋의 허용 치수 범위 전체를 로그 간격 8값(컨트롤마다)으로 훑은 결정적 스캔점 |
| `preset_scan.sub_visible_points` | scan points where every display pixel of both pictures (CD and CD changed by 1 nm) has colour index 0 (lut.ts), so the screen does not change; excluded from the sensitivity checks; their weakest relative intensity change per nm of CD is 0.31 | 8 | 다섯 프리셋의 허용 치수 범위 전체를 로그 간격 8값(컨트롤마다)으로 훑은 결정적 스캔점 |
| `quadrature_reference_doubled_contact` | \|reference S 49152 - S 98304\| at contact 594/446, conventional 0.95, NA 0.60, z 0 nm | 5.2e-4 | report: how far the dense reference itself still moves |
| `quadrature_reference_doubled_l_shape` | \|reference S 12288 - S 24576\| at L 90, conventional 0.95, NA 1.35, z 200 nm | 1.9e-4 | report: how far the dense reference itself still moves |
| `resist_contact_opens_at_dose` | dose above which the default contact array 120/60 starts to open, diffusion 5 nm | 1.2 | D-34: 임계값 / 확산 뒤 세기의 창 안 최댓값. 도즈 1.0에서는 전면에 레지스트가 남는다 |
| `resist_contour_ms_contact_array` | native time of one +-600 nm contour and target read, contact_array, median of 5, ms | 3.3 | 확산 계수를 만든 뒤의 읽기. 잰 기계의 값이고 통과 기준이 아니다 |
| `resist_contour_ms_dense_ls` | native time of one +-600 nm contour and target read, dense_ls, median of 5, ms | 5.4 | 확산 계수를 만든 뒤의 읽기. 잰 기계의 값이고 통과 기준이 아니다 |
| `resist_contour_ms_iso_line` | native time of one +-600 nm contour and target read, iso_line, median of 5, ms | 15 | 확산 계수를 만든 뒤의 읽기. 잰 기계의 값이고 통과 기준이 아니다 |
| `resist_contour_ms_l_shape` | native time of one +-600 nm contour and target read, l_shape, median of 5, ms | 21 | 확산 계수를 만든 뒤의 읽기. 잰 기계의 값이고 통과 기준이 아니다 |
| `resist_contour_ms_line_end` | native time of one +-600 nm contour and target read, line_end, median of 5, ms | 26 | 확산 계수를 만든 뒤의 읽기. 잰 기계의 값이고 통과 기준이 아니다 |
| `resist_printed_width_dense_ls_nm` | printed width of the drawn 60 nm line of dense_ls at y = 0 nm, default settings, nm | 60 | D-34: 임계값은 밀집 L/S 120/60에 맞춘 것이고 다른 패턴의 폭은 보정한 값이 아니다. 기록만 한다 |
| `resist_printed_width_iso_line_nm` | printed width of the drawn 60 nm line of iso_line at y = 0 nm, default settings, nm | 38 | D-34: 임계값은 밀집 L/S 120/60에 맞춘 것이고 다른 패턴의 폭은 보정한 값이 아니다. 기록만 한다 |
| `resist_printed_width_l_shape_nm` | printed width of the drawn 60 nm line of l_shape at y = 250 nm, default settings, nm | 39 | D-34: 임계값은 밀집 L/S 120/60에 맞춘 것이고 다른 패턴의 폭은 보정한 값이 아니다. 기록만 한다 |
| `resist_printed_width_line_end_nm` | printed width of the drawn 60 nm line of line_end at y = 400 nm, default settings, nm | 38 | D-34: 임계값은 밀집 L/S 120/60에 맞춘 것이고 다른 패턴의 폭은 보정한 값이 아니다. 기록만 한다 |
| `stats_extrema.display_sample_gap_max` | largest distance between the display-grid sample extrema and the dense oracle (clear field = 1); at 접점 배열 피치 160, CD 90 | 6.7e-3 | 오라클 시나리오 15개에서 잰 값 (C-13) |
| `stats_extrema.polished_max` | largest number of candidates polished for one extremum (min or max); at 고립 라인 CD 40 | 52 | 오라클 시나리오 15개 (C-13) |

#### 프리셋별 WASM 계산 시간

기본 치수에서 워밍업 1회 뒤 5회의 중앙값이다. 개발 기계에서 잰 값이고 통과 기준이 아니다(공유 러너에서 흔들린다).

| 프리셋 | 광원점 수 | 중앙값(ms) |
|---|---|---|
| `dense_ls` | 6120 | 3 |
| `iso_line` | 6120 | 38 |
| `line_end` | 1140 | 192 |
| `contact_array` | 12288 | 3 |
| `l_shape` | 1140 | 127 |
<!-- validation:end -->
