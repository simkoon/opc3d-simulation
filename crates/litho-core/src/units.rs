//! Unit newtypes. see docs/CONVENTIONS.md C-06
//!
//! Wafer nanometres, mask nanometres, pixels and spatial frequencies are
//! different types with no implicit conversion between them (D-12). The only
//! sanctioned conversion is [`MaskNm::to_wafer`], which takes the reduction
//! factor explicitly.

/// Length on the wafer, in nanometres. All displayed and entered lengths use this.
#[derive(Clone, Copy, Debug, PartialEq, PartialOrd, Default)]
pub struct WaferNm(pub f64);

/// Length on the mask (reticle), in nanometres.
#[derive(Clone, Copy, Debug, PartialEq, PartialOrd, Default)]
pub struct MaskNm(pub f64);

/// Length in pixels of some sampling grid.
#[derive(Clone, Copy, Debug, PartialEq, PartialOrd, Default)]
pub struct Px(pub f64);

/// Spatial frequency in cycles per wafer nanometre.
#[derive(Clone, Copy, Debug, PartialEq, PartialOrd, Default)]
pub struct CyclesPerNm(pub f64);

/// Reduction factor of the projection optics (mask length / wafer length).
#[derive(Clone, Copy, Debug, PartialEq, PartialOrd)]
pub struct Magnification(pub f64);

impl WaferNm {
    /// Wrap a raw value.
    pub const fn new(v: f64) -> Self {
        Self(v)
    }
    /// The raw value.
    pub const fn get(self) -> f64 {
        self.0
    }
}

impl MaskNm {
    /// Wrap a raw value.
    pub const fn new(v: f64) -> Self {
        Self(v)
    }
    /// The raw value.
    pub const fn get(self) -> f64 {
        self.0
    }
    /// Project a mask length onto the wafer. This is the only mask-to-wafer conversion.
    pub fn to_wafer(self, m: Magnification) -> WaferNm {
        todo!("{:?} {:?}", self, m)
    }
}

impl Px {
    /// Wrap a raw value.
    pub const fn new(v: f64) -> Self {
        Self(v)
    }
    /// The raw value.
    pub const fn get(self) -> f64 {
        self.0
    }
}

impl CyclesPerNm {
    /// Wrap a raw value.
    pub const fn new(v: f64) -> Self {
        Self(v)
    }
    /// The raw value.
    pub const fn get(self) -> f64 {
        self.0
    }
}

impl Magnification {
    /// Wrap a raw value.
    pub const fn new(v: f64) -> Self {
        Self(v)
    }
    /// The raw value.
    pub const fn get(self) -> f64 {
        self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mask_to_wafer_divides_by_magnification() {
        assert_eq!(MaskNm(240.0).to_wafer(Magnification(4.0)), WaferNm(60.0));
    }

    #[test]
    fn units_are_distinct_types_without_from() {
        // C-06: the only way across is `to_wafer`; this test documents the raw accessors.
        assert_eq!(WaferNm::new(3.0).get(), 3.0);
        assert_eq!(MaskNm::new(3.0).get(), 3.0);
        assert_eq!(Px::new(3.0).get(), 3.0);
        assert_eq!(CyclesPerNm::new(3.0).get(), 3.0);
        assert_eq!(Magnification::new(4.0).get(), 4.0);
    }
}
