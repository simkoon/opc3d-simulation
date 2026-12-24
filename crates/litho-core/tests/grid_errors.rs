//! Grid and dimension violations come back as structured errors with their numbers
//! (PHYS-04, D-07, T-01-01). Convention C-10 (grid policy): a grid that would alias the
//! aerial image, an isolated tile that is too small and a grid that is too large are
//! rejected before anything is computed.

use litho_core::{
    Axis, GridSpec, LithoError, OpticalConditions, ParamField, PresetId, Scenario, TileKind,
    Violation, simulate, validate,
};

const O: OpticalConditions = OpticalConditions::ICCAD13;

fn grid_error(result: Result<GridSpec, LithoError>) -> LithoError {
    match result {
        Err(e) => e,
        Ok(g) => panic!("expected a grid error, got {g:?}"),
    }
}

fn violations(result: Result<litho_core::SimOutput, Vec<Violation>>) -> Vec<Violation> {
    match result {
        Err(v) => v,
        Ok(_) => panic!("expected violations, got a result"),
    }
}

fn dense(pitch: f64, cd: f64) -> Scenario {
    Scenario {
        preset: PresetId::DenseLs,
        pitch_nm: Some(pitch),
        cd_nm: Some(cd),
        gap_nm: None,
    }
}

#[test]
fn a_coarse_pixel_reports_axis_pixel_and_limit() {
    // 4096 nm over 100 samples is a 40.96 nm pixel; the limit is lambda/(4 NA) = 35.74 nm.
    match grid_error(GridSpec::new(
        4096.0,
        4096.0,
        100,
        100,
        TileKind::Isolated,
        &O,
    )) {
        LithoError::PixelTooCoarse {
            axis,
            pixel_nm,
            max_pixel_nm,
            na,
            lambda_nm,
        } => {
            assert_eq!(axis, Axis::X);
            assert!((pixel_nm - 40.96).abs() < 1e-9, "pixel {pixel_nm}");
            assert!((max_pixel_nm - 193.0 / (4.0 * 1.35)).abs() < 1e-9);
            assert_eq!(na, 1.35);
            assert_eq!(lambda_nm, 193.0);
        }
        other => panic!("unexpected error {other:?}"),
    }
}

#[test]
fn a_small_isolated_tile_reports_both_sizes() {
    match grid_error(GridSpec::new(
        2048.0,
        2048.0,
        64,
        64,
        TileKind::Isolated,
        &O,
    )) {
        LithoError::IsolatedTileTooSmall {
            tile_nm,
            min_tile_nm,
        } => {
            assert_eq!(tile_nm, 2048.0);
            assert_eq!(min_tile_nm, 4000.0);
        }
        other => panic!("unexpected error {other:?}"),
    }
}

#[test]
fn an_oversized_grid_reports_requested_and_maximum() {
    match grid_error(GridSpec::new(
        4096.0,
        4096.0,
        600,
        600,
        TileKind::Isolated,
        &O,
    )) {
        LithoError::GridTooLarge { n, max_n } => {
            assert_eq!(n, 600);
            assert_eq!(max_n, 512);
        }
        other => panic!("unexpected error {other:?}"),
    }
}

#[test]
fn simulate_rejects_what_validate_reports_without_computing() {
    let s = dense(120.0, 120.0);
    let v = violations(simulate(&s));
    assert_eq!(v, validate(&s));
    assert_eq!(v.len(), 1);
    assert_eq!(v[0].field, Some(ParamField::Cd));
    match &v[0].error {
        LithoError::CdNotLessThanPitch { cd_nm, pitch_nm } => {
            assert_eq!(*cd_nm, 120.0);
            assert_eq!(*pitch_nm, 120.0);
        }
        other => panic!("unexpected error {other:?}"),
    }
}

#[test]
fn nan_cd_and_out_of_range_pitch_are_two_violations() {
    let s = dense(2000.0, f64::NAN);
    let v = violations(simulate(&s));
    assert_eq!(v, validate(&s));
    assert_eq!(v.len(), 2);
    let pitch = v
        .iter()
        .find(|x| x.field == Some(ParamField::Pitch))
        .expect("a pitch violation");
    match &pitch.error {
        LithoError::OutOfRange {
            field,
            value,
            min,
            max,
        } => {
            assert_eq!(*field, ParamField::Pitch);
            assert_eq!(*value, 2000.0);
            assert_eq!((*min, *max), (60.0, 1000.0));
        }
        other => panic!("unexpected error {other:?}"),
    }
    let cd = v
        .iter()
        .find(|x| x.field == Some(ParamField::Cd))
        .expect("a cd violation");
    match &cd.error {
        LithoError::NotFinite { field } => assert_eq!(*field, ParamField::Cd),
        other => panic!("unexpected error {other:?}"),
    }
}
