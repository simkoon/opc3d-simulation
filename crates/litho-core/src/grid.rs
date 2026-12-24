//! Tile and grid policy. see docs/CONVENTIONS.md C-10
//!
//! The physical tile `(Lx, Ly)` is an optical parameter; the sample grid
//! `(Nx, Ny)` is a performance parameter. A [`GridSpec`] can only be built
//! through the constructors below, which reject grids that would alias the
//! aerial image (pixel > lambda/(4 NA)) or isolated tiles that are too small
//! for the periodic boundary to be negligible. `abbe_aerial` accepts only a
//! `GridSpec`, so an unchecked grid cannot reach the solver (PHYS-04, D-07).

use crate::error::{Axis, LithoError, ParamField};
use crate::optics::OpticalConditions;

/// Smallest allowed isolated-feature tile in nm.
pub const MIN_ISOLATED_TILE_NM: f64 = 4000.0;
/// Isolated-feature tile in nm.
pub const ISOLATED_TILE_NM: f64 = 4096.0;
/// Periodic tiles are built from enough cells to reach about this length in nm.
pub const PERIODIC_TILE_TARGET_NM: f64 = 1920.0;
/// Largest number of samples per axis.
pub const MAX_GRID_N: usize = 512;
/// Fourier up-sampling factor of the display grid.
pub const DISPLAY_UPSAMPLE: usize = 4;

/// Relative slack on the pixel limit, so that exactly-at-limit grids pass despite rounding.
const PIXEL_SLACK: f64 = 1e-9;

/// Whether the tile repeats a unit cell or holds a single isolated feature.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum TileKind {
    /// The tile is `repeats` copies of a unit cell.
    Periodic,
    /// The tile holds one isolated feature; its edges are far from the pattern.
    Isolated,
}

/// A validated tile and sample grid.
#[derive(Clone, Copy, Debug, PartialEq)]
#[non_exhaustive]
pub struct GridSpec {
    lx_nm: f64,
    ly_nm: f64,
    nx: usize,
    ny: usize,
    kind: TileKind,
    repeats: (usize, usize),
}

/// Smallest integer `>= n` whose only prime factors are 2, 3, 5 and 7.
pub fn smooth_ceil(n: usize) -> usize {
    todo!("{n}")
}

impl GridSpec {
    /// Validate and build a grid. The tile is taken to be a single cell
    /// (`repeats == (1, 1)`); use [`GridSpec::periodic`] for multi-cell tiles.
    ///
    /// Lengths that are not finite or not positive are reported on
    /// [`ParamField::Pitch`], which is the tile-length control.
    pub fn new(
        lx_nm: f64,
        ly_nm: f64,
        nx: usize,
        ny: usize,
        kind: TileKind,
        optics: &OpticalConditions,
    ) -> Result<GridSpec, LithoError> {
        todo!("{lx_nm} {ly_nm} {nx} {ny} {kind:?} {optics:?}")
    }

    /// Grid for a periodic pattern with the given pitch (nm): `max(2, ceil(1920/P))`
    /// cells per axis, `N = smooth_ceil(ceil(L / max_pixel))`.
    pub fn periodic(pitch_nm: f64, optics: &OpticalConditions) -> Result<GridSpec, LithoError> {
        todo!("{pitch_nm} {optics:?}")
    }

    /// Grid for an isolated pattern: a fixed 4096 nm tile.
    pub fn isolated(optics: &OpticalConditions) -> Result<GridSpec, LithoError> {
        todo!("{optics:?}")
    }

    /// Tile width in nm.
    pub fn lx_nm(&self) -> f64 {
        self.lx_nm
    }
    /// Tile height in nm.
    pub fn ly_nm(&self) -> f64 {
        self.ly_nm
    }
    /// Samples along x.
    pub fn nx(&self) -> usize {
        self.nx
    }
    /// Samples along y.
    pub fn ny(&self) -> usize {
        self.ny
    }
    /// Pixel size `(x, y)` in nm.
    pub fn pixel_nm(&self) -> (f64, f64) {
        (self.lx_nm / self.nx as f64, self.ly_nm / self.ny as f64)
    }
    /// Periodic or isolated.
    pub fn kind(&self) -> TileKind {
        self.kind
    }
    /// Number of unit cells along `(x, y)` in a periodic tile; `(1, 1)` otherwise.
    pub fn repeats(&self) -> (usize, usize) {
        self.repeats
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const O: OpticalConditions = OpticalConditions::ICCAD13;

    #[test]
    fn smooth_ceil_examples() {
        assert_eq!(smooth_ceil(53), 54);
        assert_eq!(smooth_ceil(54), 54);
        assert_eq!(smooth_ceil(55), 56);
        assert_eq!(smooth_ceil(115), 120);
        assert_eq!(smooth_ceil(11), 12);
    }

    #[test]
    fn smooth_ceil_result_is_seven_smooth() {
        for n in 1..600usize {
            let mut m = smooth_ceil(n);
            assert!(m >= n);
            for p in [2, 3, 5, 7] {
                while m % p == 0 {
                    m /= p;
                }
            }
            assert_eq!(m, 1, "smooth_ceil({n}) has a large prime factor");
        }
    }

    #[test]
    fn periodic_120_has_16_repeats_and_54_samples() {
        let g = GridSpec::periodic(120.0, &O).unwrap();
        assert_eq!(g.repeats(), (16, 16));
        assert_eq!(g.lx_nm(), 1920.0);
        assert_eq!(g.ly_nm(), 1920.0);
        assert_eq!((g.nx(), g.ny()), (54, 54));
        assert_eq!(g.kind(), TileKind::Periodic);
    }

    #[test]
    fn periodic_1000_has_two_repeats_and_56_samples() {
        let g = GridSpec::periodic(1000.0, &O).unwrap();
        assert_eq!(g.repeats(), (2, 2));
        assert_eq!(g.lx_nm(), 2000.0);
        assert_eq!((g.nx(), g.ny()), (56, 56));
    }

    #[test]
    fn isolated_is_4096_with_120_samples() {
        let g = GridSpec::isolated(&O).unwrap();
        assert_eq!(g.lx_nm(), 4096.0);
        assert_eq!(g.ly_nm(), 4096.0);
        assert_eq!((g.nx(), g.ny()), (120, 120));
        assert_eq!(g.kind(), TileKind::Isolated);
        assert_eq!(g.repeats(), (1, 1));
    }

    #[test]
    fn periodic_pixels_respect_the_limit_for_every_integer_pitch() {
        for p in 60..=1000 {
            let g = GridSpec::periodic(p as f64, &O).unwrap();
            let (px, py) = g.pixel_nm();
            assert!(px <= O.max_pixel_nm() * (1.0 + 1e-9), "pitch {p}: {px}");
            assert!(py <= O.max_pixel_nm() * (1.0 + 1e-9), "pitch {p}: {py}");
            assert!(g.nx() <= MAX_GRID_N);
        }
    }

    #[test]
    fn coarse_pixel_is_rejected_with_numbers() {
        let e = GridSpec::new(4096.0, 4096.0, 100, 100, TileKind::Isolated, &O).unwrap_err();
        match e {
            LithoError::PixelTooCoarse {
                axis,
                pixel_nm,
                max_pixel_nm,
                na,
                lambda_nm,
            } => {
                assert_eq!(axis, Axis::X);
                assert!((pixel_nm - 40.96).abs() < 1e-9);
                assert!((max_pixel_nm - 35.7407).abs() < 1e-3);
                assert_eq!(na, 1.35);
                assert_eq!(lambda_nm, 193.0);
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn coarse_pixel_on_y_only_reports_y() {
        let e = GridSpec::new(4096.0, 4096.0, 120, 100, TileKind::Isolated, &O).unwrap_err();
        assert!(matches!(
            e,
            LithoError::PixelTooCoarse { axis: Axis::Y, .. }
        ));
    }

    #[test]
    fn small_isolated_tile_is_rejected_but_periodic_is_not() {
        let e = GridSpec::new(2048.0, 2048.0, 64, 64, TileKind::Isolated, &O).unwrap_err();
        assert_eq!(
            e,
            LithoError::IsolatedTileTooSmall {
                tile_nm: 2048.0,
                min_tile_nm: 4000.0
            }
        );
        assert!(GridSpec::new(2048.0, 2048.0, 64, 64, TileKind::Periodic, &O).is_ok());
    }

    #[test]
    fn oversized_grid_is_rejected() {
        let e = GridSpec::new(4096.0, 4096.0, 600, 600, TileKind::Isolated, &O).unwrap_err();
        assert_eq!(e, LithoError::GridTooLarge { n: 600, max_n: 512 });
    }

    #[test]
    fn non_finite_and_non_positive_lengths_fail_without_panic() {
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, 0.0, -5.0] {
            assert!(GridSpec::new(bad, 4096.0, 120, 120, TileKind::Isolated, &O).is_err());
            assert!(GridSpec::new(4096.0, bad, 120, 120, TileKind::Isolated, &O).is_err());
            assert!(GridSpec::periodic(bad, &O).is_err());
        }
        assert!(GridSpec::new(4096.0, 4096.0, 0, 120, TileKind::Isolated, &O).is_err());
    }

    #[test]
    fn extreme_pitches_fail_cleanly() {
        assert!(matches!(
            GridSpec::periodic(1e300, &O),
            Err(LithoError::GridTooLarge { .. })
        ));
        assert!(matches!(
            GridSpec::periodic(1e-9, &O),
            Err(LithoError::GridTooLarge { .. })
        ));
    }
}
