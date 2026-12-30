//! 대역 제한 영상의 인쇄 컨투어. see docs/CONVENTIONS.md C-13, C-16, C-17
//!
//! 표시 격자를 쓰지 않는다. 창 위의 격자 값을 스펙트럼에서 읽어 marching squares를 돌리고,
//! 교차점은 그 격자 변 위의 1차원 급수([`Folded`])에서 다듬는다.
//!
//! 격자 둘레에는 "레지스트 없음" 노드를 폭 0으로 한 겹 두른다. 그래서 모든 고리가 창
//! 안에서 닫힌다. 그 노드의 좌표는 창 변 위의 실제 노드와 같다.
//!
//! 고리는 격자 변의 번호로 잇고 좌표를 비교해 잇지 않는다. 모든 선분은 레지스트가 왼쪽이라
//! 넓이가 양수인 고리는 바깥, 음수인 고리는 구멍이다.

use super::{CONTOUR_MAX_NODES_PER_AXIS, CONTOUR_STEP_NM, Contours, Polygon, ResistState, Window};
use crate::imaging::bandlimited::{Fold, Folded};
use crate::{Axis, BandLimited, LithoError, ParamField};
use std::collections::HashMap;

/// 교차점 하나를 다듬는 최대 반복 수.
const MAX_ITERATIONS: usize = 8;
/// 걸음이 이보다 작으면 다듬기를 끝낸다(nm).
const STEP_TOL_NM: f64 = 1e-4;
/// 두 좌표가 모두 이 안에서 같은 이웃한 점은 하나다(nm). 폭 0 셀에서 생긴다.
const SAME_POINT_NM: f64 = 1e-9;
/// 이 넓이 이하의 고리는 한 점이나 선이 닿은 것이다(nm²).
const EMPTY_AREA_NM2: f64 = 1e-9;

/// `image`가 임계선 `level` 이하인 영역, 곧 `window`에 인쇄되는 레지스트(C-16, C-17).
///
/// `image`는 이미 흐린 영상이고 `lx_nm` x `ly_nm`은 그 타일이다. 격자 간격은
/// `min(CONTOUR_STEP_NM, max_step_nm)` 이하다. 간격의 두 배보다 가는 부분은 빠질 수 있다.
///
/// # Errors
///
/// 창이 잘못되면 [`LithoError::InvalidWindow`], `max_step_nm`이 0 이하거나 유한하지 않으면
/// [`LithoError::InvalidContourStep`], 한 축의 노드 수가 [`CONTOUR_MAX_NODES_PER_AXIS`]를
/// 넘으면 [`LithoError::GridTooLarge`]다. `level`이 유한하지 않으면 도즈의, 타일 길이가
/// 양의 유한한 값이 아니면 피치의 오류다.
pub fn extract(
    image: &BandLimited,
    lx_nm: f64,
    ly_nm: f64,
    window: Window,
    level: f64,
    max_step_nm: f64,
) -> Result<Contours, LithoError> {
    let window = Window::new(window.x0, window.x1, window.y0, window.y1)?;
    if !(max_step_nm.is_finite() && max_step_nm > 0.0) {
        return Err(LithoError::InvalidContourStep {
            step_nm: max_step_nm,
        });
    }
    if !level.is_finite() {
        // The level is the threshold over the dose (C-14).
        return Err(LithoError::NotFinite {
            field: ParamField::Dose,
        });
    }
    for tile in [lx_nm, ly_nm] {
        let field = ParamField::Pitch;
        if !tile.is_finite() {
            return Err(LithoError::NotFinite { field });
        }
        if tile <= 0.0 {
            return Err(LithoError::OutOfRange {
                field,
                value: tile,
                min: f64::MIN_POSITIVE,
                max: f64::MAX,
            });
        }
    }
    let step = max_step_nm.min(CONTOUR_STEP_NM);
    let xs = nodes(window.x0, window.x1, step)?;
    let ys = nodes(window.y0, window.y1, step)?;
    let values = image.grid_values(lx_nm, ly_nm, &xs, &ys);
    let value_range = values
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), &v| {
            (lo.min(v), hi.max(v))
        });
    let step_nm = ((window.x1 - window.x0) / (xs.len() - 1) as f64)
        .max((window.y1 - window.y0) / (ys.len() - 1) as f64);

    let grid = Grid {
        xs: &xs,
        ys: &ys,
        values: &values,
        level,
    };
    let rings = grid.rings(image, lx_nm, ly_nm);

    let mut lines = Vec::new();
    for ring in &rings {
        push_lines(ring, window, &mut lines);
    }
    let polygons = polygons(rings);
    let state = if polygons.is_empty() {
        ResistState::AllRemoved
    } else if lines.is_empty() {
        ResistState::AllResist
    } else {
        ResistState::Patterned
    };
    Ok(Contours {
        state,
        window,
        step_nm,
        lines,
        polygons,
        value_range,
    })
}

/// 줄 `line` 위의 `[from_nm, to_nm]`에서 레지스트가 남는(값이 `level` 이하인) 구간
/// `[from, to]`를 앞에서부터 차례로 준다(C-16, C-17).
///
/// [`CONTOUR_STEP_NM`] 이하 간격으로 읽어 안팎이 바뀌는 곳을 컨투어와 같은 방법으로 다듬는다.
/// 범위의 끝에서 이미 안이면 구간이 그 끝에서 시작하거나 끝난다. 간격보다 가는 부분은 빠질 수 있다.
///
/// # Errors
///
/// 범위가 유한하지 않거나 `to_nm <= from_nm`이면 [`LithoError::InvalidWindow`](폭이 0인 창),
/// `level`이 유한하지 않으면 도즈의 [`LithoError::NotFinite`], 읽는 점의 수가
/// [`CONTOUR_MAX_NODES_PER_AXIS`]를 넘으면 [`LithoError::GridTooLarge`]다.
pub fn intervals(
    line: &Folded,
    from_nm: f64,
    to_nm: f64,
    level: f64,
) -> Result<Vec<[f64; 2]>, LithoError> {
    if !((to_nm - from_nm).is_finite() && to_nm > from_nm) {
        return Err(LithoError::InvalidWindow {
            x0: from_nm,
            x1: to_nm,
            y0: 0.0,
            y1: 0.0,
        });
    }
    if !level.is_finite() {
        return Err(LithoError::NotFinite {
            field: ParamField::Dose,
        });
    }
    let ts = nodes(from_nm, to_nm, CONTOUR_STEP_NM)?;
    let mut out = Vec::new();
    let keep = |out: &mut Vec<[f64; 2]>, a: f64, b: f64| {
        if b - a > SAME_POINT_NM {
            out.push([a, b]);
        }
    };
    let mut last = (ts[0], line.value(ts[0]));
    let mut start = (last.1 <= level).then_some(last.0);
    for &t in &ts[1..] {
        let value = line.value(t);
        if (value <= level) != (last.1 <= level) {
            let end = crossing(line, (last.0, t), (last.1, value), level);
            match start.take() {
                Some(a) => keep(&mut out, a, end),
                None => start = Some(end),
            }
        }
        last = (t, value);
    }
    if let Some(a) = start {
        keep(&mut out, a, to_nm);
    }
    Ok(out)
}

/// `[from, to]`를 `step` 이하로 등분한 노드. 양 끝은 정확히 `from`과 `to`다.
fn nodes(from: f64, to: f64, step: f64) -> Result<Vec<f64>, LithoError> {
    let cells = ((to - from) / step).ceil().max(1.0);
    if cells >= CONTOUR_MAX_NODES_PER_AXIS as f64 {
        // The cast saturates for a count that does not fit.
        return Err(LithoError::grid_too_large(
            (cells as usize).saturating_add(1),
            CONTOUR_MAX_NODES_PER_AXIS,
        ));
    }
    let cells = cells as usize;
    let mut out: Vec<f64> = (0..=cells)
        .map(|i| from + (to - from) * i as f64 / cells as f64)
        .collect();
    out[cells] = to;
    Ok(out)
}

/// 창 위의 격자. 셀을 도는 번호 `(i, j)`는 테두리 링을 포함하므로 실제 노드는
/// `1..=xs.len()`, `1..=ys.len()`이다.
struct Grid<'a> {
    xs: &'a [f64],
    ys: &'a [f64],
    /// row-major `[j * xs.len() + i]`, 링 없이.
    values: &'a [f64],
    level: f64,
}

/// 격자 변 하나. 노드 `(i, j)`에서 x 또는 y 방향 다음 노드까지다.
#[derive(Clone, Copy)]
struct Edge {
    along: Axis,
    i: usize,
    j: usize,
}

impl Grid<'_> {
    /// 링을 포함한 한 축의 노드 수.
    fn width(&self) -> usize {
        self.xs.len() + 2
    }

    fn height(&self) -> usize {
        self.ys.len() + 2
    }

    fn is_ring(&self, i: usize, j: usize) -> bool {
        i == 0 || j == 0 || i == self.width() - 1 || j == self.height() - 1
    }

    fn position(&self, i: usize, j: usize) -> [f64; 2] {
        let real = |k: usize, v: &[f64]| v[k.saturating_sub(1).min(v.len() - 1)];
        [real(i, self.xs), real(j, self.ys)]
    }

    /// 실제 노드의 값.
    fn value(&self, i: usize, j: usize) -> f64 {
        self.values[(j - 1) * self.xs.len() + (i - 1)]
    }

    fn inside(&self, i: usize, j: usize) -> bool {
        !self.is_ring(i, j) && self.value(i, j) <= self.level
    }

    fn id(&self, edge: Edge) -> usize {
        let node = edge.j * self.width() + edge.i;
        2 * node + usize::from(edge.along == Axis::Y)
    }

    fn edge(&self, id: usize) -> Edge {
        let node = id / 2;
        Edge {
            along: if id % 2 == 0 { Axis::X } else { Axis::Y },
            i: node % self.width(),
            j: node / self.width(),
        }
    }

    /// 컨투어의 닫힌 고리. 점은 다듬은 교차점이다.
    fn rings(&self, image: &BandLimited, lx_nm: f64, ly_nm: f64) -> Vec<Vec<[f64; 2]>> {
        let rows = Fold::new(image, lx_nm, ly_nm, Axis::X);
        let columns = Fold::new(image, lx_nm, ly_nm, Axis::Y);
        let segments = self.segments(&rows);
        let by_start: HashMap<usize, usize> = segments
            .iter()
            .enumerate()
            .map(|(at, &(from, _))| (from, at))
            .collect();

        // One folded series per grid row and column, made when it is first needed.
        let mut along_x: Vec<Option<Folded>> = vec![None; self.ys.len()];
        let mut along_y: Vec<Option<Folded>> = vec![None; self.xs.len()];
        let mut point = |id: usize| -> [f64; 2] {
            let Edge { along, i, j } = self.edge(id);
            let (ni, nj) = match along {
                Axis::Y => (i, j + 1),
                _ => (i + 1, j),
            };
            // An edge to the ring has no length: the point is the node on the window edge.
            if self.is_ring(i, j) {
                return self.position(ni, nj);
            }
            if self.is_ring(ni, nj) {
                return self.position(i, j);
            }
            let ends = (self.value(i, j), self.value(ni, nj));
            let [x, y] = self.position(i, j);
            match along {
                Axis::Y => {
                    let line = along_y[i - 1].get_or_insert_with(|| columns.at(x));
                    [x, crossing(line, (y, self.ys[j]), ends, self.level)]
                }
                _ => {
                    let line = along_x[j - 1].get_or_insert_with(|| rows.at(y));
                    [crossing(line, (x, self.xs[i]), ends, self.level), y]
                }
            }
        };

        let mut visited = vec![false; segments.len()];
        let mut rings = Vec::new();
        for start in 0..segments.len() {
            let mut ring: Vec<[f64; 2]> = Vec::new();
            let mut at = start;
            while !visited[at] {
                visited[at] = true;
                let (from, to) = segments[at];
                let p = point(from);
                if ring.last().is_none_or(|&last| !same_point(last, p)) {
                    ring.push(p);
                }
                // Every crossed edge is left by one cell and entered by its neighbour.
                at = by_start[&to];
            }
            while ring.len() > 1 && same_point(ring[0], ring[ring.len() - 1]) {
                ring.pop();
            }
            if ring.len() >= 3 && signed_area(&ring).abs() > EMPTY_AREA_NM2 {
                rings.push(ring);
            }
        }
        rings
    }

    /// 셀마다의 선분 `(시작 변, 끝 변)`. 레지스트가 왼쪽이다. 셀 둘레를 반시계로 돌 때
    /// 안에서 밖으로 나가는 변에서 시작해 밖에서 안으로 들어오는 변에서 끝난다.
    fn segments(&self, rows: &Fold) -> Vec<(usize, usize)> {
        let mut out = Vec::new();
        for j in 0..self.height() - 1 {
            for i in 0..self.width() - 1 {
                // Corners and edges counter-clockwise from the lower left one.
                let inside = [
                    self.inside(i, j),
                    self.inside(i + 1, j),
                    self.inside(i + 1, j + 1),
                    self.inside(i, j + 1),
                ];
                if inside == [inside[0]; 4] {
                    continue;
                }
                let edges = [
                    Edge {
                        along: Axis::X,
                        i,
                        j,
                    },
                    Edge {
                        along: Axis::Y,
                        i: i + 1,
                        j,
                    },
                    Edge {
                        along: Axis::X,
                        i,
                        j: j + 1,
                    },
                    Edge {
                        along: Axis::Y,
                        i,
                        j,
                    },
                ];
                let exits = |k: usize| inside[k] && !inside[(k + 1) % 4];
                let enters = |k: usize| !inside[k] && inside[(k + 1) % 4];
                let saddle = (0..4).filter(|&k| exits(k)).count() == 2;
                // Two diagonal corners inside: the value at the centre says whether they
                // are joined. Cells to the ring cannot have this shape.
                let joined = saddle && {
                    let [x0, y0] = self.position(i, j);
                    let [x1, y1] = self.position(i + 1, j + 1);
                    rows.at((y0 + y1) / 2.0).value((x0 + x1) / 2.0) <= self.level
                };
                for k in (0..4).filter(|&k| exits(k)) {
                    let to = if !saddle {
                        (0..4).find(|&m| enters(m)).expect("a way back in")
                    } else if joined {
                        (k + 1) % 4
                    } else {
                        (k + 3) % 4
                    };
                    out.push((self.id(edges[k]), self.id(edges[to])));
                }
            }
        }
        out
    }
}

/// `line`이 `level`을 지나는 `[lo, hi]` 안의 점. 선형 보간에서 시작해 Newton으로 다듬고,
/// 걸음이 구간을 벗어나면 이분한다. `ends`는 두 끝의 값이고 하나만 `level` 이하다.
fn crossing(line: &Folded, (mut lo, mut hi): (f64, f64), ends: (f64, f64), level: f64) -> f64 {
    let lo_inside = ends.0 <= level;
    let mut t = lo + (hi - lo) * (level - ends.0) / (ends.1 - ends.0);
    for _ in 0..MAX_ITERATIONS {
        let (value, slope) = line.value_and_slope(t);
        let residual = value - level;
        if (residual <= 0.0) == lo_inside {
            lo = t;
        } else {
            hi = t;
        }
        // A zero slope gives an infinite or undefined step, which falls back to bisection.
        let newton = t - residual / slope;
        let next = if newton >= lo && newton <= hi {
            newton
        } else {
            (lo + hi) / 2.0
        };
        let done = (next - t).abs() < STEP_TOL_NM;
        t = next;
        if done {
            break;
        }
    }
    t
}

fn same_point(a: [f64; 2], b: [f64; 2]) -> bool {
    (a[0] - b[0]).abs() <= SAME_POINT_NM && (a[1] - b[1]).abs() <= SAME_POINT_NM
}

/// 반시계가 양수인 넓이.
fn signed_area(ring: &[[f64; 2]]) -> f64 {
    // Relative to the first vertex, so that far windows lose no digits.
    let o = ring[0];
    let twice: f64 = ring
        .windows(2)
        .map(|w| (w[0][0] - o[0]) * (w[1][1] - o[1]) - (w[1][0] - o[0]) * (w[0][1] - o[1]))
        .sum();
    twice / 2.0
}

/// 선분의 두 끝이 같은 창 변 위에 있는가.
fn on_window_edge(a: [f64; 2], b: [f64; 2], w: Window) -> bool {
    [(0, w.x0), (0, w.x1), (1, w.y0), (1, w.y1)]
        .iter()
        .any(|&(axis, side)| a[axis] == side && b[axis] == side)
}

/// 고리에서 창 변 위의 선분을 뺀 조각을 `out`에 더한다. 뺄 것이 없으면 고리를 닫아 담는다.
fn push_lines(ring: &[[f64; 2]], window: Window, out: &mut Vec<Vec<[f64; 2]>>) {
    let n = ring.len();
    let segment = |k: usize| (ring[k % n], ring[(k + 1) % n]);
    let dropped = |k: usize| {
        let (a, b) = segment(k);
        on_window_edge(a, b, window)
    };
    let Some(first) = (0..n).find(|&k| dropped(k)) else {
        let mut closed = ring.to_vec();
        closed.push(ring[0]);
        out.push(closed);
        return;
    };
    // Start after a dropped segment and end on it, so that no piece is split in two.
    let mut run: Vec<[f64; 2]> = Vec::new();
    for k in first + 1..=first + n {
        if dropped(k) {
            if !run.is_empty() {
                out.push(std::mem::take(&mut run));
            }
        } else {
            let (a, b) = segment(k);
            if run.is_empty() {
                run.push(a);
            }
            run.push(b);
        }
    }
}

/// 짝홀 규칙.
fn contains(ring: &[[f64; 2]], p: [f64; 2]) -> bool {
    let mut inside = false;
    let mut a = ring[ring.len() - 1];
    for &b in ring {
        if (a[1] > p[1]) != (b[1] > p[1])
            && p[0] < a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0])
        {
            inside = !inside;
        }
        a = b;
    }
    inside
}

/// 고리를 바깥 고리와 구멍으로 나누고, 구멍을 그것을 담는 가장 작은 바깥 고리에 붙인다.
fn polygons(rings: Vec<Vec<[f64; 2]>>) -> Vec<Polygon> {
    let mut out = Vec::new();
    let mut areas = Vec::new();
    let mut boxes = Vec::new();
    let mut holes = Vec::new();
    for ring in rings {
        let area = signed_area(&ring);
        if area > 0.0 {
            boxes.push(ring.iter().fold(
                [
                    f64::INFINITY,
                    f64::NEG_INFINITY,
                    f64::INFINITY,
                    f64::NEG_INFINITY,
                ],
                |[x0, x1, y0, y1], &[x, y]| [x0.min(x), x1.max(x), y0.min(y), y1.max(y)],
            ));
            areas.push(area);
            out.push(Polygon {
                outer: ring,
                holes: Vec::new(),
            });
        } else {
            holes.push(ring);
        }
    }
    for hole in holes {
        // The middle of an edge: a vertex may touch another ring where a node is at the level.
        let p = [
            (hole[0][0] + hole[1][0]) / 2.0,
            (hole[0][1] + hole[1][1]) / 2.0,
        ];
        let owner = (0..out.len())
            .filter(|&k| {
                let [x0, x1, y0, y1] = boxes[k];
                (x0..=x1).contains(&p[0]) && (y0..=y1).contains(&p[1]) && contains(&out[k].outer, p)
            })
            .min_by(|&a, &b| areas[a].total_cmp(&areas[b]));
        debug_assert!(owner.is_some(), "a hole without an outer ring");
        if let Some(k) = owner {
            out[k].holes.push(hole);
        }
    }
    out
}
