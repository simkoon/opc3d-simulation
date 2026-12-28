//! Test support shared by the integration tests of `litho-core`.
//!
//! Each integration test file pulls this in with `mod support;`, so every test
//! binary compiles its own copy and uses only part of it.
#![allow(dead_code)]

pub mod legacy_abbe;
pub mod reference_f64;
pub mod standalone_f64;
pub mod summary;
pub mod tolerances;
