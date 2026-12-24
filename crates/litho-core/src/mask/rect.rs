//! Axis-aligned mask rectangles. see docs/CONVENTIONS.md C-07
//!
//! Coordinates are wafer nanometres relative to the cell centre (not integers:
//! an odd CD puts edges at half-nanometres). `value` is the complex
//! transmission of the rectangle (D-13).

use rustfft::num_complex::Complex64;

/// A rectangle with constant complex transmission.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    /// Left edge.
    pub x0: f64,
    /// Bottom edge (smaller y).
    pub y0: f64,
    /// Right edge.
    pub x1: f64,
    /// Top edge (larger y).
    pub y1: f64,
    /// Complex transmission inside the rectangle.
    pub value: Complex64,
}

impl Rect {
    /// Build a rectangle from its edges.
    pub const fn new(x0: f64, y0: f64, x1: f64, y1: f64, value: Complex64) -> Self {
        Self {
            x0,
            y0,
            x1,
            y1,
            value,
        }
    }

    /// Width `x1 - x0`.
    pub fn width(&self) -> f64 {
        self.x1 - self.x0
    }

    /// Height `y1 - y0`.
    pub fn height(&self) -> f64 {
        self.y1 - self.y0
    }

    /// Whether the interiors intersect. Rectangles that only share an edge do not overlap.
    pub fn overlaps(&self, other: &Rect) -> bool {
        self.x0 < other.x1 && other.x0 < self.x1 && self.y0 < other.y1 && other.y0 < self.y1
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(x0: f64, y0: f64, x1: f64, y1: f64) -> Rect {
        Rect::new(x0, y0, x1, y1, Complex64::new(0.0, 0.0))
    }

    #[test]
    fn overlap_is_interior_only() {
        assert!(r(0.0, 0.0, 10.0, 10.0).overlaps(&r(5.0, 5.0, 15.0, 15.0)));
        assert!(!r(0.0, 0.0, 10.0, 10.0).overlaps(&r(10.0, 0.0, 20.0, 10.0)));
        assert!(!r(0.0, 0.0, 10.0, 10.0).overlaps(&r(0.0, 10.0, 10.0, 20.0)));
        assert!(!r(0.0, 0.0, 10.0, 10.0).overlaps(&r(11.0, 11.0, 12.0, 12.0)));
    }

    #[test]
    fn width_and_height() {
        let a = r(-30.0, -60.0, 30.0, 60.0);
        assert_eq!(a.width(), 60.0);
        assert_eq!(a.height(), 120.0);
    }
}
