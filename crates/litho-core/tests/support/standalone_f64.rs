//! 고립 패턴의 f64 기준. 타일도 FFT도 없다. see docs/CONVENTIONS.md C-01, C-05, C-08
//!
//! `reference_f64.rs`는 타일의 주파수 `m/L`에서 합을 구하므로 옆 타일의 패턴까지 푼다. 여기는
//! 마스크의 연속 스펙트럼을 퓨필 전체에서 적분하므로 패턴 하나만 있는 영상이다.
//!
//! 광원점 `s`의 장은, 크기가 1인 `exp(-2 pi i s.x)`를 빼면
//!
//! ```text
//! E(x) = P(s) exp(2 pi i s.x) - sum_rect int_{|v| <= NA/lambda} R(v - s) P(v) exp(2 pi i v.x) dv
//! ```
//!
//! 이다. 첫 항은 밝은 바탕, `R`은 크롬 직사각형의 푸리에 변환, `P(v) = exp(i phi(|v|^2))`는
//! 퓨필이다. 적분은 가우스-르장드르 구적이다. y는 `v_y = rp sin(t)`의 `t`로, x는 그 높이의
//! 현을 따라 적분한다.
//!
//! 엔진의 스펙트럼, 퓨필, FFT, 광원점 코드를 하나도 쓰지 않는다. 광원의 구적점도 여기서
//! 따로 만든다. 크롬의 자리는 부르는 쪽이 준다.

use std::f64::consts::{FRAC_PI_2, PI, TAU};

type C = (f64, f64);

fn cmul(a: C, b: C) -> C {
    (a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0)
}

fn turn(turns: f64) -> C {
    let (sin, cos) = (TAU * turns).sin_cos();
    (cos, sin)
}

/// 광학 조건. 길이는 nm, 각도는 도다.
#[derive(Clone, Copy, Debug)]
pub struct Light {
    /// 극의 축. 비어 있으면 고리 전체다.
    pub axes_deg: &'static [f64],
    /// 극 하나의 전체 열림각. 고리에서는 읽지 않는다.
    pub angle_deg: f64,
    pub sigma_in: f64,
    pub sigma_out: f64,
    pub na: f64,
    pub defocus_nm: f64,
}

const LAMBDA_NM: f64 = 193.0;
const IMMERSION_N: f64 = 1.44;

impl Light {
    fn rp(&self) -> f64 {
        self.na / LAMBDA_NM
    }

    /// `exp(i phi)`. `(2 pi z / lambda)(sqrt(n^2 - lambda^2 f2) - n)`를 유리화한 꼴이다.
    fn phase(&self, f2: f64) -> C {
        if self.defocus_nm == 0.0 {
            return (1.0, 0.0);
        }
        let root = (IMMERSION_N * IMMERSION_N - LAMBDA_NM * LAMBDA_NM * f2).sqrt();
        turn(-self.defocus_nm * LAMBDA_NM * f2 / (root + IMMERSION_N))
    }

    /// 넓이가 같은 칸의 중점. 모두 무게가 같다. 약 `count`개를 준다.
    fn points(&self, count: usize) -> Vec<C> {
        let (axes, span) = if self.axes_deg.is_empty() {
            (&[0.0][..], 360.0)
        } else {
            (self.axes_deg, self.angle_deg)
        };
        let span = f64::to_radians(span);
        let per_axis = (count / axes.len()) as f64;
        let mid = (self.sigma_in + self.sigma_out) / 2.0;
        let aspect = (self.sigma_out - self.sigma_in) / (mid * span);
        let rings = ((per_axis * aspect).sqrt().round() as usize).max(4);
        let angles = (per_axis / rings as f64).round() as usize;
        let mut out = Vec::with_capacity(axes.len() * rings * angles);
        for axis in axes {
            for i in 0..rings {
                let (a, b) = (self.sigma_in.powi(2), self.sigma_out.powi(2));
                let r = (a + (b - a) * (i as f64 + 0.5) / rings as f64).sqrt() * self.rp();
                for k in 0..angles {
                    let t = axis.to_radians() + span * ((k as f64 + 0.5) / angles as f64 - 0.5);
                    out.push((r * t.cos(), r * t.sin()));
                }
            }
        }
        out
    }
}

/// `[-1, 1]`의 가우스-르장드르 마디와 무게.
fn gauss(n: usize) -> Vec<C> {
    (0..n)
        .map(|i| {
            let mut x = (PI * (i as f64 + 0.75) / (n as f64 + 0.5)).cos();
            loop {
                let (mut p0, mut p1) = (1.0, x);
                for k in 2..=n {
                    let k = k as f64;
                    (p0, p1) = (p1, ((2.0 * k - 1.0) * x * p1 - (k - 1.0) * p0) / k);
                }
                let slope = n as f64 * (x * p1 - p0) / (x * x - 1.0);
                let step = p1 / slope;
                x -= step;
                if step.abs() < 1e-15 {
                    return (x, 2.0 / ((1.0 - x * x) * slope * slope));
                }
            }
        })
        .collect()
}

/// 구간 `[a, b]`의 푸리에 변환 `int exp(-2 pi i f x) dx`.
fn interval(f: f64, (a, b): (f64, f64)) -> C {
    let (half, centre) = ((b - a) / 2.0, (a + b) / 2.0);
    let z = TAU * f * half;
    let sinc = if z.abs() < 1e-6 {
        1.0 - z * z / 6.0
    } else {
        z.sin() / z
    };
    let (re, im) = turn(-f * centre);
    ((b - a) * sinc * re, (b - a) * sinc * im)
}

/// 광원점을 나눠 여러 스레드에서 더한다. `add`는 한 점의 세기를 더하고 장의 무게를 돌려준다.
fn sum_over_sources(points: &[C], len: usize, add: impl Fn(C, &mut [f64]) + Sync) -> Vec<f64> {
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get());
    let chunk = points.len().div_ceil(threads);
    let mut image = vec![0.0; len];
    std::thread::scope(|scope| {
        let add = &add;
        let parts: Vec<_> = points
            .chunks(chunk)
            .map(|part| {
                scope.spawn(move || {
                    let mut acc = vec![0.0; len];
                    part.iter().for_each(|&s| add(s, &mut acc));
                    acc
                })
            })
            .collect();
        for part in parts {
            for (o, v) in image.iter_mut().zip(part.join().expect("reference thread")) {
                *o += v / points.len() as f64;
            }
        }
    });
    image
}

/// 고립된 크롬 선(폭 `cd`, x = 0 중심, y로 끝없음)의 세기. clear field = 1.
pub fn line_image(cd: f64, light: &Light, count: usize, xs: &[f64]) -> Vec<f64> {
    let rp = light.rp();
    let nodes = gauss(64);
    sum_over_sources(&light.points(count), xs.len(), |(sx, sy), acc| {
        let half = (rp * rp - sy * sy).sqrt();
        let base = light.phase(sx * sx + sy * sy);
        // 선은 y로 변하지 않으므로 빛의 y 주파수는 광원점의 것 그대로다.
        let terms: Vec<(f64, C)> = nodes
            .iter()
            .map(|&(u, w)| {
                let v = u * half;
                let r = interval(v - sx, (-cd / 2.0, cd / 2.0));
                let p = light.phase(v * v + sy * sy);
                let a = cmul(r, p);
                (v, (a.0 * w * half, a.1 * w * half))
            })
            .collect();
        for (o, &x) in acc.iter_mut().zip(xs) {
            let mut e = cmul(base, turn(sx * x));
            for &(v, a) in &terms {
                let t = cmul(a, turn(v * x));
                e = (e.0 - t.0, e.1 - t.1);
            }
            *o += e.0 * e.0 + e.1 * e.1;
        }
    })
}

/// 밝은 바탕에 놓인 크롬 직사각형 `[x0, y0, x1, y1]`들의 세기, `[iy][ix]`. clear field = 1.
pub fn plane_image(
    chrome: &[[f64; 4]],
    light: &Light,
    count: usize,
    xs: &[f64],
    ys: &[f64],
    (nodes_x, nodes_y): (usize, usize),
) -> Vec<f64> {
    let rp = light.rp();
    let (nx, ny) = (xs.len(), ys.len());
    /// 한 높이의 현.
    struct Chord {
        vy: f64,
        /// `(v_x, 무게 P(v) dv)`
        nodes: Vec<(f64, C)>,
        /// `exp(2 pi i v_x x)`, `[마디][ix]`
        to_x: Vec<C>,
        /// `exp(2 pi i v_y y)`
        to_y: Vec<C>,
    }
    let gx = gauss(nodes_x);
    let chords: Vec<Chord> = gauss(nodes_y)
        .into_iter()
        .map(|(u, w)| {
            let (sin, cos) = (u * FRAC_PI_2).sin_cos();
            let (vy, half) = (rp * sin, rp * cos);
            let dy = w * FRAC_PI_2 * half;
            let nodes: Vec<_> = gx
                .iter()
                .map(|&(q, wq)| {
                    let vx = q * half;
                    let p = light.phase(vx * vx + vy * vy);
                    let a = wq * half * dy;
                    (vx, (p.0 * a, p.1 * a))
                })
                .collect();
            let to_x = nodes
                .iter()
                .flat_map(|&(vx, _)| xs.iter().map(move |x| turn(vx * x)))
                .collect();
            let to_y = ys.iter().map(|y| turn(vy * y)).collect();
            Chord {
                vy,
                nodes,
                to_x,
                to_y,
            }
        })
        .collect();
    sum_over_sources(&light.points(count), nx * ny, |(sx, sy), acc| {
        let base = light.phase(sx * sx + sy * sy);
        let mut field: Vec<C> = ys
            .iter()
            .flat_map(|y| xs.iter().map(move |x| cmul(base, turn(sx * x + sy * y))))
            .collect();
        let mut row = vec![(0.0, 0.0); nx];
        for chord in &chords {
            for [x0, y0, x1, y1] in chrome {
                let r = interval(chord.vy - sy, (*y0, *y1));
                row.fill((0.0, 0.0));
                for (&(vx, p), to_x) in chord.nodes.iter().zip(chord.to_x.chunks_exact(nx)) {
                    let a = cmul(p, interval(vx - sx, (*x0, *x1)));
                    for (o, &t) in row.iter_mut().zip(to_x) {
                        let v = cmul(a, t);
                        *o = (o.0 + v.0, o.1 + v.1);
                    }
                }
                for (line, &t) in field.chunks_exact_mut(nx).zip(&chord.to_y) {
                    let b = cmul(r, t);
                    for (e, &v) in line.iter_mut().zip(&row) {
                        let d = cmul(v, b);
                        *e = (e.0 - d.0, e.1 - d.1);
                    }
                }
            }
        }
        for (o, e) in acc.iter_mut().zip(&field) {
            *o += e.0 * e.0 + e.1 * e.1;
        }
    })
}
