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
/// Largest number of samples of a one-row solve, which costs far less per sample than a
/// plane ([`IsolatedSolve::Row`]).
pub const MAX_ROW_N: usize = 1024;
/// Half width of the central square in which an isolated pattern images like the pattern
/// alone (C-10). Outside it nothing is guaranteed.
pub const ISOLATED_HALF_WINDOW_NM: f64 = 600.0;
/// Fourier up-sampling factor of the display grid.
pub const DISPLAY_UPSAMPLE: usize = 4;

/// A periodic tile never repeats its cell more often than this.
const MAX_REPEATS: f64 = 1_048_576.0;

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

/// The tile an isolated pattern is solved on. It is not the tile that is reported
/// ([`GridSpec::isolated`]): the solve keeps only the central samples (C-10).
///
/// A tile repeats, so the chrome of the next copy interferes with the pattern. The
/// narrower the source, the further that reaches.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum IsolatedSolve {
    /// One long row, for a pattern that does not vary along y. The pupil is left alone;
    /// the next copy is far away.
    Row {
        /// Tile length in nm.
        lx_nm: f64,
    },
    /// A plane with a pupil whose kernel does not reach the next copy (C-05).
    Plane {
        /// Tile width in nm.
        lx_nm: f64,
        /// Tile height in nm.
        ly_nm: f64,
        /// The kernel is turned off over at most this distance, in nm. A shorter one
        /// leaves more of the tile outside the guaranteed window right.
        max_ramp_nm: f64,
    },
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

/// A tile length must be finite and positive; it is reported on the pitch control.
fn check_length(l: f64) -> Result<(), LithoError> {
    if !l.is_finite() {
        return Err(LithoError::NotFinite {
            field: ParamField::Pitch,
        });
    }
    if l <= 0.0 {
        return Err(LithoError::OutOfRange {
            field: ParamField::Pitch,
            value: l,
            min: f64::MIN_POSITIVE,
            max: f64::MAX,
        });
    }
    Ok(())
}

/// Smallest integer `>= n` whose only prime factors are 2, 3, 5 and 7.
pub fn smooth_ceil(n: usize) -> usize {
    let mut m = n.max(1);
    loop {
        let mut r = m;
        for p in [2, 3, 5, 7] {
            while r % p == 0 {
                r /= p;
            }
        }
        if r == 1 {
            return m;
        }
        m += 1;
    }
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
        Self::build(lx_nm, ly_nm, nx, ny, kind, (1, 1), optics)
    }

    /// Grid for a periodic pattern with the given pitch (nm): `max(2, ceil(1920/P))`
    /// cells per axis, `N = smooth_ceil(ceil(L / max_pixel))`.
    pub fn periodic(pitch_nm: f64, optics: &OpticalConditions) -> Result<GridSpec, LithoError> {
        check_length(pitch_nm)?;
        let repeats_f = (PERIODIC_TILE_TARGET_NM / pitch_nm).ceil().max(2.0);
        if repeats_f > MAX_REPEATS {
            return Err(LithoError::OutOfRange {
                field: ParamField::Pitch,
                value: pitch_nm,
                min: PERIODIC_TILE_TARGET_NM / MAX_REPEATS,
                max: f64::MAX,
            });
        }
        let tile_f = repeats_f * pitch_nm;
        let n_f = (tile_f / optics.max_pixel_nm()).ceil();
        // Reject before any float -> integer cast: extreme pitches would saturate usize.
        if !repeats_f.is_finite()
            || !tile_f.is_finite()
            || !n_f.is_finite()
            || n_f > MAX_GRID_N as f64
        {
            let n = if n_f.is_finite() && n_f < usize::MAX as f64 {
                n_f as usize
            } else {
                usize::MAX
            };
            return Err(LithoError::grid_too_large(n, MAX_GRID_N));
        }
        let n = smooth_ceil(n_f as usize);
        let repeats = repeats_f as usize;
        Self::build(
            tile_f,
            tile_f,
            n,
            n,
            TileKind::Periodic,
            (repeats, repeats),
            optics,
        )
    }

    /// Grid reported for an isolated pattern: a fixed 4096 nm tile. The pattern is solved
    /// on the larger tile of an [`IsolatedSolve`].
    pub fn isolated(optics: &OpticalConditions) -> Result<GridSpec, LithoError> {
        let n = smooth_ceil((ISOLATED_TILE_NM / optics.max_pixel_nm()).ceil() as usize);
        Self::build(
            ISOLATED_TILE_NM,
            ISOLATED_TILE_NM,
            n,
            n,
            TileKind::Isolated,
            (1, 1),
            optics,
        )
    }

    /// The grid of `solve` with the pixels of `self`, the grid that is reported. The
    /// samples of `self` are the central ones of the result.
    ///
    /// # Panics
    ///
    /// Panics if the solve tile is not a whole, even number of pixels larger than `self`,
    /// an invariant of the preset code.
    pub(crate) fn widened(&self, solve: IsolatedSolve) -> Result<GridSpec, LithoError> {
        let samples = |l: f64, l0: f64, n0: usize| {
            check_length(l)?;
            let n = (l / l0 * n0 as f64).round() as usize;
            assert!(
                n >= n0 && (n - n0) % 2 == 0 && (l0 * n as f64 / n0 as f64 - l).abs() < 1e-6,
                "the solve tile must extend the grid by whole pixels on both sides"
            );
            Ok(n)
        };
        let (lx_nm, ly_nm) = match solve {
            IsolatedSolve::Row { lx_nm } => (lx_nm, self.ly_nm),
            IsolatedSolve::Plane { lx_nm, ly_nm, .. } => (lx_nm, ly_nm),
        };
        let nx = samples(lx_nm, self.lx_nm, self.nx)?;
        let (ny, max_n) = match solve {
            // Nothing varies along y, so one sample holds all of it.
            IsolatedSolve::Row { .. } => (1, MAX_ROW_N),
            IsolatedSolve::Plane { .. } => (samples(ly_nm, self.ly_nm, self.ny)?, MAX_GRID_N),
        };
        if nx.max(ny) > max_n {
            return Err(LithoError::grid_too_large(nx.max(ny), max_n));
        }
        Ok(GridSpec {
            lx_nm,
            ly_nm,
            nx,
            ny,
            ..*self
        })
    }

    fn build(
        lx_nm: f64,
        ly_nm: f64,
        nx: usize,
        ny: usize,
        kind: TileKind,
        repeats: (usize, usize),
        optics: &OpticalConditions,
    ) -> Result<GridSpec, LithoError> {
        check_length(lx_nm)?;
        check_length(ly_nm)?;
        if nx == 0 || ny == 0 {
            return Err(LithoError::OutOfRange {
                field: ParamField::Pitch,
                value: 0.0,
                min: 1.0,
                max: MAX_GRID_N as f64,
            });
        }
        let n_max = nx.max(ny);
        if n_max > MAX_GRID_N {
            return Err(LithoError::grid_too_large(n_max, MAX_GRID_N));
        }
        let max_px = optics.max_pixel_nm();
        for (axis, l, n) in [(Axis::X, lx_nm, nx), (Axis::Y, ly_nm, ny)] {
            let px = l / n as f64;
            if px > max_px * (1.0 + PIXEL_SLACK) {
                return Err(LithoError::pixel_too_coarse(
                    axis,
                    px,
                    max_px,
                    optics.na,
                    optics.lambda_nm,
                ));
            }
        }
        if kind == TileKind::Isolated {
            let tile = lx_nm.min(ly_nm);
            if tile < MIN_ISOLATED_TILE_NM {
                return Err(LithoError::isolated_tile_too_small(
                    tile,
                    MIN_ISOLATED_TILE_NM,
                ));
            }
        }
        Ok(GridSpec {
            lx_nm,
            ly_nm,
            nx,
            ny,
            kind,
            repeats,
        })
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
            Err(LithoError::OutOfRange {
                field: ParamField::Pitch,
                ..
            })
        ));
    }
}
