//! Preset scenarios: validated inputs in, aerial image and metadata out.
//! see docs/CONVENTIONS.md C-07, C-10, C-11
//!
//! `simulate` is the single entry point the WASM boundary and the native tests
//! share. It validates first, so nothing is computed for an input the engine
//! rejects. Five presets exist: dense lines/spaces and the contact array are
//! periodic and have a pitch and a CD; the isolated line, the line end and the
//! L shape sit alone on a 4096 nm tile and have no pitch (D-20). The tone of a
//! preset is fixed (D-08); the scenario has no tone field.

use crate::error::{LithoError, ParamField, Violation};
use crate::grid::{DISPLAY_UPSAMPLE, GridSpec};
use crate::imaging::{abbe_aerial, fourier_upsample, sample_bandlimited};
use crate::mask::{Mask, Rect, mask_spectrum, rasterize};
use crate::optics::{
    OpticalConditions, SOURCE_ANGLES_ISOLATED, SOURCE_ANGLES_PERIODIC, SOURCE_RINGS_ISOLATED,
    SOURCE_RINGS_PERIODIC, SourcePoint, annular_points,
};
use rustfft::num_complex::Complex64;
use serde::{Deserialize, Serialize};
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
}

/// Summary numbers of an aerial image.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[non_exhaustive]
pub struct Stats {
    /// Smallest value on the display grid.
    pub min: f32,
    /// Largest value on the display grid.
    pub max: f32,
    /// Band-limited value at the anchor point.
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
    pub illumination: &'static str,
    /// Inner sigma.
    pub sigma_in: f64,
    /// Outer sigma.
    pub sigma_out: f64,
    /// Defocus in nm.
    pub defocus_nm: f64,
    /// Relative dose.
    pub dose: f64,
    /// Mask reduction factor.
    pub magnification: f64,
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
    /// Boundary treatment.
    pub boundary: Boundary,
    /// Mask polarity.
    pub tone: Tone,
    /// Anchor point relative to the tile centre, nm.
    pub anchor_nm: [f64; 2],
    /// Smallest printable pitch, if meaningful for the preset.
    pub cutoff_pitch_nm: Option<f64>,
    /// Optical conditions.
    pub optics: MetaOptics,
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
}

/// One dimension control of a preset: the field, its default and its allowed interval.
///
/// The UI draws its sliders from this list and shows the interval from these numbers;
/// `validate` reads the same constants, so the range exists in exactly one place (D-07).
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct ControlSpec {
    /// Which control this is.
    pub field: ParamField,
    /// Default value in nm.
    pub default: f64,
    /// Lower bound in nm.
    pub min: f64,
    /// Upper bound in nm.
    pub max: f64,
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
}

/// Every preset in display order.
const PRESET_ORDER: [PresetId; 5] = [
    PresetId::DenseLs,
    PresetId::IsoLine,
    PresetId::LineEnd,
    PresetId::ContactArray,
    PresetId::LShape,
];

const PITCH_CONTROL: ControlSpec = ControlSpec {
    field: ParamField::Pitch,
    default: PITCH_DEFAULT_NM,
    min: PITCH_RANGE_NM.0,
    max: PITCH_RANGE_NM.1,
};

const fn cd_control(range: (f64, f64)) -> ControlSpec {
    ControlSpec {
        field: ParamField::Cd,
        default: CD_DEFAULT_NM,
        min: range.0,
        max: range.1,
    }
}

const GAP_CONTROL: ControlSpec = ControlSpec {
    field: ParamField::Gap,
    default: GAP_DEFAULT_NM,
    min: GAP_RANGE_NM.0,
    max: GAP_RANGE_NM.1,
};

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
fn is_periodic(id: PresetId) -> bool {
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
        })
        .collect()
}

/// The value of one control in a scenario; the preset default if the scenario has none.
fn value_of(s: &Scenario, spec: &ControlSpec) -> f64 {
    let given = match spec.field {
        ParamField::Pitch => s.pitch_nm,
        ParamField::Cd => s.cd_nm,
        ParamField::Gap => s.gap_nm,
    };
    given.unwrap_or(spec.default)
}

/// Check a scenario; every violation is returned, none are computed around.
///
/// Only the controls of the scenario's preset are read. A value for a dimension the
/// preset does not have (a pitch on an isolated line) is ignored, whatever it is.
pub fn validate(s: &Scenario) -> Vec<Violation> {
    let controls = controls_of(s.preset);
    let mut out = Vec::new();
    for spec in &controls {
        check_range(
            spec.field,
            value_of(s, spec),
            (spec.min, spec.max),
            &mut out,
        );
    }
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
    out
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
    cutoff_pitch_nm: Option<f64>,
}

/// Build the grid, mask and source of a validated scenario.
fn layout(s: &Scenario, optics: &OpticalConditions) -> Result<Layout, Vec<Violation>> {
    let control = |f: ParamField| {
        controls_of(s.preset)
            .iter()
            .find(|c| c.field == f)
            .map(|c| value_of(s, c))
    };
    let cd = control(ParamField::Cd).unwrap_or(CD_DEFAULT_NM);
    let (grid, mask, dims) = match s.preset {
        PresetId::DenseLs | PresetId::ContactArray => {
            let pitch = control(ParamField::Pitch).unwrap_or(PITCH_DEFAULT_NM);
            let grid = GridSpec::periodic(pitch, optics).map_err(unowned)?;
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
            let grid = GridSpec::isolated(optics).map_err(unowned)?;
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
    let (rings, angles) = if is_periodic(s.preset) {
        (SOURCE_RINGS_PERIODIC, SOURCE_ANGLES_PERIODIC)
    } else {
        (SOURCE_RINGS_ISOLATED, SOURCE_ANGLES_ISOLATED)
    };
    let sources = annular_points(
        optics.sigma_in,
        optics.sigma_out,
        rings,
        angles,
        optics.pupil_radius(),
    );
    Ok(Layout {
        grid,
        mask,
        sources,
        dims,
        cutoff_pitch_nm: is_periodic(s.preset).then(|| optics.cutoff_pitch_nm()),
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
    layout(s, &OpticalConditions::ICCAD13).map(|l| l.mask)
}

/// Compute the aerial image of a scenario, or return its violations.
pub fn simulate(s: &Scenario) -> Result<SimOutput, Vec<Violation>> {
    let violations = validate(s);
    if !violations.is_empty() {
        return Err(violations);
    }
    let optics = OpticalConditions::ICCAD13;
    let Layout {
        grid,
        mask,
        sources,
        dims,
        cutoff_pitch_nm,
    } = layout(s, &optics)?;
    let spectrum = mask_spectrum(&mask, &grid, &optics);
    let aerial = abbe_aerial(&spectrum, &grid, &sources, &optics);
    let (nx, ny) = (grid.nx(), grid.ny());
    let display = fourier_upsample(&aerial, nx, ny, DISPLAY_UPSAMPLE);
    let (mut min, mut max) = (f32::INFINITY, f32::NEG_INFINITY);
    for &v in &display {
        min = min.min(v);
        max = max.max(v);
    }
    // The anchor is evaluated on the band-limited interpolant, not on the display grid:
    // bilinear lookup on a 8.9 nm grid would lose about 3% of the modulation.
    let center = sample_bandlimited(&aerial, nx, ny, grid.lx_nm(), grid.ly_nm(), 0.0, 0.0);
    let (px, _) = grid.pixel_nm();
    let (dnx, dny) = (nx * DISPLAY_UPSAMPLE, ny * DISPLAY_UPSAMPLE);
    let mask_raster = rasterize(&mask, grid.lx_nm(), grid.ly_nm(), dnx, dny);
    Ok(SimOutput {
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
            boundary: boundary_of(s.preset),
            tone: tone_of(s.preset),
            anchor_nm: [0.0, 0.0],
            cutoff_pitch_nm,
            optics: MetaOptics {
                lambda_nm: optics.lambda_nm,
                na: optics.na,
                illumination: "annular",
                sigma_in: optics.sigma_in,
                sigma_out: optics.sigma_out,
                defocus_nm: optics.defocus_nm,
                dose: optics.dose,
                magnification: optics.magnification,
            },
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn dense(pitch: Option<f64>, cd: Option<f64>) -> Scenario {
        Scenario {
            preset: PresetId::DenseLs,
            pitch_nm: pitch,
            cd_nm: cd,
            gap_nm: None,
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
        assert_eq!(m.source_points, 768);
        assert_eq!(m.boundary, Boundary::Periodic);
        assert_eq!(m.tone, Tone::BrightField);
        assert_eq!(m.anchor_nm, [0.0, 0.0]);
        assert!((m.cutoff_pitch_nm.unwrap() - 75.24).abs() < 0.01);
        assert_eq!(m.dims.pitch_nm, Some(120.0));
        assert_eq!(m.dims.cd_nm, Some(60.0));
        assert_eq!(m.dims.gap_nm, None);
        assert_eq!(out.aerial.len(), 216 * 216);
        assert!((m.pixel_nm - 1920.0 / 54.0).abs() < 1e-12);
        assert!((m.display_pixel_nm - 1920.0 / 216.0).abs() < 1e-12);
        assert_eq!(m.optics.lambda_nm, 193.0);
        assert_eq!(m.optics.illumination, "annular");
    }

    #[test]
    fn default_dense_ls_stats_are_physical() {
        let s = simulate(&dense(None, None)).unwrap().stats;
        assert!(s.min >= 0.0, "min {}", s.min);
        assert!(s.max < 1.2, "max {}", s.max);
        // The anchor is the chrome line centre, the darkest point of a bright-field line.
        assert!(
            s.center <= s.min + 1e-6,
            "center {} min {}",
            s.center,
            s.min
        );
        assert!(
            (s.center - s.min).abs() <= 0.02,
            "center {} min {}",
            s.center,
            s.min
        );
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
