//! Mask description: complex background plus non-overlapping rectangles.
//! see docs/CONVENTIONS.md C-07
//!
//! Bright field is background 1 with chrome (value 0) rectangles; dark field
//! is background 0 with clear (value 1) holes (D-08, D-13). The internal
//! representation is always complex transmission.

mod raster;
mod rect;
mod spectrum;

pub use raster::{rasterize, spectrum_from_raster};
pub use rect::Rect;
pub use spectrum::{Spectrum, mask_spectrum, mask_transform};
pub(crate) use spectrum::{cell_coefficient, feature_spectrum, spans_cell_height};

use crate::error::LithoError;
use rustfft::num_complex::Complex64;

/// Most rectangles a mask may hold (presets use one to three).
pub const MAX_RECTS: usize = 16;

/// A unit cell of a mask pattern.
#[derive(Clone, Debug, PartialEq)]
#[non_exhaustive]
pub struct Mask {
    background: Complex64,
    rects: Vec<Rect>,
    cell_nm: (f64, f64),
}

impl Mask {
    /// Build a mask on a cell of `cell_nm` (x, y) nanometres, centred on the origin.
    ///
    /// Returns [`LithoError::OverlappingFeatures`] if two rectangles overlap in
    /// their interiors, because the analytic spectrum would count the overlap twice.
    ///
    /// # Panics
    ///
    /// Panics if there are more than [`MAX_RECTS`] rectangles, if a rectangle is
    /// empty or leaves the cell, or if the cell is not positive and finite.
    /// These are invariants of the preset code, not reachable from user input.
    pub fn new(
        background: Complex64,
        rects: Vec<Rect>,
        cell_nm: (f64, f64),
    ) -> Result<Mask, LithoError> {
        let (cx, cy) = cell_nm;
        assert!(
            cx.is_finite() && cy.is_finite() && cx > 0.0 && cy > 0.0,
            "mask cell must be positive and finite"
        );
        assert!(rects.len() <= MAX_RECTS, "too many mask rectangles");
        // Slack for edges that sit exactly on the cell boundary after rounding.
        let (hx, hy) = (cx / 2.0 * (1.0 + 1e-9), cy / 2.0 * (1.0 + 1e-9));
        for r in &rects {
            assert!(
                r.x0.is_finite() && r.y0.is_finite() && r.x1.is_finite() && r.y1.is_finite(),
                "rectangle edges must be finite"
            );
            assert!(
                r.x0 < r.x1 && r.y0 < r.y1,
                "rectangle must have positive area"
            );
            assert!(
                r.x0 >= -hx && r.x1 <= hx && r.y0 >= -hy && r.y1 <= hy,
                "rectangle leaves the cell"
            );
        }
        for (a, ra) in rects.iter().enumerate() {
            for (b, rb) in rects.iter().enumerate().skip(a + 1) {
                if ra.overlaps(rb) {
                    return Err(LithoError::OverlappingFeatures { a, b });
                }
            }
        }
        Ok(Mask {
            background,
            rects,
            cell_nm,
        })
    }

    /// The same rectangles and background in a cell of another size: an isolated pattern on
    /// the tile it is solved on (C-10).
    ///
    /// # Panics
    ///
    /// Panics if a rectangle leaves the new cell.
    pub(crate) fn in_cell(&self, cell_nm: (f64, f64)) -> Mask {
        Mask::new(self.background, self.rects.clone(), cell_nm)
            .expect("the rectangles of a mask do not overlap")
    }

    /// Complex transmission outside every rectangle.
    pub fn background(&self) -> Complex64 {
        self.background
    }

    /// The rectangles.
    pub fn rects(&self) -> &[Rect] {
        &self.rects
    }

    /// The unit cell size `(x, y)` in nm. For an isolated pattern this is the tile size.
    pub fn cell_nm(&self) -> (f64, f64) {
        self.cell_nm
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x0: f64, x1: f64) -> Rect {
        Rect::new(x0, -50.0, x1, 50.0, Complex64::new(0.0, 0.0))
    }

    #[test]
    fn overlapping_rects_are_rejected() {
        let e = Mask::new(
            Complex64::new(1.0, 0.0),
            vec![rect(-30.0, 10.0), rect(0.0, 30.0)],
            (120.0, 120.0),
        )
        .unwrap_err();
        assert_eq!(e, LithoError::OverlappingFeatures { a: 0, b: 1 });
    }

    #[test]
    fn edge_sharing_rects_are_accepted() {
        let m = Mask::new(
            Complex64::new(1.0, 0.0),
            vec![rect(-30.0, 0.0), rect(0.0, 30.0)],
            (120.0, 120.0),
        )
        .unwrap();
        assert_eq!(m.rects().len(), 2);
        assert_eq!(m.cell_nm(), (120.0, 120.0));
        assert_eq!(m.background(), Complex64::new(1.0, 0.0));
    }

    #[test]
    #[should_panic]
    fn too_many_rects_panics() {
        let rects: Vec<Rect> = (0..=MAX_RECTS)
            .map(|i| {
                let x = -50.0 + i as f64 * 5.0;
                rect(x, x + 4.0)
            })
            .collect();
        let _ = Mask::new(Complex64::new(1.0, 0.0), rects, (200.0, 200.0));
    }

    #[test]
    #[should_panic]
    fn rect_outside_cell_panics() {
        let _ = Mask::new(
            Complex64::new(1.0, 0.0),
            vec![rect(-30.0, 80.0)],
            (120.0, 120.0),
        );
    }
}
