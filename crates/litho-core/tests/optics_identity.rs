//! 기본 광학의 영상이 Phase 1의 풀이와 비트까지 같은지 본다(D-15).
//! 규약 C-02(FFT 정규화)와 C-08(퓨필과 광원).
//!
//! 커밋한 해시와 비교하지 않는다. rustfft는 CPU마다 다른 SIMD 경로를 고르므로 한 기계의
//! 해시가 다른 기계에서 다를 수 있다. 옛 풀이(`support/legacy_abbe.rs`)를 같은 기계에서
//! 함께 돌려 비교한다. 허용오차는 없다. 모든 값은 `f32::to_bits`로 비교한다.

mod support;

use litho_core::optics::{
    SOURCE_ANGLES_ISOLATED, SOURCE_ANGLES_PERIODIC, SOURCE_RINGS_ISOLATED, SOURCE_RINGS_PERIODIC,
};
use litho_core::presets::PITCH_DEFAULT_NM;
use litho_core::{
    BandLimited, DISPLAY_UPSAMPLE, GridSpec, OpticalConditions, PresetId, Scenario, SourcePoint,
    Spectrum, abbe_aerial, annular_points, mask_of, mask_spectrum, simulate,
};
use support::legacy_abbe::legacy_abbe_aerial;

const O: OpticalConditions = OpticalConditions::ICCAD13;

/// 비교하는 시나리오: 이름, 프리셋, 피치, CD, 간격.
type Case = (
    &'static str,
    PresetId,
    Option<f64>,
    Option<f64>,
    Option<f64>,
);

const CASES: [Case; 7] = [
    (
        "dense_ls 120/60",
        PresetId::DenseLs,
        Some(120.0),
        Some(60.0),
        None,
    ),
    (
        "dense_ls 80/40",
        PresetId::DenseLs,
        Some(80.0),
        Some(40.0),
        None,
    ),
    ("iso_line 60", PresetId::IsoLine, None, Some(60.0), None),
    (
        "line_end 60/100",
        PresetId::LineEnd,
        None,
        Some(60.0),
        Some(100.0),
    ),
    (
        "contact_array 120/60",
        PresetId::ContactArray,
        Some(120.0),
        Some(60.0),
        None,
    ),
    (
        "contact_array 935/590",
        PresetId::ContactArray,
        Some(935.0),
        Some(590.0),
        None,
    ),
    ("l_shape 60", PresetId::LShape, None, Some(60.0), None),
];

fn scenario_of(&(_, preset, pitch_nm, cd_nm, gap_nm): &Case) -> Scenario {
    Scenario {
        pitch_nm,
        cd_nm,
        gap_nm,
        ..Scenario::of(preset)
    }
}

/// 지금 엔진이 `simulate`에서 만드는 것과 같은 풀이 입력.
fn inputs(case: &Case) -> (GridSpec, Spectrum, Vec<SourcePoint>) {
    let s = scenario_of(case);
    let periodic = matches!(s.preset, PresetId::DenseLs | PresetId::ContactArray);
    let grid = if periodic {
        GridSpec::periodic(s.pitch_nm.unwrap_or(PITCH_DEFAULT_NM), &O)
    } else {
        GridSpec::isolated(&O)
    }
    .expect("the grid of a valid scenario");
    let mask = mask_of(&s).expect("a valid scenario");
    let spectrum = mask_spectrum(&mask, &grid, &O);
    let (rings, angles) = if periodic {
        (SOURCE_RINGS_PERIODIC, SOURCE_ANGLES_PERIODIC)
    } else {
        (SOURCE_RINGS_ISOLATED, SOURCE_ANGLES_ISOLATED)
    };
    let sources = annular_points(O.sigma_in, O.sigma_out, rings, angles, O.pupil_radius());
    (grid, spectrum, sources)
}

/// 비트가 다른 첫 픽셀의 번호와 두 값. 모두 같으면 `None`이다.
fn first_bit_difference(a: &[f32], b: &[f32]) -> Option<(usize, f32, f32)> {
    assert_eq!(a.len(), b.len(), "the images have different sizes");
    a.iter()
        .zip(b)
        .enumerate()
        .find(|(_, (x, y))| x.to_bits() != y.to_bits())
        .map(|(i, (&x, &y))| (i, x, y))
}

fn assert_same_bits(name: &str, got: &[f32], legacy: &[f32]) {
    if let Some((i, g, l)) = first_bit_difference(got, legacy) {
        panic!(
            "{name}: pixel {i} differs: {g:e} (0x{:08x}) vs legacy {l:e} (0x{:08x})",
            g.to_bits(),
            l.to_bits()
        );
    }
}

#[test]
fn solver_matches_the_legacy_bits() {
    for case in &CASES {
        let (grid, spectrum, sources) = inputs(case);
        let got = abbe_aerial(&spectrum, &grid, &sources, &O);
        let legacy = legacy_abbe_aerial(&spectrum, &grid, &sources, &O);
        assert_same_bits(case.0, &got, &legacy);
    }
}

#[test]
fn simulate_matches_the_legacy_path() {
    for case in &CASES {
        let (grid, spectrum, sources) = inputs(case);
        let legacy = legacy_abbe_aerial(&spectrum, &grid, &sources, &O);
        let band = BandLimited::new(&legacy, grid.nx(), grid.ny());
        let display = band.upsample(DISPLAY_UPSAMPLE);
        let center = band.sample(grid.lx_nm(), grid.ly_nm(), 0.0, 0.0);

        let out = simulate(&scenario_of(case)).expect("a valid scenario");
        assert_eq!(out.meta.source_points, sources.len(), "{}", case.0);
        assert_same_bits(case.0, &out.aerial, &display);
        assert_eq!(
            out.stats.center.to_bits(),
            center.to_bits(),
            "{}: center {:e} vs legacy {center:e}",
            case.0,
            out.stats.center
        );
    }
}

#[test]
fn the_comparison_sees_one_ulp() {
    let (grid, spectrum, sources) = inputs(&CASES[0]);
    let legacy = legacy_abbe_aerial(&spectrum, &grid, &sources, &O);
    assert_eq!(first_bit_difference(&legacy, &legacy), None);

    let at = legacy.len() / 2 + 3;
    let mut off = legacy.clone();
    off[at] = f32::from_bits(off[at].to_bits() ^ 1);
    assert_eq!(
        first_bit_difference(&off, &legacy),
        Some((at, off[at], legacy[at]))
    );
}
