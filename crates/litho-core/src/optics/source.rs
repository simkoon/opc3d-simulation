//! Source shapes and their quadrature. see docs/CONVENTIONS.md C-08
//!
//! Source points are real-valued frequencies, not snapped to the tile's FFT
//! grid, so the tile size never quantizes sigma or NA.

use super::OpticalConditions;
use serde::{Deserialize, Serialize};

/// Illumination shape. Shape and direction are one value, so a combination that does not
/// exist (a diagonal dipole) cannot be written.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum SourceShape {
    /// A disc of radius `sigma_out`.
    Conventional,
    /// A ring between `sigma_in` and `sigma_out`.
    Annular,
    /// Two poles on the x axis.
    DipoleX,
    /// Two poles on the y axis.
    DipoleY,
    /// Four poles on the axes (C-quad).
    Cquad,
    /// Four poles on the diagonals (Quasar).
    Quasar,
}

impl SourceShape {
    /// Directions of the pole centres in degrees, counter-clockwise from +x.
    /// Empty for the shapes without poles.
    pub fn pole_axes_deg(self) -> &'static [f64] {
        match self {
            Self::Conventional | Self::Annular => &[],
            Self::DipoleX => &[0.0, 180.0],
            Self::DipoleY => &[90.0, 270.0],
            Self::Cquad => &[0.0, 90.0, 180.0, 270.0],
            Self::Quasar => &[45.0, 135.0, 225.0, 315.0],
        }
    }

    /// Whether the shape has an inner radius. A conventional source starts at the centre.
    pub fn has_sigma_in(self) -> bool {
        self != Self::Conventional
    }
}

/// One point of the discretized source in pupil-plane frequency (cycles/nm).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SourcePoint {
    /// x frequency.
    pub fx: f64,
    /// y frequency.
    pub fy: f64,
    /// Quadrature weight; the weights of one source sum to 1.
    pub w: f64,
}

// Source points of the final image, by what the mask needs. They are the counts asked of
// `source_points`, which returns about as many. Each was chosen at the test points of
// `tests/optics.rs` (module `quadrature`, C-12); the comment gives the largest error
// measured there with that count, against the same engine with far more points. Between
// the test points nothing was measured.

/// Masks that do not vary along y: dense lines and spaces and the isolated line.
///
/// Largest error 2.2e-3: dense L/S pitch 152, conventional 0.95, NA 1.35, in focus. A wide
/// disc converges slowly: the same condition gave 3.6e-3 against twice the reference count.
pub const SOURCES_LINE: usize = 6144;
/// Contact arrays with a pitch up to [`CONTACT_FINE_PITCH_MAX_NM`].
///
/// Largest error 2.1e-3: pitch 264 CD 198, conventional 0.95, NA 1.35, in focus.
pub const SOURCES_CONTACT_FINE: usize = 12_288;
/// Contact arrays with a larger pitch, where one unit cell costs much more.
///
/// Largest error 3.8e-3: pitch 594 CD 446, conventional 0.95, NA 0.60, in focus.
pub const SOURCES_CONTACT_COARSE: usize = 6144;
/// Largest contact-array pitch in nm that takes [`SOURCES_CONTACT_FINE`].
pub const CONTACT_FINE_PITCH_MAX_NM: f64 = 480.0;
/// Masks that vary along x and y on the isolated tile: line end and L shape.
///
/// Largest error 3.5e-3: L width 90, conventional 0.95, NA 1.35, defocus 200 nm.
pub const SOURCES_2D: usize = 1152;

// Source points of the preview, the image shown while a setting is being dragged (P-02).
// Only the masks whose final image is too slow to follow a drag have one. The error is
// measured against the final image, not against a dense solve (C-12, `PREVIEW_ABS`).

/// Preview of a contact array, at any pitch.
///
/// Largest error against the final image 1.9e-2: pitch 414 CD 311, ring 0/0.95, NA 1.35,
/// defocus 200 nm.
pub const SOURCES_CONTACT_PREVIEW: usize = 768;
/// Preview of the line end and the L shape.
///
/// Largest error against the final image 1.6e-2: L width 90, conventional 0.95, NA 1.35,
/// defocus 200 nm. 144 points missed the limit of `PREVIEW_ABS` there (2.4e-2).
pub const SOURCES_2D_PREVIEW: usize = 192;

/// Equal-area ring midpoint quadrature of an annulus `[sigma_in, sigma_out]`.
///
/// Ring `j` has radius `sqrt(sin^2 + (j + 1/2)/n_r (sout^2 - sin^2))` and its
/// angles are offset by half a step on odd rings. `n_phi` must be a multiple
/// of 4 so the point set is closed under x flip, y flip and transpose.
///
/// # Panics
///
/// Panics if `n_phi` is not a multiple of 4 or `n_r` is 0 (caller invariants).
pub fn annular_points(
    sigma_in: f64,
    sigma_out: f64,
    n_r: usize,
    n_phi: usize,
    rp: f64,
) -> Vec<SourcePoint> {
    assert!(n_r > 0, "n_r must be positive");
    assert!(n_phi % 4 == 0, "n_phi must be a multiple of 4");
    let w = 1.0 / (n_r * n_phi) as f64;
    let mut v = Vec::with_capacity(n_r * n_phi);
    for j in 0..n_r {
        let r2 = sigma_in.powi(2)
            + (j as f64 + 0.5) / n_r as f64 * (sigma_out.powi(2) - sigma_in.powi(2));
        let r = r2.sqrt();
        let offset = 0.5 + if j % 2 == 1 { 0.5 } else { 0.0 };
        for k in 0..n_phi {
            let phi = std::f64::consts::TAU * (k as f64 + offset) / n_phi as f64;
            v.push(SourcePoint {
                fx: r * rp * phi.cos(),
                fy: r * rp * phi.sin(),
                w,
            });
        }
    }
    v
}

/// Source points of the illumination in `optics`, about `count` of them.
///
/// Conventional and annular sources are [`annular_points`] with
/// `round(sqrt(count / 5.33))` rings. A pole source gives every pole `count / poles`
/// points, on rings whose number follows the aspect ratio of the pole (radial width over
/// arc length):
///
/// `rings = round(sqrt(1.7 (count / poles) (sigma_out - sigma_in) / (sigma_mid theta)))`,
///
/// with `sigma_mid` the mean of the two sigmas and `theta` the opening angle in radians,
/// kept between 2 and half the points of a pole. The default shape (0.70/0.90, 35 deg)
/// gets the same number as `round(sqrt(0.7 count / poles))`; other shapes do not. With
/// that fixed rule a narrow pole over a wide band (dipole X, 0.30/0.95, 15 deg) still
/// missed dense L/S by up to 7.8e-3 at 6144 points, while following the ratio the same
/// number of points kept every condition that was looked at below 4e-3.
///
/// The number of points returned is close to `count`, not equal to it.
pub fn source_points(optics: &OpticalConditions, count: usize) -> Vec<SourcePoint> {
    let shape = optics.shape;
    let (sigma_in, sigma_out) = (optics.inner_sigma(), optics.sigma_out);
    let rp = optics.pupil_radius();
    if shape.pole_axes_deg().is_empty() {
        let rings = ((count as f64 / 5.33).sqrt().round() as usize).max(1);
        let angles = 4 * (count / rings / 4).max(1);
        return annular_points(sigma_in, sigma_out, rings, angles, rp);
    }
    pole_points(shape, sigma_in, sigma_out, optics.pole_angle_deg, count, rp)
}

/// Poles: equal-area rings, midpoints in angle inside each pole.
///
/// Even rings hold `n` points and odd rings `n + 1`, both centred on the pole axis, so the
/// rings are staggered and the set stays closed under the flips. (Offsetting odd rings by
/// half a step, as the full ring does, would break the flip symmetry of a pole.) Every
/// ring has the same total weight.
fn pole_points(
    shape: SourceShape,
    sigma_in: f64,
    sigma_out: f64,
    pole_angle_deg: f64,
    count: usize,
    rp: f64,
) -> Vec<SourcePoint> {
    let axes = shape.pole_axes_deg();
    let per_pole = count / axes.len();
    let theta = pole_angle_deg.to_radians();
    let sigma_mid = (sigma_in + sigma_out) / 2.0;
    let aspect = (sigma_out - sigma_in) / (sigma_mid * theta);
    let rings = ((1.7 * per_pole as f64 * aspect).sqrt().round() as usize)
        .min(per_pole / 2)
        .max(2);
    let n = (per_pole / rings).max(1);
    let mut v = Vec::with_capacity(axes.len() * (rings * n + rings / 2));
    for j in 0..rings {
        let r2 = sigma_in.powi(2)
            + (j as f64 + 0.5) / rings as f64 * (sigma_out.powi(2) - sigma_in.powi(2));
        let r = r2.sqrt() * rp;
        let on_ring = n + j % 2;
        let w = 1.0 / (rings * axes.len() * on_ring) as f64;
        for k in 0..on_ring {
            // (2k + 1 - count) is an exact integer, so the angles on the two sides of the
            // axis are exact negatives of each other.
            let delta = theta * ((2 * k + 1) as f64 - on_ring as f64) / (2 * on_ring) as f64;
            let (u, t) = (r * delta.cos(), r * delta.sin());
            for &axis in axes {
                // Turning by whole quarter turns only swaps and negates the two numbers,
                // so the poles are exact images of each other.
                let quarters = (axis / 90.0).floor();
                let (mut x, mut y) = if axis - 90.0 * quarters == 0.0 {
                    (u, t)
                } else {
                    let h = std::f64::consts::FRAC_1_SQRT_2;
                    (h * (u - t), h * (u + t))
                };
                for _ in 0..quarters as usize {
                    (x, y) = (-y, x);
                }
                v.push(SourcePoint { fx: x, fy: y, w });
            }
        }
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pts() -> (Vec<SourcePoint>, f64) {
        let rp = 1.35 / 193.0;
        (annular_points(0.7, 0.9, 12, 64, rp), rp)
    }

    #[test]
    fn count_and_weight_sum() {
        let (p, _) = pts();
        assert_eq!(p.len(), 768);
        // Neumaier-compensated sum: the property under test is that the stored
        // weights add up to 1, not how a naive left-to-right sum rounds.
        let (mut s, mut c) = (0.0f64, 0.0f64);
        for q in &p {
            let t = s + q.w;
            c += if s.abs() >= q.w.abs() {
                (s - t) + q.w
            } else {
                (q.w - t) + s
            };
            s = t;
        }
        assert!((s + c - 1.0).abs() < 1e-15, "sum = {}", s + c);
    }

    #[test]
    fn radii_within_annulus() {
        let (p, rp) = pts();
        for q in &p {
            let r = q.fx.hypot(q.fy);
            assert!(r > 0.7 * rp && r < 0.9 * rp, "r/rp = {}", r / rp);
        }
    }

    fn contains(p: &[SourcePoint], fx: f64, fy: f64, tol: f64) -> bool {
        p.iter()
            .any(|q| (q.fx - fx).abs() < tol && (q.fy - fy).abs() < tol)
    }

    #[test]
    fn closed_under_flips_and_transpose() {
        let (p, rp) = pts();
        let tol = 1e-12 * rp;
        for q in &p {
            assert!(contains(&p, -q.fx, q.fy, tol), "x flip");
            assert!(contains(&p, q.fx, -q.fy, tol), "y flip");
            assert!(contains(&p, q.fy, q.fx, tol), "transpose");
        }
    }

    #[test]
    fn isolated_source_has_144_points() {
        let p = annular_points(0.7, 0.9, 6, 24, 1.35 / 193.0);
        assert_eq!(p.len(), 144);
    }

    #[test]
    #[should_panic]
    fn n_phi_must_be_multiple_of_four() {
        let _ = annular_points(0.7, 0.9, 4, 10, 0.007);
    }
}
