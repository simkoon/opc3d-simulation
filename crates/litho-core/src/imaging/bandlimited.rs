//! 대역 제한 영상 객체. see docs/CONVENTIONS.md C-04, C-10
//!
//! 계산 격자의 표본으로 정방향 스펙트럼을 한 번만 만들고, 표시 격자 업샘플과
//! 임의의 점의 값을 그 스펙트럼에서 계산한다. 픽셀 중심 표본(C-04)을 따르고
//! 짝수 격자의 Nyquist 지수는 버린다(C-10).
//!
//! 타일 전체의 극값은 표시 격자의 표본에서 후보를 고른 뒤 같은 스펙트럼의
//! 삼각합을 직접 평가해 다듬는다. 다듬기의 길이 단위는 표시 픽셀이고 원점은
//! 타일 중심이다. 표시 픽셀 `(i, j)`의 중심은
//! `(j + 1/2 - dnx/2, i + 1/2 - dny/2)`다(C-04). 아래 설명은 최솟값 기준이고
//! 최댓값은 부호를 뒤집어 같은 절차를 쓴다.

use super::fft2::Fft2;
use rustfft::num_complex::{Complex32, Complex64};
use std::ops::Range;

/// 한 축의 모든 줄이 첫 줄과 이 값 안에서 같으면 그 축은 불변이다.
const INVARIANT_TOL: f32 = 1e-6;
/// 추정에서 2차식의 최소점을 쓰는 행렬식 하한(`hxx·hyy`에 대한 비).
const ESTIMATE_DET: f64 = 1e-6;
/// 다듬기에서 Newton 걸음을 쓰는 행렬식 하한(`hxx·hyy`에 대한 비).
const NEWTON_DET: f64 = 1e-9;
/// 후보 하나의 다듬기 상자 반폭(표시 픽셀).
const BOX_HALF: f64 = 2.0;
/// 한 걸음의 축별 상한(표시 픽셀). 곡률이 양수가 아닌 축은 이만큼 내려간다.
const STEP_CLIP: f64 = 0.5;
/// 두 축의 걸음이 모두 이보다 작으면 끝낸다(표시 픽셀).
const STEP_TOL: f64 = 1e-4;
/// 후보 하나의 최대 반복 수.
const MAX_ITERATIONS: usize = 16;
/// 값이 커진 걸음을 반으로 줄이는 최대 횟수.
const MAX_HALVINGS: usize = 3;

/// 타일 전체의 극값과 그것을 구한 과정의 진단. 배열은 `[최소, 최대]` 순이고
/// `domain`만 `[x, y]` 순이다.
#[non_exhaustive]
#[derive(Clone, Copy, Debug)]
pub struct Extrema {
    /// 최솟값. 표시 표본의 최솟값보다 크지 않다.
    pub min: f32,
    /// 최댓값. 표시 표본의 최댓값보다 작지 않다.
    pub max: f32,
    /// 표본에서 찾은 후보 수.
    pub candidates: [usize; 2],
    /// 다듬은 후보 수.
    pub polished: [usize; 2],
    /// 삼각합을 직접 평가한 횟수.
    pub evaluations: usize,
    /// 후보 수의 상한 때문에 다듬지 못한 후보가 남았다.
    pub truncated: bool,
    /// 후보를 찾은 지수의 수.
    pub domain: [usize; 2],
}

/// 한 점의 값, 기울기 `[x, y]`, 헤시안 `[xx, yy, xy]`.
#[derive(Clone, Copy, Debug)]
struct Jet {
    v: f64,
    g: [f64; 2],
    h: [f64; 3],
}

impl Jet {
    /// 부호를 곱한다. `-1`이면 최댓값 찾기가 최솟값 찾기가 된다.
    fn signed(self, sign: f64) -> Jet {
        Jet {
            v: sign * self.v,
            g: self.g.map(|g| sign * g),
            h: self.h.map(|h| sign * h),
        }
    }
}

/// 전체 삼각합을 f64로 직접 평가한다. 계수와 위상 규약은
/// [`BandLimited::sample`]과 같다.
struct Evaluator {
    hx: i64,
    hy: i64,
    /// 픽셀 중심 위상(C-04)을 되돌린 계수, row-major `[ky + hy][kx + hx]`.
    a: Vec<Complex64>,
    /// 지수 1이 표시 픽셀 하나에서 도는 위상 `[x, y]`.
    w: [f64; 2],
    /// 한 점의 x 방향 회전 인자. 평가마다 다시 채운다.
    turns: Vec<Complex64>,
    evaluations: usize,
}

impl Evaluator {
    fn new(band: &BandLimited, factor: usize) -> Self {
        let (nx, ny) = (band.nx, band.ny);
        let (hx, hy) = band.half_band();
        let mut a = Vec::with_capacity(((2 * hx + 1) * (2 * hy + 1)) as usize);
        for ky in -hy..=hy {
            for kx in -hx..=hx {
                let v = band.coefficient(kx, ky);
                let ang = -std::f64::consts::PI
                    * (kx as f64 * (1.0 / nx as f64 - 1.0) + ky as f64 * (1.0 / ny as f64 - 1.0));
                a.push(Complex64::new(v.re as f64, v.im as f64) * Complex64::from_polar(1.0, ang));
            }
        }
        Self {
            hx,
            hy,
            a,
            w: [nx, ny].map(|n| std::f64::consts::TAU / (n * factor) as f64),
            turns: vec![Complex64::new(0.0, 0.0); (2 * hx + 1) as usize],
            evaluations: 0,
        }
    }

    /// 타일 중심에서 잰 `(x, y)`(표시 픽셀)의 값과 미분. 행마다 x 방향 합을
    /// 먼저 접으므로 비용은 계수 수에 비례한다.
    fn at(&mut self, x: f64, y: f64) -> Jet {
        self.evaluations += 1;
        let [wx, wy] = self.w;
        for (turn, kx) in self.turns.iter_mut().zip(-self.hx..=self.hx) {
            *turn = Complex64::from_polar(1.0, wx * kx as f64 * x);
        }
        let (mut v, mut gx, mut gy) = (0.0, 0.0, 0.0);
        let (mut hxx, mut hyy, mut hxy) = (0.0, 0.0, 0.0);
        for (row, ky) in self
            .a
            .chunks_exact(self.turns.len())
            .zip(-self.hy..=self.hy)
        {
            let zero = Complex64::new(0.0, 0.0);
            let (mut s0, mut s1, mut s2) = (zero, zero, zero);
            for ((a, turn), kx) in row.iter().zip(&self.turns).zip(-self.hx..=self.hx) {
                let t = a * turn;
                let k = kx as f64;
                s0 += t;
                s1 += t * k;
                s2 += t * (k * k);
            }
            let k = ky as f64;
            let turn = Complex64::from_polar(1.0, wy * k * y);
            let (p0, p1, p2) = (s0 * turn, s1 * turn, s2 * turn);
            v += p0.re;
            gx -= p1.im;
            gy -= k * p0.im;
            hxx -= p2.re;
            hyy -= k * k * p0.re;
            hxy -= k * p1.re;
        }
        Jet {
            v,
            g: [wx * gx, wy * gy],
            h: [wx * wx * hxx, wy * wy * hyy, wx * wy * hxy],
        }
    }
}

/// 움직이지 않는 축을 기울기 0, 곡률 1, 교차항 0으로 바꾼다. 그러면 2x2 계산이
/// 남은 축의 1차원 계산이 되고 그 축의 걸음은 0이다.
fn restrict(mut g: [f64; 2], mut h: [f64; 3], free: [bool; 2]) -> ([f64; 2], [f64; 3]) {
    for axis in 0..2 {
        if !free[axis] {
            g[axis] = 0.0;
            h[axis] = 1.0;
            h[2] = 0.0;
        }
    }
    (g, h)
}

/// 헤시안이 양의 정부호면 2차식의 최소점까지의 걸음 `-H⁻¹g`.
fn newton(g: [f64; 2], h: [f64; 3], det_ratio: f64) -> Option<[f64; 2]> {
    let [a, c, b] = h;
    let det = a * c - b * b;
    (a > 0.0 && c > 0.0 && det > det_ratio * a * c)
        .then(|| [(b * g[1] - c * g[0]) / det, (b * g[0] - a * g[1]) / det])
}

/// 표본에서 고른 후보. 값은 부호를 곱한 것이다.
#[derive(Clone, Copy, Debug)]
struct Candidate {
    /// 후보 픽셀의 중심(표시 픽셀).
    centre: [f64; 2],
    /// 3 × 3 스텐실의 2차 맞춤이 가리키는 최소점까지의 걸음. 축마다 ±1로 자른다.
    p: [f64; 2],
}

impl Candidate {
    fn start(&self) -> [f64; 2] {
        [self.centre[0] + self.p[0], self.centre[1] + self.p[1]]
    }
}

/// 표시 격자의 표본과 움직일 수 있는 축.
struct Surface<'a> {
    display: &'a [f32],
    dnx: usize,
    dny: usize,
    /// `[x, y]`. `false`인 축은 불변이라 가운데 지수만 보고 움직이지 않는다.
    free: [bool; 2],
}

impl<'a> Surface<'a> {
    fn new(display: &'a [f32], dnx: usize, dny: usize) -> Self {
        assert_eq!(display.len(), dnx * dny, "display size mismatch");
        let first = &display[..dnx];
        let same = |a: f32, b: f32| (a - b).abs() <= INVARIANT_TOL;
        let y_invariant = display
            .chunks_exact(dnx)
            .all(|row| row.iter().zip(first).all(|(&a, &b)| same(a, b)));
        let x_invariant = display
            .chunks_exact(dnx)
            .all(|row| row.iter().all(|&v| same(v, row[0])));
        Self {
            display,
            dnx,
            dny,
            free: [!x_invariant, !y_invariant],
        }
    }

    /// 축 `axis`(0 = x)의 후보 영역. 불변인 축은 가운데 지수 하나, 아니면 전체.
    fn whole(&self, axis: usize) -> Range<usize> {
        let n = [self.dnx, self.dny][axis];
        if self.free[axis] {
            0..n
        } else {
            n / 2..n / 2 + 1
        }
    }

    /// 주기 경계로 감은 `(행 i + di, 열 j + dj)`의 표본에 부호를 곱한 값.
    fn value(&self, i: usize, j: usize, di: isize, dj: isize, sign: f64) -> f64 {
        let i = (i + self.dny).wrapping_add_signed(di) % self.dny;
        let j = (j + self.dnx).wrapping_add_signed(dj) % self.dnx;
        sign * f64::from(self.display[i * self.dnx + j])
    }

    /// 영역 안에서 8-이웃(불변 축 방향은 뺀다) 모두보다 크지 않은 점 전부.
    fn candidates(&self, region: &[Range<usize>; 2], sign: f64) -> Vec<Candidate> {
        let reach = self.free.map(isize::from);
        let mut out = Vec::new();
        for i in region[1].clone() {
            for j in region[0].clone() {
                let c = self.value(i, j, 0, 0, sign);
                let lowest = (-reach[1]..=reach[1])
                    .all(|di| (-reach[0]..=reach[0]).all(|dj| c <= self.value(i, j, di, dj, sign)));
                if lowest {
                    out.push(self.candidate(i, j, sign));
                }
            }
        }
        out
    }

    /// 중심 차분의 기울기와 헤시안으로 후보의 최소점을 추정한다.
    fn candidate(&self, i: usize, j: usize, sign: f64) -> Candidate {
        let at = |di, dj| self.value(i, j, di, dj, sign);
        let c = at(0, 0);
        let (l, r, d, u) = (at(0, -1), at(0, 1), at(-1, 0), at(1, 0));
        let cross = (at(1, 1) - at(1, -1) - at(-1, 1) + at(-1, -1)) / 4.0;
        let (g, h) = restrict(
            [(r - l) / 2.0, (u - d) / 2.0],
            [l - 2.0 * c + r, d - 2.0 * c + u, cross],
            self.free,
        );
        let joint = newton(g, h, ESTIMATE_DET);
        let p = joint
            .unwrap_or_else(|| [0, 1].map(|k| if h[k] > 0.0 { -g[k] / h[k] } else { 0.0 }))
            .map(|p| p.clamp(-1.0, 1.0));
        let centre = [
            j as f64 + 0.5 - self.dnx as f64 / 2.0,
            i as f64 + 0.5 - self.dny as f64 / 2.0,
        ];
        Candidate { centre, p }
    }
}

/// `start`에서 시작해 `centre ± 2` 픽셀 상자(불변 축은 0) 안에서 내려간다.
/// 본 값 가운데 가장 낮은 것(부호를 곱한 값)을 돌려준다.
fn polish(
    evaluator: &mut Evaluator,
    sign: f64,
    free: [bool; 2],
    centre: [f64; 2],
    start: [f64; 2],
) -> f64 {
    let half = free.map(|f| if f { BOX_HALF } else { 0.0 });
    let inside = |k: usize, v: f64| v.clamp(centre[k] - half[k], centre[k] + half[k]);
    let mut x = [inside(0, start[0]), inside(1, start[1])];
    let mut jet = evaluator.at(x[0], x[1]).signed(sign);
    let mut lowest = jet.v;
    for _ in 0..MAX_ITERATIONS {
        let (g, h) = restrict(jet.g, jet.h, free);
        let step = newton(g, h, NEWTON_DET).unwrap_or_else(|| {
            [0, 1].map(|k| {
                if h[k] > 0.0 {
                    -g[k] / h[k]
                } else if g[k] > 0.0 {
                    -STEP_CLIP
                } else {
                    STEP_CLIP
                }
            })
        });
        let mut d = [0, 1].map(|k| inside(k, x[k] + step[k].clamp(-STEP_CLIP, STEP_CLIP)) - x[k]);
        if d.iter().all(|d| d.abs() < STEP_TOL) {
            break;
        }
        let mut next = evaluator.at(x[0] + d[0], x[1] + d[1]).signed(sign);
        lowest = lowest.min(next.v);
        for _ in 0..MAX_HALVINGS {
            if next.v <= jet.v {
                break;
            }
            d = d.map(|d| d / 2.0);
            next = evaluator.at(x[0] + d[0], x[1] + d[1]).signed(sign);
            lowest = lowest.min(next.v);
        }
        if next.v > jet.v {
            break;
        }
        x = [x[0] + d[0], x[1] + d[1]];
        jet = next;
    }
    lowest
}

/// 다듬은 값(부호를 곱한 `[최소, 최대]`)을 표시 표본의 극값과 합친다. 결과는
/// 표본 극값보다 안쪽일 수 없다.
fn with_samples(display: &[f32], lowest: [f64; 2]) -> (f32, f32) {
    let min = display.iter().copied().fold(f32::INFINITY, f32::min);
    let max = display.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    (min.min(lowest[0] as f32), max.max(-lowest[1] as f32))
}

/// 한 영상의 대역 제한 보간. 스펙트럼은 [`BandLimited::new`]에서 한 번 만든다.
pub struct BandLimited {
    nx: usize,
    ny: usize,
    /// 정방향 계수, FFT 순서의 row-major `[ky][kx]`(C-02).
    c: Vec<Complex32>,
}

impl BandLimited {
    /// 실수 영상 `nx` x `ny`의 스펙트럼을 만든다.
    ///
    /// # Panics
    ///
    /// `i.len() != nx * ny`면 panic한다.
    pub fn new(i: &[f32], nx: usize, ny: usize) -> Self {
        assert_eq!(i.len(), nx * ny, "image size mismatch");
        let mut c: Vec<Complex32> = i.iter().map(|&v| Complex32::new(v, 0.0)).collect();
        Fft2::new(nx, ny).forward(&mut c);
        Self { nx, ny, c }
    }

    /// 대역 안 부호 있는 지수의 최댓값 `(hx, hy)`. 짝수 격자의 Nyquist는 빠진다.
    fn half_band(&self) -> (i64, i64) {
        (((self.nx - 1) / 2) as i64, ((self.ny - 1) / 2) as i64)
    }

    /// 부호 있는 지수 `(kx, ky)`의 계수.
    fn coefficient(&self, kx: i64, ky: i64) -> Complex32 {
        let (nx, ny) = (self.nx, self.ny);
        self.c[ky.rem_euclid(ny as i64) as usize * nx + kx.rem_euclid(nx as i64) as usize]
    }

    /// 각 축을 정수 `factor`배로 업샘플한다. 출력 픽셀 `j`의 중심은
    /// `-L/2 + (j + 1/2) * px / factor`다(C-04).
    ///
    /// # Panics
    ///
    /// `factor == 0`이면 panic한다.
    pub fn upsample(&self, factor: usize) -> Vec<f32> {
        assert!(factor > 0, "factor must be positive");
        let (nx, ny) = (self.nx, self.ny);
        let (mx, my) = (nx * factor, ny * factor);
        let mut d = vec![Complex32::new(0.0, 0.0); mx * my];
        let (hx, hy) = self.half_band();
        for ky in -hy..=hy {
            for kx in -hx..=hx {
                let src = self.coefficient(kx, ky);
                // 표본 원점을 입력 픽셀 중심에서 출력 픽셀 중심으로 옮긴다.
                let ang = std::f64::consts::PI
                    * (kx as f64 * (1.0 / mx as f64 - 1.0 / nx as f64)
                        + ky as f64 * (1.0 / my as f64 - 1.0 / ny as f64));
                let ph = Complex32::new(ang.cos() as f32, ang.sin() as f32);
                d[ky.rem_euclid(my as i64) as usize * mx + kx.rem_euclid(mx as i64) as usize] =
                    src * ph;
            }
        }
        Fft2::new(mx, my).inverse(&mut d);
        d.iter().map(|z| z.re).collect()
    }

    /// 타일 중심에서 잰 `(x_nm, y_nm)`의 보간값. 타일 크기는 `lx_nm` x `ly_nm`이다.
    pub fn sample(&self, lx_nm: f64, ly_nm: f64, x_nm: f64, y_nm: f64) -> f32 {
        let (nx, ny) = (self.nx, self.ny);
        let (hx, hy) = self.half_band();
        let mut sum = 0.0f64;
        for ky in -hy..=hy {
            for kx in -hx..=hx {
                let v = self.coefficient(kx, ky);
                // 픽셀 중심 위상(C-04)을 되돌린 뒤 (x, y)에서 합성한다.
                let ang = std::f64::consts::TAU
                    * (kx as f64 * x_nm / lx_nm + ky as f64 * y_nm / ly_nm)
                    - std::f64::consts::PI
                        * (kx as f64 * (1.0 / nx as f64 - 1.0)
                            + ky as f64 * (1.0 / ny as f64 - 1.0));
                sum += v.re as f64 * ang.cos() - v.im as f64 * ang.sin();
            }
        }
        sum as f32
    }

    /// 모든 후보를 다듬는 전수 경로의 극값. 검사용 기준 경로다.
    ///
    /// `display`는 같은 객체의 [`upsample`](Self::upsample)`(factor)` 결과다. 불변인
    /// 축만 가운데 지수 하나로 줄이고, 주기 축소, 건너뛰기, 이른 중단, 후보 수의
    /// 상한은 없다. 비용이 후보 수에 비례하고 입력에 따라 후보가 천 개를 넘을 수
    /// 있으므로 사용자 입력이 닿는 경로에 두지 않는다. 운영 경로(`simulate`와 WASM
    /// 경계)는 이 함수를 부르지 않는다.
    ///
    /// # Panics
    ///
    /// `display.len()`이 표시 격자의 크기 `(nx * factor) * (ny * factor)`와 다르면
    /// panic한다.
    pub fn extrema_exhaustive(&self, display: &[f32], factor: usize) -> Extrema {
        let surface = Surface::new(display, self.nx * factor, self.ny * factor);
        let region = [surface.whole(0), surface.whole(1)];
        let mut evaluator = Evaluator::new(self, factor);
        let mut lowest = [f64::INFINITY; 2];
        let mut candidates = [0; 2];
        for (side, sign) in [1.0, -1.0].into_iter().enumerate() {
            let list = surface.candidates(&region, sign);
            candidates[side] = list.len();
            for c in list {
                let v = polish(&mut evaluator, sign, surface.free, c.centre, c.start());
                lowest[side] = lowest[side].min(v);
            }
        }
        let (min, max) = with_samples(display, lowest);
        Extrema {
            min,
            max,
            candidates,
            polished: candidates,
            evaluations: evaluator.evaluations,
            truncated: false,
            domain: region.map(|r| r.len()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::imaging::{fourier_upsample, sample_bandlimited};
    use std::f64::consts::TAU;

    /// `upsample.rs` 단위 테스트의 해석해 픽스처와 같은 격자와 타일.
    const NX: usize = 54;
    const NY: usize = 30;
    const LX: f64 = 1890.0;
    const LY: f64 = 1050.0;

    fn truth(x: f64, y: f64) -> f64 {
        0.5 + 0.3 * (TAU * 3.0 * x / LX).cos() + 0.2 * (TAU * 2.0 * y / LY).cos()
    }

    /// `n` x `m` 격자의 픽셀 중심(C-04)에서 `f(x, y)`를 뜬다.
    fn sampled(nx: usize, ny: usize, lx: f64, ly: f64, f: impl Fn(f64, f64) -> f64) -> Vec<f32> {
        let mut v = vec![0.0f32; nx * ny];
        for iy in 0..ny {
            for ix in 0..nx {
                let x = -lx / 2.0 + (ix as f64 + 0.5) * lx / nx as f64;
                let y = -ly / 2.0 + (iy as f64 + 0.5) * ly / ny as f64;
                v[iy * nx + ix] = f(x, y) as f32;
            }
        }
        v
    }

    /// 값이 고르지 않은 작은 격자(결정적 의사 난수).
    fn uneven(n: usize) -> Vec<f32> {
        let mut s = 7u64;
        (0..n)
            .map(|_| {
                s = s
                    .wrapping_mul(6364136223846793005)
                    .wrapping_add(1442695040888963407);
                (s >> 33) as f32 / (1u64 << 31) as f32
            })
            .collect()
    }

    #[test]
    fn the_object_gives_the_bits_of_the_two_public_functions() {
        let cases = [
            (sampled(NX, NY, LX, LY, truth), NX, NY),
            (uneven(12 * 10), 12, 10),
        ];
        for (image, nx, ny) in &cases {
            let (nx, ny) = (*nx, *ny);
            let band = BandLimited::new(image, nx, ny);
            for factor in [1, 3, 4] {
                let a = band.upsample(factor);
                let b = fourier_upsample(image, nx, ny, factor);
                assert_eq!(a.len(), b.len());
                for (p, q) in a.iter().zip(&b) {
                    assert_eq!(p.to_bits(), q.to_bits(), "{nx}x{ny} x{factor}");
                }
            }
            for (x, y) in [(0.0, 0.0), (7.3, -11.1), (-640.2, 301.7)] {
                let a = band.sample(LX, LY, x, y);
                let b = sample_bandlimited(image, nx, ny, LX, LY, x, y);
                assert_eq!(a.to_bits(), b.to_bits(), "{nx}x{ny} ({x},{y})");
            }
        }
    }

    /// 표시 격자의 배율. 엔진의 `DISPLAY_UPSAMPLE`과 같다.
    const FACTOR: usize = 4;

    fn samples_min_max(v: &[f32]) -> (f32, f32) {
        v.iter()
            .fold((f32::INFINITY, f32::NEG_INFINITY), |(lo, hi), &v| {
                (lo.min(v), hi.max(v))
            })
    }

    #[test]
    fn the_evaluator_agrees_with_the_samples_and_its_own_differences() {
        let cases = [
            (sampled(NX, NY, LX, LY, truth), NX, NY),
            (uneven(12 * 10), 12, 10),
        ];
        for (image, nx, ny) in &cases {
            let (nx, ny) = (*nx, *ny);
            let band = BandLimited::new(image, nx, ny);
            let display = band.upsample(FACTOR);
            let (dnx, dny) = (nx * FACTOR, ny * FACTOR);
            let mut e = Evaluator::new(&band, FACTOR);
            for i in 0..dny {
                for j in 0..dnx {
                    let x = j as f64 + 0.5 - dnx as f64 / 2.0;
                    let y = i as f64 + 0.5 - dny as f64 / 2.0;
                    let got = e.at(x, y).v;
                    let want = f64::from(display[i * dnx + j]);
                    assert!((got - want).abs() < 2e-6, "({j},{i}): {got} vs {want}");
                }
            }
            let origin = f64::from(band.sample(LX, LY, 0.0, 0.0));
            assert!((e.at(0.0, 0.0).v - origin).abs() < 1e-7);

            let h = 1e-3;
            for (x, y) in [(0.0, 0.0), (3.3, -7.9), (-11.25, 5.5)] {
                let jet = e.at(x, y);
                let mut v = |a: f64, b: f64| e.at(x + a * h, y + b * h).v;
                let want_g = [
                    (v(1.0, 0.0) - v(-1.0, 0.0)) / (2.0 * h),
                    (v(0.0, 1.0) - v(0.0, -1.0)) / (2.0 * h),
                ];
                let want_h = [
                    (v(1.0, 0.0) - 2.0 * jet.v + v(-1.0, 0.0)) / (h * h),
                    (v(0.0, 1.0) - 2.0 * jet.v + v(0.0, -1.0)) / (h * h),
                    (v(1.0, 1.0) - v(1.0, -1.0) - v(-1.0, 1.0) + v(-1.0, -1.0)) / (4.0 * h * h),
                ];
                for (a, b) in jet.g.iter().zip(want_g) {
                    assert!((a - b).abs() < 1e-7, "gradient at ({x},{y}): {a} vs {b}");
                }
                for (a, b) in jet.h.iter().zip(want_h) {
                    assert!((a - b).abs() < 1e-7, "hessian at ({x},{y}): {a} vs {b}");
                }
            }
        }
    }

    /// `upsample.rs` 픽스처를 x로 3.7 nm, y로 -5.2 nm 옮긴 영상. 참 극값은 0과 1이다.
    fn shifted_cosines() -> BandLimited {
        let image = sampled(NX, NY, LX, LY, |x, y| truth(x - 3.7, y + 5.2));
        BandLimited::new(&image, NX, NY)
    }

    #[test]
    fn exhaustive_finds_the_analytic_extrema_of_shifted_cosines() {
        let band = shifted_cosines();
        // 배율 2에서는 표본 극값이 1e-4 넘게 틀린다. 배율 4에서는 이 이동량이면
        // 1.6e-5쯤이라 1e-5를 하한으로 둔다. 둘 다 허용 2e-6보다 크다.
        for (factor, off) in [(2, 1e-4), (FACTOR, 1e-5)] {
            let display = band.upsample(factor);
            let (lo, hi) = samples_min_max(&display);
            assert!(lo > off, "x{factor}: sample min {lo}");
            assert!(1.0 - hi > off, "x{factor}: sample max {hi}");
            let got = band.extrema_exhaustive(&display, factor);
            assert!(got.min.abs() < 2e-6, "x{factor}: min {}", got.min);
            assert!((got.max - 1.0).abs() < 2e-6, "x{factor}: max {}", got.max);
            assert!(!got.truncated);
            assert_eq!(got.domain, [NX * factor, NY * factor]);
            assert_eq!(got.polished, got.candidates);
        }
    }

    /// 두 골의 격자와 타일.
    const WELL_N: usize = 64;
    const WELL_L: f64 = 1000.0;

    /// 거의 같은 두 골. 첫 골(깊이 0.800)의 중심은 표시 픽셀 중심이고 둘째
    /// 골(깊이 0.801)의 중심은 x와 y로 약 `L/2` 떨어진 표시 픽셀 모서리다.
    /// `cos^48`의 고조파는 24까지라 격자 64에서 대역 제한이다. 돌려주는 점은 첫
    /// 골의 중심이다.
    fn two_wells() -> (BandLimited, f64) {
        let pixel = WELL_L / (WELL_N * FACTOR) as f64;
        let first = -63.5 * pixel;
        let second = first + WELL_L / 2.0 + 0.5 * pixel;
        let bump = |x: f64, y: f64| {
            let c = |d: f64| (std::f64::consts::PI * d / WELL_L).cos().powi(48);
            c(x) * c(y)
        };
        let image = sampled(WELL_N, WELL_N, WELL_L, WELL_L, |x, y| {
            1.0 - 0.800 * bump(x - first, y - first) - 0.801 * bump(x - second, y - second)
        });
        (BandLimited::new(&image, WELL_N, WELL_N), first)
    }

    #[test]
    fn exhaustive_finds_the_deeper_of_two_nearly_equal_wells() {
        let (band, first) = two_wells();
        let display = band.upsample(FACTOR);
        let dn = WELL_N * FACTOR;
        let (at, &lowest) = display
            .iter()
            .enumerate()
            .min_by(|a, b| a.1.total_cmp(b.1))
            .expect("non-empty image");
        // 표본 최솟점은 얕은 쪽 골에 있다.
        let centre = |k: usize| (k as f64 + 0.5 - dn as f64 / 2.0) * WELL_L / dn as f64;
        assert!((centre(at % dn) - first).abs() < 1e-9);
        assert!((centre(at / dn) - first).abs() < 1e-9);
        assert!((lowest - 0.2).abs() < 2e-6, "sample min {lowest}");
        let got = band.extrema_exhaustive(&display, FACTOR);
        assert!((got.min - 0.199).abs() < 2e-6, "min {}", got.min);
        assert!((got.max - 1.0).abs() < 2e-6, "max {}", got.max);
        assert!(!got.truncated);
    }

    /// 얕은 이중 우물의 계수 `b`. `b > 1/4`이면 `θ = 0`이 낮은 봉우리가 된다.
    const WELL_B: f64 = 0.25853;

    /// y 불변인 얕은 이중 우물. `θ`는 8번째 고조파이고 `θ = 0`은 타일 중심(표시
    /// 픽셀 모서리)이다.
    fn double_well() -> BandLimited {
        let image = sampled(WELL_N, WELL_N, WELL_L, WELL_L, |x, _| {
            let theta = TAU * 8.0 * x / WELL_L;
            0.5 + 0.05 * (-theta.cos() + WELL_B * (2.0 * theta).cos())
        });
        BandLimited::new(&image, WELL_N, WELL_N)
    }

    /// `cos θ = 1/(4b)`인 우물 바닥의 값.
    fn double_well_bottom() -> f64 {
        0.5 + 0.05 * (-1.0 / (8.0 * WELL_B) - WELL_B)
    }

    #[test]
    fn polish_walks_down_from_negative_curvature_to_the_well_bottom() {
        let band = double_well();
        let mut e = Evaluator::new(&band, FACTOR);
        assert!(
            e.at(0.3, 0.5).h[0] < 0.0,
            "start must have negative curvature"
        );
        let got = polish(&mut e, 1.0, [true, false], [0.5, 0.5], [0.3, 0.5]);
        assert!(
            (got - double_well_bottom()).abs() < 1e-7,
            "{got} vs {}",
            double_well_bottom()
        );

        let display = band.upsample(FACTOR);
        let all = band.extrema_exhaustive(&display, FACTOR);
        assert!((f64::from(all.min) - double_well_bottom()).abs() < 2e-6);
        assert_eq!(all.domain, [WELL_N * FACTOR, 1]);
        assert!(!all.truncated);
    }
}
