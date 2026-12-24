//! Preset scenarios: validated inputs in, aerial image and metadata out.
//! see docs/CONVENTIONS.md C-07, C-10
//!
//! `simulate` is the single entry point the WASM boundary and the native tests
//! share. It validates first, so nothing is computed for an input the engine
//! rejects. Phase 1 has the dense line/space preset; the other four arrive in
//! a later plan of this phase.

use crate::error::{LithoError, ParamField, Violation};
use crate::grid::{DISPLAY_UPSAMPLE, GridSpec};
use crate::imaging::{abbe_aerial, fourier_upsample, sample_bandlimited};
use crate::mask::{Mask, Rect, mask_spectrum};
use crate::optics::{
    OpticalConditions, SOURCE_ANGLES_PERIODIC, SOURCE_RINGS_PERIODIC, annular_points,
};
use rustfft::num_complex::Complex64;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Default pitch of the dense line/space preset in nm.
pub const DENSE_LS_PITCH_DEFAULT_NM: f64 = 120.0;
/// Default CD of the dense line/space preset in nm.
pub const DENSE_LS_CD_DEFAULT_NM: f64 = 60.0;
/// Allowed pitch interval in nm.
pub const PITCH_RANGE_NM: (f64, f64) = (60.0, 1000.0);
/// Allowed CD interval in nm.
pub const CD_RANGE_NM: (f64, f64) = (10.0, 800.0);

/// Which preset to simulate.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum PresetId {
    /// Dense lines and spaces (periodic, bright field).
    DenseLs,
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

/// Every preset the engine can simulate, with its controls.
pub fn preset_catalog() -> Vec<PresetInfo> {
    vec![PresetInfo {
        id: PresetId::DenseLs,
        tone: Tone::BrightField,
        boundary: Boundary::Periodic,
        anchor_nm: [0.0, 0.0],
        controls: vec![
            ControlSpec {
                field: ParamField::Pitch,
                default: DENSE_LS_PITCH_DEFAULT_NM,
                min: PITCH_RANGE_NM.0,
                max: PITCH_RANGE_NM.1,
            },
            ControlSpec {
                field: ParamField::Cd,
                default: DENSE_LS_CD_DEFAULT_NM,
                min: CD_RANGE_NM.0,
                max: CD_RANGE_NM.1,
            },
        ],
        fixed: BTreeMap::new(),
    }]
}

/// Check a scenario; every violation is returned, none are computed around.
pub fn validate(s: &Scenario) -> Vec<Violation> {
    match s.preset {
        PresetId::DenseLs => validate_dense_ls(s),
    }
}

fn validate_dense_ls(s: &Scenario) -> Vec<Violation> {
    let pitch = s.pitch_nm.unwrap_or(DENSE_LS_PITCH_DEFAULT_NM);
    let cd = s.cd_nm.unwrap_or(DENSE_LS_CD_DEFAULT_NM);
    let mut out = Vec::new();
    check_range(ParamField::Pitch, pitch, PITCH_RANGE_NM, &mut out);
    check_range(ParamField::Cd, cd, CD_RANGE_NM, &mut out);
    // The relation is checked whenever both numbers are real, even if one is out of range.
    let both_finite = pitch.is_finite() && cd.is_finite();
    if both_finite && cd >= pitch {
        out.push(Violation {
            field: Some(ParamField::Cd),
            error: LithoError::CdNotLessThanPitch {
                cd_nm: cd,
                pitch_nm: pitch,
            },
        });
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

/// Compute the aerial image of a scenario, or return its violations.
pub fn simulate(s: &Scenario) -> Result<SimOutput, Vec<Violation>> {
    let violations = validate(s);
    if !violations.is_empty() {
        return Err(violations);
    }
    match s.preset {
        PresetId::DenseLs => simulate_dense_ls(
            s.pitch_nm.unwrap_or(DENSE_LS_PITCH_DEFAULT_NM),
            s.cd_nm.unwrap_or(DENSE_LS_CD_DEFAULT_NM),
        ),
    }
}

/// Errors from the grid or the mask constructor belong to no single control.
fn unowned(error: LithoError) -> Vec<Violation> {
    vec![Violation { field: None, error }]
}

fn simulate_dense_ls(pitch: f64, cd: f64) -> Result<SimOutput, Vec<Violation>> {
    let optics = OpticalConditions::ICCAD13;
    let grid = GridSpec::periodic(pitch, &optics).map_err(unowned)?;
    // One chrome line, full cell height, centred in a pitch x pitch cell.
    let line = Rect::new(
        -cd / 2.0,
        -pitch / 2.0,
        cd / 2.0,
        pitch / 2.0,
        Complex64::new(0.0, 0.0),
    );
    let mask = Mask::new(Complex64::new(1.0, 0.0), vec![line], (pitch, pitch)).map_err(unowned)?;
    let spectrum = mask_spectrum(&mask, &grid, &optics);
    let sources = annular_points(
        optics.sigma_in,
        optics.sigma_out,
        SOURCE_RINGS_PERIODIC,
        SOURCE_ANGLES_PERIODIC,
        optics.pupil_radius(),
    );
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
    Ok(SimOutput {
        aerial: display,
        stats: Stats { min, max, center },
        meta: Meta {
            preset: PresetId::DenseLs,
            dims: Dims {
                pitch_nm: Some(pitch),
                cd_nm: Some(cd),
                gap_nm: None,
            },
            tile_nm: [grid.lx_nm(), grid.ly_nm()],
            grid: [nx, ny],
            display_grid: [nx * DISPLAY_UPSAMPLE, ny * DISPLAY_UPSAMPLE],
            pixel_nm: px,
            display_pixel_nm: px / DISPLAY_UPSAMPLE as f64,
            source_points: sources.len(),
            boundary: Boundary::Periodic,
            tone: Tone::BrightField,
            anchor_nm: [0.0, 0.0],
            cutoff_pitch_nm: Some(optics.cutoff_pitch_nm()),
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
        assert_eq!(c.len(), 1);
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
