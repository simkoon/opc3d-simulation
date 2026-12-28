//! Independent f64 reference for the Abbe path. see docs/CONVENTIONS.md C-01, C-04, C-05, C-08
//!
//! This file shares no code with the engine: it does not import
//! `litho_core::imaging` or `litho_core::mask`, has its own complex arithmetic,
//! its own source quadrature and no FFT at all. The image is the direct sum
//!
//! ```text
//! I(x) = sum_s w_s |sum_m a_m P(f_m + s) exp(+2 pi i f_m . x)|^2 / sum_s w_s P(s)
//! ```
//!
//! With defocus the pupil is `P(f) = exp(i phi(|f|^2))` inside `|f| <= NA/lambda`
//! (C-05). The phase is evaluated for every `f_m + s` here, in a rationalized form
//! that is not the engine's expression and without its table.
//!
//! evaluated at explicit sample coordinates, so pixel-centre phases never
//! enter. The mask coefficients come from the edge-difference form
//! `(e^{-i w x0} - e^{-i w x1}) / (i w C)`, which is not the engine's `sinc` form.

use std::f64::consts::{PI, TAU};

/// Optical conditions as plain numbers (kept apart from the engine's type on purpose).
#[derive(Clone, Copy, Debug)]
pub struct Optics {
    pub lambda_nm: f64,
    pub na: f64,
    pub sigma_in: f64,
    pub sigma_out: f64,
    /// Defocus in nm, positive with the wafer beyond focus along the light.
    pub defocus_nm: f64,
    /// Index of the immersion liquid.
    pub immersion_n: f64,
}

impl Optics {
    /// 193 nm immersion (n = 1.44), NA 1.35, annular 0.7 / 0.9, in focus (D-10).
    pub const ICCAD13: Optics = Optics {
        lambda_nm: 193.0,
        na: 1.35,
        sigma_in: 0.7,
        sigma_out: 0.9,
        defocus_nm: 0.0,
        immersion_n: 1.44,
    };

    /// Pupil cutoff NA / lambda in cycles per nm.
    pub fn pupil_radius(&self) -> f64 {
        self.na / self.lambda_nm
    }

    /// `exp(i phi)` of a frequency with `|f|^2 = f2`, as `(re, im)`.
    ///
    /// `phi = (2 pi z / lambda) (sqrt(n^2 - lambda^2 f2) - n)`, written here as
    /// `-2 pi z lambda f2 / (sqrt(n^2 - lambda^2 f2) + n)`.
    fn defocus_factor(&self, f2: f64) -> (f64, f64) {
        let n = self.immersion_n;
        let root = (n * n - self.lambda_nm * self.lambda_nm * f2).sqrt();
        let phi = -TAU * self.defocus_nm * self.lambda_nm * f2 / (root + n);
        (phi.cos(), phi.sin())
    }
}

/// A rectangle of real transmission, edges in nm relative to the cell centre.
#[derive(Clone, Copy, Debug)]
pub struct RefRect {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
    pub value: f64,
}

/// A real-valued mask cell: background plus non-overlapping rectangles.
#[derive(Clone, Debug)]
pub struct RefMask {
    pub background: f64,
    pub rects: Vec<RefRect>,
    /// Cell size `(x, y)` in nm; the pattern repeats with this period.
    pub cell: (f64, f64),
}

/// One source point: frequency in cycles/nm and weight.
#[derive(Clone, Copy, Debug)]
pub struct Src {
    pub fx: f64,
    pub fy: f64,
    pub w: f64,
}

/// Equal-area ring midpoint quadrature of an annulus, `n_r` rings with `n_phi`
/// equally spaced angles each (all rings share one angular offset, unlike the
/// engine's staggered rings).
pub fn annular_points_f64(
    sigma_in: f64,
    sigma_out: f64,
    rp: f64,
    n_r: usize,
    n_phi: usize,
) -> Vec<Src> {
    let w = 1.0 / (n_r * n_phi) as f64;
    let mut v = Vec::with_capacity(n_r * n_phi);
    for j in 0..n_r {
        let r2 = sigma_in * sigma_in
            + (j as f64 + 0.5) / n_r as f64 * (sigma_out * sigma_out - sigma_in * sigma_in);
        let r = r2.sqrt() * rp;
        for k in 0..n_phi {
            let phi = TAU * (k as f64 + 0.5) / n_phi as f64;
            v.push(Src {
                fx: r * phi.cos(),
                fy: r * phi.sin(),
                w,
            });
        }
    }
    v
}

/// Fourier coefficient `k` of the indicator of `[x0, x1]` in a cell of length
/// `cell`, `(1/C) * integral e^{-i w x} dx` with `w = 2 pi k / C`, as `(re, im)`.
///
/// Computed from the two edges, `(e^{-i w x0} - e^{-i w x1}) / (i w C)`; for
/// `k = 0` it is the width over the cell length.
pub fn rect_coef_f64(k: i64, x0: f64, x1: f64, cell: f64) -> (f64, f64) {
    if k == 0 {
        return ((x1 - x0) / cell, 0.0);
    }
    let w = TAU * k as f64 / cell;
    // d = e^{-i w x0} - e^{-i w x1}
    let (d_re, d_im) = (
        (-w * x0).cos() - (-w * x1).cos(),
        (-w * x0).sin() - (-w * x1).sin(),
    );
    // Dividing by i multiplies by -i: (a + ib)(-i) = b - ia.
    let scale = 1.0 / (w * cell);
    (d_im * scale, -d_re * scale)
}

fn cmul(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
    (a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0)
}

/// One non-zero mask harmonic.
struct Harmonic {
    fx: f64,
    fy: f64,
    re: f64,
    im: f64,
}

/// Coefficients that can reach the pupil for some source point, i.e. `|f| <= rp (1 + sigma_out)`.
fn harmonics(mask: &RefMask, optics: &Optics) -> Vec<Harmonic> {
    let fmax = optics.pupil_radius() * (1.0 + optics.sigma_out);
    let (cx, cy) = mask.cell;
    let bx = (fmax * cx).ceil() as i64 + 1;
    let by = (fmax * cy).ceil() as i64 + 1;
    let mut out = Vec::new();
    for ky in -by..=by {
        for kx in -bx..=bx {
            let (fx, fy) = (kx as f64 / cx, ky as f64 / cy);
            if fx * fx + fy * fy > fmax * fmax * (1.0 + 1e-12) {
                continue;
            }
            let mut a = if kx == 0 && ky == 0 {
                (mask.background, 0.0)
            } else {
                (0.0, 0.0)
            };
            for r in &mask.rects {
                let x = rect_coef_f64(kx, r.x0, r.x1, cx);
                let y = rect_coef_f64(ky, r.y0, r.y1, cy);
                let t = cmul(x, y);
                a.0 += (r.value - mask.background) * t.0;
                a.1 += (r.value - mask.background) * t.1;
            }
            // Below f64 round-off of the edge-difference form; it cannot change
            // an intensity at the 1e-12 level.
            if a.0.hypot(a.1) > 1e-14 {
                out.push(Harmonic {
                    fx,
                    fy,
                    re: a.0,
                    im: a.1,
                });
            }
        }
    }
    out
}

/// Aerial intensity at explicit points `(x, y)` in nm from the cell centre,
/// clear field = 1, by direct summation over `sources` (no FFT).
pub fn aerial_at(
    mask: &RefMask,
    optics: &Optics,
    sources: &[Src],
    points: &[(f64, f64)],
) -> Vec<f64> {
    let rp2 = optics.pupil_radius().powi(2);
    let hs = harmonics(mask, optics);
    let np = points.len();

    // a_m e^{+2 pi i f_m . x_p} for every harmonic and point.
    let mut term_re = vec![0.0; hs.len() * np];
    let mut term_im = vec![0.0; hs.len() * np];
    for (h, hv) in hs.iter().enumerate() {
        for (p, &(x, y)) in points.iter().enumerate() {
            let phi = TAU * (hv.fx * x + hv.fy * y);
            let (re, im) = cmul((hv.re, hv.im), (phi.cos(), phi.sin()));
            term_re[h * np + p] = re;
            term_im[h * np + p] = im;
        }
    }

    let mut acc = vec![0.0; np];
    let mut denom = 0.0;
    let mut e_re = vec![0.0; np];
    let mut e_im = vec![0.0; np];
    // `harmonics` keeps only what a source inside `sigma_out` can see.
    let reach2 = rp2 * optics.sigma_out.powi(2) * (1.0 + 1e-9);
    for s in sources {
        assert!(
            s.fx * s.fx + s.fy * s.fy <= reach2,
            "a source point lies outside sigma_out"
        );
        if s.fx * s.fx + s.fy * s.fy <= rp2 {
            denom += s.w;
        }
        e_re.fill(0.0);
        e_im.fill(0.0);
        for (h, hv) in hs.iter().enumerate() {
            let (dx, dy) = (hv.fx + s.fx, hv.fy + s.fy);
            let f2 = dx * dx + dy * dy;
            if f2 > rp2 {
                continue;
            }
            // In focus the pupil is 1 and nothing is multiplied.
            if optics.defocus_nm == 0.0 {
                for p in 0..np {
                    e_re[p] += term_re[h * np + p];
                    e_im[p] += term_im[h * np + p];
                }
            } else {
                let phase = optics.defocus_factor(f2);
                for p in 0..np {
                    let t = cmul((term_re[h * np + p], term_im[h * np + p]), phase);
                    e_re[p] += t.0;
                    e_im[p] += t.1;
                }
            }
        }
        for p in 0..np {
            acc[p] += s.w * (e_re[p] * e_re[p] + e_im[p] * e_im[p]);
        }
    }
    if denom > 0.0 {
        for v in &mut acc {
            *v /= denom;
        }
    }
    acc
}

/// Area of the intersection of two discs of radii `r` and `big_r` whose
/// centres are `d` apart.
pub fn lens(r: f64, big_r: f64, d: f64) -> f64 {
    if d >= r + big_r {
        return 0.0;
    }
    if d <= (big_r - r).abs() {
        return PI * r.min(big_r).powi(2);
    }
    let a = ((d * d + r * r - big_r * big_r) / (2.0 * d * r)).clamp(-1.0, 1.0);
    let b = ((d * d + big_r * big_r - r * r) / (2.0 * d * big_r)).clamp(-1.0, 1.0);
    let k = (-d + r + big_r) * (d + r - big_r) * (d - r + big_r) * (d + r + big_r);
    r * r * a.acos() + big_r * big_r * b.acos() - 0.5 * k.max(0.0).sqrt()
}

/// Closed-form image of a bright-field line/space (chrome line of width `cd`
/// centred on the origin, period `pitch`) at `x` nm, for pitches where every
/// source point sees the 0th order and at most one first order
/// (`lambda/(NA pitch) > 1` and no second order; about 80 to 140 nm here).
///
/// `I(x) = a0^2 + 2 F1 (a1^2 + 2 a0 a1 cos(2 pi x / pitch))` with
/// `a0 = 1 - cd/pitch`, `a1 = -sin(pi cd/pitch)/pi` and `F1` the fraction of
/// the annular source whose +1 order passes the pupil (a lens area ratio).
pub fn two_beam_closed_form(pitch: f64, cd: f64, x: f64, optics: &Optics) -> f64 {
    let d = optics.lambda_nm / (pitch * optics.na);
    let a0 = 1.0 - cd / pitch;
    let a1 = -(PI * cd / pitch).sin() / PI;
    let theta = TAU * x / pitch;
    let (si, so) = (optics.sigma_in, optics.sigma_out);
    let f1 = (lens(so, 1.0, d) - lens(si, 1.0, d)) / (PI * (so * so - si * si));
    a0 * a0 + 2.0 * f1 * (a1 * a1 + 2.0 * a0 * a1 * theta.cos())
}
