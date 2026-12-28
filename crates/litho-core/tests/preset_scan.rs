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
//! 상한 아래라는 단언은 기본 광학(C-08의 ICCAD-13 조건)에만 건다. 조명, NA, 디포커스를 바꾸면
//! 강도가 상한을 넘을 수 있고, 그때는 화면이 범례, 그래프, 통계로 알린다. 다른 광학의 몇 점에서 찾은
//! 최댓값은 통과 기준이 없는 보고 항목이다(`preset_scan.other_optics_max`).
//!
//! 스캔은 두 단계이고 난수를 쓰지 않는다. 첫째(거친 스캔)는 컨트롤마다 허용 범위의
//! 최소와 최대 사이를 로그 간격으로 나눈 8값(정수 nm로 반올림하고 기본값을 넣는다)의
//! 조합이다. 컨트롤이 둘인 프리셋은 검사기가 받는 조합만 쓰고 많아야 60점으로 솎는다.
//! 둘째(패턴 탐색)는 프리셋마다 거친 스캔점 가운데 `stats.max`가 가장 큰 세 점에서
//! 출발해 걸음을 64 nm에서 1 nm까지 줄이며 컨트롤 하나씩 움직여 더 밝은 쪽으로 간다.
//! 끝으로 코드 리뷰(01-REVIEW.md의 WR-01)가 찾은 점 하나를 계산하고, 거친 스캔점에서
//! 출발한 탐색만으로 그 점의 값 이상에 닿았는지 확인한다. 이 셋이 계산한 점 사이의
//! 치수는 보지 않으므로 여기서 나오는 최댓값은 범위 전체의 최댓값이라는 보장이 없다.
//! `lut.ts` 주석에 적힌 스캔 최댓값도 이 테스트가 읽어 스캔 결과와 비교한다.
//!
//! 요약 통계(C-13)에 대해서는 이 파일이 둘을 본다. 스캔 테스트가 계산하는 모든 점에서
//! 다듬기가 후보 상한에 닿지 않는지, 그리고 거친 스캔점 전부에서 운영 경로의 극값이
//! 전수 다듬기와 `STATS_EXTREMA_ABS` 안에서 같은지다. 허용 범위에는 상한에 닿는 치수도
//! 있어서, 그런 점 둘은 따로 값이 전수 다듬기와 같은지를 본다.
//!
//! 민감도는 화면의 색 번호(`lut.ts`의 `aerialIndex`)로 셋으로 나눠 본다. 두 영상의 모든
//! 픽셀이 색 번호 0인 점은 화면이 같으므로 뺀다. 보이지만 영상 전체가 색 한 칸보다
//! 어두운 점은 색 번호가 바뀌는 픽셀이 있어야 한다. 나머지는 절대 변화의 하한을 넘어야
//! 한다.

mod support;

use litho_core::{
    ControlSpec, Extrema, OpticsInput, ParamField, PresetId, Quality, Scenario, SimOutput,
    optics_catalog, preset_catalog, simulate_with_extrema, simulate_with_extrema_audit,
    simulate_with_sampler, validate,
};
use std::collections::BTreeMap;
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
/// Fewest display pixels whose colour index must change when a picture darker than one
/// colour step is still visible.
const DIM_CHANGED_PIXELS_MIN: usize = 1;
/// The line of `lut.ts` that `colour_index` repeats.
const LUT_INDEX_RULE: &str = "Math.round((v / AERIAL_DISPLAY_MAX) * 255)";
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

/// 최댓값과 순서 항목의 근거. 거친 스캔점에 패턴 탐색을 더한 스캔이다.
macro_rules! search_basis {
    () => {
        "다섯 프리셋의 허용 치수 범위를 로그 간격 8값(컨트롤마다)으로 훑고, 프리셋마다 가장 밝은 세 점에서 1 nm까지 좌표 패턴 탐색으로 좁힌 결정적 스캔. 그 사이의 모든 치수를 계산한 것은 아니다"
    };
}
const SEARCH_BASIS: &str = search_basis!();
/// 탐색이 알려진 점에 닿았는지를 보는 항목의 근거.
const PEAK_BASIS: &str = concat!(
    search_basis!(),
    ". 탐색 최댓값은 거친 스캔점에서 출발한 탐색이 멈춘 점들의 최댓값이고, 알려진 점은 탐색의 시작점으로도 탐색 최댓값에도 넣지 않았다"
);

/// 허용 범위 안에서 다듬기가 후보 상한에 닿는 점: 접점 배열의 (피치, CD) nm (IN-11).
/// 앞의 점은 영상 전체가 어두워(최대 2.3e-4) 다듬기를 아예 하지 않아도 절대 차가
/// `STATS_EXTREMA_ABS` 안에 든다. 뒤의 점은 약 120배 밝아(최대 2.8e-2) 그런 고장을 잡는다.
/// 어느 치수가 상한에 닿는지는 광원점 수에 달려 있다. 점 수를 바꾸면 C-13의 스윕을 다시 잰다.
const CAPPED_NM: [[f64; 2]; 2] = [[880.0, 10.0], [955.0, 35.0]];

/// 패턴 탐색의 걸음 크기(nm). 앞에서부터 차례로 쓴다.
const SEARCH_STEPS_NM: &[f64] = &[64.0, 32.0, 16.0, 8.0, 4.0, 2.0, 1.0];
/// 프리셋마다 탐색이 출발하는 거친 스캔점의 수.
const SEARCH_STARTS: usize = 3;
/// 탐색이 새로 계산할 수 있는 점의 수(다섯 프리셋의 합). 테스트의 실행 시간을 묶는다.
const SEARCH_CALLS_MAX: usize = 500;
/// 이보다 크게 밝아질 때만 탐색이 옮겨 간다.
const MOVE_GAIN: f64 = 1e-7;
/// 코드 리뷰(01-REVIEW.md, WR-01)가 거친 스캔점 밖에서 찾은 점: 접점 배열의 (피치, CD) nm.
const KNOWN_PEAK_PRESET: PresetId = PresetId::ContactArray;
const KNOWN_PEAK_NM: [f64; 2] = [1000.0, 590.0];
/// 탐색 최댓값에서 알려진 점의 값을 뺀 것의 하한. 측정값이 아니라 고정값이다.
const PEAK_GAP_FLOOR: f64 = -1e-6;
/// `lut.ts` 주석의 스캔 최댓값과 스캔 결과의 허용 차. 주석은 소수 셋째 자리까지 적고
/// 넷째 자리는 기계마다 다를 수 있다.
const LUT_COMMENT_ABS: f64 = 1e-3;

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

/// `lut.ts` 주석에서 `스캔 최댓값` 뒤에 처음 나오는 숫자.
fn scan_max_from_lut_comment() -> Option<f64> {
    let path = lut_path();
    let text =
        fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    let (_, after) = text.split_once("스캔 최댓값")?;
    let number: String = after
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|&c| c.is_ascii_digit() || c == '.')
        .collect();
    number.trim_end_matches('.').parse().ok()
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
    let mut s = Scenario::of(preset);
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

/// 화면의 색 번호. `lut.ts`의 `aerialIndex`와 같은 규칙이다. 그 파일의 식이 바뀌면
/// `the_colour_index_rule_is_the_one_of_lut_ts`가 실패한다.
fn colour_index(v: f32, ceiling: f64) -> u8 {
    if !v.is_finite() {
        return 0;
    }
    (f64::from(v) / ceiling * 255.0).round().clamp(0.0, 255.0) as u8
}

/// 모든 픽셀이 색 번호 0인가.
fn is_blank(o: &SimOutput, ceiling: f64) -> bool {
    o.aerial.iter().all(|&v| colour_index(v, ceiling) == 0)
}

/// 두 영상에서 색 번호가 다른 표시 픽셀의 수.
fn changed_pixels(a: &SimOutput, b: &SimOutput, ceiling: f64) -> usize {
    assert_eq!(a.aerial.len(), b.aerial.len());
    a.aerial
        .iter()
        .zip(&b.aerial)
        .filter(|&(&x, &y)| colour_index(x, ceiling) != colour_index(y, ceiling))
        .count()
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
    fn simulate(&mut self, s: &Scenario) -> (SimOutput, Extrema) {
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
        (out, extrema)
    }

    /// 계산하고, 계산한 모든 점에 같은 검사(유한, 음이 아님)를 한다.
    fn measure(&mut self, s: &Scenario) -> (SimOutput, Point) {
        let (out, extrema) = self.simulate(s);
        assert!(
            out.aerial.iter().all(|v| v.is_finite())
                && out.stats.min.is_finite()
                && out.stats.max.is_finite()
                && out.stats.center.is_finite(),
            "{}: non-finite value",
            label(s)
        );
        let point = Point {
            min: f64::from(out.stats.min),
            max: f64::from(out.stats.max),
            center: f64::from(out.stats.center),
            polished: extrema.polished,
            candidates: extrema.candidates,
        };
        assert!(
            point.min >= MIN_INTENSITY,
            "{}: min {:e}",
            label(s),
            point.min
        );
        (out, point)
    }
}

/// 한 점에서 기억해 두는 것.
#[derive(Clone, Copy)]
struct Point {
    min: f64,
    max: f64,
    center: f64,
    polished: [usize; 2],
    candidates: [usize; 2],
}

/// 계산한 점의 기억. 열쇠는 카탈로그에서의 프리셋 순번과 컨트롤 순서의 치수(정수 nm)다.
type Memo = BTreeMap<(usize, Vec<i64>), Point>;

fn key(preset_index: usize, values: &[f64]) -> (usize, Vec<i64>) {
    (preset_index, values.iter().map(|&v| v as i64).collect())
}

/// 시나리오의 치수를 컨트롤 순서로.
fn values_of(s: &Scenario, controls: &[ControlSpec]) -> Vec<f64> {
    controls
        .iter()
        .map(|c| {
            match c.field {
                ParamField::Pitch => s.pitch_nm,
                ParamField::Cd => s.cd_nm,
                ParamField::Gap => s.gap_nm,
                _ => unreachable!("unknown control"),
            }
            .expect("every scan point sets all of its controls")
        })
        .collect()
}

/// 거친 스캔, 패턴 탐색, 알려진 점에 걸친 극값. 값과 그 점이다.
struct Found {
    largest: (f64, String),
    smallest: (f64, String),
    /// `max(min - center, center - max)`의 가장 큰 값 (C-13).
    worst_order: (f64, String),
    /// 순서가 어긋난 점의 진단.
    worst_order_diagnostics: String,
}

impl Found {
    /// 같은 점을 다시 넣어도 결과가 같다.
    fn look(&mut self, s: &Scenario, p: &Point) {
        let order = (p.min - p.center).max(p.center - p.max);
        if order > self.worst_order.0 {
            self.worst_order = (order, label(s));
            self.worst_order_diagnostics =
                format!("polished {:?} of candidates {:?}", p.polished, p.candidates);
        }
        if p.max > self.largest.0 {
            self.largest = (p.max, label(s));
        }
        if p.min < self.smallest.0 {
            self.smallest = (p.min, label(s));
        }
    }
}

/// 기억에 있으면 그 값을, 없으면 계산한다. 새로 계산했는지를 함께 돌려준다.
fn evaluate(
    preset_index: usize,
    s: &Scenario,
    values: &[f64],
    memo: &mut Memo,
    timing: &mut Timing,
    found: &mut Found,
) -> (f64, bool) {
    let k = key(preset_index, values);
    let (point, new) = match memo.get(&k) {
        Some(&point) => (point, false),
        None => {
            let (_, point) = timing.measure(s);
            memo.insert(k, point);
            (point, true)
        }
    };
    found.look(s, &point);
    (point.max, new)
}

/// 좌표 패턴 탐색. `start`에서 출발해 멈춘 점의 치수와 `stats.max`를 돌려주고, 새로
/// 계산한 점의 수를 `calls`에 더한다. 값이 `MOVE_GAIN`보다 크게 커질 때만 옮기므로
/// 정수 격자에서 스스로 끝난다.
#[allow(clippy::too_many_arguments)]
fn climb(
    preset_index: usize,
    preset: PresetId,
    controls: &[ControlSpec],
    start: &[f64],
    memo: &mut Memo,
    timing: &mut Timing,
    found: &mut Found,
    calls: &mut usize,
) -> (Vec<f64>, f64) {
    let mut eval = |values: &[f64]| {
        let s = scenario_of(preset, controls, values);
        let (max, new) = evaluate(preset_index, &s, values, memo, timing, found);
        *calls += usize::from(new);
        max
    };
    let mut here = start.to_vec();
    let mut here_max = eval(&here);
    for &step in SEARCH_STEPS_NM {
        loop {
            let mut best: Option<(f64, Vec<f64>)> = None;
            for (i, c) in controls.iter().enumerate() {
                for direction in [1.0, -1.0] {
                    let mut next = here.clone();
                    next[i] = (next[i] + direction * step).clamp(c.min, c.max);
                    if next == here || !validate(&scenario_of(preset, controls, &next)).is_empty() {
                        continue;
                    }
                    let max = eval(&next);
                    if max > here_max + MOVE_GAIN && best.as_ref().is_none_or(|b| max > b.0) {
                        best = Some((max, next));
                    }
                }
            }
            let Some((max, next)) = best else { break };
            (here, here_max) = (next, max);
        }
    }
    (here, here_max)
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
    let mut found = Found {
        largest: (f64::NEG_INFINITY, String::new()),
        smallest: (f64::INFINITY, String::new()),
        worst_order: (f64::NEG_INFINITY, String::new()),
        worst_order_diagnostics: String::new(),
    };
    let mut least_sensitive = (f64::INFINITY, String::new());
    let mut per_preset = Vec::new();
    // 두 영상의 모든 픽셀이 색 번호 0인 점: (label, brightest pixel, relative change per nm of CD)
    let mut unseen: Vec<(String, f64, f64)> = Vec::new();
    // 보이지만 색 한 칸보다 어두운 점: (label, changed pixels, relative change per nm of CD)
    let mut dim: Vec<(String, usize, f64)> = Vec::new();
    let one_colour_step = ceiling / 255.0;
    let mut timing = Timing::default();
    let mut memo = Memo::new();
    // 프리셋별 거친 스캔점의 (stats.max, 치수), 스캔 순서.
    let mut coarse: Vec<Vec<(f64, Vec<f64>)>> = Vec::new();
    let started = Instant::now();

    for (preset_index, info) in preset_catalog().iter().enumerate() {
        let points = scan_points(info.id, &info.controls);
        assert!(
            points.len() >= 2,
            "{:?}: scan has only {} point(s)",
            info.id,
            points.len()
        );
        let mut preset_points = Vec::with_capacity(points.len());
        for s in &points {
            let (out, point) = timing.measure(s);
            found.look(s, &point);
            let values = values_of(s, &info.controls);
            memo.insert(key(preset_index, &values), point);
            preset_points.push((point.max, values));

            let neighbour = cd_neighbour(s);
            let (other, other_point) = timing.measure(&neighbour);
            memo.insert(
                key(preset_index, &values_of(&neighbour, &info.controls)),
                other_point,
            );
            let diff = max_abs_diff(&out, &other);
            // Only a pair that is colour index 0 everywhere is the same picture on screen.
            // A visible pair that never reaches one colour step cannot be asked for an
            // absolute change of the intensity; it must change the colour of a pixel.
            let brightest = brightest_pixel(&out).max(brightest_pixel(&other));
            if is_blank(&out, ceiling) && is_blank(&other, ceiling) {
                unseen.push((label(s), brightest, diff / brightest));
            } else if brightest < one_colour_step {
                let changed = changed_pixels(&out, &other, ceiling);
                dim.push((label(s), changed, diff / brightest));
            } else if diff < least_sensitive.0 {
                least_sensitive = (diff, label(s));
            }
            total += 1;
            if stat_change(&out, &other) >= STAT_CHANGE {
                changed += 1;
            }
        }
        let preset_max = preset_points
            .iter()
            .map(|p| p.0)
            .fold(f64::NEG_INFINITY, f64::max);
        per_preset.push(format!(
            "{:?}: {} points, max {:.4}",
            info.id,
            points.len(),
            preset_max
        ));
        coarse.push(preset_points);
    }
    println!(
        "scan timing: coarse calls={} coarse_s={:.2} slowest_ms={:.1} slowest_at={}",
        timing.calls,
        started.elapsed().as_secs_f64(),
        timing.slowest.as_secs_f64() * 1e3,
        timing.slowest_at
    );

    // 둘째 단계: 프리셋마다 가장 밝은 거친 스캔점에서 패턴 탐색을 한다.
    let search_started = Instant::now();
    let mut search_calls = Vec::new();
    // 접점 배열의 세 탐색이 멈춘 점 가운데 가장 밝은 것. 알려진 점은 들어가지 않는다.
    let mut search_peak = (f64::NEG_INFINITY, String::new());
    let mut search_report = Vec::new();
    for (preset_index, info) in preset_catalog().iter().enumerate() {
        let mut order: Vec<&(f64, Vec<f64>)> = coarse[preset_index].iter().collect();
        order.sort_by(|a, b| b.0.total_cmp(&a.0));
        let mut calls = 0usize;
        let mut preset_peak = (f64::NEG_INFINITY, String::new());
        for (start_max, start) in order.iter().take(SEARCH_STARTS).map(|p| (p.0, &p.1)) {
            let (end, end_max) = climb(
                preset_index,
                info.id,
                &info.controls,
                start,
                &mut memo,
                &mut timing,
                &mut found,
                &mut calls,
            );
            let at = label(&scenario_of(info.id, &info.controls, &end));
            search_report.push(format!(
                "search climb: from {} ({start_max:.6}) to {at} ({end_max:.6})",
                label(&scenario_of(info.id, &info.controls, start))
            ));
            if end_max > preset_peak.0 {
                preset_peak = (end_max, at);
            }
        }
        search_report.push(format!(
            "search {:?}: coarse max {:.6}, search max {:.6} at {}, new calls {calls}",
            info.id, order[0].0, preset_peak.0, preset_peak.1
        ));
        if info.id == KNOWN_PEAK_PRESET {
            search_peak = preset_peak;
        }
        search_calls.push((info.id, calls));
    }

    // 알려진 점은 다섯 프리셋의 탐색이 모두 끝난 뒤에 계산한다.
    let (known_index, known_info) = preset_catalog()
        .into_iter()
        .enumerate()
        .find(|(_, p)| p.id == KNOWN_PEAK_PRESET)
        .expect("the preset of the known point is in the catalog");
    let known = scenario_of(known_info.id, &known_info.controls, &KNOWN_PEAK_NM);
    assert!(validate(&known).is_empty(), "{}: not valid", label(&known));
    let (known_max, _) = evaluate(
        known_index,
        &known,
        &KNOWN_PEAK_NM,
        &mut memo,
        &mut timing,
        &mut found,
    );
    let new_search_calls: usize = search_calls.iter().map(|c| c.1).sum();
    println!(
        "scan timing: search calls={new_search_calls} search_s={:.2} total_s={:.2}",
        search_started.elapsed().as_secs_f64(),
        started.elapsed().as_secs_f64()
    );
    let Found {
        largest,
        smallest,
        worst_order,
        worst_order_diagnostics,
    } = found;

    println!(
        "scan polish: calls={} most_polished={} at {}",
        timing.calls, timing.most_polished, timing.most_polished_at
    );
    println!("scan: {}", per_preset.join("; "));
    for line in &search_report {
        println!("{line}");
    }
    println!("search: known point {} ({known_max:.6})", label(&known));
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
            "largest stats.max (band-limited tile maximum, C-13) over {total} coarse scan points, {new_search_calls} pattern-search points and 1 known point of five presets (clear field = 1); {:.4} at {}",
            largest.0, largest.1
        ),
        largest.0,
        SEARCH_BASIS,
    ));
    summary::record(Entry::at_most(
        "preset_scan.display_max_headroom",
        "IMG-03",
        "largest scan intensity at the default optics must stay below the colour ceiling AERIAL_DISPLAY_MAX (lut.ts)",
        largest.0,
        ceiling,
        SEARCH_BASIS,
    ));
    let peak_gap = search_peak.0 - known_max;
    summary::record(Entry::at_least(
        "preset_scan.search_reaches_known_peak",
        "IMG-03",
        &format!(
            "largest stats.max where the pattern searches from the three brightest coarse contact-array points stopped ({:.6} at {}) minus stats.max at the known point of the code review ({known_max:.6} at {})",
            search_peak.0,
            search_peak.1,
            label(&known)
        ),
        peak_gap,
        PEAK_GAP_FLOOR,
        PEAK_BASIS,
    ));
    summary::record(Entry::at_least(
        "preset_scan.field_sensitivity_min",
        "PHYS-05",
        &format!(
            "over the scan points whose brightest pixel is at least one colour step, the smallest max |ΔI| on the display grid for a 1 nm CD change; least sensitive: {}",
            least_sensitive.1
        ),
        least_sensitive.0,
        FIELD_SENSITIVITY_MIN,
        BASIS,
    ));
    let weakest_relative = unseen.iter().map(|p| p.2).fold(f64::INFINITY, f64::min);
    println!("scan: unseen points {unseen:?}");
    println!("scan: dim points {dim:?}");
    summary::record(Entry::report(
        "preset_scan.sub_visible_points",
        "PHYS-05",
        &format!(
            "scan points where every display pixel of both pictures (CD and CD changed by 1 nm) has colour index 0 (lut.ts), so the screen does not change; excluded from the sensitivity checks; their weakest relative intensity change per nm of CD is {weakest_relative:.2}"
        ),
        unseen.len() as f64,
        BASIS,
    ));
    let fewest_changed = dim
        .iter()
        .min_by_key(|p| p.1)
        .expect("the scan has visible points darker than one colour step");
    summary::record(Entry::at_least(
        "preset_scan.dim_point_changed_pixels_min",
        "PHYS-05",
        &format!(
            "over the {} visible scan points darker than one colour step, the fewest display pixels whose colour index changes for a 1 nm CD change; at {}",
            dim.len(),
            fewest_changed.0
        ),
        fewest_changed.1 as f64,
        DIM_CHANGED_PIXELS_MIN as f64,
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
            "largest max(min - center, center - max) over {total} coarse scan points, {new_search_calls} pattern-search points and 1 known point; worst at {}",
            worst_order.1
        ),
        worst_order.0,
        STATS_ORDER_SLACK,
        SEARCH_BASIS,
    ));

    assert!(
        new_search_calls <= SEARCH_CALLS_MAX,
        "the pattern search computed {new_search_calls} points, more than {SEARCH_CALLS_MAX}: {search_calls:?}"
    );
    assert!(
        worst_order.0 <= STATS_ORDER_SLACK,
        "stats order violated: {:.3e} at {}, {worst_order_diagnostics}",
        worst_order.0,
        worst_order.1
    );
    assert!(
        largest.0 < ceiling,
        "largest intensity {:.6} at {} with the default optics is not below \
         AERIAL_DISPLAY_MAX = {ceiling}: raise the constant to {:.1}",
        largest.0,
        largest.1,
        raised_ceiling(largest.0)
    );
    assert!(
        peak_gap >= PEAK_GAP_FLOOR,
        "the search stopped at {:.6} ({}), below the known point {known_max:.6} ({})",
        search_peak.0,
        search_peak.1,
        label(&known)
    );
    let stated = scan_max_from_lut_comment();
    assert!(
        stated.is_some_and(|v| (v - largest.0).abs() <= LUT_COMMENT_ABS),
        "the comment of lut.ts states the scan maximum as {stated:?}; write 스캔 최댓값 {:.3} ({})",
        largest.0,
        largest.1
    );
    let still: Vec<&String> = unseen
        .iter()
        .map(|p| (&p.0, p.2))
        .chain(dim.iter().map(|p| (&p.0, p.2)))
        .filter(|p| p.1 < 0.1)
        .map(|p| p.0)
        .collect();
    assert!(
        still.is_empty(),
        "a picture darker than one colour step does not react to a 1 nm CD change either: {still:?}"
    );
    assert!(
        dim.iter().all(|p| p.1 >= DIM_CHANGED_PIXELS_MIN),
        "a visible dim picture keeps every colour for a 1 nm CD change: {dim:?}"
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
fn points_at_the_polish_cap_still_match_the_exhaustive_refinement() {
    let mut worst = (f64::NEG_INFINITY, String::new());
    for [pitch, cd] in CAPPED_NM {
        let s = Scenario {
            pitch_nm: Some(pitch),
            cd_nm: Some(cd),
            ..Scenario::of(PresetId::ContactArray)
        };
        let (_, operating, exhaustive) = simulate_with_extrema_audit(&s)
            .unwrap_or_else(|v| panic!("{}: rejected {v:?}", label(&s)));
        // 상한에 닿지 않게 되면 이 점은 아무것도 지키지 않으므로 다른 점을 골라야 한다.
        assert!(
            operating.truncated,
            "{}: no longer capped, polished {:?} of {:?}",
            label(&s),
            operating.polished,
            operating.candidates
        );
        assert!(!exhaustive.truncated && exhaustive.polished == exhaustive.candidates);
        let diff = f64::from(
            (operating.min - exhaustive.min)
                .abs()
                .max((operating.max - exhaustive.max).abs()),
        );
        println!(
            "capped {}: diff {diff:.3e}, polished {:?} of {:?}, max {:.3e}",
            label(&s),
            operating.polished,
            operating.candidates,
            operating.max
        );
        if diff > worst.0 {
            worst = (diff, label(&s));
        }
    }
    summary::record(Entry::at_most(
        "preset_scan.capped_points_vs_exhaustive_max",
        "IMG-03",
        &format!(
            "largest |operating - exhaustive| of stats.min and stats.max over {} scenarios where the polish cap is hit; worst at {}",
            CAPPED_NM.len(),
            worst.1
        ),
        worst.0,
        STATS_EXTREMA_ABS,
        "다듬는 후보 수의 상한에 닿는 허용 치수에서의 전수 다듬기 비교. 앱 경로는 상한에 닿았는지를 보이지 않는다 (C-13)",
    ));
    assert!(worst.0 <= STATS_EXTREMA_ABS, "{}: {:e}", worst.1, worst.0);
}

/// 다른 광학에서 보는 콘택의 (피치, CD) nm. 셋째 치수는 카탈로그의 기본값이다.
const OTHER_OPTICS_HOLES_NM: [[f64; 2]; 2] = [[1000.0, 590.0], [600.0, 350.0]];
/// 안쪽 시그마가 있는 형태에서 바깥쪽보다 작게 두는 값.
const OTHER_OPTICS_RING_WIDTH: f64 = 0.10;

/// 다른 광학에서 시험하는 값: 여섯 형태, NA의 양 끝, 디포커스 0과 최댓값, σ_out의 최솟값과
/// 기본값. 값의 범위는 광학 카탈로그가 정한다.
fn other_optics() -> Vec<OpticsInput> {
    let mut out = Vec::new();
    for shape in optics_catalog().shapes {
        let spec = |field| shape.controls.iter().find(|c| c.field == field);
        let na = spec(ParamField::Na).expect("every shape has NA");
        let defocus = spec(ParamField::Defocus).expect("every shape has defocus");
        let sigma_out = spec(ParamField::SigmaOut).expect("every shape has sigma_out");
        for na in [na.min, na.max] {
            for defocus in [0.0, defocus.max] {
                for sigma_out in [sigma_out.min, sigma_out.default] {
                    out.push(OpticsInput {
                        shape: Some(shape.id),
                        na: Some(na),
                        defocus: Some(defocus),
                        sigma_out: Some(sigma_out),
                        sigma_in: spec(ParamField::SigmaIn)
                            .map(|_| sigma_out - OTHER_OPTICS_RING_WIDTH),
                        ..OpticsInput::default()
                    });
                }
            }
        }
    }
    out
}

/// 색 범위의 상한은 기본 광학에서 정한 것이다. 여기서는 다른 광학에서 얼마까지 밝아지는지를 몇
/// 점에서 보고만 한다. 통과 기준이 아니다.
#[test]
fn other_optics_are_reported_not_judged() {
    let sizes: Vec<[Option<f64>; 2]> = OTHER_OPTICS_HOLES_NM
        .iter()
        .map(|&[pitch, cd]| [Some(pitch), Some(cd)])
        .chain([[None, None]])
        .collect();
    let optics = other_optics();
    let mut largest = (f64::NEG_INFINITY, String::new());
    let mut above = 0usize;
    let mut points = 0usize;
    for o in &optics {
        for &[pitch_nm, cd_nm] in &sizes {
            let s = Scenario {
                pitch_nm,
                cd_nm,
                optics: *o,
                ..Scenario::of(PresetId::ContactArray)
            };
            let (out, _) = simulate_with_sampler(&s, Quality::Preview)
                .unwrap_or_else(|v| panic!("{}: rejected {v:?}", label(&s)));
            let max = f64::from(out.stats.max);
            points += 1;
            above += usize::from(max > display_max_from_lut());
            if max > largest.0 {
                largest = (
                    max,
                    format!(
                        "{}, {:?} sigma_out {:?} NA {:?} defocus {:?} nm",
                        label(&s),
                        o.shape.expect("every point sets a shape"),
                        o.sigma_out.expect("every point sets sigma_out"),
                        o.na.expect("every point sets NA"),
                        o.defocus.expect("every point sets defocus"),
                    ),
                );
            }
        }
    }
    println!(
        "other optics: points={points} above_ceiling={above} largest={:.6} at {}",
        largest.0, largest.1
    );
    assert!(largest.0.is_finite());
    summary::record(Entry::report(
        "preset_scan.other_optics_max",
        "IMG-03",
        &format!(
            "largest stats.max over {points} contact-array points away from the default optics, preview quality (clear field = 1); {above} of them exceed the colour ceiling; {:.4} at {}",
            largest.0, largest.1
        ),
        largest.0,
        "여섯 조명 형태, NA 0.60과 1.35, 디포커스 0과 200 nm, σ_out 최솟값과 기본값(안쪽 시그마는 0.10 작게), 콘택 세 치수의 점들만 본 것이다. 범위 전체의 최댓값이 아니고 통과 기준도 아니다",
    ));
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
fn the_colour_index_rule_is_the_one_of_lut_ts() {
    let path = lut_path();
    let text =
        fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    assert!(
        text.contains(LUT_INDEX_RULE),
        "lut.ts no longer computes the colour index as {LUT_INDEX_RULE}; update colour_index"
    );
    let ceiling = display_max_from_lut();
    let step = ceiling / 255.0;
    assert_eq!(colour_index((0.49 * step) as f32, ceiling), 0);
    assert_eq!(colour_index((0.51 * step) as f32, ceiling), 1);
    assert_eq!(colour_index(f32::NAN, ceiling), 0);
    assert_eq!(colour_index((2.0 * ceiling) as f32, ceiling), 255);
}

#[test]
fn the_ceiling_rule_rounds_up_to_a_tenth() {
    assert_eq!(raised_ceiling(1.0), 1.1);
    assert_eq!(raised_ceiling(1.3), 1.5);
    assert_eq!(raised_ceiling(1.2), 1.4);
}
