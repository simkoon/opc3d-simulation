//! Resist threshold validation. see docs/CONVENTIONS.md C-14
//!
//! The default dense L/S 120/60 image is two-beam, `I = a + b·cos(2πx/120)`: only
//! the 0th and the ±1st orders reach it. A cut at the mean `a` leaves a line of half
//! the period, 60 nm. So the threshold has to be that mean (D-34).
//!
//! Every test records its measured value and tolerance through
//! `support::summary::record` before asserting.

mod support;

use litho_core::presets::RESIST_THRESHOLD;
use litho_core::{PresetId, Scenario, SimOutput, simulate};
use support::summary::{self, Entry};
use support::tolerances::THRESHOLD_ANCHOR_ABS;

const REQ: &str = "RES-01";

/// The final-quality image of the anchor pattern at the default optics.
fn anchor_image() -> SimOutput {
    simulate(&Scenario::of(PresetId::DenseLs)).expect("the default dense L/S is valid")
}

/// Arithmetic mean of the display grid. The grid covers the periodic tile evenly, so
/// this is the 0th-order coefficient of the image.
fn mean_of(out: &SimOutput) -> f64 {
    out.aerial.iter().map(|&v| f64::from(v)).sum::<f64>() / out.aerial.len() as f64
}

#[test]
fn anchor_default_dense_ls_image_mean_equals_the_threshold() {
    let mean = mean_of(&anchor_image());
    let diff = (mean - RESIST_THRESHOLD).abs();
    summary::record(Entry::at_most(
        "resist_threshold_anchor_mean",
        REQ,
        "|image mean - RESIST_THRESHOLD|, clear field = 1",
        diff,
        THRESHOLD_ANCHOR_ABS,
        "D-34: 기본 광학의 밀집 L/S 120/60 영상 평균이 임계값이다. 도즈 1.0에서 이 패턴이 설계 치수로 찍히는 근거",
    ));
    assert!(
        diff <= THRESHOLD_ANCHOR_ABS,
        "image mean {mean:.6} against threshold {RESIST_THRESHOLD}: {diff:.2e}"
    );
}

#[test]
fn anchor_default_dense_ls_image_is_two_beam() {
    let out = anchor_image();
    let mean = mean_of(&out);
    let middle = (f64::from(out.stats.max) + f64::from(out.stats.min)) / 2.0;
    let diff = (middle - mean).abs();
    summary::record(Entry::at_most(
        "resist_threshold_anchor_two_beam",
        REQ,
        "|(max + min)/2 - image mean|, clear field = 1",
        diff,
        THRESHOLD_ANCHOR_ABS,
        "D-34: a + b·cos 꼴이면 최댓값과 최솟값의 가운데가 평균이고, 평균에서 자른 선은 주기의 절반이다",
    ));
    assert!(
        diff <= THRESHOLD_ANCHOR_ABS,
        "middle {middle:.6} against mean {mean:.6}: {diff:.2e}"
    );
}
