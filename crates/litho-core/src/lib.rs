//! Lithography imaging engine. 마스크 패턴과 광학 조건에서 aerial image를 계산하는
//! 물리 코어로, 브라우저 의존성 없이 네이티브 테스트와 WASM 빌드가 같은 코드를 쓴다.
//!
//! see docs/CONVENTIONS.md for the numbered conventions (C-01 ...) the modules cite.

mod error;
mod grid;
mod units;

pub mod imaging;
pub mod mask;
pub mod optics;
pub mod presets;
pub mod resist;
mod simulator;

pub use error::{Axis, LithoError, ParamField, Violation};
pub use grid::{
    DISPLAY_UPSAMPLE, GridSpec, ISOLATED_HALF_WINDOW_NM, ISOLATED_TILE_NM, IsolatedSolve,
    MAX_GRID_N, MAX_ROW_N, MIN_ISOLATED_TILE_NM, PERIODIC_TILE_TARGET_NM, TileKind, smooth_ceil,
};
pub use imaging::{
    BandLimited, CellImage, Extrema, Folded, KernelBank, MAX_SOCS_PAD_N, SocsError, abbe_aerial,
    abbe_isolated, abbe_unit_cell, fft2_forward, fft2_inverse, fourier_upsample,
    sample_bandlimited, sample_phase, socs_aerial,
};
pub use mask::{
    MAX_RECTS, Mask, Rect, Spectrum, mask_spectrum, mask_transform, rasterize, spectrum_from_raster,
};
pub use optics::{
    ORDER_WINDOW, Order, PupilContent, PupilData, SPECTRUM_NX, SPECTRUM_NY, SPECTRUM_STEP,
    SourceArc, pupil_data,
};
pub use optics::{OpticalConditions, SourcePoint, SourceShape, annular_points, source_points};
pub use optics::{defocus_phase, pupil_contains};
pub use presets::{
    Boundary, CUT_POINTS, ControlSpec, CutOrientation, CutPosition, CutoffPitch, DIFFUSION_CONTROL,
    Dims, ImageSampler, Meta, MetaOptics, OpticsInfo, OpticsInput, PresetId, PresetInfo, Quality,
    RESIST_THICKNESS_NM, ResistInfo, Scenario, ShapeGroup, ShapeInfo, SimOutput, Stats, Tone, Unit,
    mask_of, optics_catalog, preset_catalog, resist_catalog, simulate, simulate_with_extrema,
    simulate_with_extrema_audit, simulate_with_sampler, solve_of, validate,
};
pub use rustfft::num_complex::{Complex32, Complex64};
pub use simulator::Simulator;
pub use units::{CyclesPerNm, Magnification, MaskNm, Px, WaferNm};

/// 크레이트 버전 문자열(`CARGO_PKG_VERSION`).
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
