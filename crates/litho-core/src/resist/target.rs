//! 타깃 레이아웃의 윤곽: 그려진 도형(크롬, 콘택은 구멍)의 가장자리. see docs/CONVENTIONS.md
//! C-07, C-17
//!
//! 도형은 [`mask_of`]의 사각형이고 치수를 여기서 다시 적지 않는다. 컨투어와 같이 창 변 위의
//! 선분은 내지 않는다(C-17): 창 안에서 닫히는 윤곽은 첫 점을 끝에 한 번 더 담고, 창에서 잘린
//! 윤곽은 열린 꺾은선으로 나뉜다. 마스크 셀을 가로지르는 도형(밀집 L/S, 고립 라인)은 그
//! 방향으로 끝이 없다. 주기 프리셋은 창을 덮도록 셀을 되풀이한다.

use super::{CONTOUR_MAX_NODES_PER_AXIS, CONTOUR_STEP_NM, Window};
use crate::mask::Rect;
use crate::presets::is_periodic;
use crate::{PresetId, Scenario, mask_of};
use std::ops::RangeInclusive;

/// 닫힌 고리. 첫 점을 끝에 되풀이하지 않고, 변은 축에 나란하며 반시계로 돈다.
type Ring = Vec<[f64; 2]>;

/// `window`에 드는 타깃 윤곽(웨이퍼 nm, y는 위쪽이 양수).
///
/// 시나리오가 검사를 통과하지 못하거나, 창이 잘못됐거나, 창의 한 변이 컨투어가 받는 가장 긴
/// 변(16384 nm)을 넘으면 비어 있다.
pub fn target_outlines(s: &Scenario, window: Window) -> Vec<Vec<[f64; 2]>> {
    let longest = CONTOUR_STEP_NM * (CONTOUR_MAX_NODES_PER_AXIS - 1) as f64;
    let Ok(window) = Window::new(window.x0, window.x1, window.y0, window.y1) else {
        return Vec::new();
    };
    if window.x1 - window.x0 > longest || window.y1 - window.y0 > longest {
        return Vec::new();
    }
    let Ok(mask) = mask_of(s) else {
        return Vec::new();
    };
    let (cell_x, cell_y) = mask.cell_nm();
    let rings: Vec<Ring> = match s.preset {
        PresetId::LShape => vec![l_union(mask.rects())],
        _ => mask
            .rects()
            .iter()
            .map(|r| corners(r, (cell_x, cell_y), window))
            .collect(),
    };

    let mut out = Vec::new();
    for ring in &rings {
        let (along_x, along_y) = if is_periodic(s.preset) {
            (
                repeats(ring, 0, cell_x, (window.x0, window.x1)),
                repeats(ring, 1, cell_y, (window.y0, window.y1)),
            )
        } else {
            (0..=0, 0..=0)
        };
        for j in along_y {
            for i in along_x.clone() {
                let shift = [i as f64 * cell_x, j as f64 * cell_y];
                let moved: Ring = ring
                    .iter()
                    .map(|&[x, y]| [x + shift[0], y + shift[1]])
                    .collect();
                push_clipped(&moved, window, &mut out);
            }
        }
    }
    out
}

/// 사각형의 네 꼭짓점. 셀을 가로지르는 방향은 창 밖까지 늘여 그 방향의 끝이 없게 한다.
fn corners(r: &Rect, (cell_x, cell_y): (f64, f64), window: Window) -> Ring {
    let span = |low: f64, high: f64, cell: f64, from: f64, to: f64| {
        if high - low >= cell {
            (from - 1.0, to + 1.0)
        } else {
            (low, high)
        }
    };
    let (x0, x1) = span(r.x0, r.x1, cell_x, window.x0, window.x1);
    let (y0, y1) = span(r.y0, r.y1, cell_y, window.y0, window.y1);
    vec![[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
}

/// L 형상의 합집합 육각형. `layout()`의 순서대로 세로 팔과 그 아래의 가로 팔이고, 둘은
/// 왼쪽 변을 맞추고 가로 팔의 윗변에서 맞닿는다.
fn l_union(rects: &[Rect]) -> Ring {
    let [vertical, horizontal] = rects else {
        unreachable!("the L shape has two arms");
    };
    debug_assert!(horizontal.y1 == vertical.y0 && horizontal.x0 == vertical.x0);
    vec![
        [horizontal.x0, horizontal.y0],
        [horizontal.x1, horizontal.y0],
        [horizontal.x1, horizontal.y1],
        [vertical.x1, vertical.y0],
        [vertical.x1, vertical.y1],
        [vertical.x0, vertical.y1],
    ]
}

/// `axis` 방향으로 주기 `period`만큼 옮긴 복사본 가운데 `[from, to]`에 닿는 것의 번호.
fn repeats(ring: &Ring, axis: usize, period: f64, (from, to): (f64, f64)) -> RangeInclusive<i64> {
    let (low, high) = ring
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(low, high), p| {
            (low.min(p[axis]), high.max(p[axis]))
        });
    // A shape that runs across the whole window is not repeated along that axis.
    if low < from && high > to {
        return 0..=0;
    }
    ((from - high) / period).ceil() as i64..=((to - low) / period).floor() as i64
}

/// 축에 나란한 선분 `a → b`의 창 안 부분. 창 밖이거나 창 변 위면 없다.
fn clip(a: [f64; 2], b: [f64; 2], w: Window) -> Option<[[f64; 2]; 2]> {
    let sides = [(w.x0, w.x1), (w.y0, w.y1)];
    let along = usize::from(a[0] == b[0]);
    let (low, high) = sides[1 - along];
    if !(a[1 - along] > low && a[1 - along] < high) {
        return None;
    }
    let (from, to) = sides[along];
    let (mut p, mut q) = (a, b);
    p[along] = a[along].clamp(from, to);
    q[along] = b[along].clamp(from, to);
    (p[along] != q[along]).then_some([p, q])
}

/// 고리의 창 안 부분을 이어진 조각마다 하나의 꺾은선으로 `out`에 더한다. 하나도 잘리지
/// 않으면 첫 점을 끝에 되풀이해 닫는다.
fn push_clipped(ring: &[[f64; 2]], window: Window, out: &mut Vec<Vec<[f64; 2]>>) {
    let n = ring.len();
    let parts: Vec<Option<[[f64; 2]; 2]>> = (0..n)
        .map(|k| clip(ring[k], ring[(k + 1) % n], window))
        .collect();
    // Whether a polyline starts with the part `k`: the part before it does not lead into it.
    let starts = |k: usize| {
        parts[k].is_some_and(|[a, _]| parts[(k + n - 1) % n].is_none_or(|[_, b]| b != a))
    };
    let Some(first) = (0..n).find(|&k| starts(k)) else {
        // Either nothing of the ring is in the window or all of it.
        if parts[0].is_some() {
            let mut closed = ring.to_vec();
            closed.push(ring[0]);
            out.push(closed);
        }
        return;
    };
    let mut run: Vec<[f64; 2]> = Vec::new();
    for k in (first..first + n).map(|k| k % n) {
        if starts(k) && !run.is_empty() {
            out.push(std::mem::take(&mut run));
        }
        if let Some([a, b]) = parts[k] {
            if run.is_empty() {
                run.push(a);
            }
            run.push(b);
        }
    }
    if !run.is_empty() {
        out.push(run);
    }
}
