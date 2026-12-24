//! Validation summary recorder (stub for the RED step).

use std::path::Path;

/// How a measured value is judged against its tolerance.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cmp {
    /// Pass when `value <= tolerance`.
    AtMost,
    /// Pass when `value >= tolerance`.
    AtLeast,
    /// Reported only; there is no pass criterion.
    Report,
}

/// One measured value.
#[derive(Clone, Debug)]
pub struct Entry {
    pub id: String,
    pub requirement: String,
    pub metric: String,
    pub value: f64,
    pub tolerance: f64,
    pub basis: String,
    pub cmp: Cmp,
}

impl Entry {
    pub fn at_most(
        _id: &str,
        _requirement: &str,
        _metric: &str,
        _value: f64,
        _tolerance: f64,
        _basis: &str,
    ) -> Entry {
        todo!()
    }

    pub fn at_least(
        _id: &str,
        _requirement: &str,
        _metric: &str,
        _value: f64,
        _tolerance: f64,
        _basis: &str,
    ) -> Entry {
        todo!()
    }

    pub fn passes(&self) -> bool {
        todo!()
    }
}

pub fn record(_entry: Entry) {
    todo!()
}

pub fn record_in(_dir: &Path, _entry: Entry) {
    todo!()
}
