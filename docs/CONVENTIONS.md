# 규약 문서 (Conventions)

이 문서는 `litho-core`의 부호, 정규화, 축 방향, 표본 위치, 단위, 허용오차를 한곳에 적는다(PHYS-01). 코드는 `//! see docs/CONVENTIONS.md C-NN`으로 이 문서를 가리키고, 테스트는 함수 이름이나 주석에 규약 ID를 넣는다. `crates/litho-core/tests/conventions.rs`가 이 문서의 모든 `### C-NN` 헤딩이 `crates/litho-core/tests/` 아래 소스에서 한 번 이상 참조되는지, 그리고 C-12 표가 `tests/support/tolerances.rs`의 상수와 같은 값을 적고 있는지 검사한다. 문서와 테스트가 어긋나면 `cargo test`가 실패한다.

규약 ID 중 C-09(커널 경로)와 C-11(래스터)은 이 문서에 아직 없다. 각각 해당 경로를 구현하는 plan이 테스트와 함께 헤딩을 더한다.

길이는 별도 표기가 없으면 웨이퍼 기준 nm, 주파수는 cycles/nm이다. 광학 조건의 출발점은 ICCAD-13 기준(λ 193 nm, NA 1.35, 환형 σ 0.7/0.9, 4x 축소)이다.

### C-01 FFT 부호

- 규칙: 분석(정방향)은 `e^{-2πi f·x}`, 합성(역방향)은 `e^{+2πi f·x}`이다. rustfft의 `Forward`, `Inverse`와 같다. 마스크 계수 `a_m`은 정방향 쪽(`e^{-iωx}` 적분)으로 정의하고, 영상은 `e^{+2πi f_m·x}`로 합성한다.
- 코드 위치: `crates/litho-core/src/imaging/fft2.rs`(FFT 진입점은 이 파일 하나), `mask/spectrum.rs`, `imaging/abbe.rs`.
- 테스트: `fft_conventions::a_positive_frequency_lands_on_its_own_index_c01_c03`(양의 주파수 입력이 같은 인덱스에 모이고 음의 입력은 거울 인덱스에 모인다), `two_beam::engine_matches_the_closed_form_c01_c04`, `two_beam::f64_reference_matches_the_closed_form_c01`.

### C-02 정규화

- 규칙: 정방향은 `1/(Nx·Ny)`를 곱하고 역방향은 스케일하지 않는다. 그래서 `a[0][0]`은 평균 투과율이다. rustfft는 정규화하지 않으므로 정방향에서 우리가 곱한다. Abbe 결과는 `Σ w_s P(s)`로 나누어 clear field가 정확히 1.0이다(분모는 영상과 같은 f32 누적 순서로 더한다).
- 코드 위치: `imaging/fft2.rs`, `imaging/abbe.rs`.
- 테스트: `fft_conventions::dc_is_the_mean_and_the_inverse_is_unscaled_c02`, `clear_field::clear_field_is_one_c02_c08`, `clear_field::dark_field_is_zero_c02`.

### C-03 축과 행 순서

- 규칙: 배열은 `[iy][ix]` 행 우선이다(한 행이 `nx`개). 행 인덱스가 커지면 `+y`, 열 인덱스가 커지면 `+x`다. 좌표 원점은 타일 중심이고 x는 오른쪽이 +다. 화면(캔버스)은 y가 아래로 늘어나므로 그릴 때 행을 뒤집는다.
- 코드 위치: `imaging/fft2.rs`(행이 x, 열은 전치해서 처리), `imaging/abbe.rs`, `imaging/upsample.rs`.
- 테스트: `invariances::an_off_centre_rectangle_images_where_it_is_not_mirrored_c03`. 중심이 (+300, +150) nm인 비대칭 배치를 쓰고, x 거울, y 거울, 전치를 일부러 적용한 영상이 이 검사를 통과하지 못함을 같은 테스트 안에서 확인한다(커널 골든은 x 거울 오류를 못 잡는다). `fft_conventions::a_positive_frequency_lands_on_its_own_index_c01_c03`(`Nx`와 `Ny`가 다른 배열에서 행과 열을 구분).

### C-04 표본 위치

- 규칙: 픽셀 `i`의 중심은 타일 중심에서 `-L/2 + (i + 1/2)·L/N`이다. 해석 스펙트럼의 부호 있는 인덱스 `(mx, my)` 계수에 위상 `exp(iπ(mx(1/Nx − 1) + my(1/Ny − 1)))`를 곱해(`sample_phase`) 역FFT하면 정확히 픽셀 중심 표본이 된다. 타일 중심 대칭 마스크의 영상은 배열 뒤집기에 대해 대칭이다.
- 코드 위치: `imaging/mod.rs`의 `sample_phase`, `imaging/upsample.rs`(업샘플과 `sample_bandlimited`가 같은 표본 위치를 쓴다).
- 테스트: `invariances::centre_symmetric_masks_give_symmetric_images_c04`, `invariances::a_shifted_mask_gives_a_shifted_image_c04`, `invariances::the_shift_test_can_tell_a_moved_image_from_a_fixed_one_c04`, `subpixel_cd::one_nanometre_of_cd_moves_the_centre_intensity_c04`, `two_beam::engine_matches_the_closed_form_c01_c04`.

### C-05 주파수와 퓨필 조건

- 규칙: 타일 인덱스 `m`의 주파수는 `f_m = m/L`(cycles/nm)이고 FFT 순서(`m mod N`)로 저장한다. 주기 타일은 셀 조화 `k`를 인덱스 `k·repeats`에 놓고 나머지는 0이다. 퓨필 조건은 광원점 `s`(실수 주파수, 격자에 맞추지 않음)에 대해 `|f_m + s| ≤ NA/λ`다. 이진 퓨필이고 Phase 1에는 디포커스가 없다.
- 코드 위치: `mask/spectrum.rs`, `optics/pupil.rs`, `imaging/abbe.rs`.
- 테스트: `cutoff::blocked_pitches_are_uniform_c05`(피치 60, 70, 75 nm에서 영상이 균일), `cutoff::blocked_pitches_are_uniform_in_f64_reference_c05`, `cutoff::pitch_above_the_cutoff_has_contrast_c05`(80 nm에서 대비가 있다, D-09).

### C-06 단위와 타입

- 규칙: `WaferNm`, `MaskNm`, `Px`, `CyclesPerNm`, `Magnification`은 서로 다른 뉴타입이고 암시적 변환(`From`, `Into`, `Deref`)이 없다. 마스크 nm에서 웨이퍼 nm로 가는 길은 `MaskNm::to_wafer(Magnification)` 하나뿐이다(D-12). 화면에 보이고 입력하는 모든 치수는 웨이퍼 nm(1x)이고, 4x 축소는 조건 패널의 텍스트로만 나온다. 마스크 실치수 표시는 Phase 6에서 다룬다.
- 코드 위치: `crates/litho-core/src/units.rs`.
- 테스트: `units_and_grid::mask_nm_becomes_wafer_nm_only_through_the_reduction_c06`(240 mask nm가 4x에서 60 wafer nm가 되고, `units.rs`에 변환 구현이 없고 `to_wafer`가 하나뿐임을 소스에서 확인).

### C-07 마스크 표현

- 규칙: 마스크는 복소 투과율이다. 배경 하나와 서로 겹치지 않는 직사각형(값은 복소)으로 이루어진다. 직사각형 좌표는 셀 중심 기준 실수 nm이고 면적 없는 직사각형은 만들 수 없다. 밝은 바탕은 배경 1에 크롬(값 0), 어두운 바탕은 배경 0에 구멍(값 1)이다(D-08, D-13). Abbe 경로의 스펙트럼은 래스터나 FFT가 아니라 직사각형의 해석적 푸리에 계수다.
- 코드 위치: `mask/mod.rs`, `mask/rect.rs`, `mask/spectrum.rs`.
- 테스트: `mask_tone::dc_is_the_transmitted_area_fraction_c07`(밝은 바탕의 DC는 1 − 면적비, 어두운 바탕은 면적비이고 나머지 조화는 부호만 반대).

### C-08 광원

- 규칙: σ는 `NA/λ`로 정규화한 퓨필 좌표 반경이다. 환형 `[σ_in, σ_out]`을 등면적 링 중점 구적으로 나눈다. 링마다 각도를 반 스텝 엇갈리게 하고 링당 각도 수는 4의 배수라서 점 집합이 x 뒤집기, y 뒤집기, 전치에 닫힌다. 주기 프리셋은 12링 × 64각 = 768점, 고립 프리셋은 6링 × 24각 = 144점이다. 가중치의 합은 1이고, 영상은 퓨필 안에 든 광원 가중치의 합으로 나눈다(clear field = 1).
- 코드 위치: `optics/source.rs`, `optics/mod.rs`.
- 테스트: `source::weights_radii_and_symmetry_c08`(가중치 합, σ 범위, 등면적 링의 σ² 평균, D4 닫힘), `clear_field::clear_field_is_one_c02_c08`.

### C-10 격자 정책

- 규칙: 타일 `(Lx, Ly)`는 광학 변수이고 표본 수 `(Nx, Ny)`는 성능 변수다. 픽셀은 `λ/(4NA)`(기본 조건에서 35.74 nm)를 넘을 수 없다. 고립 타일은 4000 nm 이상이고 기본은 4096 nm다. 주기 타일은 셀을 `max(2, ceil(1920/P))`번 반복한 `n_p·P`이고, `N`은 소인수가 2, 3, 5, 7뿐인 가장 가까운 값(`smooth_ceil`)이며 512를 넘지 않는다. 표시용 푸리에 업샘플은 4배다. 정책을 어기는 격자는 `GridSpec` 생성이 구조화된 오류로 거부하고, `abbe_aerial`은 검증된 `GridSpec`만 받는다.
- 코드 위치: `grid.rs`, `imaging/upsample.rs`.
- 테스트: `units_and_grid::periodic_tiles_hold_whole_cells_and_obey_the_pixel_limit_c10`, `units_and_grid::isolated_tile_and_policy_errors_c10`.

### C-12 허용오차

허용오차 상수의 정본은 `crates/litho-core/tests/support/tolerances.rs`다. 아래 표의 값은 그 파일과 같아야 하고 `conventions` 테스트가 이를 검사한다. 실측값은 `target/validation/summary.json`(테스트가 실행될 때마다 다시 쓴다)에서 옮겼다. 규칙은 다음과 같다.

- 허용오차는 실측값의 10배까지만 넓힌다. 넓히면 근거(측정)를 상수 위 주석과 이 표에 적는다.
- 상한: f32 대 f64 관련 1e-5, 구적 관련 5e-3, OPC Studio 골든 관련 1e-3. 실측이 상한을 넘으면 넓히지 않고 엔진의 발견 사항으로 처리한다.
- OPC Studio에 맞추려고 해석해 허용오차를 넓히지 않는다(D-17).

| 상수 | 값 | 실측값 | 근거 |
|------|----|--------|------|
| `CLEAR_FIELD_F64` | 1e-12 | 0 (정확히 1) | f64 기준의 clear field `\|I−1\|`. 연구 단계 프로토타입 1.4e-15 |
| `CLEAR_FIELD_F32` | 1e-6 | 0 (정확히 1) | f32 엔진의 clear field. 분모를 영상과 같은 순서로 더해 정확히 1이 된다. f32 반올림 한계 약 1e-7 |
| `CUTOFF_CONTRAST` | 1e-6 | 대비 0, 평균 오차 0 | 차단 피치(60, 70, 75 nm)에서 0차만 통과해 영상이 균일하다 |
| `TWO_BEAM_ABS` | 3e-3 | 엔진 최대 8.96e-4(P 100), 기준 대 닫힌 식 최대 3.23e-4(P 90) | 3빔 닫힌 식 대비 S = 768 구적 오차. 연구 단계 측정 ≤ 9e-4 |
| `F32_VS_F64` | 1e-5 | 최대 6.37e-6(P 120), FFT 규약 1.2e-7 | 같은 광원점에서 f32 엔진 대 f64 기준. f32 대 f64 상한 |
| `QUADRATURE_ABS` | 4e-3 | 최대 3.05e-3(고립 라인 60, S = 144), 주기 S = 768은 최대 8.2e-4 | S = 8640 f64 기준 대 엔진 구적. 계획 값 3e-3을 4e-3으로 넓혔다(실측의 10배 이내, 구적 상한 5e-3 이내). 아래 "알려진 한계" 참조 |
| `SYMMETRY_ABS` | 1e-6 | 3.6e-7 | 타일 중심 대칭 마스크의 뒤집기 대칭. D4 광원에서는 정확히 대칭이고 남는 것은 f32 반올림 |
| `TRANSLATION_ABS` | 1e-5 | 7.2e-7(이동), 6.6e-7(마스크 중심 기준 거울) | 격자와 무관한 이동이 만드는 스펙트럼 위상의 f32 반올림 |
| `CD_SENSITIVITY_MIN` | 1e-3 | 5.54e-3 | 고립 라인 CD 60에서 61로 바꿀 때 중심 강도 변화의 하한. 연구 단계 측정 −5.5e-3의 5분의 1 |
| `GOLDEN_RTOL` | 1e-4 | 아직 측정 없음 | OPC Studio 골든 상대 허용오차(보고용, D-15). 출발값 |
| `GOLDEN_ATOL_REL_PEAK` | 1e-6 | 아직 측정 없음 | 골든 영상 최대값 대비 절대 바닥. 출발값 |

## 불일치 처리 순서

값이 어긋나면 다음 순서로 믿는다(D-17).

1. 해석해(clear field 1.0, NA/λ 차단, 3빔 닫힌 식).
2. f64 기준 구현(`tests/support/reference_f64.rs`). 엔진과 코드를 공유하지 않고 FFT 없이 직접 합으로 계산한다.
3. OPC Studio 골든.

OPC Studio와만 어긋나면 규약 차이(부호, 정규화, 표본 위치, 배율)를 먼저 의심하고 이 문서에 기록한다. OPC Studio 쪽 버그가 의심되면 사용자에게 알린다. OPC Studio에 맞추려고 해석해 테스트를 깨거나 해석해 허용오차를 넓히지 않는다. 엔진과 f64 기준이 어긋나면 해석해와 먼저 비교해 어느 쪽 문제인지 가른다.

## 통과 기준

- Abbe 경로의 통과 기준은 해석해다(D-15, PHYS-05). clear field = 1.0, NA/λ 차단, 2광속 닫힌 식, 그리고 독립 f64 기준 구현과의 일치가 `cargo test`의 통과 조건이다.
- OPC Studio(OpenILT 커널) 골든과의 차이는 수치로 보고만 하고 통과 기준으로 삼지 않는다.
- 테스트는 측정값, 허용오차, 근거, 판정을 `target/validation/summary.json`에 남긴다(D-18). 이 파일이 Phase 7 검증 페이지의 입력이다.

## 알려진 한계

- **고립 4096 nm 타일의 주기 이웃 효과.** 고립 패턴도 4096 nm 타일을 주기 확장해 계산한다. 중심에서 ±1 µm 안에서 이웃 타일이 만드는 영향이 약 3e-3(clear field = 1 단위)이다. 타일 가장자리에서 먼 잔물결은 타일 경계에서 잘려 비대칭이 되므로, 패턴을 타일 중심에서 300 nm 옮긴 영상의 `(1−I)` 무게중심은 전체 타일 가중에서 약 12 nm 어긋난다. 방향 테스트는 어두운 중심부(`max(0, 0.8−I)`)만 가중하고, 영상이 직사각형 자신의 중심에 대해 6.6e-7 안에서 거울 대칭임을 따로 확인한다.
- **샘플된 광원의 최대 반경은 0.877다.** 링 중점 구적이라 가장 바깥 점이 `sqrt(0.49 + 0.28) = 0.877 < 0.9`에 있다. 샘플된 광원이 1차 회절을 받기 시작하는 피치는 `λ/(NA(1+0.877)) = 76.2 nm`이고, 해석적 차단 피치 75.24 nm와 약 1 nm 차이가 난다. 그래서 차단 테스트는 `P ≤ 75`(균일)와 `P ≥ 80`(대비 있음)로 나눠 쓴다.
- **고립 프리셋의 구적 오차.** 144점 광원의 고립 라인(CD 60)은 중심 64픽셀에서 S = 8640 기준과 최대 3.05e-3 차이가 난다. 연구 단계 표(≤ 1.7e-3)보다 크다. 같은 144점에서 f32 엔진과 f64 기준이 2.3e-6 안에서 일치하고 기준 자체도 수렴(S = 8640과 S = 138240의 차이 1.8e-4)하므로, 이것은 산술이 아니라 144점 구적 자체의 오차다. 고립 프리셋의 점 수를 늘릴지는 계산 시간 측정과 함께 판단한다.
- **차수 경계에서 오차는 점 수에 단조롭지 않다.** 회절 차수가 퓨필에 들어오는 집합이 바뀌는 곳에서 피적분 함수가 불연속이라서다. 그래서 점 수는 최악 사례를 측정해 하나로 정했다.

## 가정

- **A7: 스펙트럼 설정 단계는 f64.** 마스크 스펙트럼의 설정 단계(직사각형의 `(w/C)·sinc(kw/C)` 계수와 위상 `k·c/C`를 `[0, 1)`로 줄이는 계산)는 f64로 하고 `Complex32`로 캐스트한다. FFT와 광원 합은 f32다. f32에서 작은 `k`의 취소 오차와 큰 `k·c/C`의 위상 오차를 피하려는 것이며, 시나리오당 한 번 수십 개 계수에만 드는 비용이라 성능 영향이 없다. "f32가 기본이고 f64는 기준 테스트 안에서만"이라는 원칙의 예외이므로 사용자 확인을 기다리고 있다. 반대하면 `mask/spectrum.rs`의 `rect_factor`를 f32로 바꾸고 이 문서의 테스트(`two_beam`, `invariances`, `quadrature_convergence`)로 정밀도가 충분함을 다시 보여야 한다.
- **A8: 직사각형은 해석 계수.** Abbe 경로는 래스터화하지 않으므로 1 nm CD 변화가 픽셀 크기와 무관하게 반영된다(`subpixel_cd`).
