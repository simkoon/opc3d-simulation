//! Full-range scan of the five presets: the colour ceiling of the heatmap (D-02) and the
//! sensitivity of the picture to its controls (IMG-03, PHYS-05).
//! see docs/CONVENTIONS.md C-12
//!
//! The heatmap draws the aerial image on a fixed range `[0, AERIAL_DISPLAY_MAX]` (D-02). The
//! ceiling is a constant in `web/src/render/lut.ts`. This test reads the number from that
//! file, simulates every preset over its allowed dimensions and requires the largest
//! intensity found to be below the ceiling, so a preset that brightens beyond the colour
//! range after a physics change fails here instead of silently saturating on screen.
//!
//! The scan points are deterministic: per control, eight values spaced evenly in the
//! logarithm between the minimum and the maximum of the allowed interval (rounded to whole
//! nm, the default always among them); presets with two controls use the combinations the
//! validator accepts, thinned to at most 60.
//!
//! 요약 통계(C-13)에 대해서는 이 파일이 둘을 본다. 스캔 테스트가 계산하는 모든 점에서
//! 다듬기가 후보 상한에 닿지 않는지, 그리고 거친 스캔점 전부에서 운영 경로의 극값이
//! 전수 다듬기와 `STATS_EXTREMA_ABS` 안에서 같은지다.

mod support;

use litho_core::{
    ControlSpec, ParamField, PresetId, Scenario, SimOutput, preset_catalog, simulate_with_extrema,
    simulate_with_extrema_audit, validate,
};
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use support::summary::{self, Entry};
use support::tolerances::STATS_EXTREMA_ABS;

/// Values per control before the combinations are formed.
const VALUES_PER_CONTROL: usize = 8;
/// Most scan points per preset.
const MAX_POINTS_PER_PRESET: usize = 60;
/// Smallest allowed intensity (rounding noise only).
const MIN_INTENSITY: f64 = -1e-6;
/// Smallest largest-pixel change a 1 nm change of the CD must produce on the display grid.
const FIELD_SENSITIVITY_MIN: f64 = 1e-3;
/// A change of a summary statistic at or above this counts as visible in the statistics.
const STAT_CHANGE: f64 = 1e-4;
/// 통계 순서 `min <= center <= max`가 어긋나도 되는 폭 (C-13).
const STATS_ORDER_SLACK: f64 = 1e-6;
/// 전수 다듬기와의 차가 이보다 큰 점을 따로 센다. 출력만 하고 판정에는 쓰지 않는다.
const AUDIT_NOTABLE: f64 = 1e-6;
/// 전수 다듬기 비교의 근거.
const AUDIT_BASIS: &str = "거친 스캔점 전부에서 운영 경로(주기 축소, 건너뛰기, 후보 상한)의 극값을 전수 다듬기(타일 전체의 모든 후보를 다듬는다. 건너뛰기와 상한이 없고 축 불변만 쓴다)와 비교했다. 스캔점 사이의 치수는 비교하지 않았다";

const BASIS: &str =
    "다섯 프리셋의 허용 치수 범위 전체를 로그 간격 8값(컨트롤마다)으로 훑은 결정적 스캔점";

fn lut_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../web/src/render/lut.ts")
}

/// The number on the line that defines `AERIAL_DISPLAY_MAX` in `lut.ts`.
fn display_max_from_lut() -> f64 {
    let path = lut_path();
    let text =
        fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    let line = text
        .lines()
        .find(|l| l.contains("AERIAL_DISPLAY_MAX") && l.contains('=') && l.contains("export"))
        .unwrap_or_else(|| panic!("no definition of AERIAL_DISPLAY_MAX in {}", path.display()));
    let rhs = line
        .split_once('=')
        .map(|(_, r)| r.trim().trim_end_matches(';').trim())
        .unwrap();
    rhs.parse::<f64>()
        .unwrap_or_else(|_| panic!("AERIAL_DISPLAY_MAX is not a plain number: {line:?}"))
}

/// Eight whole-nm values between min and max, evenly spaced in the logarithm, with the
/// default among them (it replaces the nearest log value when it is not already there).
fn control_values(c: &ControlSpec) -> Vec<f64> {
    let n = VALUES_PER_CONTROL;
    let ratio = c.max / c.min;
    let mut values: Vec<f64> = (0..n)
        .map(|i| (c.min * ratio.powf(i as f64 / (n - 1) as f64)).round())
        .collect();
    if !values.contains(&c.default) {
        let nearest = (0..n)
            .filter(|&i| i != 0 && i != n - 1)
            .min_by(|&a, &b| {
                let d = |i: usize| (values[i].ln() - c.default.ln()).abs();
                d(a).total_cmp(&d(b))
            })
            .unwrap();
        values[nearest] = c.default;
    }
    values.sort_by(f64::total_cmp);
    values.dedup();
    values
}

fn scenario_of(preset: PresetId, controls: &[ControlSpec], values: &[f64]) -> Scenario {
    let mut s = Scenario {
        preset,
        pitch_nm: None,
        cd_nm: None,
        gap_nm: None,
    };
    for (c, &v) in controls.iter().zip(values) {
        match c.field {
            ParamField::Pitch => s.pitch_nm = Some(v),
            ParamField::Cd => s.cd_nm = Some(v),
            ParamField::Gap => s.gap_nm = Some(v),
            _ => unreachable!("unknown control"),
        }
    }
    s
}

/// Every scan point of a preset, in a fixed order.
fn scan_points(preset: PresetId, controls: &[ControlSpec]) -> Vec<Scenario> {
    let per: Vec<Vec<f64>> = controls.iter().map(control_values).collect();
    let mut combos: Vec<Vec<f64>> = vec![Vec::new()];
    for list in &per {
        combos = combos
            .iter()
            .flat_map(|prefix| {
                list.iter().map(move |&v| {
                    let mut next = prefix.clone();
                    next.push(v);
                    next
                })
            })
            .collect();
    }
    let valid: Vec<Scenario> = combos
        .iter()
        .map(|values| scenario_of(preset, controls, values))
        .filter(|s| validate(s).is_empty())
        .collect();
    if valid.len() <= MAX_POINTS_PER_PRESET {
        return valid;
    }
    // Thin evenly, keeping the first and the last.
    let keep = MAX_POINTS_PER_PRESET;
    (0..keep)
        .map(|k| valid[k * (valid.len() - 1) / (keep - 1)])
        .collect()
}

/// The scenario with the CD one nm larger, or one nm smaller when that is not valid.
fn cd_neighbour(s: &Scenario) -> Scenario {
    let cd = s.cd_nm.unwrap_or_else(|| preset_default_cd(s.preset));
    let mut up = *s;
    up.cd_nm = Some(cd + 1.0);
    if validate(&up).is_empty() {
        return up;
    }
    let mut down = *s;
    down.cd_nm = Some(cd - 1.0);
    assert!(
        validate(&down).is_empty(),
        "neither CD+1 nor CD-1 is valid for {s:?}"
    );
    down
}

fn preset_default_cd(preset: PresetId) -> f64 {
    preset_catalog()
        .into_iter()
        .find(|p| p.id == preset)
        .and_then(|p| {
            p.controls
                .iter()
                .find(|c| c.field == ParamField::Cd)
                .copied()
        })
        .map(|c| c.default)
        .expect("every preset has a CD control")
}

fn max_abs_diff(a: &SimOutput, b: &SimOutput) -> f64 {
    assert_eq!(a.aerial.len(), b.aerial.len());
    a.aerial
        .iter()
        .zip(&b.aerial)
        .map(|(x, y)| f64::from((x - y).abs()))
        .fold(0.0, f64::max)
}

fn stat_change(a: &SimOutput, b: &SimOutput) -> f64 {
    [
        (a.stats.min - b.stats.min).abs(),
        (a.stats.max - b.stats.max).abs(),
        (a.stats.center - b.stats.center).abs(),
    ]
    .into_iter()
    .map(f64::from)
    .fold(0.0, f64::max)
}

fn label(s: &Scenario) -> String {
    let mut parts = vec![format!("{:?}", s.preset)];
    if let Some(p) = s.pitch_nm {
        parts.push(format!("pitch {p} nm"));
    }
    if let Some(c) = s.cd_nm {
        parts.push(format!("CD {c} nm"));
    }
    if let Some(g) = s.gap_nm {
        parts.push(format!("gap {g} nm"));
    }
    parts.join(", ")
}

/// 화면의 픽셀 가운데 가장 밝은 값. `stats.max`는 타일 전체 극값이라 다르다 (C-13).
fn brightest_pixel(o: &SimOutput) -> f64 {
    o.aerial
        .iter()
        .map(|&v| f64::from(v))
        .fold(f64::NEG_INFINITY, f64::max)
}

/// `simulate_with_extrema`(`simulate`와 같은 계산) 호출마다의 시간을 센다. 시간은
/// 출력만 하고 단언하지 않는다. 다듬기가 후보 상한에 닿지 않았음은 호출마다 단언한다.
#[derive(Default)]
struct Timing {
    calls: usize,
    slowest: Duration,
    slowest_at: String,
    /// 극값 하나에 다듬은 후보 수의 최댓값과 그 점. 출력만 한다.
    most_polished: usize,
    most_polished_at: String,
}

impl Timing {
    fn simulate(&mut self, s: &Scenario) -> SimOutput {
        let start = Instant::now();
        let (out, extrema) =
            simulate_with_extrema(s).unwrap_or_else(|v| panic!("{}: rejected {v:?}", label(s)));
        let took = start.elapsed();
        self.calls += 1;
        if took > self.slowest {
            self.slowest = took;
            self.slowest_at = label(s);
        }
        assert!(
            !extrema.truncated,
            "{}: the polish cap was hit, polished {:?} of candidates {:?}",
            label(s),
            extrema.polished,
            extrema.candidates
        );
        let polished = extrema.polished[0].max(extrema.polished[1]);
        if polished > self.most_polished {
            self.most_polished = polished;
            self.most_polished_at = label(s);
        }
        out
    }
}

/// Round `x * 1.1` up to a multiple of 0.1 (the rule of plan 01-11 for raising the ceiling).
fn raised_ceiling(max: f64) -> f64 {
    ((max * 1.1 * 10.0) - 1e-9).ceil() / 10.0
}

#[test]
fn the_scan_covers_every_preset_and_the_display_ceiling_has_headroom() {
    let ceiling = display_max_from_lut();
    let mut total = 0usize;
    let mut changed = 0usize;
    let mut largest = (f64::NEG_INFINITY, String::new());
    let mut smallest = (f64::INFINITY, String::new());
    let mut least_sensitive = (f64::INFINITY, String::new());
    let mut per_preset = Vec::new();
    // (label, brightest pixel, relative change per nm of CD)
    let mut sub_visible: Vec<(String, f64, f64)> = Vec::new();
    let one_colour_step = ceiling / 255.0;
    // max(min - center, center - max)의 가장 큰 값과 그 점 (C-13).
    let mut worst_order = (f64::NEG_INFINITY, String::new());
    let mut timing = Timing::default();
    let started = Instant::now();

    for info in preset_catalog() {
        let points = scan_points(info.id, &info.controls);
        assert!(
            points.len() >= 2,
            "{:?}: scan has only {} point(s)",
            info.id,
            points.len()
        );
        let mut preset_max = f64::NEG_INFINITY;
        for s in &points {
            let out = timing.simulate(s);
            assert!(
                out.aerial.iter().all(|v| v.is_finite())
                    && out.stats.min.is_finite()
                    && out.stats.max.is_finite()
                    && out.stats.center.is_finite(),
                "{}: non-finite value",
                label(s)
            );
            let min = f64::from(out.stats.min);
            let max = f64::from(out.stats.max);
            assert!(min >= MIN_INTENSITY, "{}: min {min:e}", label(s));
            let center = f64::from(out.stats.center);
            let order = (min - center).max(center - max);
            if order > worst_order.0 {
                worst_order = (order, label(s));
            }
            preset_max = preset_max.max(max);
            if max > largest.0 {
                largest = (max, label(s));
            }
            if min < smallest.0 {
                smallest = (min, label(s));
            }

            let other = timing.simulate(&cd_neighbour(s));
            let diff = max_abs_diff(&out, &other);
            // A picture whose brightest pixel is below one colour step of the fixed range
            // is drawn in a single colour whatever the CD does; its absolute change is
            // not a statement about the screen. Such points are counted and reported
            // with their relative change instead (measured: only contact holes of 10 nm).
            let brightest = brightest_pixel(&out).max(brightest_pixel(&other));
            if brightest < one_colour_step {
                sub_visible.push((label(s), brightest, diff / brightest));
            } else if diff < least_sensitive.0 {
                least_sensitive = (diff, label(s));
            }
            total += 1;
            if stat_change(&out, &other) >= STAT_CHANGE {
                changed += 1;
            }
        }
        per_preset.push(format!(
            "{:?}: {} points, max {:.4}",
            info.id,
            points.len(),
            preset_max
        ));
    }
    println!(
        "scan timing: coarse calls={} coarse_s={:.2} slowest_ms={:.1} slowest_at={}",
        timing.calls,
        started.elapsed().as_secs_f64(),
        timing.slowest.as_secs_f64() * 1e3,
        timing.slowest_at
    );
    println!(
        "scan polish: calls={} most_polished={} at {}",
        timing.calls, timing.most_polished, timing.most_polished_at
    );
    println!("scan: {}", per_preset.join("; "));
    println!(
        "scan: smallest intensity {:.3e} at {}",
        smallest.0, smallest.1
    );
    println!(
        "scan: least sensitive point {:.3e} at {}",
        least_sensitive.0, least_sensitive.1
    );
    println!("scan: largest intensity {:.6} at {}", largest.0, largest.1);

    summary::record(Entry::report(
        "preset_scan.max_intensity",
        "IMG-03",
        &format!(
            "largest stats.max (band-limited tile maximum, C-13) over {total} scan points of five presets (clear field = 1); at {}",
            largest.1
        ),
        largest.0,
        BASIS,
    ));
    summary::record(Entry::at_most(
        "preset_scan.display_max_headroom",
        "IMG-03",
        "largest scan intensity must stay below the colour ceiling AERIAL_DISPLAY_MAX (lut.ts)",
        largest.0,
        ceiling,
        BASIS,
    ));
    summary::record(Entry::at_least(
        "preset_scan.field_sensitivity_min",
        "PHYS-05",
        &format!(
            "over the scan points whose picture is at least one colour step bright, the smallest max |ΔI| on the display grid for a 1 nm CD change; least sensitive: {}",
            least_sensitive.1
        ),
        least_sensitive.0,
        FIELD_SENSITIVITY_MIN,
        BASIS,
    ));
    let weakest_relative = sub_visible
        .iter()
        .map(|p| p.2)
        .fold(f64::INFINITY, f64::min);
    println!("scan: sub-visible points {sub_visible:?}");
    summary::record(Entry::report(
        "preset_scan.sub_visible_points",
        "PHYS-05",
        &format!(
            "scan points whose brightest pixel is below one colour step (AERIAL_DISPLAY_MAX / 255), excluded from the sensitivity floor; their weakest relative change per nm of CD is {weakest_relative:.2}"
        ),
        sub_visible.len() as f64,
        BASIS,
    ));
    summary::record(Entry::report(
        "preset_scan.stats_changed_fraction",
        "PHYS-05",
        "fraction of scan points where min, max or centre changed by 1e-4 or more for a 1 nm CD change",
        changed as f64 / total as f64,
        BASIS,
    ));

    summary::record(Entry::at_most(
        "preset_scan.stats_order",
        "IMG-03",
        &format!(
            "largest max(min - center, center - max) over {total} scan points; worst at {}",
            worst_order.1
        ),
        worst_order.0,
        STATS_ORDER_SLACK,
        BASIS,
    ));

    assert!(
        worst_order.0 <= STATS_ORDER_SLACK,
        "stats order violated: {:.3e} at {}",
        worst_order.0,
        worst_order.1
    );
    assert!(
        largest.0 < ceiling,
        "largest intensity {:.6} at {} is not below AERIAL_DISPLAY_MAX = {ceiling}: \
         raise the constant to {:.1}",
        largest.0,
        largest.1,
        raised_ceiling(largest.0)
    );
    assert!(
        sub_visible.iter().all(|p| p.2 >= 0.1),
        "a sub-visible picture does not react to a 1 nm CD change either: {sub_visible:?}"
    );
    assert!(
        least_sensitive.0 >= FIELD_SENSITIVITY_MIN,
        "a 1 nm CD change moves the picture by only {:.3e} at {}",
        least_sensitive.0,
        least_sensitive.1
    );
}

#[test]
fn the_operating_path_matches_the_exhaustive_refinement_on_every_coarse_scan_point() {
    let expected: usize = preset_catalog()
        .iter()
        .map(|info| scan_points(info.id, &info.controls).len())
        .sum();
    let started = Instant::now();
    let mut compared = 0usize;
    let mut notable = 0usize;
    let mut worst = (f64::NEG_INFINITY, String::new());
    let mut failures = Vec::new();

    for info in preset_catalog() {
        let preset_started = Instant::now();
        let mut preset_worst = (f64::NEG_INFINITY, String::new());
        let mut preset_notable = 0usize;
        let points = scan_points(info.id, &info.controls);
        for s in &points {
            let (_, operating, exhaustive) = simulate_with_extrema_audit(s)
                .unwrap_or_else(|v| panic!("{}: rejected {v:?}", label(s)));
            // 전수 경로가 정말 모든 후보를 다듬었다.
            assert!(
                !exhaustive.truncated && exhaustive.polished == exhaustive.candidates,
                "{}: the exhaustive path left candidates, polished {:?} of {:?}",
                label(s),
                exhaustive.polished,
                exhaustive.candidates
            );
            let low = f64::from((operating.min - exhaustive.min).abs());
            let high = f64::from((operating.max - exhaustive.max).abs());
            let diff = low.max(high);
            compared += 1;
            if diff > AUDIT_NOTABLE {
                preset_notable += 1;
                println!(
                    "audit over {AUDIT_NOTABLE:e}: {}: min {low:.3e}, max {high:.3e}",
                    label(s)
                );
            }
            if diff > preset_worst.0 {
                preset_worst = (diff, label(s));
            }
            if diff > STATS_EXTREMA_ABS {
                failures.push(format!(
                    "{}: operating min {} max {} (polished {:?} of {:?}, domain {:?}), exhaustive min {} max {} (polished {:?})",
                    label(s),
                    operating.min,
                    operating.max,
                    operating.polished,
                    operating.candidates,
                    operating.domain,
                    exhaustive.min,
                    exhaustive.max,
                    exhaustive.polished
                ));
            }
        }
        println!(
            "audit {:?}: points={} largest={:.3e} at {}; over {AUDIT_NOTABLE:e}: {preset_notable}; {:.2} s",
            info.id,
            points.len(),
            preset_worst.0,
            preset_worst.1,
            preset_started.elapsed().as_secs_f64()
        );
        notable += preset_notable;
        if preset_worst.0 > worst.0 {
            worst = preset_worst;
        }
    }
    println!(
        "audit: largest {:.3e} at {}; over {AUDIT_NOTABLE:e}: {notable}",
        worst.0, worst.1
    );
    println!(
        "audit timing: points={compared} audit_s={:.2}",
        started.elapsed().as_secs_f64()
    );

    summary::record(Entry::at_most(
        "preset_scan.pruned_vs_exhaustive_max",
        "IMG-03",
        &format!(
            "largest |operating - exhaustive| of stats.min and stats.max over {compared} coarse scan points (clear field = 1); worst at {}",
            worst.1
        ),
        worst.0,
        STATS_EXTREMA_ABS,
        AUDIT_BASIS,
    ));
    assert_eq!(compared, expected, "not every scan point was compared");
    assert!(
        failures.is_empty(),
        "the operating path differs from the exhaustive refinement: {failures:#?}"
    );
}

#[test]
fn the_scan_points_are_deterministic_and_include_the_defaults() {
    for info in preset_catalog() {
        let a = scan_points(info.id, &info.controls);
        let b = scan_points(info.id, &info.controls);
        assert_eq!(a, b, "{:?}", info.id);
        assert!(a.len() <= MAX_POINTS_PER_PRESET);
        for c in &info.controls {
            let values = control_values(c);
            assert!(values.contains(&c.default), "{:?} {:?}", info.id, c.field);
            assert!(values.contains(&c.min) && values.contains(&c.max));
        }
    }
}

#[test]
fn the_ceiling_rule_rounds_up_to_a_tenth() {
    assert_eq!(raised_ceiling(1.0), 1.1);
    assert_eq!(raised_ceiling(1.3), 1.5);
    assert_eq!(raised_ceiling(1.2), 1.4);
}
