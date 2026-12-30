# 규약 문서 (Conventions)

이 문서는 `litho-core`의 부호, 정규화, 축 방향, 표본 위치, 단위, 허용오차를 한곳에 적는다(PHYS-01). 코드는 `//! see docs/CONVENTIONS.md C-NN`으로 이 문서를 가리키고, 테스트는 함수 이름이나 주석에 규약 ID를 넣는다. `crates/litho-core/tests/conventions.rs`가 이 문서의 모든 `### C-NN` 헤딩이 `crates/litho-core/tests/` 아래 소스에서 한 번 이상 참조되는지, 그리고 C-12 표가 `tests/support/tolerances.rs`의 상수와 같은 값을 적고 있는지 검사한다. 문서와 테스트가 어긋나면 `cargo test`가 실패한다.

길이는 별도 표기가 없으면 웨이퍼 기준 nm, 주파수는 cycles/nm이다. 광학 조건의 기본값은 ICCAD-13 기준(λ 193 nm, 액침 굴절률 n 1.44, NA 1.35, 환형 σ 0.7/0.9, 디포커스 0, 4x 축소)이다. 조명 형태와 시그마, 극 열림각, NA, 디포커스, 도즈는 바꿀 수 있고 범위는 `presets.rs`가 정한다. 파장, 굴절률, 배율은 고정이다.

### C-01 FFT 부호

- 규칙: 분석(정방향)은 `e^{-2πi f·x}`, 합성(역방향)은 `e^{+2πi f·x}`이다. rustfft의 `Forward`, `Inverse`와 같다. 마스크 계수 `a_m`은 정방향 쪽(`e^{-iωx}` 적분)으로 정의하고, 영상은 `e^{+2πi f_m·x}`로 합성한다.
- 코드 위치: `crates/litho-core/src/imaging/fft2.rs`(FFT 진입점은 이 파일 하나), `mask/spectrum.rs`, `imaging/abbe.rs`.
- 테스트: `fft_conventions::a_positive_frequency_lands_on_its_own_index_c01_c03`(양의 주파수 입력이 같은 인덱스에 모이고 음의 입력은 거울 인덱스에 모인다), `two_beam::engine_matches_the_closed_form_c01_c04`, `two_beam::f64_reference_matches_the_closed_form_c01`.

### C-02 정규화

- 규칙: 정방향은 `1/(Nx·Ny)`를 곱하고 역방향은 스케일하지 않는다. 그래서 `a[0][0]`은 평균 투과율이다. rustfft는 정규화하지 않으므로 정방향에서 우리가 곱한다. Abbe 결과는 `Σ w_s P(s)`로 나누어 clear field가 초점에서 정확히 1.0이다(디포커스에서는 C-12의 `CLEAR_FIELD_F32` 안). 필드와 FFT는 f32이고, 광원점에 대한 세기 합과 분모는 f64로 누적해 마지막에 한 번 f32로 바꾼다. 분모를 영상과 같은 순서로 더해 clear field가 정확히 1이다. 세기를 f32로 누적하던 때에는 접점 배열의 일부 치수에서 같아야 할 단위 셀의 값이 갈려 f64 기준과의 차가 상한 1e-5를 넘었다(C-12).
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

- 규칙: 타일 인덱스 `m`의 주파수는 `f_m = m/L`(cycles/nm)이고 FFT 순서(`m mod N`)로 저장한다. 주기 타일은 셀 조화 `k`를 인덱스 `k·repeats`에 놓고 나머지는 0이다. 퓨필 조건은 광원점 `s`(실수 주파수, 격자에 맞추지 않음)에 대해 `|f_m + s| ≤ NA/λ`다. 퓨필은 조건 밖에서 0이고, 안에서는 초점에서 1, 디포커스에서 `e^{iφ}`다.
- **디포커스 위상:** `f = f_m + s`에 대해 `φ(f; z) = (2π/λ)·z·(√(n² − λ²|f|²) − n)`이다. `n`은 초점면이 있는 액침액의 굴절률 1.44다. 상수 `−n`은 0차의 위상을 0으로 두며 세기에 영향이 없다. 근축 근사 `−πλz|f|²/n`은 쓰지 않는다. NA 1.35에서 피치 160 nm의 축상 3광속 영상이 근축식과 z = 50 nm에서 0.12, 100 nm에서 0.29, 200 nm에서 0.35 어긋난다.
- **부호:** `+z`는 웨이퍼 면이 초점에서 빛의 진행 방향으로 더 나아간 쪽이다. C-01의 합성 부호와 함께, 광원점 하나의 영상은 `+z`에서 광원점의 주파수와 같은 방향으로 옮겨 간다(σ = +0.8, 피치 100 nm, z = 100 nm에서 +10.88 nm).
- **초점에서는 곱하지 않는다:** `z = 0`이면 위상 표를 만들지 않고 계수에 아무것도 곱하지 않는다. 그래서 초점의 영상은 디포커스를 넣기 전과 비트까지 같다(D-15).
- **위상 표:** `|f|²`를 0부터 `(NA/λ)²`까지 8192칸으로 나눠 `e^{iφ}`를 f64로 계산해 `Complex32`로 담고 선형 보간한다. 직접 식과의 차는 ±200 nm에서 2.8e-7 이하다. 보간 오차는 `z²`으로 자란다.
- **표본 한계:** 타일 길이 `L`에서 이웃 주파수의 위상 차가 π를 넘지 않으려면 `|z|·tan θ_max < L/2`여야 한다(`sin θ_max = NA/n`). NA 1.35에서 4096 nm 타일의 한계는 약 760 nm다. 주기 타일은 차수가 격자에 정확히 놓여 이 제한이 없다.
- **도달을 제한한 퓨필:** L 형상과 라인 엔드의 크롬은 원래 퓨필 대신 `LimitedPupil`을 지난다(C-10). 퓨필의 커널 `K(r) = 2π∫₀^(NA/λ) P(q)·J₀(2πqr)·q dq`에 `r`이 커지면 1에서 0으로 내려가는 창 `½·erfc(2.6·t)`를 곱하고 다시 변환한 것이다. `t`는 도달의 안쪽 끝에서 −1, 바깥 끝에서 1이다. 안쪽 끝까지는 커널이 그대로고(1.2e-4가 빠진다) 바깥 끝을 넘으면 없다. 두 끝은 패턴의 크기와 타일이 정한다(C-10의 표). 커널이 짧아진 만큼 퓨필의 가장자리가 부드러워져 `NA/λ` 밖까지 조금 이어진다. 표는 `|f|²`를 따라 `(NA/λ)²`까지 4096칸이고 `1.3·NA/λ`에서 끝난다. 여백 0.3은 시험 조건 여섯에서 골랐다. 가장 큰 오차가 여백 0.1에서 1.1e-3, 0.2에서 4.4e-4, 0.3에서 2.3e-4, 0.6에서 6.8e-5였다. 두 적분은 가우스-르장드르 구적이고, 표와 적분의 차는 2.9e-5 이하다. 디포커스 위상은 `P`에 들어 있다.
- **바탕은 원래 퓨필을 지난다:** 밝은 바탕은 끝이 없는 평면이라 도달을 제한하면 어두워진다. 그래서 바탕을 뺀 크롬만 `LimitedPupil`을 지나고, 바탕의 장 `P(s)`는 FFT 뒤에 상수로 더한다. σ 0.95에서도 clear field가 초점에서 정확히 1이고 디포커스 ±200 nm에서 1.8e-7 안이다(`isolation.clear_field`).
- **부호가 화면에 보이지 않는 이유:** 실수 마스크와 점대칭 광원에서는 `I(x; z) = I(x; −z)`다. 이 앱의 조명 형태는 모두 점대칭이라 같은 크기의 `+z`와 `−z`가 같은 그림이다. 부호는 수차나 위상 마스크가 생긴 뒤에 화면에 드러난다. 지금 부호를 정하는 것은 한쪽 광원점을 쓰는 비스듬한 2광속 테스트 하나다. 부호를 뒤집은 엔진은 f64 직접 합과 대칭 테스트도 통과한다(한 번 확인).
- 코드 위치: `mask/spectrum.rs`, `optics/pupil.rs`(`pupil_contains`, `defocus_phase`, `PhaseTable`, `LimitedPupil`), `imaging/abbe.rs`.
- 테스트: `cutoff::blocked_pitches_are_uniform_c05`(피치 60, 70, 75 nm에서 영상이 균일), `cutoff::blocked_pitches_are_uniform_in_f64_reference_c05`, `cutoff::pitch_above_the_cutoff_has_contrast_c05`(80 nm에서 대비가 있다, D-09). 디포커스(`tests/optics.rs`의 `defocus` 모듈): `an_on_axis_three_beam_image_follows_the_exact_phase_c05`, `an_oblique_two_beam_image_fixes_the_sign_c01_c05`, `the_image_repeats_at_the_talbot_distance_c05`, `a_matched_dipole_does_not_see_defocus_c05`, `opposite_defocus_gives_the_same_image_c05`, `the_engine_matches_the_f64_direct_sum_c05`(NA 1.35), `the_engine_matches_the_f64_direct_sum_at_other_na_c05`(NA 0.60, 0.85, 1.10), 음성 대조 `the_paraxial_phase_fails_the_three_beam_check_c05`, `a_flipped_sign_fails_the_two_beam_check_c01_c05`, `clear_field::clear_field_is_one_at_the_defocus_ends_c05`. 도달을 제한한 퓨필: 단위 테스트 `optics::pupil::tests::the_limited_pupil_matches_its_integrals_c05`, `the_limited_pupil_is_the_pupil_away_from_its_edge_c05`, `isolation::the_clear_field_is_one_with_the_limited_pupil_c05`.

### C-06 단위와 타입

- 규칙: `WaferNm`, `MaskNm`, `Px`, `CyclesPerNm`, `Magnification`은 서로 다른 뉴타입이고 암시적 변환(`From`, `Into`, `Deref`)이 없다. 마스크 nm에서 웨이퍼 nm로 가는 길은 `MaskNm::to_wafer(Magnification)` 하나뿐이다(D-12). 화면에 보이고 입력하는 모든 치수는 웨이퍼 nm(1x)이고, 4x 축소는 조건 패널의 텍스트로만 나온다. 마스크 실치수 표시는 Phase 6에서 다룬다.
- 코드 위치: `crates/litho-core/src/units.rs`.
- 테스트: `units_and_grid::mask_nm_becomes_wafer_nm_only_through_the_reduction_c06`(240 mask nm가 4x에서 60 wafer nm가 되고, `units.rs`에 변환 구현이 없고 `to_wafer`가 하나뿐임을 소스에서 확인).

### C-07 마스크 표현

- 규칙: 마스크는 복소 투과율이다. 배경 하나와 서로 겹치지 않는 직사각형(값은 복소)으로 이루어진다. 직사각형 좌표는 셀 중심 기준 실수 nm이고 면적 없는 직사각형은 만들 수 없다. 밝은 바탕은 배경 1에 크롬(값 0), 어두운 바탕은 배경 0에 구멍(값 1)이다(D-08, D-13). Abbe 경로의 스펙트럼은 래스터나 FFT가 아니라 직사각형의 해석적 푸리에 계수다.
- 코드 위치: `mask/mod.rs`, `mask/rect.rs`, `mask/spectrum.rs`.
- 테스트: `mask_tone::dc_is_the_transmitted_area_fraction_c07`(밝은 바탕의 DC는 1 − 면적비, 어두운 바탕은 면적비이고 나머지 조화는 부호만 반대).

### C-08 광원

- 규칙: σ는 `NA/λ`로 정규화한 퓨필 좌표 반경이다. 광원은 여섯 형태다. 원형(`conventional`)은 반지름 `σ_out`의 원판이고 `σ_in`을 읽지 않는다(0으로 본다). 환형(`annular`)은 `[σ_in, σ_out]`의 고리다. 다이폴 X(`dipole_x`, 극의 축 0°·180°), 다이폴 Y(`dipole_y`, 90°·270°), C-quad(`cquad`, 0°·90°·180°·270°), Quasar(`quasar`, 45°·135°·225°·315°)는 그 고리에서 극마다 전체 열림각 `θ`의 호만 남긴 것이다. 형태와 방향은 한 값(`SourceShape`)이라 없는 조합은 타입에 없다. 기본값은 환형 0.7/0.9, 열림각 35°다. 각도는 +x에서 반시계 방향이다(C-03).
  - **두 시그마의 차:** `σ_out − σ_in`은 0.01 이상이어야 한다(`presets.rs`의 `SIGMA_DIFFERENCE_MIN`, 슬라이더 한 칸). 모든 프리셋과 `σ_in`이 있는 모든 형태에 같다. 고리가 얇을수록 먼 크롬까지 간섭해서, 이보다 얇으면 32768 nm 타일로도 고립 라인의 옆 타일을 떼어 놓지 못한다(조사에서 두께 제한이 없을 때 최대 7.7e-3, 0.01 이상이면 1.7e-3). 0.90 − 0.89가 배정밀도에서 0.01보다 조금 작으므로 1e-9의 여유를 두고 견준다. 거부하는 오류에 두 값과 하한이 실리고 화면은 그 값을 쓴다.
  - **원형과 환형의 점:** 등면적 링 중점 구적이다. 링마다 각도를 반 스텝 엇갈리게 하고 링당 각도 수는 4의 배수라서 점 집합이 x 뒤집기, y 뒤집기, 전치에 닫힌다. 점 수 S를 받으면 링 `round(√(S/5.33))`, 각도 `4·floor(S/링/4)`다. 돌려주는 점 수는 요청한 수와 조금 다를 수 있다.
  - **점 수:** 화면의 영상에 쓰는 요청 수는 마스크가 어느 방향으로 변하는지와 피치가 정한다(`presets.rs`의 `final_source_count`, 상수는 `optics/source.rs`). y 방향으로 변하지 않는 마스크(밀집 L/S, 고립 라인)는 `SOURCES_LINE` = 6144(34링 × 180각 = 6120점), 피치 480 nm 이하의 콘택은 `SOURCES_CONTACT_FINE` = 12288(48링 × 256각), 그보다 큰 콘택은 `SOURCES_CONTACT_COARSE` = 6144(한 주기 풀이의 비용이 피치에 따라 커진다), 라인 엔드와 L 형상은 `SOURCES_2D` = 1152(15링 × 76각 = 1140점)다. 근거는 C-12의 "구적 시험점"이다.
  - **미리보기의 점 수:** 값을 끄는 동안의 영상(`Quality::Preview`)은 격자가 아니라 광원점 수를 줄인다. 격자는 이미 대역 한계 `λ/(4·NA)`로 표본을 뜨므로(C-10) 더 성기게 하면 에일리어싱이 난다. 요청 수는 `presets.rs`의 `preview_source_count`가 정한다. 콘택은 `SOURCES_CONTACT_PREVIEW` = 768, 라인 엔드와 L 형상은 `SOURCES_2D_PREVIEW` = 192(6링 × 32각)이고, 밀집 L/S와 고립 라인은 최종과 같은 수를 요청한다. 요청 수가 최종과 같으면 결과의 등급은 `final`이고 배열은 최종과 비트까지 같다. 등급은 돌려받은 점 수가 아니라 요청한 수로 정한다. 한도는 C-12의 `PREVIEW_ABS`다.
  - **극의 점:** 극 하나에 `S/극 수`점이다. 링 수는 극의 가로세로 비를 따라 `round(√(1.7·(S/극 수)·(σ_out − σ_in)/(σ_mid·θ)))`이고(`σ_mid`는 두 시그마의 평균, `θ`는 라디안), 2 이상이고 극의 점 수의 절반 이하다. `n = floor((S/극 수)/링)`일 때 짝수 링은 `n`점, 홀수 링은 `n+1`점을 극의 축에 대칭인 각도 중점에 놓고 링마다 무게가 같다. 링 전체의 반 스텝 엇갈림을 호에 그대로 쓰면 뒤집기 대칭이 깨지기 때문이다. 점 집합은 x·y 뒤집기에 닫히고, 두 쿼드러폴은 전치에도 닫히며 다이폴 X를 전치하면 다이폴 Y가 된다.
  - **방향별 해상 한계:** 광원 영역과 그 축 사이의 가장 작은 각을 φ라 하면 `r = clamp(cot φ, σ_in, σ_out)`(φ = 0이면 `σ_out`), 닿는 거리 `r·cos φ + √(1 − r²·sin² φ)`, 한계 `λ/(NA·거리)`다. x와 y를 따로 낸다. 이산 광원점이 아니라 연속 영역에서 구하므로 점 수에 흔들리지 않는다. 원형, 환형, C-quad는 두 방향 모두 `λ/(NA(1+σ_out))`다. 환형 0.7/0.9, 35°, NA 1.35에서 다이폴 X는 x 75.24 nm, y 149.70 nm, Quasar는 83.71 nm다.
  - 가중치의 합은 1이고, 영상은 퓨필 안에 든 광원 가중치의 합으로 나눈다(clear field = 1).
- 코드 위치: `optics/source.rs`, `optics/mod.rs`(`cutoff_pitches_nm`).
- 테스트: `source::weights_radii_and_symmetry_c08`(환형의 가중치 합, σ 범위, 등면적 링의 σ² 평균, D4 닫힘), `source::weights_radii_and_pole_angles_c08`, `presets::illumination::a_ring_is_at_least_a_hundredth_thick_c08`, `source::flips_and_transpose_c08`, `source::pole_rings_follow_the_aspect_ratio_c08`, `source::poles_that_close_the_ring_image_like_the_annulus_c08`, `clear_field::clear_field_is_one_c02_c08`, `clear_field::clear_field_is_one_for_every_shape_and_na_c08`, `cutoff::the_image_follows_the_limit_c05`.

### C-09 SOCS 커널 경로

- 규칙: OPC Studio의 `aerial()`과 같은 수식이다. `aerial = Σ_i scale_i · |ifft2(fft2(dose·mask) ⊙ K_i)|²`.
  - **커널 배치:** 커널은 `[h_k][w_k]`(ICCAD-13 뱅크는 35 × 35) 복소 값이고 DC는 `(h_k/2, w_k/2) = (17, 17)`이다. 커널 인덱스 `(r, c)`의 부호 있는 주파수는 `(r − h_k/2, c − w_k/2)`이고, 스펙트럼의 인덱스 `rem_euclid(크기)`에 곱한다(코너 랩: 양의 주파수는 스펙트럼의 앞쪽 코너에, 음의 주파수는 끝쪽 코너에 온다). 커널 밖 주파수는 0이다. 패딩된 크기는 커널 이상이어야 한다.
  - **가드와 자르기:** 마스크를 `guard`(골든은 64) 폭의 0으로 4변 패딩하고 패딩된 캔버스에서 계산한 뒤 가운데 `h × w`를 자른다. 가드가 0이 아니면 원형 합성곱이 선형 합성곱이 되어 이웃이 타일 끝에서 감기지 않는다.
  - **정규화:** 정방향 FFT는 `1/(Nx·Ny)`(C-02), 역방향은 스케일하지 않는다. `dose`는 FFT 앞에서 마스크에 곱하므로 강도는 `dose²`배가 된다. `scale_i`는 강도에 곱한다.
  - **정규화하지 않는다.** 이 경로의 clear field는 1이 아니라 `Σ scale_i·|K_i(DC)|²`다. ICCAD-13 focus 뱅크 24개에서 0.951537(매니페스트의 `clear_field_reference`)이고 테스트가 뱅크에서 다시 계산해 3.8e-8 안에서 확인한다. Abbe 경로(C-02, clear field 정확히 1)와 비교할 때만 골든을 이 값으로 나눈다.
  - **OPC Studio 영상의 행 방향 이동:** 뱅크의 커널은 행(y) 방향 선형 위상을 갖는다. 그래서 OPC Studio 영상은 마스크에 대해 행 방향(+y, C-03)으로 이동해 있다. `contact_array` 골든에서 영상의 무게중심이 마스크의 무게중심보다 +1.459행, 열 방향은 −0.0023열이다(측정). Rust 커널 경로는 같은 데이터를 쓰므로 이 이동을 그대로 재현한다. 이것은 OPC Studio와만 어긋나는 점이고(D-17) 우리 엔진의 오류가 아니다.
  - **x 거울 대칭:** 이 뱅크는 x 거울에 대칭이라(열을 뒤집어 계산하고 다시 뒤집은 결과가 원래 결과와 최대 7.0e-7·peak 안에서 같다) 열 뒤집기 오류를 골든으로는 잡지 못한다. x 방향 규약은 `analytic.rs`의 방향 테스트(C-03)가 지킨다. 행 뒤집기, 전치, 가드, 커널 수의 오류는 골든이 잡는다.
  - **불일치 때의 우선순위:** 해석해 > f64 기준 구현 > OPC Studio(D-17). 골든과 어긋나는 점은 규약 차이를 먼저 의심해 이 문서에 기록하고, 골든에 맞추려고 해석해의 허용오차를 바꾸지 않는다.
  - 앱 화면은 Abbe 경로만 쓴다(D-14). 커널 경로는 `litho-wasm`으로 내보내지 않고 뱅크 파일을 라이브러리에 넣지 않는다(호출자가 바이트를 준다). 커널 데이터의 출처와 라이선스는 저장소 루트의 `THIRD_PARTY_NOTICES.md`에 있다.
- 검증 범위: 골든 일치가 검증하는 것은 **인덱스 공간의 규약**(FFT 부호, 정규화, 축과 행 순서, 래스터화, 커널 배치)뿐이다. 커널 경로의 결과는 패딩된 크기와 마스크의 픽셀 패턴에만 의존하고 픽셀의 nm 크기는 계산에 들어가지 않는다. 매니페스트의 `px_nm` 4는 이 저장소가 붙인 라벨이고 OPC Studio의 메타데이터는 픽셀을 1 nm라고 적는다. 어느 쪽 값도 쓰이지 않으므로 **nm 스케일(주파수 `f = m/L`, 차단 피치, 간섭 주기)은 이 비교로 검증되지 않는다.** nm 스케일은 C-05와 `tests/analytic.rs`의 cutoff, two_beam 테스트가 맡는다.
- 코드 위치: `imaging/socs.rs`(`socs_aerial`), `imaging/kernel_bank.rs`(`KernelBank`, `SocsError`). FFT는 `imaging/fft2.rs`의 `fft2_forward`와 `fft2_inverse`만 쓴다. 뱅크 헤더의 `n`, `h`, `w`는 할당 전에 범위(각각 64 이하) 검사를 거치고, 패딩된 한 변은 `MAX_SOCS_PAD_N`(2304, Phase 4의 ICCAD-13 캔버스 2176을 담는다) 이하여야 한다.
- 테스트: `golden_socs::the_kernel_path_matches_opc_studio_on_all_seven_fixtures_c09`(7종 모두 픽셀 단위로 `|차| ≤ GOLDEN_ATOL_REL_PEAK·peak + GOLDEN_RTOL·|골든|`), `golden_socs::the_rasterizer_reproduces_the_fixture_masks_exactly_c09_c11`(래스터가 직접 채운 배열과 정확히 같다), `golden_socs::a_wrong_guard_kernel_count_row_order_or_transpose_fails_the_comparison_c09`(가드 128, 커널 20개, 행 뒤집기, 전치가 모두 같은 비교에서 실패한다), `golden_socs::the_bank_cannot_tell_a_column_flip_so_the_direction_test_owns_x_c03_c09`, `golden_socs::the_golden_image_is_shifted_along_the_row_axis_but_not_the_column_axis_c09`, `golden_socs::the_clear_field_of_the_bank_matches_the_reference_c09`, `golden_socs::the_committed_files_have_the_hashes_of_the_manifest_c09`, 단위 테스트(`imaging::socs`, `imaging::kernel_bank`: 델타와 전대역 통과 커널의 닫힌 값, dose와 scale의 배율, 헤더 DoS 음성 테스트). Abbe와의 비교는 `golden_report::abbe_against_the_golden_images_is_reported_not_judged_d15`다(아래 "보고 전용 비교").

### C-10 격자 정책

- 규칙: 타일 `(Lx, Ly)`는 광학 변수이고 표본 수 `(Nx, Ny)`는 성능 변수다. 픽셀은 `λ/(4NA)`(기본 조건에서 35.74 nm)를 넘을 수 없다. 고립 타일은 4000 nm 이상이고 기본은 4096 nm다. 주기 타일은 셀을 `max(2, ceil(1920/P))`번 반복한 `n_p·P`이고, `N`은 소인수가 2, 3, 5, 7뿐인 가장 가까운 값(`smooth_ceil`)이며 512를 넘지 않는다. 표시용 푸리에 업샘플은 4배다. 정책을 어기는 격자는 `GridSpec` 생성이 구조화된 오류로 거부하고, `abbe_aerial`은 검증된 `GridSpec`만 받는다.
- NA를 바꿀 때: 격자는 시나리오의 NA가 아니라 NA 상한 1.35로 정한다. 픽셀 조건 `λ/(4NA)`는 NA가 낮을수록 느슨하므로 1.35로 정한 격자는 모든 NA에서 조건을 지킨다. NA가 낮아져도 격자와 표시 픽셀이 흔들리지 않는다. 마스크 스펙트럼, 광원점, 결상 풀이는 시나리오의 실제 NA를 쓴다. 밀집 L/S(피치 120, 400, 1000 nm, CD는 피치의 절반), 접점 배열(120/60, 935/590), 고립 라인·라인 엔드·L 형상(CD 60)의 NA 0.60, 0.85, 1.10에서, 시나리오의 NA로 정한 격자와 1.35로 정한 격자의 대역 제한 영상을 타일의 41×41점에서 비교한 차는 7.2e-7 이하였다(네이티브 release 빌드에서 한 번 잰 값이며 테스트가 반복하지 않는다).
- 고립 패턴은 푸는 타일과 알리는 타일이 다르다: 앱이 받는 타일(`meta.tile_nm`)은 4096 × 4096 nm, 격자는 120 × 120이지만, 타일은 되풀이되므로 거기서 그대로 풀면 옆 타일의 크롬이 간섭한다. 그래서 아래 타일에서 풀고(`abbe_isolated`, 타일은 `presets.rs`의 `solve_of`) 가운데 120 × 120 표본만 쓴다. 픽셀이 같아서 표본의 자리도 같다. 마스크는 풀이 안에서 푸는 타일의 셀로 옮기고, 마스크 그림과 퓨필 뷰는 알리는 타일의 마스크를 그대로 쓴다.

  | 프리셋 | 푸는 타일(nm) | 표본 | 퓨필 |
  |---|---|---|---|
  | 고립 라인 | x 방향 32768, 한 줄 | 960 × 1 | 원래 퓨필 |
  | 라인 엔드 | 5120 × 6144 | 150 × 180 | 도달 제한(C-05), 창의 너비 860 nm |
  | L 형상 | 4096 × 4096 | 120 × 120 | 도달 제한(C-05), 창의 너비 제한 없음 |

  크롬이 중심에서 x로 `X`, y로 `Y`까지 있고 `a = 600 + X`, `b = 600 + Y`이면, 도달의 바깥 끝은 `min(Lx − a, Ly − b)`(가운데 ±600 nm의 점에서 본 옆 타일의 크롬), 안쪽 끝은 `max(√(a² + b²), 바깥 끝 − 창의 너비)`다. 라인 엔드는 크롬이 y로 1700 nm까지 가므로, 타일 전체의 최소·최대(C-13)까지 맞추려고 더 큰 타일과 좁은 창을 쓴다. 한 줄 풀이의 상한은 1024(`MAX_ROW_N`)이고 다른 격자의 상한 512는 그대로다. 광학에 따라 타일을 바꾸지 않는다. 바꾸면 그 경계에서 영상이 뛴다.
- 보장하는 것은 가운데 ±600 nm(`ISOLATED_HALF_WINDOW_NM`)다. 그 안에서 고립된 패턴의 영상과 4e-3 안에서 같다(C-12의 "고립 패턴"). 밖은 보장하지 않는다. 얼마나 다른지는 "알려진 한계"에 있다.
- 콘택은 한 주기만 풀고, 계수를 타일로 옮긴다: 접점 배열은 두 축으로 반복되므로 피치 크기의 셀 하나를 푼다. 셀의 한 변 표본 수는 `floor(4·NA·P/λ) + 1`(최소 4)을 `smooth_ceil`로 올린 값이고 NA는 위처럼 상한 1.35다. 장의 대역이 `NA/λ`라서 세기의 대역은 `2·NA/λ`를 넘지 않고, 한쪽 `floor(2·NA·P/λ)`개 고조파가 그 전부다. 셀 영상의 계수 `k`를 타일 지수 `k·repeats`에 놓고 나머지는 0으로 둔다. 셀과 타일의 표본 위치가 달라 C-04의 위상을 각각 맞추고, 짝수 표본의 Nyquist 계수는 버린다. 계산 격자, 표시 격자, 메타는 타일의 것 그대로다. FFT 길이가 달라 타일 풀이와 비트까지 같지는 않다. 접점 배열 120/60, 156/137, 480/240, 955/480에서 기본 조명과 다이폴 X, 디포커스 0과 200 nm로 비교한 표시 배열과 통계의 차는 4.2e-7 이하였고, 상한 1e-6을 테스트가 확인한다.
- 코드 위치: `grid.rs`, `imaging/upsample.rs`, `imaging/abbe.rs`(`abbe_unit_cell`, `abbe_isolated`), `imaging/bandlimited.rs`(`from_unit_cell`), `presets.rs`(`layout`, `solve_of`, `compute`).
- 테스트: `units_and_grid::periodic_tiles_hold_whole_cells_and_obey_the_pixel_limit_c10`, `units_and_grid::isolated_tile_and_policy_errors_c10`, `presets::optics::the_grid_does_not_follow_na_c10`, `optics_identity::unit_cell::the_unit_cell_solution_matches_the_tile_solution`, `optics_identity::unit_cell::a_half_pixel_shift_of_the_cell_samples_fails_the_same_comparison`. 고립 패턴은 `tests/isolation.rs`가 보고, 기본 광학에서 옛 풀이와의 차가 1.5e-3 안인지는 `optics_identity::simulate_matches_the_legacy_path`가 본다(실측 라인 엔드 1.4e-3, L 5.7e-4, 고립 라인 2.5e-4. 옛 풀이의 타일 오차다).

### C-11 래스터

- 규칙: 마스크 래스터는 면적 커버리지다. 픽셀 `i`는 타일 중심 기준 `-L/2 + i·px`부터 `-L/2 + (i+1)·px`까지를 덮고(C-04의 픽셀 중심이 그 구간의 한가운데다), 값은 `배경 + Σ (도형 값 − 배경) · 커버리지`의 실수부다. 직사각형의 커버리지는 x와 y 방향 겹침 길이 비의 곱이고, 직사각형이 서로 겹치지 않으므로 합이 정확하다. 에지가 픽셀 경계에 있으면 값은 0과 1뿐이다. 에지를 1 nm 옮기면 경계 픽셀의 커버리지가 `1 nm / px`만큼 바뀐다(4 nm 픽셀에서 정확히 0.25). 마스크 셀이 타일보다 작으면 셀을 반복 수만큼 깔고 타일 끝에서 감는다(타일 끝에 걸친 라인은 양쪽 끝에 반쪽씩 나타난다). 배열은 `[iy][ix]` 행 우선이고 행 0이 `-y`다(C-03). 화면에 그리는 마스크는 계산 격자의 4배인 표시 격자(`DISPLAY_UPSAMPLE`, aerial과 같은 격자)에서 래스터한다.
- 경로별 입력: **앱 화면의 Abbe 경로는 래스터가 아니라 해석 스펙트럼을 입력으로 쓴다.** 해석 스펙트럼은 면적 커버리지 래스터에서 픽셀을 0으로 보낸 극한이다(C-07). 래스터는 마스크 패널, SOCS 커널 경로, 그리고 두 경로의 동치 테스트가 쓴다. 래스터를 스펙트럼으로 바꾸는 `spectrum_from_raster`는 FFT(`imaging/fft2.rs`) 뒤에 픽셀의 박스 필터 `sinc(mx/Nx)·sinc(my/Ny)`를 나누고 표본 위치 위상(C-04)을 되돌린다. 래스터 쪽 오차는 에일리어싱이고 픽셀이 작을수록 줄어든다.
- 코드 위치: `mask/raster.rs`(`rasterize`, `spectrum_from_raster`), `presets.rs`(`simulate`가 `SimOutput.mask`를 표시 격자에서 래스터한다).
- 테스트: `raster::moving_an_edge_by_one_nanometre_changes_the_boundary_pixel_by_a_quarter_c11`, `raster::the_chrome_area_is_the_sum_of_one_minus_value_c11`, `raster::edges_on_pixel_boundaries_give_only_zero_and_one_c11`, `raster::a_dense_tile_holds_sixteen_lines_that_join_across_the_tile_edge_c11`, `raster::the_layout_is_row_major_with_row_zero_at_minus_y_c11`, `spectrum_vs_raster::*`(해석 스펙트럼과 래스터 스펙트럼의 대역 내 계수 일치, 래스터 경로 aerial과 해석 경로 aerial의 일치, 래스터 경로에서도 1 nm CD 변화가 영상에 반영됨).

### C-12 허용오차

허용오차 상수의 정본은 `crates/litho-core/tests/support/tolerances.rs`다. 아래 표의 값은 그 파일과 같아야 하고 `conventions` 테스트가 이를 검사한다. 실측값은 `target/validation/summary.json`(테스트가 실행될 때마다 다시 쓴다)에서 옮겼다. 규칙은 다음과 같다.

- 허용오차는 실측값의 10배까지만 넓힌다. 넓히면 근거(측정)를 상수 위 주석과 이 표에 적는다.
- 상한: f32 대 f64 관련 1e-5, 구적 관련 5e-3, OPC Studio 골든 관련 1e-3(상대 허용오차 `GOLDEN_RTOL`은 1e-4이므로 이 상한 안이다). 실측이 상한을 넘으면 넓히지 않고 엔진의 발견 사항으로 처리한다.
- OPC Studio에 맞추려고 해석해 허용오차를 넓히지 않는다(D-17).

| 상수 | 값 | 실측값 | 근거 |
|------|----|--------|------|
| `CLEAR_FIELD_F64` | 1e-12 | 0 (정확히 1) | f64 기준의 clear field `\|I−1\|`. 연구 단계 프로토타입 1.4e-15 |
| `CLEAR_FIELD_F32` | 1e-6 | 초점에서 0 (정확히 1), 디포커스 ±200 nm에서 1.2e-7 | f32 엔진의 clear field. 분모를 영상과 같은 순서로 f64로 더해 초점에서는 정확히 1이 된다. 디포커스에서는 보간한 위상 인자의 크기가 f32 한 단위쯤 1에서 벗어난다. 출력의 f32 반올림은 약 1e-7 |
| `CUTOFF_CONTRAST` | 1e-6 | 대비 0, 평균 오차 0 | 차단 피치(60, 70, 75 nm)에서 0차만 통과해 영상이 균일하다 |
| `TWO_BEAM_ABS` | 3e-3 | 엔진 최대 1.78e-4(P 90), 기준 대 닫힌 식 최대 3.23e-4(P 90) | 3빔 닫힌 식 대비 S = 6120 구적 오차. 출발값은 엔진이 S = 768이던 때의 것이다(연구 단계 측정 ≤ 9e-4). 지금은 실측의 약 17배라서 "실측의 10배" 규칙보다 느슨하다. 상수는 바꾸지 않았다 |
| `F32_VS_F64` | 1e-5 | 접점 배열 네 점 최대 1.31e-7(`contact_hard_points_f32_vs_f64`), 2광속 최대 1.18e-7(P 130), FFT 규약 1.2e-7, 디포커스의 닫힌 식과 f64 직접 합 최대 3.6e-7(`optics.defocus_talbot`) | 같은 광원점에서 f32 엔진(세기 합은 f64, C-02) 대 f64 기준. f32 대 f64 상한. 접점 배열 네 점의 보고 통계 대 f64 기준 극값(`contact_hard_points_stats_vs_f64`, 1.00e-7)에도 쓴다. 상수는 바꾸지 않았다 |
| `QUADRATURE_ABS` | 4e-3 | 구적 시험점 최대 3.82e-3(콘택 피치 594 CD 446, 원형 σ 0.95, NA 0.60, 디포커스 0, `quadrature_low_na`), f64 기준 대비 최대 9.4e-4(라인 엔드, `quadrature_convergence_*`) | 조밀한 풀이 대 엔진 구적. 계획 값 3e-3을 4e-3으로 넓혔고(plan 01-04) 구적 상한 5e-3 이내다. 넘는 조건은 허용을 넓히지 않고 `optics/source.rs`의 점 수로 맞춘다. 아래 "구적 시험점" 참조 |
| `ISOLATION_ABS` | 4e-3 | 타일 없는 적분 대비 고립 라인 최대 1.72e-3(CD 471, 다이폴 X 0.90/0.91 21°, NA 0.88, `isolation.line`), 라인 엔드·L 최대 2.3e-4(`isolation.plane`). 16384 nm 타일 대비 최대 3.31e-3(`isolation.large_tile`)이고, 이 가운데 대부분은 그 타일 자신의 오차다(같은 조건이 타일 없는 적분과는 5.5e-5). 고치기 전 최대 6.64e-2 | 고립 패턴의 풀이 대 그 패턴 하나만 있는 영상, 가운데 ±600 nm. CORE-CR-01에서 정한 한도다. 실측의 배수가 아니고, 넘는 조건은 넓히지 않고 풀이를 고친다 |
| `SYMMETRY_ABS` | 1e-6 | 1.2e-7, 맞춘 다이폴의 z 무관성 1.8e-7 | 타일 중심 대칭 마스크의 뒤집기 대칭. D4 광원에서는 정확히 대칭이고 남는 것은 f32 반올림. 디포커스의 `I(z) = I(−z)`와 맞춘 다이폴에도 쓴다 |
| `TRANSLATION_ABS` | 1e-5 | 3.6e-7(이동), 2.4e-7(마스크 중심 기준 거울) | 격자와 무관한 이동이 만드는 스펙트럼 위상의 f32 반올림 |
| `CD_SENSITIVITY_MIN` | 1e-3 | 5.53e-3 | 고립 라인 CD 60에서 61로 바꿀 때 중심 강도 변화의 하한. 연구 단계 측정 −5.5e-3의 5분의 1 |
| `SPECTRUM_VS_RASTER_REL` | 5e-4 | 최대 8.9e-5(콘택 어레이 피치 120 CD 61), 밀집 L/S 7.4e-5, 고립 라인·L 형상·라인 엔드 1.1e-6 이하 | 해석 스펙트럼 대 2 nm 면적 커버리지 래스터의 스펙트럼, 대역 내 최대 계수 차이를 `\|a_0\|`로 나눔. 출발값 1e-3은 최악 실측의 11배라서 5.6배인 5e-4로 조였다. 남는 차이는 래스터의 에일리어싱이다(C-11) |
| `RASTER_PATH_AERIAL_ABS` | 2e-4 | 2.3e-5(고립 라인 CD 61) | 같은 격자와 같은 광원 144점에서 래스터 경로 aerial 대 해석 경로 aerial, clear field = 1. 출발값 1e-3은 실측의 44배라서 8.7배인 2e-4로 조였다(C-11) |
| `GOLDEN_RTOL` | 1e-4 | 7종의 최대 `\|차\|/peak` 1.16e-6(iso_line), 가장 작은 값 6.9e-7(dense_ls) | SOCS 커널 경로 대 OPC Studio 골든의 픽셀별 상대 허용오차(통과 기준, C-09). 출발값 1e-4는 최대 차의 약 87배라서 "실측의 10배" 규칙보다 느슨하다. 이 plan은 `tolerances.rs`를 바꾸지 않았다. 변이 검사(가드, 커널 수, 행 뒤집기, 전치)는 최소 5.9e-3·peak로 어긋나 이 값으로도 구별된다 |
| `GOLDEN_ATOL_REL_PEAK` | 1e-6 | 같은 측정(최대 `\|차\|/peak` 1.16e-6) | 골든 영상 최대값 대비 절대 바닥. 상대 항 `GOLDEN_RTOL·\|골든\|`이 큰 값에서 따로 허용하므로 최대 차 1.16e-6이 바닥 1e-6을 넘어도 통과한다. 출발값 |
| `PREVIEW_ABS` | 5.0 * 1.2 / 255.0 | 콘택 최대 1.93e-2(피치 414 CD 311, 환형 0/0.95, 디포커스 200, `preview_vs_final_contact`), 라인 엔드·L 최대 1.64e-2(L 90, 환형 0/0.95, 디포커스 200, `preview_vs_final_2d`) | 미리보기 영상 대 같은 시나리오의 최종 영상, 표시 영상 전체. 0~1.2를 256색으로 칠하는 눈금의 다섯 칸(약 2.35e-2)이다. 실측의 배수가 아니라 미리보기에 준 한도라서, 넘는 조건은 넓히지 않고 `optics/source.rs`의 미리보기 점 수를 늘려 맞춘다. L 90(원형 0.95, 디포커스 200)이 144점에서 2.44e-2로 넘어 192점으로 늘렸다. 시험하는 것은 210개 조건이고 그 사이는 재지 않았다 |
| `STATS_EXTREMA_ABS` | 1e-5 | 오라클 대비 최대 1.12e-6(접점 배열 피치 622, CD 522, `stats_extrema.oracle_error_max`), 전수 다듬기 대비 거친 스캔점 164개 모두 0(`preset_scan.pruned_vs_exhaustive_max`) | 보고한 `stats.min`/`stats.max` 대 조밀 재표본 오라클의 절대 차, clear field = 1, 오라클 시나리오 15개(C-13). 같은 값이 거친 스캔점에서 운영 경로 대 전수 다듬기 비교의 허용이기도 하다. 화면에 보이는 소수 넷째 자리 단위 1e-4의 10분의 1이고 f32 대 f64 상한 1e-5와 같다. 상수는 바꾸지 않았고, 지금은 두 실측 가운데 큰 쪽의 약 9배다 |
| `THRESHOLD_ANCHOR_ABS` | 1e-4 | 영상 평균 0.313144와 임계값의 차 4.4e-5, `(최대+최소)/2`와 평균의 차 4.0e-9 | D-34: 상수를 소수 4자리로 적어서 생기는 차이(4.4e-5 안팎)를 덮는다. 기본 광학의 밀집 L/S 120/60에서 잰다(`resist_threshold_anchor_*`, C-14). 실측의 약 2.3배이고, 넘으면 넓히지 않는다 |
| `ANCHOR_WIDTH_NM` | 0.05 | 선폭의 60 nm와의 차 최대 0.0145 nm(σ = 20 nm. σ = 0, 5, 10 nm에서 0.0084, 0.0087, 0.0096) | 기본 광학, 도즈 1.0의 밀집 L/S 120/60을 결상부터 컨투어까지 거쳐 잰 선폭(D-34). 선 가운데의 자리에도 쓴다. 임계값을 4자리로 적어 영상 평균보다 4.4e-5 낮은 것이 선폭을 줄이고, 진폭이 가장 작은 σ = 20 nm에서 가장 크다. 넘으면 넓히지 않는다 |
| `DIFFUSION_ATTENUATION_REL` | 1e-6 | 최대 1.7e-7(`resist_diffusion_attenuation_rel`) | 확산 뒤 2광속 진폭 대 `b·exp(−2π²σ²/Λ²)`의 상대 차. 계수마다 곱하는 인자를 f32로 내리는 것이 약 6e-8이다(C-16) |
| `CONTOUR_RESIDUAL_ABS` | 1e-5 | 컨투어 점 최대 4.1e-8(`resist_contour_residual`) | 같은 대역 제한 영상을 다른 방법으로 읽은 값의 차(clear field = 1): 접은 급수와 격자 값 대 `BandLimited::sample`, 컨투어 점 대 독립 f64 푸리에 합. f32 대 f64 상한 1e-5와 같다(C-16, C-17) |
| `CONTOUR_ANALYTIC_NM` | 1e-3 | 2광속 3.6e-6, 3광속 1.3e-5, 2차원 2.2e-5 nm(`resist_contour_*_nm`). 조사 프로토타입은 2e-6 nm | 컨투어 위치 대 해석해(nm): 곧은 에지는 x의 차, 굽은 에지는 `\|I − level\| / \|∇I\|`. 선형 보간만 쓰면 0.05~0.45 nm 틀린다(C-17) |
| `TARGET_VS_RASTER_REL` | 1e-7 | CD가 정수나 0.1 nm 단위면 최대 3.6e-15(CD 10), 0.01 nm 단위인 CD 61.37에서 3.5e-9(`resist_target_vs_raster_rel`) | L 타깃 윤곽 안쪽 넓이 대 마스크 래스터(표시 격자, 픽셀 128/15 nm)에서 센 크롬 넓이의 상대 차. 픽셀 값을 f32로 내리는 것만 남는다. 가장 큰 실측의 10배 이상인 가장 작은 10의 거듭제곱(C-11, C-17) |
| `CONTOUR_END_TO_END_NM` | 0.05 | 최대 0.026 nm(P 130, CD 40, σ = 10 nm), σ = 0, 5 nm에서는 0.012 nm 이하(`resist_contour_end_to_end_nm`) | 마스크 → Abbe → 확산 → 컨투어의 선 가장자리 대 2광속 닫힌 식(nm). 영상의 상대 허용오차 1e-4 ÷ 가장자리 기울기 약 5e-3/nm에서 나온 여유다(C-17) |

#### 구적 시험점

`optics.rs`의 `quadrature` 모듈이 `simulate`의 표시 영상을 같은 엔진의 조밀한 풀이와 견준다. 기준의 점 수는 밀집 L/S, 고립 라인, 콘택이 49152, 라인 엔드와 L 형상이 12288이다. 주기 마스크는 타일 전체(한 주기의 반복)를, 고립 패턴은 타일 가운데 ±600 nm를 견준다. 고립 패턴의 조밀한 풀이는 엔진과 같은 타일과 퓨필을 쓴다(C-10). 점 수의 효과만 보는 비교라서 엔진과 f64 기준의 일치는 다른 테스트가 맡는다.

| 묶음 | 조건 | 수 | 가장 큰 차 | 그 조건 |
|------|------|----|-----------|---------|
| `sizes` | 밀집 L/S 393·152·188, 콘택 172/95·264/198, 고립 라인 60, L 90, 라인 엔드 60/100 × 환형·원형 σ 0.95·다이폴 X × 디포커스 0·200, NA 1.35 | 48 | 3.29e-3 | L 90, 원형 0.95, 디포커스 200 |
| `shapes` | 대표 세 마스크(밀집 393, 콘택 264/198, 라인 엔드 60/100) × C-quad·Quasar·다이폴 Y | 9 | 4.9e-4 | 밀집 393, C-quad |
| `pole_angles` | 대표 세 마스크 × 열림각 15°·90°, σ가 넓은 극 | 15 | 9.6e-4 | 밀집 393, Quasar 0/0.95 90° |
| `small_sigma` | 대표 세 마스크 × 원형 0.30, 환형 0.10/0.30 | 6 | 8.7e-4 | 콘택 264/198, 원형 0.30 |
| `low_na` | NA 0.60·1.00 × 환형·원형 0.95·다이폴 X 0.30/0.95 15° × 밀집 393·884와 콘택 264/198·594/446(디포커스 0·200), 라인 엔드(0) | 54 | 3.82e-3 | 콘택 594/446, 원형 0.95, NA 0.60, 디포커스 0 |

- **시험점 사이의 조건은 재지 않았다.** 위 값은 이 132점의 것이고 허용 범위 전체의 최댓값이 아니다.
- **기준도 완전히 수렴하지 않았다.** 기준 점 수를 두 배로 늘리면 콘택 594/446(NA 0.60)에서 5.2e-4, L 90(디포커스 200)에서 1.9e-4가 움직인다(`quadrature_reference_doubled_*`, 판정하지 않고 남긴다). σ 0.95 원판의 밀집 L/S 152는 더 흔들린다. 기준을 1·2·4·8배(49152 ~ 393216)로 바꿔 한 번 재면 엔진과의 차가 2.2e-3, 3.6e-3, 3.0e-3, 2.8e-3이었다. 같은 방식으로 허용에 가까운 점들을 다시 재면 최대 3.78e-3(L 90, 4배 기준)이었다(L은 C-10의 풀이로 바꾸기 전의 값이다). 이 두 측정은 테스트가 반복하지 않는다.
- **옛 점 수.** 02 단계 조사에서, 밀집 L/S에 768점을 쓰던 엔진이 정수 피치 941개 가운데 67개에서 구적 상한 5e-3을 넘는 것이 드러났다(최대 1.16e-2, 피치 393). 콘택을 타일이 아니라 한 주기만 풀어(C-10) 계산 시간을 줄인 뒤 점 수를 위의 값으로 늘려 고쳤다. 67개라는 수는 조사 때의 것이고, 테스트가 반복하는 것은 피치 393에서 768점이 상한을 넘는다는 음성 대조(`quadrature_old_count_768`, 1.17e-2)다.

#### 고립 패턴

`tests/isolation.rs`가 고립 패턴의 표시 영상을 가운데 ±600 nm에서 두 기준과 견준다. 하나는 타일도 FFT도 없고 엔진의 코드를 쓰지 않는 연속 주파수 적분(`support/standalone_f64.rs`), 다른 하나는 원래 퓨필을 쓰는 16384 nm 타일이다. 뒤의 것은 엔진의 부품을 쓴다. 조건은 기본 광학과, 옛 풀이가 4096 nm 타일에서 크게 틀린 일곱 조건이다. 옛 풀이의 오차는 그 조건들에서 9.5e-3 ~ 6.6e-2였다.

- **푸는 타일을 바꿔도 같다.** 각 변이 2048 nm 더 큰 타일에서 풀어도 열 조건 가운데 아홉에서 7.5e-4 안이다(`isolation.two_tiles`, 한도 1e-3). 고립 라인 CD 471은 1.6e-3이다(`isolation.two_tiles_slowest`). 한 줄 타일은 원래 퓨필을 쓰므로 간섭이 타일 길이에 반비례해 줄 뿐이고, 이 조건에서 가장 많이 남는다.
- **무작위 조건과 찾기.** 여섯 형태, 0.01 두께의 고리, 허용하는 치수·NA·디포커스 전체에서 무작위로 고른 1350개와, 나쁜 쪽으로 올라가는 찾기(4800번 풀이)를 타일 없는 적분과 한 번 견줬다. 4e-3을 넘는 것은 없었다. 가장 큰 차는 고립 라인 1.3e-3(CD 654, 다이폴 X 0.90/0.95 15°, NA 0.98, 디포커스 −77), 라인 엔드 1.5e-3(CD 233, 간격 108, 원형 σ 0.92, NA 1.29, 디포커스 −200), L 3.2e-3(CD 72, 원형 σ 0.95, NA 1.35, 디포커스 −200)이다. 넓은 원판만 따로 훑은 776점에서는 L 100(원형 σ 0.95, NA 1.35, 디포커스 200)이 3.4e-3이었다. 원판의 값은 타일이 아니라 광원 구적의 오차다. 네이티브 release 빌드에서 한 번 잰 값이고 테스트가 반복하지 않는다.

### C-13 요약 통계

화면의 통계 세 칸(`stats.min`, `stats.max`, `stats.center`)의 정의는 이 절 하나다. README, 소스 주석, 테스트는 이 절을 가리킨다.

- **대상 영상:** 계산 격자의 aerial에서 만든 대역 제한 삼각 다항식이다(짝수 격자의 Nyquist 지수는 버린다, C-04·C-10). 표시 격자는 이 영상을 4배 조밀하게 뜬 표본이고, `stats.center`는 같은 영상의 기준점(타일 중심 (0, 0)) 값이다.
- **`stats.min`, `stats.max`:** 이 영상의 계산 타일 전체 최솟값과 최댓값을 구한 값이다. 표시 격자 표본의 극값이 아니다. 표본은 기준점과 극값 위치를 지나지 않으므로 표본 극값은 참 극값과 다르다. 얼마나 다른지는 한계로 적지 않고 측정값을 가리킨다. 오라클 시나리오 15개에서 잰 가장 큰 차가 요약의 `stats_extrema.display_sample_gap_max`에 있다. 허용 치수 범위 전체에서 가장 큰 차는 재지 않았다.
- **구성상 성립하는 것:** (가) `min <= center <= max`. (나) `min <=` 모든 표시 격자 표본 `<= max`. 마지막에 표시 표본 극값과 기준점 값을 끼우므로 유효한 모든 시나리오에서 정확히 성립한다.
- **테스트로 확인하는 것:** (다) 정확도. 오라클 시나리오 15개에서 보고값과 조밀 재표본 오라클의 차가 `STATS_EXTREMA_ABS` 이하임을 `stats_extrema` 테스트가 매번 확인하고, 가장 나쁜 값이 요약의 `stats_extrema.oracle_error_max`에 남는다. 이 오라클은 엔진의 표시 격자에서 출발하므로 영상 자체의 산술 오차는 보지 못한다. 영상까지 포함해서는 접점 배열 네 점(피치/CD 156/137, 149/136, 100/98, 132/127.6)에서 보고값을 f64 기준 구현의 연속 극값과 비교한다(`F32_VS_F64`, `contact_hard_points_stats_vs_f64`). 둘 다 구성상의 보장이 아니고, 정확도를 매번 확인하는 치수는 테스트에 적힌 점들뿐이다.
- **방법 요약:** 후보는 표시 격자의 이산 국소 극값 전부다(전역 표본 극값 하나만이 아니다). 한 축을 따라 영상이 불변이면 그 축은 가운데 지수 하나만 본다. 후보를 2차 맞춤 추정으로 줄 세운다. 두 축으로 변하는 영상에서는 그 추정으로 만든 낙관적 한계가 지금까지의 최선에 못 미치는 후보를 건너뛰고, 한 축으로만 변하는 영상(밀집 L/S, 고립 라인)에서는 건너뛰지 않는다. 남은 후보는 전체 삼각합에서 해석적 기울기와 헤시안으로 다듬는다. 건너뛰기에 쓰는 한계는 증명된 한계가 아니라 추정이다. 그래서 정확도를 (다)로 확인한다. 2차원 주기 패턴에서는 계수로 주기를 확인한 뒤 가운데 한 주기 근처만 후보 영역으로 쓴다. f32 영상의 단위 셀들은 서로 정확히 같지 않으므로 이 축소도 근사다. 마지막 끼움이 (가)와 (나)를 보장한다.
- **화면과의 관계:** 통계 칸은 소수 4자리로 보인다. 읽기 커서의 강도도 이 영상을 `stats.center`와 같은 함수(`BandLimited::sample`)로 읽은 값이다. 허용오차 1e-5는 마지막 자리 단위(1e-4)의 10분의 1이다.
- **컷라인:** 컷라인 그래프의 곡선도 같은 영상의 한 줄 읽기(`BandLimited::line`)다. 표시 격자의 표본을 잇지 않는다. 한 줄은 양 끝을 포함한 등간격 513점(`CUT_POINTS`)이고, 고정된 축의 합을 먼저 접을 뿐 위상 식은 `sample`과 같다. 각 점이 `sample`과 1e-6 안에서 같음을 단위 테스트(`imaging::bandlimited::tests::line`)가 밀집 L/S, 콘택, L 형상의 가로줄과 세로줄에서 확인한다. 컷라인은 가로(y 고정) 또는 세로(x 고정)이고 처음 자리는 프리셋 정보(`PresetInfo.cut`)가 준다.
- **한계:** 극값 하나에 다듬는 후보 수에 상한이 있다. 상한에 닿았는지는 진단값(`Extrema.truncated`)에만 남는다. 앱이 쓰는 `simulate`는 이 진단을 버리고 WASM 경계에도 없으므로 앱 경로는 `truncated`를 보이지 않는다. 그리고 허용 범위 안에는 상한에 닿는 치수가 있다(예: 접점 배열 피치 880 nm, CD 10 nm). 접점 배열의 피치 400~1000 nm(1 nm 간격)와 CD 여덟 값(10, 19, 35, 60, 122, 229, 428, 800 nm)에서 검사기가 받는 4378점을 한 번 재 보니 (880, 10), (880, 19), (921, 10), (954, 19), (955, 35), (990, 10) 여섯 점이 상한에 닿았고, 거기서 전수 다듬기와의 차는 여섯 점 모두 0이었다(네이티브 release 빌드, 테스트가 반복하지 않는다). 이 범위 밖의 치수에서 상한에 닿는지는 재지 않았다.
  1. 상한: 오라클 시나리오 15개와, `preset_scan`의 스캔 테스트(`the_scan_covers_every_preset_and_the_display_ceiling_has_headroom`)가 계산하는 점(거친 스캔점, 각 점의 CD를 1 nm 바꾼 이웃, 패턴 탐색이 계산한 점, 알려진 점)에서는 상한에 닿지 않음을 테스트가 매번 단언한다. 오라클 시나리오에서 다듬은 후보 수의 최댓값은 요약의 `stats_extrema.polished_max`에 있다. 상한에 닿는 두 점(880/10, 955/35)에서는 값이 전수 다듬기와 `STATS_EXTREMA_ABS` 안에서 같음을 단언하고 요약의 `preset_scan.capped_points_vs_exhaustive_max`에 남긴다. 880/10은 영상 전체가 어두워(최대 2.3e-4) 다듬기를 하지 않아도 이 절대 허용 안에 들고, 955/35는 그런 고장에서 실패한다(한 번 확인: 차 5.2e-4).
  2. 건너뛰기와 주기 축소: `preset_scan`의 거친 스캔점, 곧 컨트롤마다 로그 간격 8값의 조합 가운데 검사기가 받는 것을 프리셋마다 많아야 60개로 솎은 점(지금 모두 164개)에서, 운영 경로의 다듬기 최솟값·최댓값(`Extrema`, 기준점을 끼우기 전)을 전수 다듬기(타일 전체의 모든 후보를 다듬고 건너뛰기, 주기 축소, 상한을 쓰지 않는다. 축 불변 축소는 쓴다)와 비교한다. 차가 `STATS_EXTREMA_ABS` 이하임을 테스트가 매번 단언하고, 가장 큰 차가 요약의 `preset_scan.pruned_vs_exhaustive_max`에 있다. CD를 바꾼 이웃, 패턴 탐색이 계산한 점, 알려진 점은 이 비교에 들어가지 않는다.
  3. 테스트가 확인하지 않는 것: 스캔점 사이의 치수. 상한은 위 1의 점 밖에서 확인하지 않는다. 건너뛰기와 주기 축소의 영향은 한 구간만 한 번 따로 쟀다(테스트가 반복하지 않는다). 접점 배열의 피치 76~240 nm, `피치 - CD <= 45`인 정수 치수 7425점에서 운영 경로와 전수 다듬기의 차는 최대 6.0e-8이었다(네이티브 release 빌드, 최대는 피치 236, CD 192). 그 밖의 치수에서는 재지 않았다. 한 축으로만 변하는 영상에서는 추정이 이득을 낮게 잡아 최솟값이 1.8e-4까지 틀린 적이 있다(밀집 L/S 625/335, 쿼사 0/0.30 75도). 지금은 건너뛰지 않으며, 밀집 L/S와 고립 라인의 무작위 조건 23854개에서 한 번 재니 전수 다듬기와의 차는 모두 0이고 후보는 많아야 52개로 상한 96개에 닿지 않았다. 고립 라인의 풀이를 바꾼 뒤(C-10) 고립 라인 6000개를 다시 재도 차는 0이고 많아야 55개였다. 라인 엔드와 L의 무작위 광학 1500개씩에서는 전수 다듬기와의 차가 1e-5를 넘는 조건이 라인 엔드 1개(9.3e-5), L 5개(최대 1.3e-4) 있었다. L의 다섯은 풀이를 바꾸기 전에도 같은 크기로 틀렸다. 상한에는 라인 엔드 1개, L 4개가 닿았고 거기서 차는 0이었다. 틀렸던 네 점은 오라클 시나리오에 넣었다.
- 코드 위치: `imaging/bandlimited.rs`(`BandLimited::extrema`), `presets.rs`(`simulate`).
- 테스트: `stats_extrema::summary_statistics_match_the_dense_oracle`, `stats_extrema::summary_statistics_are_ordered_and_bound_the_display_grid`, `stats_extrema::clamp_only_statistics_miss_the_true_extrema`(음성 대조: 표시 표본 극값에 기준점만 끼우는 구현은 정확도를 통과하지 못한다), `preset_scan::the_scan_covers_every_preset_and_the_display_ceiling_has_headroom`(계산하는 점의 `min <= center <= max` 순서와 상한), `preset_scan::points_at_the_polish_cap_still_match_the_exhaustive_refinement`(상한에 닿는 두 점), `preset_scan::the_operating_path_matches_the_exhaustive_refinement_on_every_coarse_scan_point`(운영 경로 대 전수 다듬기), `presets::tests::hard_points_agree_with_the_exhaustive_search`(같은 비교, 다듬기가 어려웠던 점과 접점 배열 156/137, 149/136, 100/98. `src/presets.rs`의 단위 테스트), `analytic::contact_hard_points::reported_extrema_match_the_f64_reference_c13`(f64 기준 대 보고값), `stats_extrema::the_refinement_never_hits_its_polish_cap`(상한과 영역 축소).

### C-14 도즈와 임계선

- **규칙:** 도즈는 결상에 들어가지 않는다(D-22). 영상, 통계, 마스크는 clear field = 1.0 그대로이고, 도즈는 강도에 긋는 임계선 `threshold_over_dose = 임계값 ÷ 도즈`만 옮긴다. 나눗셈은 코어가 하고 화면은 받은 값을 그린다. 도즈의 범위는 0.50~1.50, 기본값은 1.00이다. 범위 밖이면 다른 광학 값처럼 위반이다.
- **임계값의 기준:** `RESIST_THRESHOLD` = 0.3131은 기본 광학 조건(NA 1.35, 환형 σ 0.7/0.9, 디포커스 0)에서 밀집 L/S 120/60의 영상 평균과 같게 정한 값이다(D-34). 그 영상은 0차와 ±1차만 지나는 2광속이라 `I = a + b·cos(2πx/120)`이다. 평균 `a`에서 자르면 남는 선의 폭이 주기의 절반, 60 nm다. 그래서 도즈 1.0은 그 패턴이 설계 치수로 찍히는 도즈다.
- **임계값의 한계:** 실제 레지스트를 재서 맞춘 값이 아니다. 광학 조건을 바꾸면 이 기준은 성립하지 않는다. 다른 패턴은 도즈 1.0에서 설계 치수로 찍힌다고 말하지 않는다.
- **임계선의 범위:** 도즈 0.50~1.50에서 임계선 `임계값 ÷ 도즈`는 0.626~0.209다.
- **영상 재사용:** `Simulator`는 마지막으로 푼 영상 하나를 들고 있다. 다음 요청이 검사를 통과하고, 도즈와 확산 길이(C-16)를 뺀 시나리오 전체(프리셋, 치수, 조명 형태, 광학 값)가 같고, 들고 있는 영상의 등급으로 충분하면 결상을 다시 풀지 않고 메타의 `dose`, `threshold_over_dose`, `diffusion_nm`만 새로 쓴다. 최종 영상은 미리보기 요청에도 쓰고 그때 `meta.quality`는 `final`이다. 미리보기 영상만 있는데 최종을 청하면 다시 푼다. 위반으로 끝난 뒤에는 한 점 읽기와 줄 읽기를 하지 않고, 영상은 남겨 다음 유효한 도즈가 다시 쓴다.
- 코드 위치: `presets.rs`(`RESIST_THRESHOLD`, `DOSE_RANGE`, `Meta::set_dose`), `simulator.rs`.
- 테스트: 임계값의 기준은 `tests/resist.rs`의 `anchor_default_dense_ls_image_mean_equals_the_threshold`(영상 평균과 임계값의 차가 `THRESHOLD_ANCHOR_ABS` 이하)와 `anchor_default_dense_ls_image_is_two_beam`(`(최대 + 최소) / 2`가 평균과 같음). 도즈는 `presets::dose::the_dose_moves_the_threshold_line_and_nothing_else_c14`, `presets::dose::a_dose_outside_its_range_is_rejected_on_the_dose_field`, 단위 테스트(`simulator::tests`: 다시 푼 횟수, 새 계산기와 비트까지 같음, 등급, 위반 뒤의 읽기).

### C-15 퓨필 뷰의 좌표와 통과 비율

- **좌표:** 퓨필 뷰의 모든 좌표는 방향 사인 `λf`(= n·sinθ)다. `f`는 cycles/nm 주파수다. 그래서 NA 원의 반지름이 NA이고, 광원점의 상은 반지름 `σ·NA` 안에 있다. 화면은 피치나 파장으로 차수의 자리를 다시 계산하지 않고 코어가 준 값을 그린다.
- **광원 윤곽:** 연속 영역의 윤곽을 고리 조각(안쪽·바깥쪽 반지름, 시작 각, 열린 각)으로 준다. 원형은 안쪽 반지름 0인 원 하나, 환형은 고리 하나, 다이폴은 둘, 쿼드러폴은 넷이다. 구적점은 넘기지 않는다.
- **차수:** 반복되는 패턴(밀집 L/S, 콘택)의 차수 `(m, n)`은 `(mλ/P, nλ/P)`에 있다. `|x|`와 `|y|`가 각각 3.3(`ORDER_WINDOW`) 안인 차수를 모두 준다. 가장 작은 피치 60 nm의 1차가 3.22에 있다. 창은 NA를 따라 줄이지 않는다. 줄이면 렌즈에 막힌 차수가 보이지 않는다. 계수의 크기가 0인 차수는 뺀다. 선폭이 피치의 절반인 라인의 짝수 차수, 셀 높이를 채운 라인의 y 차수가 그렇다. 반올림 찌꺼기가 남으므로 1e-12 이하를 0으로 본다. 계수는 `Spectrum`이 아니라 셀 조화 하나의 식(`cell_coefficient`, `mask_spectrum`과 같은 함수)에서 읽는다. `Spectrum`은 퓨필이 볼 수 없는 주파수를 채우지 않는다.
- **통과 비율:** 차수 하나는 그 자리로 옮겨진 광원의 상이다. 통과 비율은 영상을 푼 바로 그 광원점 가운데 `|f_m + s| ≤ NA/λ`(C-05, `pupil_contains`)인 점의 무게 합을, 같은 순서로 더한 전체 무게 합으로 나눈 값이다. 그래서 전부 통과하면 정확히 1, 하나도 통과하지 않으면 정확히 0이다. 미리보기 영상은 광원점이 적어 최종과 비율이 조금 다르다. 중심이 `NA(1 − σ_out)` 안이면 1, `NA(1 + σ_out)` 밖이면 0으로 세지 않고 적는다. 판정은 비율로 한다. 중심이 NA 원 밖이어도 일부가 들어온다(피치 120 nm의 1차는 중심이 1.61이고 31%가 들어온다).
- **반복하지 않는 패턴(고립 라인, 라인 엔드, L):** 스펙트럼이 이어져 있어 차수를 말하지 않는다. 계산은 타일 위에서 하지만(C-10) 그 타일 격자의 계수(간격 `λ/L`)는 계산이 만든 것이고 마스크의 것이 아니다. 차수처럼 그리면 없는 주기를 보이게 된다. 대신 직사각형(투과율 − 바탕)의 푸리에 변환을 실수 주파수에서 구한다(`mask_transform`). 간격 1/48, 가로 317점, 세로 197점이고 가운데 표본이 원점, 행 0이 −y다. 셀 높이를 채운 라인만 있으면 빛이 가로축에만 있어 한 줄을 준다. 바탕의 델타 함수는 배열에 넣지 않고 `background`로 알린다. 크기는 자기 최댓값으로 나눈다.
- **영상과의 관계:** 퓨필 데이터는 영상을 풀 때 함께 만들어 결과에 담는다. `Simulator`가 영상과 함께 들고 있어 도즈만 바뀌면 다시 만들지 않는다(C-14). 위상(디포커스)은 통과 비율을 바꾸지 않는다.
- 코드 위치: `optics/orders.rs`(`pupil_data`), `mask/spectrum.rs`(`cell_coefficient`, `mask_transform`), `optics/pupil.rs`(`pupil_contains`), 화면은 `web/src/ui/PupilView.tsx`.
- 테스트(`tests/optics.rs`의 `orders` 모듈): `pass_fractions_follow_the_overlap_of_two_discs_c15`(원 두 개의 겹침 넓이로 구한 닫힌 식과 `QUADRATURE_ABS` 안), 음성 대조 `a_rule_on_the_order_centre_fails_the_same_check_c15`, `orders_without_light_are_left_out_c15`, `the_zero_order_passes_whole_and_dark_orders_get_zero_c15`, `contact_dipoles_swap_the_two_axes_c15`, `the_source_outline_is_the_continuous_region_c15`, `patterns_that_do_not_repeat_give_a_spectrum_c15`, `the_spectrum_matches_the_mask_coefficients_c15`, `a_preview_counts_the_points_it_solved_c15`.

### C-16 레지스트 모델: 확산과 임계

- **확산 길이의 값:** 시나리오의 `diffusion_nm`이다. 0~50 nm, 한 칸 1 nm, 기본 5 nm이고 범위와 기본값은 코어의 `DIFFUSION_CONTROL`(`resist_catalog()`)이 준다. 공개 근거가 약한 예시 값이다(D-35). 범위 밖이거나 유한하지 않으면 다른 값처럼 위반이다. 영상에 들어가지 않는다(C-14의 영상 재사용).
- **두께:** 레지스트 두께 90 nm(`RESIST_THICKNESS_NM`, `meta.resist_thickness_nm`)는 그림에만 쓰는 예시 값이고 계산에 들어가지 않는다(D-36).
- **확산:** 확산 길이 σ는 가우시안의 표준편차(nm)다. 영상의 대역 제한 계수(C-13)에 `exp(−2π²σ²((kx/Lx)² + (ky/Ly)²))`를 곱한다. 주기 대역 제한 영상에서는 이것이 가우시안과의 정확한 합성곱이다. 평균(0차)은 그대로다. σ = 0은 곱하지 않으므로 영상이 비트까지 그대로다.
- **임계:** 포지티브 레지스트다. 확산 뒤 세기가 임계선 `임계값 ÷ 도즈`(C-14) **이하**인 곳에 레지스트가 남고, 넘는 곳은 없어진다.
- **한계:** 확산은 원래 노광 후 굽기에서 산 잠상에 일어나는데 여기서는 세기에 가우시안을 씌운 근사다. 깊이 방향, 현상, 쓰러짐은 모델에 없다. 고립 패턴의 영상은 잘라낸 타일이라(C-10) 흐림이 타일 가장자리를 감아 돌지만 ±600 nm 창에는 닿지 않는다.
- **기준 선폭:** 기본 광학, 도즈 1.0에서 밀집 L/S 120/60은 확산 0, 5, 10, 20 nm 모두 60 ± `ANCHOR_WIDTH_NM` nm로 찍힌다(C-14의 임계값의 기준). 확산은 영상의 평균을 바꾸지 않기 때문이다.
- 코드 위치: `imaging/bandlimited.rs`(`gaussian_blurred`, `folded`, `grid_values`), `presets.rs`(`DIFFUSION_CONTROL`, `resist_catalog`).
- 테스트(`tests/resist.rs`): `diffusion_of_zero_length_leaves_every_bit`, `diffusion_attenuates_a_cosine_by_the_gaussian_factor_c16`, `diffusion_folded_line_reads_what_a_point_reads_c13`, `diffusion_grid_values_read_what_points_read`, `diffusion_rejects_a_length_that_is_negative_or_not_finite`, `anchor_default_dense_ls_prints_60nm_for_every_diffusion`. 시나리오의 값은 `tests/presets.rs`의 `diffusion` 모듈, 영상 재사용은 `simulator::tests`의 `diffusion_*`.

### C-17 인쇄 컨투어

- **대상:** 컨투어는 확산한 대역 제한 영상에서 뽑는다(C-13, C-16). 표시 격자를 쓰지 않는다. 함수는 영상 하나, 타일, 창, 임계선, 가장 넓은 격자 간격을 받는다.
- **격자:** 간격은 `min(4 nm, 표시 픽셀)` 이하이고 창의 양 끝을 포함한다. 한 축의 노드가 4097개를 넘는 요청은 거절한다(간격을 키우지 않는다). 미리보기와 최종은 같은 간격을 쓴다.
- **교차점:** 선형 보간에서 시작해 그 격자 변 위의 1차원 급수에서 Newton으로 다듬고, 걸음이 구간을 벗어나면 이분한다. 최대 8회, 이동이 1e-4 nm 아래면 멈춘다. 대각의 두 노드만 안인 셀은 셀 중심의 값으로 잇는 방향을 정한다.
- **방향:** y는 위쪽이 양수다. 레지스트가 진행 방향의 왼쪽이라 바깥 고리는 반시계, 구멍은 시계다. 구멍은 그것을 담는 가장 작은 바깥 고리에 붙는다.
- **창 가장자리:** 창 둘레는 레지스트 없음으로 쳐서 모든 고리를 창 안에서 닫는다. 창 가장자리는 닫힌 폴리곤에만 들어가고 선으로는 긋지 않는다(두 끝이 같은 창 변 위에 있는 선분을 뺀다). 창 안에서 닫히는 선은 첫 점을 끝에 한 번 더 담는다.
- **상태:** 폴리곤이 없으면 `all_removed`, 선이 없이 폴리곤이 창 전체면 `all_resist`, 그 밖은 `patterned`다.
- **계산기에서 읽기:** `Simulator::resist(창, 가장 넓은 간격)`는 들고 있는 영상을 마지막 `compute`의 확산 길이로 흐리고 그 `threshold_over_dose`로 컨투어를 뽑는다. 영상이 없거나 마지막 계산이 위반이면 아무것도 주지 않는다. 고립 패턴의 영상은 타일 안에서만 뜻이 있어 창을 타일 안으로 자르고, 타일과 겹치지 않는 창은 거절한다. 주기 패턴의 창은 자르지 않는다. 확산을 씌운 계수는 σ의 비트를 키로 들고 있고 영상을 새로 풀면 버린다. 도즈나 창만 바뀌면 컨투어만 다시 뽑는다.
- **컷라인:** `Simulator::resist_line(방향, 자리, from, to)`는 같은 흐린 영상에서 `line`과 같은 가로좌표의 513점 표본과 레지스트가 남는 구간 `[from, to]`를 준다. 구간은 513점이 아니라 그 줄의 급수를 4 nm 이하 간격으로 읽어 찾고 컨투어의 교차점과 같은 방법으로 다듬는다(전체 타일에서 513점의 간격은 8 nm다). 범위의 끝에서 이미 안이면 구간이 그 끝에서 시작하거나 끝난다. 고립 패턴은 범위를 타일 안으로 자르고 읽은 범위를 `range_nm`에 담는다. 주기 패턴의 범위는 자르지 않되 가장 긴 컨투어 격자(16384 nm)를 넘으면 거절한다. 한 점은 `Simulator::sample_blurred`다.
- **한계 도즈:** `ResistRead.limit`은 컨투어 격자 노드의 확산 뒤 세기 최댓값과 최솟값으로 정한 `opens_at = 임계값 ÷ 최댓값`, `remains_at = 임계값 ÷ 최솟값`이다(D-34). 도즈가 `opens_at`보다 크면 창 안에 없어지는 곳이 생기고, `remains_at` 이하면 남는 곳이 생긴다. 세기가 0 이하면 그 값은 무한대다. 도즈 컨트롤의 범위 밖일 수 있다.
- **타깃 윤곽:** `resist::target::target_outlines(시나리오, 창)`은 마스크의 사각형(C-07) 가장자리를 웨이퍼 nm로 준다. 콘택은 구멍의 가장자리다. 창 가장자리의 규칙은 컨투어와 같다. 셀을 가로지르는 도형(밀집 L/S, 고립 라인)은 그 방향으로 끝이 없고, 주기 프리셋은 창을 덮도록 되풀이한다. L은 두 사각형의 합집합인 육각형 하나다. `ResistRead.target`이 컨투어의 창에 대해 함께 온다.
- **한계:** 격자 간격보다 가는 부분(남는 쪽이든 없어지는 쪽이든)은 빠질 수 있다.
- 코드 위치: `resist/mod.rs`(`Window`, `Contours`, `ResistRead`, `ResistLine`, `DoseLimit`), `resist/contour.rs`(`extract`, `intervals`), `resist/target.rs`(`target_outlines`), `simulator.rs`(`Simulator::resist`, `resist_line`, `sample_blurred`).
- 테스트(`tests/resist.rs`): `contour_two_beam_matches_the_closed_form_c17`, `contour_three_beam_matches_the_closed_form_c17`, `contour_lattice_points_are_on_the_closed_form_c17`, `contour_saddle_cells_follow_the_value_at_their_centre`, `contour_points_are_at_the_level_by_an_independent_sum_c17`, `contour_value_equal_to_the_level_is_resist_c16`, `contour_grid_is_at_most_the_step_and_the_display_pixel_c17`, `property_translation_moves_the_contour_with_the_image`, `property_symmetric_image_gives_a_symmetric_contour`, `property_thin_line_of_two_grid_steps_is_kept_c17`, `property_states_of_a_uniform_window_c17`, `property_lines_never_run_along_the_window_edge_c17`, `property_rings_repeat_no_point_and_keep_the_area_c17`, `property_any_two_beam_matches_the_closed_form`, `property_invalid_requests_are_errors_and_do_not_panic`. 계산기에서 읽기는 같은 파일의 `read_*`와 `simulator::tests`의 `resist_*`. 컷라인은 `cut_*`, 한계 도즈는 `limit_*`, 타깃 윤곽은 `target_*`. 프리셋 전부, L 형상의 방향, 마스크부터의 전 과정, 고립 패턴의 창은 `preset_*`.

## 불일치 처리 순서

값이 어긋나면 다음 순서로 믿는다(D-17).

1. 해석해(clear field 1.0, NA/λ 차단, 3빔 닫힌 식).
2. f64 기준 구현(`tests/support/reference_f64.rs`). 엔진과 코드를 공유하지 않고 FFT 없이 직접 합으로 계산한다.
3. OPC Studio 골든.

OPC Studio와만 어긋나면 규약 차이(부호, 정규화, 표본 위치, 배율)를 먼저 의심하고 이 문서에 기록한다. OPC Studio 쪽 버그가 의심되면 사용자에게 알린다. OPC Studio에 맞추려고 해석해 테스트를 깨거나 해석해 허용오차를 넓히지 않는다. 엔진과 f64 기준이 어긋나면 해석해와 먼저 비교해 어느 쪽 문제인지 가른다.

## 통과 기준

- Abbe 경로의 통과 기준은 해석해다(D-15, PHYS-05). clear field = 1.0, NA/λ 차단, 2광속 닫힌 식, 그리고 독립 f64 기준 구현과의 일치가 `cargo test`의 통과 조건이다. 광학을 바꾸는 부분은 광원 형태의 극한과 무게 합(C-08), 디포커스의 닫힌 식(C-05), 방향별 해상 한계(C-05, C-08), 퓨필 뷰의 통과 비율(C-15), 구적 시험점(C-12)이 통과 조건이다.
- OPC Studio(OpenILT 커널) 골든은 두 가지로 쓴다. SOCS **커널 경로**(`socs_aerial`)와 골든의 일치는 통과 기준이다(C-09, 인덱스 공간의 규약 검증). **Abbe 경로**와 골든의 차이는 수치로 보고만 하고 통과 기준으로 삼지 않는다(D-15).
- 테스트는 측정값, 허용오차, 근거, 판정을 `target/validation/summary.json`에 남긴다(D-18). 이 파일이 Phase 7 검증 페이지의 입력이다.

## 보고 전용 비교 (Abbe 대 OPC Studio 골든)

Abbe 경로의 통과 기준은 해석해이고, OPC Studio 골든과의 차이는 통과 기준이 아니다(D-15). `golden_report` 테스트가 7종 픽스처에서 차이를 재서 `target/validation/summary.json`에 `abbe_vs_golden.*` 항목(종류 report)으로 남긴다. 테스트가 실패하는 경우는 파일이 없거나 값이 유한하지 않을 때뿐이다.

**가정(A10):** SOCS 커널이 전제하는 물리 타일 길이와 광원은 알려지지 않았다(OPC Studio의 광학 메타데이터는 문서이고 입력이 아니다). 비교를 하려고 0으로 가드 패딩한 384 × 384 래스터(4 nm 픽셀)를 **1536 nm 주기 타일**로 가정하고, ICCAD-13 조건(광원 15링 × 76각 = 1140점)의 Abbe 경로로 96 × 96 격자에서 계산해 4배 푸리에 업샘플한 뒤 가운데 256 × 256을 골든 ÷ 0.9515(clear field)와 비교했다. 1536 nm는 임의 가정이다. 아래 수치는 한 가지 읽기 아래에서 서로 다른 두 모델이 얼마나 다른지를 보일 뿐 어느 쪽이 맞다는 근거가 아니다.

| 픽스처 | 최대 절대 차 | RMS 차 | 행 무게중심 차(px) | 골든 이동이 가장 잘 맞는 행(px) |
|--------|-------------|--------|--------------------|-------------------------------|
| `dense_ls` | 0.128 | 0.040 | +0.73 | +1 |
| `iso_line` | 0.146 | 0.053 | +1.09 | +1 |
| `line_end` | 0.147 | 0.051 | +1.27 | +1 |
| `contact_array` | 0.108 | 0.017 | −0.24 | 0 |
| `l_shape` | 0.192 | 0.051 | +1.72 | +1 |
| `l_shape_asym` | 0.186 | 0.053 | −0.17 | +1 |
| `line_end_offcentre` | 0.155 | 0.049 | +0.98 | +1 |

값은 clear field를 1로 맞춘 단위다. 행 무게중심 차는 `|I − 평균|`의 행 무게중심에서 Abbe를 빼고 골든을 뺀 값이고, 마지막 열은 골든을 행 방향으로 −3 ~ +3 px 옮기며 RMS가 가장 작아지는 이동이다. 읽는 법에 주의할 점이 있다. (1) 무게중심은 영상 전체의 분포에 좌우되어 이동량의 깨끗한 측정이 아니다(부호도 픽스처마다 다르다). 이동량의 직접 측정은 C-09의 `contact_array` 무게중심 차(+1.459행)다. (2) `contact_array`의 가장 잘 맞는 이동이 0인 이유는 확인하지 않았다. 두 모델의 점 크기 차이가 이동보다 크게 RMS에 들어가는 것으로 보이지만 검증하지 않았다. 차이의 크기(최대 0.108 ~ 0.192)는 이 가정 아래서 두 모델의 모양이 다르다는 사실만 보이고, Abbe 경로의 정확성은 해석해 테스트가 판단한다.

## 알려진 한계

- **고립 패턴의 결과를 보장하는 것은 가운데 ±600 nm다.** 알리는 타일은 4096 nm지만 그 가장자리에서는 도달을 제한한 퓨필이 먼 크롬을 덜 보거나 옆 타일의 크롬이 조금 들어온다. 타일 전체를 타일 없는 적분과 견준 130개 조건(시험 조건 10개와 무작위 120개)에서 가장 큰 차는 타일 끝에서 4.2e-2였다(x = −2044, y = 926 nm, 라인 엔드 396/257, 다이폴 X 0.83/0.84 15°, NA 0.88). 무작위 조건에서는 7.2e-3 이하, 기본 광학에서는 1e-4 이하다. 통계의 최소·최대는 타일 전체의 것인데(C-13), 67개 조건에서 16384 nm 타일의 같은 영역과 견준 차는 2.4e-3 이하였다. 한 번 잰 값이고, 테스트가 반복하는 것은 라인 엔드 400/400의 최소·최대다(`isolation.whole_tile_extremes`).
- **테스트의 4096 nm 타일.** `analytic`의 대칭·이동·방향 테스트는 앱의 경로가 아니라 풀이 함수에 4096 nm 주기 타일을 직접 준다. 먼 잔물결이 타일 경계에서 잘려 비대칭이 되므로, 패턴을 타일 중심에서 300 nm 옮긴 영상의 `(1−I)` 무게중심은 전체 타일 가중에서 약 12 nm 어긋난다. 방향 테스트는 어두운 중심부(`max(0, 0.8−I)`)만 가중하고, 영상이 직사각형 자신의 중심에 대해 2.4e-7 안에서 거울 대칭임을 따로 확인한다.
- **샘플된 광원의 최대 반경은 `σ_out`보다 작다.** 링 중점 구적이라 가장 바깥 점이 환형 0.7/0.9에서 34링(밀집 L/S, 고립 라인)은 0.897, 48링(촘촘한 콘택)은 0.898, 15링(라인 엔드, L)은 0.894에 있다. 샘플된 광원이 1차 회절을 받기 시작하는 피치 `λ/(NA(1+r))`는 각각 75.35, 75.32, 75.48 nm이고 해석적 차단 피치 75.24 nm와 0.25 nm 안에서 다르다. 차단 테스트는 `P ≤ 75`(균일)와 `P ≥ 80`(대비 있음)로 나눠 쓴다.
- **구적 오차의 여유는 작다.** 시험점에서 가장 큰 차 3.82e-3은 허용 4e-3에 가깝고, 조밀한 기준도 완전히 수렴하지 않았다(C-12 "구적 시험점"). 시험점 밖의 조명, NA, 디포커스, 치수에서는 더 클 수 있다. 산술 오차가 아니라 구적 자체의 오차다.
- **차수 경계에서 오차는 점 수에 단조롭지 않다.** 회절 차수가 퓨필에 들어오는 집합이 바뀌는 곳에서 피적분 함수가 불연속이라서다. 그래서 점 수는 최악 사례를 측정해 하나로 정했다.
- **기본 광학에서만 확인한 것.** 2광속 닫힌 식, 대칭·이동·방향, 서브픽셀 CD, 치수 범위를 훑는 색 범위 항목은 기본 광학에서 잰 것이다. 다른 광학에서는 재지 않았다. OPC Studio 골든은 SOCS 커널 경로에만 있고 화면의 광학 값을 받지 않는다(C-09).
- **통계 극값의 정확도(C-13)는 다른 광학에서 일부만 확인했다.** 테스트가 매번 확인하는 것은 오라클 시나리오 15개 가운데 기본 광학이 아닌 셋(쿼사 둘, 원형 하나)뿐이고, `preset_scan`의 전수 다듬기 비교는 치수만 바꾼다. 그 밖에는 운영 경로를 전수 다듬기와 한 번 견준 값이고 후보를 건너뛰는 영향만 본다. 차가 밀집 L/S와 고립 라인의 무작위 조건 23854개에서는 모두 0이었고, 라인 엔드와 L 형상의 무작위 광학 1500개씩에서는 1e-5를 넘는 조건이 라인 엔드 1개(9.3e-5), L 5개(최대 1.3e-4)였다. 콘택 어레이의 극값은 다른 광학에서 재지 않았다.
- **색 범위를 넘는 광학이 있다.** 기본 광학 밖에서는 강도가 상한 1.2를 넘을 수 있다. 접점 배열 세 치수의 144점에서 본 최댓값은 1.80이었다(`preset_scan.other_optics_max`, 통과 기준 없음, 전 범위의 최댓값이 아니다). 화면은 넘는 것을 범례, 통계, 그래프에 알린다.
- **미리보기는 최종과 다르다.** 시험한 210개 조건에서 가장 큰 차는 1.93e-2다(C-12 `PREVIEW_ABS`). 그 사이의 조건은 재지 않았다.
- **모델에 없는 것.** 벡터 결상과 편광, 두꺼운 마스크, 렌즈 수차.
- **레지스트는 임계값과 가우시안 확산의 단순 모델이다(C-16).** 확산 길이(기본 5 nm)와 두께 90 nm는 재어 맞춘 값이 아니라 예시 값이다. 두께는 그림에만 쓴다. 깊이 방향의 변화, 현상, 쓰러짐은 모델에 없다. 컨투어의 정확도는 이 모델 안에서의 계산 정확도이고 실제 웨이퍼와 비교한 것이 아니다. 인쇄 폭은 기본 광학의 밀집 L/S 120/60만 설계 치수에 맞춘 것이고 다른 패턴의 폭은 보정한 값이 아니다(기본 조건의 고립 라인, 라인 엔드, L의 세로 팔은 약 38 nm, `resist_printed_width_*`).
- **고립 패턴의 컨투어는 ±600 nm 안에서만 검증됐다.** 전체 타일 창으로도 읽을 수 있지만 그 밖은 영상과 마찬가지로 보장하지 않는다(C-10, C-17).

## 가정

- **A7: 스펙트럼 설정 단계는 f64.** 마스크 스펙트럼의 설정 단계(직사각형의 `(w/C)·sinc(kw/C)` 계수와 위상 `k·c/C`를 `[0, 1)`로 줄이는 계산)는 f64로 하고 `Complex32`로 캐스트한다. 디포커스의 위상 표(C-05)도 영상마다 한 번 f64로 계산해 `Complex32`로 담는 설정 단계라 여기에 든다. FFT는 f32다. f32에서 작은 `k`의 취소 오차와 큰 `k·c/C`의 위상 오차를 피하려는 것이며, 시나리오당 한 번 수십 개 계수에만 드는 비용이라 성능 영향이 없다. "f32가 기본이고 f64는 기준 테스트 안에서만"이라는 원칙의 예외이므로 사용자 확인을 기다리고 있다. 광원점에 대한 세기 합을 f64로 누적하는 것(C-02)도 같은 원칙의 예외이고, 이것은 2026-12-27에 확정됐다. A7에 반대하면 `mask/spectrum.rs`의 `rect_factor`와 `optics/pupil.rs`의 `PhaseTable::new`를 f32로 바꾸고 이 문서의 테스트(`two_beam`, `invariances`, `quadrature_convergence`, `defocus`)로 정밀도가 충분함을 다시 보여야 한다.
- **A8: 화면의 Abbe 경로는 해석 스펙트럼을 쓰고, PHYS-03은 래스터와의 동치로 충족한다고 본다. (2026-12-27 확정)** PHYS-03은 "면적 커버리지 방식으로 래스터화되어 서브픽셀 에지 이동이 결과에 반영된다"를 요구한다. 이것을 다음 세 가지로 충족한다고 해석했다.
  1. 면적 커버리지 래스터라이저가 `litho-core`(`mask/raster.rs`)에 있고, 마스크 패널과 이후의 커널 경로가 그것을 쓴다.
  2. 래스터 → `spectrum_from_raster` → Abbe 경로가 구현되어 있고, 1 nm CD 변화가 그 경로의 aerial image에 반영됨을 테스트(`spectrum_vs_raster::a_one_nanometre_cd_change_reaches_the_raster_path_aerial_image_c11`)가 보인다.
  3. 앱 화면의 Abbe 경로는 같은 값의 극한(픽셀 0)인 해석 스펙트럼을 입력으로 쓰고, 두 경로의 동치(계수와 aerial image)를 테스트(`spectrum_vs_raster::*`)가 보인다. 이 사실은 C-11, 검증 요약의 `spectrum_vs_raster.*` 항목의 근거 칸, README의 검증 절에 적는다.

  확정한 것은 이 해석이고, "화면 경로 자체가 래스터"라고 말하지는 않는다. 화면 경로가 래스터이기를 원하면 `presets.rs`의 `simulate`가 `mask_spectrum`을 부르는 자리를 `rasterize` + `spectrum_from_raster`로 바꾸면 된다. 두 입력이 모두 구현되어 있으므로 다른 곳은 고치지 않아도 된다. 그때 해석 경로의 1 nm 민감도와 `analytic` 테스트의 오차 예산은 래스터의 에일리어싱(위 표의 `SPECTRUM_VS_RASTER_REL`)만큼 다시 확인해야 한다.
- **P-01 ~ P-04: Phase 2 조사에서 나온 결정. (2026-12-28 확정)** 색 범위 0~1.2를 유지하고 넘는 곳은 화면에 알린다(P-01). 밀집 L/S와 고립 라인은 끄는 중에도 최종을, 콘택, 라인 엔드, L 형상은 광원점을 줄인 미리보기를 먼저 보인다(P-02, C-08). 광학 조건은 그대로 두고 광원점 수만 늘린다(P-03, C-12). 컷라인 그래프는 SVG로 직접 그린다(P-04).
- **A10: Abbe 대 골든 비교의 물리 타일 길이.** SOCS 커널이 전제하는 타일 길이를 알 수 없어서 보고용 비교(위 "보고 전용 비교")는 패딩된 캔버스를 1536 nm 주기 타일로 임의 가정했다. 다른 길이를 가정하면 수치가 바뀐다. 이 비교는 설명용이고 통과 기준이 아니므로 가정을 바꿔도 `cargo test`의 판정은 달라지지 않는다. 확정하려면 OpenILT 커널을 만든 광학 조건(타일 길이, 광원, 퓨필)을 원본에서 확인해야 한다.
