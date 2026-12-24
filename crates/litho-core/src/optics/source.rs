//! Annular source quadrature. see docs/CONVENTIONS.md C-08
//!
//! Source points are real-valued frequencies, not snapped to the tile's FFT
//! grid, so the tile size never quantizes sigma or NA.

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

/// Rings for periodic presets.
pub const SOURCE_RINGS_PERIODIC: usize = 12;
/// Angles per ring for periodic presets (S = 768).
pub const SOURCE_ANGLES_PERIODIC: usize = 64;
/// Rings for isolated presets.
pub const SOURCE_RINGS_ISOLATED: usize = 6;
/// Angles per ring for isolated presets (S = 144).
pub const SOURCE_ANGLES_ISOLATED: usize = 24;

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
    todo!("{sigma_in} {sigma_out} {n_r} {n_phi} {rp}")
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
        let s: f64 = p.iter().map(|q| q.w).sum();
        assert!((s - 1.0).abs() < 1e-15);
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
        p.iter().any(|q| (q.fx - fx).abs() < tol && (q.fy - fy).abs() < tol)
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
        let p = annular_points(
            0.7,
            0.9,
            SOURCE_RINGS_ISOLATED,
            SOURCE_ANGLES_ISOLATED,
            1.35 / 193.0,
        );
        assert_eq!(p.len(), 144);
    }

    #[test]
    #[should_panic]
    fn n_phi_must_be_multiple_of_four() {
        let _ = annular_points(0.7, 0.9, 4, 10, 0.007);
    }
}
