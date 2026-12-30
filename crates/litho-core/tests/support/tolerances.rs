//! Tolerances of the validation tests, in one place. see docs/CONVENTIONS.md C-12
//!
//! The values are the code-side source of truth for the C-12 table. The
//! `conventions` test checks that every constant below appears in that table.
//!
//! Rules (C-12, D-17, T-01-12):
//!
//! * A tolerance may be widened only to at most 10 times the measured error,
//!   and the reason (the measurement) goes into the comment above the constant.
//! * Upper bounds: 1e-5 for anything about f32 against f64, 5e-3 for anything
//!   about source quadrature, 1e-3 for anything against OPC Studio golden data.
//!   A measurement above its bound is a finding about the engine, not a reason
//!   to widen.
//! * An analytic tolerance is never widened to make OPC Studio agree (D-17).
//!   When the closed form and OPC Studio disagree, the closed form wins.

/// Clear field in the f64 reference: `|I - 1|`. Measured 1.4e-15 (RESEARCH O-1); C-12.
pub const CLEAR_FIELD_F64: f64 = 1e-12;

/// Clear field in the f32 engine: `|I - 1|`. The source sum is f64 and the image
/// is rounded to f32 once, which is about 1e-7; C-12.
pub const CLEAR_FIELD_F32: f64 = 1e-6;

/// Contrast `(max - min)` of a blocked image and error of its mean against
/// `(1 - CD/P)^2`. Below the NA/lambda cutoff only the 0th order passes, so the
/// image is uniform up to f32 rounding (~1e-7); C-12.
pub const CUTOFF_CONTRAST: f64 = 1e-6;

/// Engine (S = 6120 quadrature) against the three-beam closed form, absolute,
/// clear field = 1. Largest measured 1.8e-4 at P = 90 nm; 3e-3 is the planned
/// start value, set when the engine took S = 768 (error 9e-4, RESEARCH, table of
/// 'Abbe Quadrature'); C-12.
pub const TWO_BEAM_ABS: f64 = 3e-3;

/// f32 engine against the f64 reference on the same source points. The FFT is f32
/// and the source sum f64; the largest measured difference is 1.3e-7. The bound is
/// the f32-against-f64 cap; C-12.
pub const F32_VS_F64: f64 = 1e-5;

/// Engine quadrature against a dense solve, absolute, clear field = 1. Used by
/// `analytic::quadrature_convergence` (f64 reference at S = 34560; largest
/// 9.4e-4, line end) and by `optics::quadrature` (display image against the same
/// engine with 49152 or, for line end and L, 12288 points over 132 conditions;
/// largest 3.8e-3, contact pitch 594 CD 446, conventional 0.95, NA 0.60). A
/// condition over this limit is met by more source points in `optics/source.rs`,
/// not by widening it. Widened from the planned 3e-3 to 4e-3 in plan 01-04 and
/// under the 5e-3 quadrature cap; C-12.
pub const QUADRATURE_ABS: f64 = 4e-3;

/// Isolated pattern as solved (a long row for the line, a pupil of limited reach for line
/// end and L shape) against the pattern alone, absolute, clear field = 1, within +-600 nm
/// of the centre: the limit set for CORE-CR-01, the size of [`QUADRATURE_ABS`], whose
/// error is part of the difference. A condition over it is a finding, not a reason to
/// widen it; C-12.
pub const ISOLATION_ABS: f64 = 4e-3;

/// Mirror symmetry of a centre-symmetric mask, absolute. The D4-closed source
/// makes the image symmetric in exact arithmetic; what is left is f32 rounding; C-12.
pub const SYMMETRY_ABS: f64 = 1e-6;

/// Translation invariance with a sub-pixel shift, absolute, read through the
/// band-limited interpolant. f32 rounding of the shifted spectrum; C-12.
pub const TRANSLATION_ABS: f64 = 1e-5;

/// Smallest centre-intensity change a 1 nm CD change must produce. The measured
/// change is -5.5e-3 (RESEARCH O-5), so this floor is a factor 5 below it; C-12.
pub const CD_SENSITIVITY_MIN: f64 = 1e-3;

/// Relative tolerance against OPC Studio golden aerial images (reported, not a
/// pass criterion for the Abbe path, D-15). Starting value; C-12.
pub const GOLDEN_RTOL: f64 = 1e-4;

/// Absolute floor, as a fraction of the golden image peak, that goes with
/// [`GOLDEN_RTOL`]. Starting value; C-12.
pub const GOLDEN_ATOL_REL_PEAK: f64 = 1e-6;

/// Analytic spectrum against the spectrum of an area-coverage raster (2 nm pixels,
/// box filter divided out by the sinc correction), largest coefficient difference
/// over the band relative to |a_0|. Measured (plan 01-07): isolated line CD 61
/// 1.1e-6, L shape 1.1e-6, line end 8.3e-7, dense L/S 7.4e-5, contact array 8.9e-5.
/// The residual is the aliasing of the raster, which is deterministic, not f32
/// rounding. The research plan started at 1e-3; that is 11 times the worst
/// measurement, so it is tightened to 5e-4 (5.6 times); C-12.
pub const SPECTRUM_VS_RASTER_REL: f64 = 5e-4;

/// Aerial image through the raster path against the analytic path, absolute,
/// clear field = 1, on the same grid and the same 144 source points (isolated line
/// CD 61). Measured 2.3e-5 (plan 01-07). The research plan started at 1e-3, which is
/// 44 times the measurement, so it is tightened to 2e-4 (8.7 times); C-12.
pub const RASTER_PATH_AERIAL_ABS: f64 = 2e-4;

/// Preview image against the final image of the same scenario, absolute, over the whole
/// display image. Five steps of the 256-colour scale that spans 0 to 1.2
/// (`web/src/render/lut.ts`): a limit the preview was given, not a multiple of a
/// measurement. A condition over it is met by more preview points in
/// `optics/source.rs`, not by widening it; C-12.
pub const PREVIEW_ABS: f64 = 5.0 * 1.2 / 255.0;

/// 보고한 `stats.min`/`stats.max` 대 조밀 재표본 오라클의 절대 차(clear field = 1),
/// 오라클 시나리오 15개에서 잰다. 값의 근거: 화면에 보이는 소수 넷째 자리 단위
/// 1e-4의 10분의 1이고 C-12의 f32 대 f64 상한 1e-5와 같다. 실측값은 요약의
/// `stats_extrema.oracle_error_max`와 C-12 표에 있다. 정의는 C-13; C-12.
pub const STATS_EXTREMA_ABS: f64 = 1e-5;

/// 기본 광학 조건의 밀집 L/S 120/60 영상 평균과 `RESIST_THRESHOLD`의 절대 차(clear field = 1).
/// 같은 영상의 `(최댓값 + 최솟값) / 2`와 평균의 차에도 쓴다. 상수를 소수 4자리로 적어서 생기는
/// 차이를 덮는 값이다(D-34). 넘으면 넓히지 않는다; C-12, C-14.
pub const THRESHOLD_ANCHOR_ABS: f64 = 1e-4;

/// Amplitude of a diffused two-beam image against `b·exp(−2π²σ²/Λ²)`, relative. The factor
/// is computed in f64 and rounded to f32 once per coefficient, about 6e-8; the same bound
/// holds the mean, which the diffusion must leave alone; C-12, C-16.
pub const DIFFUSION_ATTENUATION_REL: f64 = 1e-6;

/// Intensity difference between two readings of the same band-limited image that decide
/// where a contour is, absolute, clear field = 1: the folded series and the grid against
/// `BandLimited::sample` (f32 output, f64 sum), and every contour point against the level
/// through an independent f64 Fourier sum; C-12, C-16.
pub const CONTOUR_RESIDUAL_ABS: f64 = 1e-5;

/// Position of a printed contour against its closed form, in nm: the x of a straight edge,
/// or `|I - level| / |grad I|` on a curved one. The research prototype measured 2e-6 nm
/// after refining on the grid edges; linear interpolation alone misses by 0.05 to 0.45 nm;
/// C-12, C-17.
pub const CONTOUR_ANALYTIC_NM: f64 = 1e-3;

/// Width of a printed line of the anchor pattern (default optics, dense L/S 120/60, dose 1.0)
/// against its drawn 60 nm, and the distance of its middle from the drawn middle, in nm
/// (D-34). `RESIST_THRESHOLD` is written with four decimals and the image mean is 4.4e-5 above
/// it; at a diffusion of 20 nm, where the amplitude is smallest, that moves the width by about
/// 0.012 nm. Over it, do not widen: the anchor of the threshold does not hold; C-12, C-16.
pub const ANCHOR_WIDTH_NM: f64 = 0.05;

/// Area inside the target outline of the L shape against the chrome of its mask raster
/// (`SimOutput.mask`, the display grid), relative. The pixel is 128/15 nm, so a CD in whole or
/// tenth nanometres gives coverages that f32 holds exactly (measured up to 3.6e-15, at CD 10);
/// a CD in hundredths does not, and the largest measured difference is 3.5e-9 (CD 61.37). The
/// value is the smallest power of ten that is at least 10 times that; C-12.
pub const TARGET_VS_RASTER_REL: f64 = 1e-7;

/// Position of a printed edge of dense lines through the whole chain (mask, imaging,
/// diffusion, contour) against the two-beam closed form, in nm. The margin is the relative
/// image tolerance of 1e-4 over an edge slope of about 5e-3 per nm, rounded up; C-12, C-17.
pub const CONTOUR_END_TO_END_NM: f64 = 0.05;
