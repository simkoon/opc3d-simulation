//! Preset scenarios: validated inputs in, aerial image and metadata out.
//! see docs/CONVENTIONS.md C-07, C-10, C-11, C-13
//!
//! `simulate` is the single entry point the WASM boundary and the native tests
//! share. It validates first, so nothing is computed for an input the engine
//! rejects. Five presets exist: dense lines/spaces and the contact array are
//! periodic and have a pitch and a CD; the isolated line, the line end and the
//! L shape sit alone and have no pitch (D-20). What is reported of those is a 4096 nm
//! tile; they are solved on the tile of [`solve_of`] (C-10). The tone of a preset is
//! fixed (D-08); the scenario has no tone field.
//!
//! The optical settings the user may change belong to the scenario ([`OpticsInput`]).
//! Everything else stays at the ICCAD-13 reference (C-08).

use crate::error::{Axis, LithoError, ParamField, Violation};
use crate::grid::{DISPLAY_UPSAMPLE, GridSpec, IsolatedSolve};
use crate::imaging::{BandLimited, Extrema, abbe_aerial, abbe_isolated, abbe_unit_cell};
use crate::mask::{Mask, Rect, mask_spectrum, rasterize};
use crate::optics::{
    CONTACT_FINE_PITCH_MAX_NM, OpticalConditions, PupilData, SOURCES_2D, SOURCES_2D_PREVIEW,
    SOURCES_CONTACT_COARSE, SOURCES_CONTACT_FINE, SOURCES_CONTACT_PREVIEW, SOURCES_LINE,
    SourcePoint, SourceShape, pupil_data, source_points,
};
use rustfft::num_complex::Complex64;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;

/// Default pitch of the periodic presets in nm.
pub const PITCH_DEFAULT_NM: f64 = 120.0;
/// Default CD of every preset in nm.
pub const CD_DEFAULT_NM: f64 = 60.0;
/// Default tip-to-tip gap of the line end in nm.
pub const GAP_DEFAULT_NM: f64 = 100.0;
/// Allowed pitch interval in nm (periodic presets).
pub const PITCH_RANGE_NM: (f64, f64) = (60.0, 1000.0);
/// Allowed CD interval in nm (dense L/S, isolated line, contact array).
pub const CD_RANGE_NM: (f64, f64) = (10.0, 800.0);
/// Allowed CD interval of the line end in nm.
pub const LINE_END_CD_RANGE_NM: (f64, f64) = (10.0, 400.0);
/// Allowed tip-to-tip gap interval of the line end in nm.
pub const GAP_RANGE_NM: (f64, f64) = (40.0, 400.0);
/// Allowed CD interval of the L shape in nm.
pub const L_SHAPE_CD_RANGE_NM: (f64, f64) = (10.0, 200.0);
/// Length of each line of the line end, measured from its tip, in nm.
pub const LINE_END_LENGTH_NM: f64 = 1500.0;
/// Length of the vertical arm of the L shape in nm.
pub const L_ARM_VERTICAL_NM: f64 = 500.0;
/// Length of the horizontal arm of the L shape, measured from the inner corner, in nm.
pub const L_ARM_HORIZONTAL_NM: f64 = 250.0;
/// Default numerical aperture, the one of the ICCAD-13 reference.
pub const NA_DEFAULT: f64 = OpticalConditions::ICCAD13.na;
/// Allowed numerical aperture interval. The upper bound also fixes the grid (C-10).
pub const NA_RANGE: (f64, f64) = (0.60, 1.35);
/// Default outer sigma, the one of the ICCAD-13 reference.
pub const SIGMA_OUT_DEFAULT: f64 = OpticalConditions::ICCAD13.sigma_out;
/// Allowed outer sigma interval.
///
/// Below 0.30 the source is so coherent that bright features overshoot the clear field by
/// far (a coarse scan of the research reached 3.45 at sigma 0.1 and 1.92 at 0.3, against
/// the colour scale's 1.2). Above 0.95 the quadrature error has not been measured.
pub const SIGMA_OUT_RANGE: (f64, f64) = (0.30, 0.95);
/// Default inner sigma, the one of the ICCAD-13 reference.
pub const SIGMA_IN_DEFAULT: f64 = OpticalConditions::ICCAD13.sigma_in;
/// Allowed inner sigma interval. It must also stay below the outer sigma.
pub const SIGMA_IN_RANGE: (f64, f64) = (0.00, 0.90);
/// Smallest accepted `sigma_out - sigma_in`, one step of the sliders (C-08).
///
/// The thinner the ring, the further away chrome still interferes. The isolated line is
/// solved on a tile of 32768 nm ([`solve_of`]), which is long enough for rings of this
/// width but not for thinner ones: the error was 1.7e-3 at most with 0.01 and up to 7.7e-3
/// with rings of any width.
pub const SIGMA_DIFFERENCE_MIN: f64 = 0.01;
/// Default opening angle of one pole in degrees. 35 is an assumption of the research (A1)
/// that was not confirmed against a source.
pub const POLE_ANGLE_DEFAULT_DEG: f64 = OpticalConditions::ICCAD13.pole_angle_deg;
/// Allowed opening angle of one pole in degrees. Above 90 the poles of a quadrupole overlap.
pub const POLE_ANGLE_RANGE: (f64, f64) = (15.0, 90.0);
/// Default defocus in nm, the one of the ICCAD-13 reference (in focus).
pub const DEFOCUS_DEFAULT_NM: f64 = OpticalConditions::ICCAD13.defocus_nm;
/// Allowed defocus interval in nm.
///
/// The quadrature error was measured at 0 and at 200 nm; further out it has not been.
/// The interval is also well inside the sampling limit of the 4096 nm tile, about
/// 760 nm (C-05).
pub const DEFOCUS_RANGE: (f64, f64) = (-200.0, 200.0);
/// Default relative dose, the one of the ICCAD-13 reference.
pub const DOSE_DEFAULT: f64 = OpticalConditions::ICCAD13.dose;
/// Allowed relative dose. It moves the threshold line from 0.626 down to 0.209.
pub const DOSE_RANGE: (f64, f64) = (0.50, 1.50);
/// 레지스트 임계값. clear field = 1.0인 강도의 단위다(C-14).
///
/// 기본 광학 조건에서 밀집 L/S 120/60의 영상 평균과 같게 정한 값이다(D-34). 그 영상은 0차와
/// ±1차만 지나는 2광속 `a + b·cos(2πx/120)`이라, 평균 `a`에서 자르면 남는 선이 주기의
/// 절반(60 nm)이다. 그래서 도즈 1.0은 그 패턴이 설계 치수로 찍히는 도즈다.
///
/// 실제 레지스트를 재서 맞춘 값은 아니다. 광학 조건을 바꾸면 이 기준은 성립하지 않는다.
pub const RESIST_THRESHOLD: f64 = 0.3131;
/// 그림에만 쓰는 예시 값. 계산에 들어가지 않는다(D-36). 단위 nm.
pub const RESIST_THICKNESS_NM: f64 = 90.0;
/// 컷라인 한 줄의 표본 수. 양 끝을 포함한다.
///
/// 가장 넓은 구간인 4096 nm에서 간격 8 nm다. 세기의 가장 짧은 주기 `lambda / (2 NA)`(71 nm)
/// 보다 충분히 촘촘하다. 밖에서 점 수를 정하지 못한다.
pub const CUT_POINTS: usize = 513;

/// 컷라인의 방향. 아무 각도는 없다(D-23).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CutOrientation {
    /// y가 고정이고 x를 따라 읽는다.
    Horizontal,
    /// x가 고정이고 y를 따라 읽는다.
    Vertical,
}

/// 컷라인의 자리.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct CutPosition {
    /// 방향.
    pub orientation: CutOrientation,
    /// 고정된 좌표(타일 중심 기준 웨이퍼 nm). 가로선이면 y, 세로선이면 x다.
    pub position_nm: f64,
}

/// Which preset to simulate.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum PresetId {
    /// Dense lines and spaces (periodic, bright field).
    DenseLs,
    /// One isolated line (bright field).
    IsoLine,
    /// Two collinear lines with a tip-to-tip gap (bright field).
    LineEnd,
    /// Square holes on a grid (periodic, dark field).
    ContactArray,
    /// An L made of two non-overlapping arms (bright field).
    LShape,
}

/// A preset plus optional dimensions; `None` means the preset default.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Scenario {
    /// The preset.
    pub preset: PresetId,
    /// Pitch in nm.
    #[serde(default)]
    pub pitch_nm: Option<f64>,
    /// Critical dimension in nm.
    #[serde(default)]
    pub cd_nm: Option<f64>,
    /// Tip-to-tip gap in nm.
    #[serde(default)]
    pub gap_nm: Option<f64>,
    /// Optical settings. Every value left out is the engine default.
    #[serde(default, deserialize_with = "null_as_default")]
    pub optics: OpticsInput,
    /// Diffusion length of the resist in nm ([`DIFFUSION_CONTROL`]). It does not enter the
    /// image (C-16).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diffusion_nm: Option<f64>,
}

/// `"optics": null`, and a JavaScript property that holds `undefined`, read like a missing
/// one, as the optional dimensions already do.
fn null_as_default<'de, D: Deserializer<'de>>(d: D) -> Result<OpticsInput, D::Error> {
    Option::<OpticsInput>::deserialize(d).map(Option::unwrap_or_default)
}

impl Scenario {
    /// A preset with every dimension and every optical setting at its default.
    pub fn of(preset: PresetId) -> Self {
        Self {
            preset,
            pitch_nm: None,
            cd_nm: None,
            gap_nm: None,
            optics: OpticsInput::default(),
            diffusion_nm: None,
        }
    }
}

/// 사용자가 바꾸는 광학 값. `None`은 코어의 기본값이다.
///
/// 시나리오에 없는 광학 조건은 ICCAD-13 기준(C-08)을 그대로 쓴다.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct OpticsInput {
    /// Illumination shape.
    pub shape: Option<SourceShape>,
    /// Outer radius of the source in units of NA/lambda.
    pub sigma_out: Option<f64>,
    /// Inner radius of the source; a conventional source does not read it.
    pub sigma_in: Option<f64>,
    /// Full opening angle of one pole in degrees; only pole shapes read it.
    pub pole_angle: Option<f64>,
    /// Image-side numerical aperture.
    pub na: Option<f64>,
    /// Defocus in nm, positive with the wafer beyond focus along the light (C-05).
    pub defocus: Option<f64>,
    /// Relative dose. It does not enter the image, only the threshold line (C-14).
    pub dose: Option<f64>,
}

/// 계산의 등급(P-02). 물리 입력이 아니라 요청의 성질이라 [`Scenario`]에 넣지 않는다.
/// 링크로 나누는 것은 시나리오다.
///
/// 결과의 [`Meta::quality`]는 요청이 아니라 영상이 어떻게 계산됐는지를 말한다. 미리보기를
/// 요청해도 줄일 광원점이 없으면 [`Quality::Final`]이다.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Quality {
    /// 끄는 동안 따라오는 영상. 광원점이 적다.
    Preview,
    /// 화면에 남는 영상.
    #[default]
    Final,
}

/// 화면의 요약 수치 세 개. 정의는 docs/CONVENTIONS.md C-13에 있다.
///
/// 셋 다 같은 대역 제한 영상의 값이고 `min <= center <= max`다. 표시 격자의 모든
/// 표본은 `min`과 `max` 사이에 있다. `min`, `max`의 정확도와 그것을 잰 범위는
/// C-13을 가리킨다.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[non_exhaustive]
pub struct Stats {
    /// 대역 제한 영상의 계산 타일 전체 최솟값을 구한 값.
    pub min: f32,
    /// 대역 제한 영상의 계산 타일 전체 최댓값을 구한 값.
    pub max: f32,
    /// 같은 영상의 기준점 (타일 중심 (0, 0)) 값.
    pub center: f32,
}

/// Tile boundary treatment.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum Boundary {
    /// The tile repeats.
    Periodic,
    /// A finite window around an isolated feature.
    Window,
}

/// Mask polarity.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum Tone {
    /// Clear background with chrome features.
    BrightField,
    /// Dark background with clear holes.
    DarkField,
}

/// Dimensions the result was computed for.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Dims {
    /// Pitch in nm, if the preset has one.
    pub pitch_nm: Option<f64>,
    /// CD in nm, if the preset has one.
    pub cd_nm: Option<f64>,
    /// Gap in nm, if the preset has one.
    pub gap_nm: Option<f64>,
}

/// Optical conditions echoed in the result.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct MetaOptics {
    /// Wavelength in nm.
    pub lambda_nm: f64,
    /// Numerical aperture.
    pub na: f64,
    /// Illumination shape.
    pub shape: SourceShape,
    /// Outer sigma.
    pub sigma_out: f64,
    /// Inner sigma; `None` for a conventional source.
    pub sigma_in: Option<f64>,
    /// Opening angle of one pole in degrees; `None` for a shape without poles.
    pub pole_angle_deg: Option<f64>,
    /// Defocus in nm.
    pub defocus_nm: f64,
    /// Refractive index of the immersion liquid, a fixed constant.
    pub immersion_n: f64,
    /// Relative dose.
    pub dose: f64,
    /// Mask reduction factor.
    pub magnification: f64,
}

/// Smallest printable pitch of a periodic preset, in nm, per direction (C-05).
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct CutoffPitch {
    /// Pitch along x.
    pub x: f64,
    /// Pitch along y; `None` if the pattern does not repeat along y.
    pub y: Option<f64>,
}

/// Everything the UI needs to label and place a result.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[non_exhaustive]
pub struct Meta {
    /// The preset.
    pub preset: PresetId,
    /// Dimensions used.
    pub dims: Dims,
    /// Tile size in nm.
    pub tile_nm: [f64; 2],
    /// Compute grid size.
    pub grid: [usize; 2],
    /// Display grid size.
    pub display_grid: [usize; 2],
    /// Compute pixel in nm.
    pub pixel_nm: f64,
    /// Display pixel in nm.
    pub display_pixel_nm: f64,
    /// Number of source points.
    pub source_points: usize,
    /// How the image was computed: [`Quality::Preview`] only if it took fewer source points
    /// than the final image of the same scenario does.
    pub quality: Quality,
    /// Boundary treatment.
    pub boundary: Boundary,
    /// Mask polarity.
    pub tone: Tone,
    /// Anchor point relative to the tile centre, nm.
    pub anchor_nm: [f64; 2],
    /// Smallest printable pitch, if meaningful for the preset.
    pub cutoff_pitch_nm: Option<CutoffPitch>,
    /// Optical conditions.
    pub optics: MetaOptics,
    /// 레지스트 임계값(C-14).
    pub threshold: f64,
    /// 강도에 긋는 임계선 `임계값 ÷ 도즈`. 화면이 나누지 않는다.
    pub threshold_over_dose: f64,
    /// 레지스트의 확산 길이(가우시안 표준편차, nm, C-16).
    pub diffusion_nm: f64,
    /// 레지스트 두께(nm). 그림의 예시 값이다(D-36).
    pub resist_thickness_nm: f64,
}

impl Meta {
    /// 영상을 둔 채 도즈만 바꾼다(C-14).
    pub(crate) fn set_dose(&mut self, dose: f64) {
        self.optics.dose = dose;
        self.threshold_over_dose = self.threshold / dose;
    }

    /// 영상을 둔 채 확산 길이만 바꾼다(C-16).
    pub(crate) fn set_diffusion(&mut self, diffusion_nm: f64) {
        self.diffusion_nm = diffusion_nm;
    }
}

/// A computed aerial image on the display grid.
#[derive(Clone, Debug, PartialEq)]
#[non_exhaustive]
pub struct SimOutput {
    /// Row-major `[iy][ix]` intensity on the display grid, row 0 at -y (C-03).
    pub aerial: Vec<f32>,
    /// Mask transmission (0 to 1) on the same display grid, drawn by the area-coverage
    /// rasterizer (C-11). Same layout and tile as `aerial`.
    pub mask: Vec<f32>,
    /// Summary numbers.
    pub stats: Stats,
    /// Labelling and placement data.
    pub meta: Meta,
    /// Source outline and diffraction orders (or spectrum) of this image (C-15).
    pub pupil: PupilData,
}

/// Physical unit of a control's value.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum Unit {
    /// Wafer nanometres.
    Nm,
    /// A pure number.
    None,
    /// Degrees of arc.
    Degree,
}

/// One control, a pattern dimension or an optical setting: the field, its default, its
/// allowed interval and how it is stepped and written.
///
/// The UI draws its sliders from this list and shows the interval from these numbers;
/// `validate` reads the same constants, so the range exists in exactly one place (D-07).
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct ControlSpec {
    /// Which control this is.
    pub field: ParamField,
    /// Default value in `unit`.
    pub default: f64,
    /// Lower bound in `unit`.
    pub min: f64,
    /// Upper bound in `unit`.
    pub max: f64,
    /// One step of the slider and of an arrow key, in `unit`.
    pub step: f64,
    /// Unit of the value.
    pub unit: Unit,
    /// Decimal places the value is written with; `None` shows it as entered.
    pub digits: Option<u8>,
}

/// The family of an illumination shape; the shapes of one family differ in direction only.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum ShapeGroup {
    /// The disc.
    Conventional,
    /// The ring.
    Annular,
    /// Two poles.
    Dipole,
    /// Four poles.
    Quadrupole,
}

/// One illumination shape and the optical controls it has.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[non_exhaustive]
pub struct ShapeInfo {
    /// The shape.
    pub id: SourceShape,
    /// Its family.
    pub group: ShapeGroup,
    /// Adjustable optical settings, in display order.
    pub controls: Vec<ControlSpec>,
}

/// Static description of the optical controls for the UI.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[non_exhaustive]
pub struct OpticsInfo {
    /// Every illumination shape, in display order.
    pub shapes: Vec<ShapeInfo>,
    /// The shape of a scenario that names none.
    pub default_shape: SourceShape,
}

/// Static description of a preset for the UI: controls, tone, boundary and anchor.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[non_exhaustive]
pub struct PresetInfo {
    /// The preset.
    pub id: PresetId,
    /// Mask polarity.
    pub tone: Tone,
    /// Tile boundary treatment.
    pub boundary: Boundary,
    /// Anchor point relative to the tile centre, nm.
    pub anchor_nm: [f64; 2],
    /// Adjustable dimensions, in display order.
    pub controls: Vec<ControlSpec>,
    /// Read-only dimensions of the pattern, by name.
    pub fixed: BTreeMap<&'static str, f64>,
    /// 이 패턴을 고르면 컷라인이 처음 놓이는 자리.
    pub cut: CutPosition,
}

/// Every preset in display order.
const PRESET_ORDER: [PresetId; 5] = [
    PresetId::DenseLs,
    PresetId::IsoLine,
    PresetId::LineEnd,
    PresetId::ContactArray,
    PresetId::LShape,
];

/// A pattern dimension: nanometres, stepped by 1 nm and shown as entered.
const fn dim_control(field: ParamField, default: f64, range: (f64, f64)) -> ControlSpec {
    ControlSpec {
        field,
        default,
        min: range.0,
        max: range.1,
        step: 1.0,
        unit: Unit::Nm,
        digits: None,
    }
}

const PITCH_CONTROL: ControlSpec = dim_control(ParamField::Pitch, PITCH_DEFAULT_NM, PITCH_RANGE_NM);

const fn cd_control(range: (f64, f64)) -> ControlSpec {
    dim_control(ParamField::Cd, CD_DEFAULT_NM, range)
}

const GAP_CONTROL: ControlSpec = dim_control(ParamField::Gap, GAP_DEFAULT_NM, GAP_RANGE_NM);

const NA_CONTROL: ControlSpec = ControlSpec {
    field: ParamField::Na,
    default: NA_DEFAULT,
    min: NA_RANGE.0,
    max: NA_RANGE.1,
    step: 0.01,
    unit: Unit::None,
    digits: Some(2),
};

/// A sigma: a pure number, stepped by 0.01 and written with two decimals.
const fn sigma_control(field: ParamField, default: f64, range: (f64, f64)) -> ControlSpec {
    ControlSpec {
        field,
        default,
        min: range.0,
        max: range.1,
        step: 0.01,
        unit: Unit::None,
        digits: Some(2),
    }
}

const SIGMA_OUT_CONTROL: ControlSpec =
    sigma_control(ParamField::SigmaOut, SIGMA_OUT_DEFAULT, SIGMA_OUT_RANGE);

const SIGMA_IN_CONTROL: ControlSpec =
    sigma_control(ParamField::SigmaIn, SIGMA_IN_DEFAULT, SIGMA_IN_RANGE);

const POLE_ANGLE_CONTROL: ControlSpec = ControlSpec {
    field: ParamField::PoleAngle,
    default: POLE_ANGLE_DEFAULT_DEG,
    min: POLE_ANGLE_RANGE.0,
    max: POLE_ANGLE_RANGE.1,
    step: 1.0,
    unit: Unit::Degree,
    digits: Some(0),
};

const DEFOCUS_CONTROL: ControlSpec = ControlSpec {
    field: ParamField::Defocus,
    default: DEFOCUS_DEFAULT_NM,
    min: DEFOCUS_RANGE.0,
    max: DEFOCUS_RANGE.1,
    step: 1.0,
    unit: Unit::Nm,
    digits: None,
};

const DOSE_CONTROL: ControlSpec = ControlSpec {
    field: ParamField::Dose,
    default: DOSE_DEFAULT,
    min: DOSE_RANGE.0,
    max: DOSE_RANGE.1,
    step: 0.01,
    unit: Unit::None,
    digits: Some(2),
};

/// 확산 길이, 곧 가우시안 표준편차. 공개 근거가 약해 화면에는 예시 값이라고 적는다(D-35). C-16
///
/// 광학 값이 아니라 레지스트의 값이라 [`optics_catalog`]가 아니라 [`resist_catalog`]에 있다.
pub const DIFFUSION_CONTROL: ControlSpec = dim_control(ParamField::Diffusion, 5.0, (0.0, 50.0));

/// Static description of the resist for the UI.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[non_exhaustive]
pub struct ResistInfo {
    /// Adjustable resist settings, in display order.
    pub controls: Vec<ControlSpec>,
    /// Thickness of the drawn resist in nm, an example value ([`RESIST_THICKNESS_NM`]).
    pub thickness_nm: f64,
}

/// The resist controls and the example thickness, the same for every preset.
///
/// Like the other catalogs, this is the single source of the ranges: the UI reads it and
/// `validate` reads it.
pub fn resist_catalog() -> ResistInfo {
    ResistInfo {
        controls: vec![DIFFUSION_CONTROL],
        thickness_nm: RESIST_THICKNESS_NM,
    }
}

/// Every illumination shape in display order.
const SHAPE_ORDER: [SourceShape; 6] = [
    SourceShape::Conventional,
    SourceShape::Annular,
    SourceShape::DipoleX,
    SourceShape::DipoleY,
    SourceShape::Cquad,
    SourceShape::Quasar,
];

fn group_of(shape: SourceShape) -> ShapeGroup {
    match shape {
        SourceShape::Conventional => ShapeGroup::Conventional,
        SourceShape::Annular => ShapeGroup::Annular,
        SourceShape::DipoleX | SourceShape::DipoleY => ShapeGroup::Dipole,
        SourceShape::Cquad | SourceShape::Quasar => ShapeGroup::Quadrupole,
    }
}

/// The optical controls of a shape, in display order.
///
/// This list is the one place that says which settings a shape has: the catalog hands it
/// to the UI, `validate` walks it and the optics are read through it. A setting that is not
/// on the list is never read.
fn optics_controls_of(shape: SourceShape) -> Vec<ControlSpec> {
    let mut controls = vec![SIGMA_OUT_CONTROL];
    if shape.has_sigma_in() {
        controls.push(SIGMA_IN_CONTROL);
    }
    if !shape.pole_axes_deg().is_empty() {
        controls.push(POLE_ANGLE_CONTROL);
    }
    controls.push(NA_CONTROL);
    controls.push(DEFOCUS_CONTROL);
    controls.push(DOSE_CONTROL);
    controls
}

/// The illumination shape of a scenario.
fn shape_of(s: &Scenario) -> SourceShape {
    s.optics.shape.unwrap_or(OpticalConditions::ICCAD13.shape)
}

/// The adjustable dimensions of a preset, in display order (D-20).
///
/// This list is the single source of the ranges: the catalog hands it to the UI and
/// `validate` reads it, so the two cannot disagree.
fn controls_of(id: PresetId) -> Vec<ControlSpec> {
    match id {
        PresetId::DenseLs | PresetId::ContactArray => {
            vec![PITCH_CONTROL, cd_control(CD_RANGE_NM)]
        }
        PresetId::IsoLine => vec![cd_control(CD_RANGE_NM)],
        PresetId::LineEnd => vec![cd_control(LINE_END_CD_RANGE_NM), GAP_CONTROL],
        PresetId::LShape => vec![cd_control(L_SHAPE_CD_RANGE_NM)],
    }
}

/// Whether the preset repeats a unit cell (and so has a pitch).
pub(crate) fn is_periodic(id: PresetId) -> bool {
    matches!(id, PresetId::DenseLs | PresetId::ContactArray)
}

fn tone_of(id: PresetId) -> Tone {
    match id {
        PresetId::ContactArray => Tone::DarkField,
        _ => Tone::BrightField,
    }
}

fn boundary_of(id: PresetId) -> Boundary {
    if is_periodic(id) {
        Boundary::Periodic
    } else {
        Boundary::Window
    }
}

/// Read-only dimensions of a pattern, by name.
fn fixed_of(id: PresetId) -> BTreeMap<&'static str, f64> {
    let mut fixed = BTreeMap::new();
    match id {
        PresetId::LineEnd => {
            fixed.insert("line_length_nm", LINE_END_LENGTH_NM);
        }
        PresetId::LShape => {
            fixed.insert("arm_vertical_nm", L_ARM_VERTICAL_NM);
            fixed.insert("arm_horizontal_nm", L_ARM_HORIZONTAL_NM);
        }
        _ => {}
    }
    fixed
}

/// 컷라인의 처음 자리(02-UI-SPEC "컷라인").
fn cut_of(id: PresetId) -> CutPosition {
    let (orientation, position_nm) = match id {
        // 두 선 끝을 지난다.
        PresetId::LineEnd => (CutOrientation::Vertical, 0.0),
        // 세로 팔의 가운데. y = 0은 가로 팔의 가장자리와 겹친다.
        PresetId::LShape => (CutOrientation::Horizontal, L_ARM_VERTICAL_NM / 2.0),
        _ => (CutOrientation::Horizontal, 0.0),
    };
    CutPosition {
        orientation,
        position_nm,
    }
}

/// Every preset the engine can simulate, with its controls.
pub fn preset_catalog() -> Vec<PresetInfo> {
    PRESET_ORDER
        .iter()
        .map(|&id| PresetInfo {
            id,
            tone: tone_of(id),
            boundary: boundary_of(id),
            anchor_nm: [0.0, 0.0],
            controls: controls_of(id),
            fixed: fixed_of(id),
            cut: cut_of(id),
        })
        .collect()
}

/// The illumination shapes and their optical controls, the same for every preset.
///
/// Like the preset catalog, this is the single source of the ranges: the UI reads it and
/// `validate` reads it.
pub fn optics_catalog() -> OpticsInfo {
    OpticsInfo {
        shapes: SHAPE_ORDER
            .iter()
            .map(|&id| ShapeInfo {
                id,
                group: group_of(id),
                controls: optics_controls_of(id),
            })
            .collect(),
        default_shape: OpticalConditions::ICCAD13.shape,
    }
}

/// The optical conditions of a scenario: the ICCAD-13 reference with the scenario's values.
fn optics_of(s: &Scenario) -> OpticalConditions {
    let shape = shape_of(s);
    let controls = optics_controls_of(shape);
    let read = |field: ParamField, absent: f64| {
        controls
            .iter()
            .find(|c| c.field == field)
            .map_or(absent, |c| value_of(s, c))
    };
    OpticalConditions {
        shape,
        na: read(ParamField::Na, NA_DEFAULT),
        sigma_out: read(ParamField::SigmaOut, SIGMA_OUT_DEFAULT),
        // A conventional source has no inner radius.
        sigma_in: read(ParamField::SigmaIn, 0.0),
        pole_angle_deg: read(ParamField::PoleAngle, POLE_ANGLE_DEFAULT_DEG),
        defocus_nm: read(ParamField::Defocus, DEFOCUS_DEFAULT_NM),
        dose: read(ParamField::Dose, DOSE_DEFAULT),
        ..OpticalConditions::ICCAD13
    }
}

/// The value of one control in a scenario; the control's default if the scenario has none.
fn value_of(s: &Scenario, spec: &ControlSpec) -> f64 {
    let given = match spec.field {
        ParamField::Pitch => s.pitch_nm,
        ParamField::Cd => s.cd_nm,
        ParamField::Gap => s.gap_nm,
        ParamField::Na => s.optics.na,
        ParamField::SigmaOut => s.optics.sigma_out,
        ParamField::SigmaIn => s.optics.sigma_in,
        ParamField::PoleAngle => s.optics.pole_angle,
        ParamField::Defocus => s.optics.defocus,
        ParamField::Dose => s.optics.dose,
        ParamField::Diffusion => s.diffusion_nm,
    };
    given.unwrap_or(spec.default)
}

/// 시나리오의 도즈. 검사를 통과한 시나리오에서 쓴다.
pub(crate) fn dose_of(s: &Scenario) -> f64 {
    optics_of(s).dose
}

/// 시나리오의 확산 길이. 검사를 통과한 시나리오에서 쓴다.
pub(crate) fn diffusion_of(s: &Scenario) -> f64 {
    value_of(s, &DIFFUSION_CONTROL)
}

/// Check a scenario; every violation is returned, none are computed around.
///
/// Of the dimensions only those of the scenario's preset are read. A value for a dimension
/// the preset does not have (a pitch on an isolated line) is ignored, whatever it is.
/// The optical settings of the scenario's illumination shape are checked for every preset;
/// a setting the shape does not have is ignored the same way. The diffusion length of the
/// resist is checked for every preset.
pub fn validate(s: &Scenario) -> Vec<Violation> {
    let controls = controls_of(s.preset);
    let mut out = Vec::new();
    check_controls(s, &controls, &mut out);
    if is_periodic(s.preset) {
        let find = |f: ParamField| {
            controls
                .iter()
                .find(|c| c.field == f)
                .map(|c| value_of(s, c))
        };
        if let (Some(pitch), Some(cd)) = (find(ParamField::Pitch), find(ParamField::Cd)) {
            // The relation is checked whenever both numbers are real, even if one is out of range.
            if pitch.is_finite() && cd.is_finite() && cd >= pitch {
                out.push(Violation {
                    field: Some(ParamField::Cd),
                    error: LithoError::CdNotLessThanPitch {
                        cd_nm: cd,
                        pitch_nm: pitch,
                    },
                });
            }
        }
    }
    let optics = optics_controls_of(shape_of(s));
    check_controls(s, &optics, &mut out);
    check_sigma_order(s, &optics, &mut out);
    check_controls(s, &[DIFFUSION_CONTROL], &mut out);
    out
}

/// The outer sigma must exceed the inner one by [`SIGMA_DIFFERENCE_MIN`]. Checked only when
/// the shape has both and each is valid on its own, so one mistake is reported once.
fn check_sigma_order(s: &Scenario, controls: &[ControlSpec], out: &mut Vec<Violation>) {
    let valid = |field: ParamField| {
        let spec = controls.iter().find(|c| c.field == field)?;
        let value = value_of(s, spec);
        (value >= spec.min && value <= spec.max).then_some(value)
    };
    if let (Some(sigma_in), Some(sigma_out)) =
        (valid(ParamField::SigmaIn), valid(ParamField::SigmaOut))
    {
        // 0.90 - 0.89 is a little less than 0.01 in f64.
        const ROUNDING: f64 = 1e-9;
        if sigma_out - sigma_in < SIGMA_DIFFERENCE_MIN - ROUNDING {
            out.push(Violation {
                field: Some(ParamField::SigmaIn),
                error: LithoError::SigmaInNotLessThanSigmaOut {
                    sigma_in,
                    sigma_out,
                    min_difference: SIGMA_DIFFERENCE_MIN,
                },
            });
        }
    }
}

/// Check the scenario's value of every control in `controls`.
fn check_controls(s: &Scenario, controls: &[ControlSpec], out: &mut Vec<Violation>) {
    for spec in controls {
        check_range(spec.field, value_of(s, spec), (spec.min, spec.max), out);
    }
}

/// Push a violation for `value` unless it is finite and within `range`.
fn check_range(field: ParamField, value: f64, range: (f64, f64), out: &mut Vec<Violation>) {
    let error = if !value.is_finite() {
        LithoError::NotFinite { field }
    } else if value < range.0 || value > range.1 {
        LithoError::OutOfRange {
            field,
            value,
            min: range.0,
            max: range.1,
        }
    } else {
        return;
    };
    out.push(Violation {
        field: Some(field),
        error,
    });
}

/// Errors from the grid or the mask constructor belong to no single control.
fn unowned(error: LithoError) -> Vec<Violation> {
    vec![Violation { field: None, error }]
}

/// Transmission of the clear part of a mask.
const CLEAR: Complex64 = Complex64::new(1.0, 0.0);
/// Transmission of chrome.
const CHROME: Complex64 = Complex64::new(0.0, 0.0);

/// Everything `simulate` needs about a validated scenario.
struct Layout {
    grid: GridSpec,
    mask: Mask,
    sources: Vec<SourcePoint>,
    dims: Dims,
    cutoff_pitch_nm: Option<CutoffPitch>,
    quality: Quality,
}

/// Source points asked for the final image of a preset. `pitch_nm` is read for the contact
/// array only.
///
/// The number depends on the mask alone, not on the scenario's optics, and the largest one
/// is a constant. It was chosen at the quadrature test points of C-12: what does not vary
/// along y is cheap and takes many points; a contact array solves one cell (C-10), which
/// costs more the larger the pitch; the two-dimensional patterns solve the whole tile and
/// take the fewest.
fn final_source_count(preset: PresetId, pitch_nm: Option<f64>) -> usize {
    match preset {
        PresetId::DenseLs | PresetId::IsoLine => SOURCES_LINE,
        PresetId::ContactArray => {
            if pitch_nm.unwrap_or(PITCH_DEFAULT_NM) <= CONTACT_FINE_PITCH_MAX_NM {
                SOURCES_CONTACT_FINE
            } else {
                SOURCES_CONTACT_COARSE
            }
        }
        PresetId::LineEnd | PresetId::LShape => SOURCES_2D,
    }
}

/// Source points asked for the preview of a preset.
///
/// A preview gives up source points, not grid points: the compute grid already samples the
/// band limit `lambda / (4 NA)` of the image (C-10), so a coarser one would alias. What does
/// not vary along y is fast enough at the final count, and its preview asks for the same.
fn preview_source_count(preset: PresetId, pitch_nm: Option<f64>) -> usize {
    match preset {
        PresetId::DenseLs | PresetId::IsoLine => final_source_count(preset, pitch_nm),
        PresetId::ContactArray => SOURCES_CONTACT_PREVIEW,
        PresetId::LineEnd | PresetId::LShape => SOURCES_2D_PREVIEW,
    }
}

/// The source points to ask for, and the grade of the image they give.
///
/// The grade is decided by the counts that are asked for, not by the counts
/// [`source_points`] returns, which differ a little from shape to shape.
fn sampling(preset: PresetId, pitch_nm: Option<f64>, quality: Quality) -> (usize, Quality) {
    let full = final_source_count(preset, pitch_nm);
    match quality {
        Quality::Final => (full, Quality::Final),
        Quality::Preview => {
            let count = preview_source_count(preset, pitch_nm);
            let grade = if count == full {
                Quality::Final
            } else {
                Quality::Preview
            };
            (count, grade)
        }
    }
}

/// The tile an isolated preset is solved on, `None` for the periodic ones (C-10).
///
/// The sizes and ramps are constants, chosen by measurement for the largest dimensions
/// the presets allow, and the same for all optics: a tile that followed the optics would
/// make the image jump where it changes.
///
/// * The line is one row, so a long tile is cheap.
/// * The chrome of the L shape stays within 500 nm of the centre and fits the reported tile.
/// * The chrome of the line end reaches 1700 nm along y. A 4096 nm x 5120 nm tile is enough
///   for the guaranteed window, but the extrema (C-13) are those of the whole reported
///   tile and were off by up to 1.2e-2 on it. The larger tile and the short ramp are for them.
pub fn solve_of(preset: PresetId) -> Option<IsolatedSolve> {
    match preset {
        PresetId::DenseLs | PresetId::ContactArray => None,
        PresetId::IsoLine => Some(IsolatedSolve::Row { lx_nm: 32_768.0 }),
        PresetId::LineEnd => Some(IsolatedSolve::Plane {
            lx_nm: 5120.0,
            ly_nm: 6144.0,
            max_ramp_nm: 860.0,
        }),
        PresetId::LShape => Some(IsolatedSolve::Plane {
            lx_nm: 4096.0,
            ly_nm: 4096.0,
            max_ramp_nm: f64::INFINITY,
        }),
    }
}

/// Build the grid, mask and source of a validated scenario.
fn layout(
    s: &Scenario,
    optics: &OpticalConditions,
    quality: Quality,
) -> Result<Layout, Vec<Violation>> {
    let control = |f: ParamField| {
        controls_of(s.preset)
            .iter()
            .find(|c| c.field == f)
            .map(|c| value_of(s, c))
    };
    let cd = control(ParamField::Cd).unwrap_or(CD_DEFAULT_NM);
    // C-10: the grid follows the upper NA bound, so the compute and display grids do not
    // move with the NA. The spectrum, the source and the solver get the actual optics.
    let grid_optics = OpticalConditions {
        na: NA_RANGE.1,
        ..*optics
    };
    let (grid, mask, dims) = match s.preset {
        PresetId::DenseLs | PresetId::ContactArray => {
            let pitch = control(ParamField::Pitch).unwrap_or(PITCH_DEFAULT_NM);
            let grid = GridSpec::periodic(pitch, &grid_optics).map_err(unowned)?;
            let mask = if s.preset == PresetId::DenseLs {
                // One chrome line, full cell height, centred in a pitch x pitch cell.
                let line = Rect::new(-cd / 2.0, -pitch / 2.0, cd / 2.0, pitch / 2.0, CHROME);
                Mask::new(CLEAR, vec![line], (pitch, pitch))
            } else {
                // One square hole in a dark cell, centred.
                let hole = Rect::new(-cd / 2.0, -cd / 2.0, cd / 2.0, cd / 2.0, CLEAR);
                Mask::new(CHROME, vec![hole], (pitch, pitch))
            }
            .map_err(unowned)?;
            let dims = Dims {
                pitch_nm: Some(pitch),
                cd_nm: Some(cd),
                gap_nm: None,
            };
            (grid, mask, dims)
        }
        PresetId::IsoLine | PresetId::LineEnd | PresetId::LShape => {
            let grid = GridSpec::isolated(&grid_optics).map_err(unowned)?;
            let tile = grid.lx_nm();
            let half = tile / 2.0;
            let mut gap_dim = None;
            let rects = match s.preset {
                PresetId::IsoLine => vec![Rect::new(-cd / 2.0, -half, cd / 2.0, half, CHROME)],
                PresetId::LineEnd => {
                    let gap = control(ParamField::Gap).unwrap_or(GAP_DEFAULT_NM);
                    gap_dim = Some(gap);
                    let near = gap / 2.0;
                    let far = near + LINE_END_LENGTH_NM;
                    vec![
                        Rect::new(-cd / 2.0, near, cd / 2.0, far, CHROME),
                        Rect::new(-cd / 2.0, -far, cd / 2.0, -near, CHROME),
                    ]
                }
                // The arms must not overlap (the analytic spectrum would count the
                // overlap twice), so the horizontal arm sits below the vertical one.
                _ => vec![
                    Rect::new(-cd, 0.0, 0.0, L_ARM_VERTICAL_NM, CHROME),
                    Rect::new(-cd, -cd, L_ARM_HORIZONTAL_NM, 0.0, CHROME),
                ],
            };
            let mask = Mask::new(CLEAR, rects, (tile, tile)).map_err(unowned)?;
            let dims = Dims {
                pitch_nm: None,
                cd_nm: Some(cd),
                gap_nm: gap_dim,
            };
            (grid, mask, dims)
        }
    };
    let (count, quality) = sampling(s.preset, dims.pitch_nm, quality);
    let cutoff_pitch_nm = is_periodic(s.preset).then(|| {
        let [x, y] = optics.cutoff_pitches_nm();
        // Dense lines repeat along x only.
        CutoffPitch {
            x,
            y: (s.preset == PresetId::ContactArray).then_some(y),
        }
    });
    Ok(Layout {
        grid,
        mask,
        sources: source_points(optics, count),
        dims,
        cutoff_pitch_nm,
        quality,
    })
}

/// The mask of a scenario (cell size, background and rectangles), or its violations.
///
/// This is the mask `simulate` images; tests use it to check the drawn geometry.
pub fn mask_of(s: &Scenario) -> Result<Mask, Vec<Violation>> {
    let violations = validate(s);
    if !violations.is_empty() {
        return Err(violations);
    }
    layout(s, &optics_of(s), Quality::Final).map(|l| l.mask)
}

/// Compute the aerial image of a scenario, or return its violations.
pub fn simulate(s: &Scenario) -> Result<SimOutput, Vec<Violation>> {
    simulate_with_extrema(s).map(|(out, _)| out)
}

/// 계산한 영상의 임의의 점을 읽는다. `stats.center`와 같은 대역 제한 보간이다(C-13).
pub struct ImageSampler {
    band: BandLimited,
    tile_nm: [f64; 2],
}

impl ImageSampler {
    /// 읽는 영상의 계수.
    pub(crate) fn band(&self) -> &BandLimited {
        &self.band
    }

    /// 타일의 두 변(nm). 타일의 중심이 원점이다.
    pub(crate) fn tile_nm(&self) -> [f64; 2] {
        self.tile_nm
    }

    /// 타일 중심에서 잰 `(x_nm, y_nm)`의 강도. 타일 밖이거나 유한하지 않으면 `None`이다.
    pub fn sample(&self, x_nm: f64, y_nm: f64) -> Option<f32> {
        let [lx, ly] = self.tile_nm;
        // NaN은 비교가 거짓이라 여기서 걸러진다.
        (x_nm.abs() <= lx / 2.0 && y_nm.abs() <= ly / 2.0)
            .then(|| self.band.sample(lx, ly, x_nm, y_nm))
    }

    /// 컷라인 한 줄의 [`CUT_POINTS`]개 강도. `from_nm`부터 `to_nm`까지 양 끝을 포함한
    /// 등간격이고 [`sample`](Self::sample)과 같은 영상이다(C-13).
    ///
    /// 자리나 구간이 타일 밖이거나 유한하지 않거나, 끝이 시작보다 크지 않으면 `None`이다.
    pub fn line(
        &self,
        orientation: CutOrientation,
        position_nm: f64,
        from_nm: f64,
        to_nm: f64,
    ) -> Option<Vec<f32>> {
        let [lx, ly] = self.tile_nm;
        let (along, across, axis) = match orientation {
            CutOrientation::Horizontal => (lx, ly, Axis::X),
            CutOrientation::Vertical => (ly, lx, Axis::Y),
        };
        // NaN은 비교가 거짓이라 여기서 걸러진다.
        let inside = position_nm.abs() <= across / 2.0
            && from_nm.abs() <= along / 2.0
            && to_nm.abs() <= along / 2.0
            && from_nm < to_nm;
        inside.then(|| {
            self.band
                .line(lx, ly, axis, position_nm, (from_nm, to_nm), CUT_POINTS)
        })
    }
}

/// 등급을 받는 [`simulate`]. 결과의 영상을 읽는 [`ImageSampler`]를 함께 돌려준다.
/// [`Quality::Final`]이면 결과는 [`simulate`]의 것과 같다.
///
/// 등급은 광원점 수만 바꾼다. 격자, 업샘플, 극값 다듬기(C-13), 마스크 래스터는 같다.
pub fn simulate_with_sampler(
    s: &Scenario,
    quality: Quality,
) -> Result<(SimOutput, ImageSampler), Vec<Violation>> {
    let Computed { out, band, .. } = compute(s, quality)?;
    let tile_nm = out.meta.tile_nm;
    Ok((out, ImageSampler { band, tile_nm }))
}

/// [`simulate`]의 결과와 극값을 구한 과정의 진단(C-13). 테스트가 진단을 읽는다.
pub fn simulate_with_extrema(s: &Scenario) -> Result<(SimOutput, Extrema), Vec<Violation>> {
    compute(s, Quality::Final).map(|c| (c.out, c.extrema))
}

/// 검사용이다. 운영 경로와 전수 다듬기를 같은 영상에서 비교한다.
///
/// 앞의 둘은 [`simulate_with_extrema`]의 결과와 비트까지 같고, 셋째는 같은
/// [`BandLimited`]와 같은 표시 격자에서 `extrema_exhaustive`가 낸 값이다.
/// [`simulate`]와 WASM 경계는 이 함수를 부르지 않는다. 전수 다듬기는 후보 수에
/// 상한이 없어 계산이 느리다.
pub fn simulate_with_extrema_audit(
    s: &Scenario,
) -> Result<(SimOutput, Extrema, Extrema), Vec<Violation>> {
    let c = compute(s, Quality::Final)?;
    let exhaustive = c.band.extrema_exhaustive(&c.out.aerial, DISPLAY_UPSAMPLE);
    Ok((c.out, c.extrema, exhaustive))
}

/// 한 시나리오의 계산 결과와, 그 영상을 다시 읽는 데 필요한 것.
struct Computed {
    out: SimOutput,
    extrema: Extrema,
    band: BandLimited,
}

/// 세 `simulate` 함수가 함께 쓰는 계산.
fn compute(s: &Scenario, quality: Quality) -> Result<Computed, Vec<Violation>> {
    let violations = validate(s);
    if !violations.is_empty() {
        return Err(violations);
    }
    let optics = optics_of(s);
    let Layout {
        grid,
        mask,
        sources,
        dims,
        cutoff_pitch_nm,
        quality,
    } = layout(s, &optics, quality)?;
    let (nx, ny) = (grid.nx(), grid.ny());
    // 표시 격자, 기준점 값, 극값은 모두 이 객체 하나에서 나온다(C-13).
    let band = if s.preset == PresetId::ContactArray {
        // 접점 배열은 두 축으로 반복되므로 한 주기만 풀고 계수를 타일로 옮긴다(C-10).
        let cell = abbe_unit_cell(&mask, &sources, &optics, NA_RANGE.1).map_err(unowned)?;
        BandLimited::from_unit_cell(&cell.intensity, cell.samples, grid.repeats(), nx, ny)
    } else if let Some(solve) = solve_of(s.preset) {
        // 고립 패턴은 더 큰 타일에서 풀고 알리는 타일의 표본만 받는다(C-10).
        let aerial = abbe_isolated(&mask, &grid, solve, &sources, &optics).map_err(unowned)?;
        BandLimited::new(&aerial, nx, ny)
    } else {
        let spectrum = mask_spectrum(&mask, &grid, &optics);
        BandLimited::new(&abbe_aerial(&spectrum, &grid, &sources, &optics), nx, ny)
    };
    let display = band.upsample(DISPLAY_UPSAMPLE);
    // The anchor is evaluated on the band-limited interpolant, not on the display grid:
    // bilinear lookup on a 8.9 nm grid would lose about 3% of the modulation.
    let center = band.sample(grid.lx_nm(), grid.ly_nm(), 0.0, 0.0);
    let extrema = band.extrema(&display, DISPLAY_UPSAMPLE, grid.repeats());
    // 기준점 값을 끼워 `min <= center <= max`를 지킨다. 표시 표본 극값은 `extrema`가
    // 이미 끼웠다. 끼움은 다듬기를 대신하지 않는다(C-13).
    let (min, max) = (extrema.min.min(center), extrema.max.max(center));
    let (px, _) = grid.pixel_nm();
    let (dnx, dny) = (nx * DISPLAY_UPSAMPLE, ny * DISPLAY_UPSAMPLE);
    let mask_raster = rasterize(&mask, grid.lx_nm(), grid.ly_nm(), dnx, dny);
    // 영상을 푼 바로 그 광원점으로 차수의 통과 비율을 센다(C-15).
    let pupil = pupil_data(&mask, &sources, &optics, is_periodic(s.preset));
    let out = SimOutput {
        pupil,
        aerial: display,
        mask: mask_raster,
        stats: Stats { min, max, center },
        meta: Meta {
            preset: s.preset,
            dims,
            tile_nm: [grid.lx_nm(), grid.ly_nm()],
            grid: [nx, ny],
            display_grid: [dnx, dny],
            pixel_nm: px,
            display_pixel_nm: px / DISPLAY_UPSAMPLE as f64,
            source_points: sources.len(),
            quality,
            boundary: boundary_of(s.preset),
            tone: tone_of(s.preset),
            anchor_nm: [0.0, 0.0],
            cutoff_pitch_nm,
            optics: MetaOptics {
                lambda_nm: optics.lambda_nm,
                na: optics.na,
                shape: optics.shape,
                sigma_out: optics.sigma_out,
                sigma_in: optics.shape.has_sigma_in().then_some(optics.sigma_in),
                pole_angle_deg: (!optics.shape.pole_axes_deg().is_empty())
                    .then_some(optics.pole_angle_deg),
                defocus_nm: optics.defocus_nm,
                immersion_n: optics.immersion_n,
                dose: optics.dose,
                magnification: optics.magnification,
            },
            threshold: RESIST_THRESHOLD,
            threshold_over_dose: RESIST_THRESHOLD / optics.dose,
            diffusion_nm: diffusion_of(s),
            resist_thickness_nm: RESIST_THICKNESS_NM,
        },
    };
    Ok(Computed { out, extrema, band })
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn dense(pitch: Option<f64>, cd: Option<f64>) -> Scenario {
        Scenario {
            pitch_nm: pitch,
            cd_nm: cd,
            ..Scenario::of(PresetId::DenseLs)
        }
    }

    #[test]
    fn the_sampler_reads_the_same_image_as_the_stats_and_the_display_grid_c13() {
        for info in preset_catalog() {
            let s = Scenario::of(info.id);
            let (out, sampler) = simulate_with_sampler(&s, Quality::Final).unwrap();
            assert_eq!(sampler.sample(0.0, 0.0), Some(out.stats.center));

            // 비대칭인 점들: 행과 열, 부호가 뒤바뀌면 L 형상에서 값이 다르다.
            let [lx, ly] = out.meta.tile_nm;
            let [nx, ny] = out.meta.display_grid;
            for (ix, iy) in [
                (nx / 2 + 3, ny / 2 + 7),
                (nx / 2 - 9, ny / 2 + 2),
                (0, ny - 1),
            ] {
                let x = -lx / 2.0 + (ix as f64 + 0.5) * lx / nx as f64;
                let y = -ly / 2.0 + (iy as f64 + 0.5) * ly / ny as f64;
                let got = sampler.sample(x, y).unwrap();
                let want = out.aerial[iy * nx + ix];
                assert!((got - want).abs() <= 1e-5, "{:?}: {got} {want}", info.id);
            }

            assert!(sampler.sample(lx / 2.0, -ly / 2.0).is_some());
            assert_eq!(sampler.sample(lx / 2.0 + 0.001, 0.0), None);
            assert_eq!(sampler.sample(0.0, f64::NAN), None);
        }
    }

    #[test]
    fn catalog_dense_ls_matches_the_validated_ranges() {
        let c = preset_catalog();
        assert_eq!(c.len(), 5);
        let d = &c[0];
        assert_eq!(d.id, PresetId::DenseLs);
        assert_eq!(d.tone, Tone::BrightField);
        assert_eq!(d.boundary, Boundary::Periodic);
        assert_eq!(d.anchor_nm, [0.0, 0.0]);
        let fields: Vec<_> = d.controls.iter().map(|c| c.field).collect();
        assert_eq!(fields, [ParamField::Pitch, ParamField::Cd]);
        // The catalog default is a valid scenario, and the catalog bounds are the validated ones.
        let pitch = d.controls[0];
        let cd = d.controls[1];
        assert!(validate(&dense(Some(pitch.default), Some(cd.default))).is_empty());
        assert!(validate(&dense(Some(pitch.min), Some(cd.min))).is_empty());
        assert!(validate(&dense(Some(pitch.max), Some(cd.max))).is_empty());
        assert!(!validate(&dense(Some(pitch.min - 1.0), Some(cd.min))).is_empty());
        assert!(!validate(&dense(Some(pitch.max + 1.0), Some(cd.min))).is_empty());
        assert!(!validate(&dense(Some(pitch.max), Some(cd.min - 1.0))).is_empty());
        assert!(!validate(&dense(Some(pitch.max), Some(cd.max + 1.0))).is_empty());
        // A scenario without dimensions is computed at the catalog defaults, so the UI may
        // show the catalog default for a dimension it never sent.
        let dims = simulate(&dense(None, None)).unwrap().meta.dims;
        assert_eq!(dims.pitch_nm, Some(pitch.default));
        assert_eq!(dims.cd_nm, Some(cd.default));
    }

    #[test]
    fn default_dense_ls_meta() {
        let out = simulate(&dense(None, None)).unwrap();
        let m = &out.meta;
        assert_eq!(m.tile_nm, [1920.0, 1920.0]);
        assert_eq!(m.grid, [54, 54]);
        assert_eq!(m.display_grid, [216, 216]);
        assert_eq!(m.source_points, 6120);
        assert_eq!(m.boundary, Boundary::Periodic);
        assert_eq!(m.tone, Tone::BrightField);
        assert_eq!(m.anchor_nm, [0.0, 0.0]);
        assert!((m.cutoff_pitch_nm.unwrap().x - 75.24).abs() < 0.01);
        assert_eq!(m.dims.pitch_nm, Some(120.0));
        assert_eq!(m.dims.cd_nm, Some(60.0));
        assert_eq!(m.dims.gap_nm, None);
        assert_eq!(out.aerial.len(), 216 * 216);
        assert!((m.pixel_nm - 1920.0 / 54.0).abs() < 1e-12);
        assert!((m.display_pixel_nm - 1920.0 / 216.0).abs() < 1e-12);
        assert_eq!(m.optics.lambda_nm, 193.0);
        assert_eq!(m.optics.shape, SourceShape::Annular);
    }

    #[test]
    fn default_dense_ls_stats_are_physical() {
        let s = simulate(&dense(None, None)).unwrap().stats;
        assert!(s.min >= 0.0, "min {}", s.min);
        assert!(s.max < 1.2, "max {}", s.max);
        // 기준점은 크롬 선의 가운데, 곧 밝은 바탕에서 가장 어두운 점이다. 최소는 같은
        // 영상의 타일 전체 극값이라 중심 값과 같아야 한다(C-13). 전에는 최소가 표시
        // 표본의 값이라 중심과의 차를 0.02까지 허용했다. 1e-5는 화면에 보이는 넷째 자리
        // 단위의 10분의 1이고, 조여질 수 있는 `STATS_EXTREMA_ABS`에 묶지 않는다.
        println!(
            "dense L/S default: min {:.9}, center {:.9}, center - min {:e}",
            s.min,
            s.center,
            s.center - s.min
        );
        assert!(
            s.min <= s.center + 1e-6,
            "center {} min {}",
            s.center,
            s.min
        );
        assert!(
            s.center - s.min <= 1e-5,
            "center {} min {}",
            s.center,
            s.min
        );
    }

    /// 다듬기의 상한에 닿지 않고, 주기 축소와 불변 축이 의도한 대로 적용된다(C-13).
    #[test]
    fn the_preset_defaults_are_searched_without_truncation() {
        for info in preset_catalog() {
            let s = Scenario::of(info.id);
            let (out, extrema) = simulate_with_extrema(&s).unwrap();
            println!("{:?}: {extrema:?}", info.id);
            assert!(!extrema.truncated, "{:?}: {extrema:?}", info.id);
            let [dnx, dny] = out.meta.display_grid;
            match info.id {
                PresetId::ContactArray => assert!(
                    extrema.domain[0] < dnx && extrema.domain[1] < dny,
                    "the period is not used: {extrema:?}"
                ),
                PresetId::DenseLs | PresetId::IsoLine => {
                    assert_eq!(extrema.domain, [dnx, 1], "{:?}", info.id);
                }
                _ => {}
            }
        }
    }

    /// 다듬기가 어려웠던 네 점과, f32 누적에서 운영 경로와 전수 다듬기가 1e-5 넘게 갈렸던
    /// 접점 배열 세 점(01-REVIEW.md WR-10)에서 두 경로가 맞는다(C-13).
    #[test]
    fn hard_points_agree_with_the_exhaustive_search() {
        use PresetId::{ContactArray, DenseLs};
        let points = [
            (ContactArray, 1000.0, 10.0),
            (ContactArray, 669.0, 35.0),
            (DenseLs, 200.0, 35.0),
            (ContactArray, 299.0, 229.0),
            (ContactArray, 156.0, 137.0),
            (ContactArray, 149.0, 136.0),
            (ContactArray, 100.0, 98.0),
        ];
        let mut failures = Vec::new();
        for (preset, pitch, cd) in points {
            let s = Scenario {
                pitch_nm: Some(pitch),
                cd_nm: Some(cd),
                ..Scenario::of(preset)
            };
            let (_, got, all) = simulate_with_extrema_audit(&s).unwrap();
            let (low, high) = ((got.min - all.min).abs(), (got.max - all.max).abs());
            println!(
                "{preset:?} {pitch}/{cd}: diff min {low:e} max {high:e}, polished {:?} of {:?} \
                 (exhaustive {:?}), truncated {}, domain {:?}",
                got.polished, got.candidates, all.polished, got.truncated, got.domain
            );
            assert!(!got.truncated, "{preset:?} {pitch}/{cd}: {got:?}");
            if !(low <= 1e-5 && high <= 1e-5) {
                failures.push(format!(
                    "{preset:?} {pitch}/{cd}: {got:?} vs exhaustive {all:?}"
                ));
            }
        }
        assert!(failures.is_empty(), "{failures:#?}");
    }

    #[test]
    fn the_audit_returns_the_bits_of_the_operating_path() {
        let s = dense(None, None);
        let (out, extrema) = simulate_with_extrema(&s).unwrap();
        let (audited, same, _) = simulate_with_extrema_audit(&s).unwrap();
        assert_eq!(out, audited);
        assert_eq!(out, simulate(&s).unwrap());
        assert_eq!(extrema.min.to_bits(), same.min.to_bits());
        assert_eq!(extrema.max.to_bits(), same.max.to_bits());
        assert_eq!(extrema.candidates, same.candidates);
        assert_eq!(extrema.polished, same.polished);
        assert_eq!(extrema.evaluations, same.evaluations);
        assert_eq!(extrema.truncated, same.truncated);
        assert_eq!(extrema.domain, same.domain);
    }

    #[test]
    fn one_nanometre_of_cd_changes_the_center_value() {
        let a = simulate(&dense(None, Some(60.0))).unwrap().stats.center;
        let b = simulate(&dense(None, Some(61.0))).unwrap().stats.center;
        assert!((a - b).abs() >= 1e-3, "{a} vs {b}");
    }

    #[test]
    fn cd_equal_to_pitch_is_rejected_on_the_cd_field() {
        let v = validate(&dense(Some(120.0), Some(120.0)));
        assert_eq!(v.len(), 1);
        assert_eq!(v[0].field, Some(ParamField::Cd));
        assert!(matches!(v[0].error, LithoError::CdNotLessThanPitch { .. }));
    }

    #[test]
    fn pitch_below_range_reports_the_bounds() {
        let v = validate(&dense(Some(59.0), Some(30.0)));
        assert_eq!(v.len(), 1);
        assert_eq!(v[0].field, Some(ParamField::Pitch));
        assert_eq!(
            v[0].error,
            LithoError::OutOfRange {
                field: ParamField::Pitch,
                value: 59.0,
                min: 60.0,
                max: 1000.0
            }
        );
    }

    #[test]
    fn nan_cd_is_not_finite() {
        let v = validate(&dense(None, Some(f64::NAN)));
        assert_eq!(v.len(), 1);
        assert_eq!(v[0].field, Some(ParamField::Cd));
        assert_eq!(
            v[0].error,
            LithoError::NotFinite {
                field: ParamField::Cd
            }
        );
    }

    #[test]
    fn two_violations_are_both_returned() {
        let v = validate(&dense(Some(59.0), Some(f64::NAN)));
        assert_eq!(v.len(), 2);
        let fields: Vec<_> = v.iter().map(|x| x.field).collect();
        assert!(fields.contains(&Some(ParamField::Pitch)));
        assert!(fields.contains(&Some(ParamField::Cd)));
    }

    #[test]
    fn simulate_returns_violations_without_computing() {
        let e = simulate(&dense(Some(120.0), Some(200.0))).unwrap_err();
        assert_eq!(e.len(), 1);
    }

    #[test]
    fn valid_boundaries_are_accepted() {
        assert!(validate(&dense(Some(60.0), Some(10.0))).is_empty());
        assert!(validate(&dense(Some(1000.0), Some(800.0))).is_empty());
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(48))]

        #[test]
        fn never_panics_on_any_f64(
            p in prop_oneof![any::<f64>(), 55.0f64..1100.0],
            c in prop_oneof![any::<f64>(), 5.0f64..900.0],
        ) {
            let s = dense(Some(p), Some(c));
            let v = validate(&s);
            match simulate(&s) {
                Ok(out) => {
                    prop_assert!(v.is_empty());
                    prop_assert!(out.aerial.iter().all(|x| x.is_finite()));
                }
                Err(e) => prop_assert_eq!(e.len(), v.len()),
            }
        }
    }
}
