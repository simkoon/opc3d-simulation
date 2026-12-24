//! Independent f64 reference (stub for the RED step).

#[derive(Clone, Copy, Debug)]
pub struct Optics {
    pub lambda_nm: f64,
    pub na: f64,
    pub sigma_in: f64,
    pub sigma_out: f64,
}

impl Optics {
    pub const ICCAD13: Optics = Optics {
        lambda_nm: 193.0,
        na: 1.35,
        sigma_in: 0.7,
        sigma_out: 0.9,
    };

    pub fn pupil_radius(&self) -> f64 {
        self.na / self.lambda_nm
    }
}

#[derive(Clone, Copy, Debug)]
pub struct RefRect {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
    pub value: f64,
}

#[derive(Clone, Debug)]
pub struct RefMask {
    pub background: f64,
    pub rects: Vec<RefRect>,
    pub cell: (f64, f64),
}

#[derive(Clone, Copy, Debug)]
pub struct Src {
    pub fx: f64,
    pub fy: f64,
    pub w: f64,
}

pub fn annular_points_f64(
    _sigma_in: f64,
    _sigma_out: f64,
    _rp: f64,
    _n_r: usize,
    _n_phi: usize,
) -> Vec<Src> {
    todo!()
}

pub fn rect_coef_f64(_k: i64, _x0: f64, _x1: f64, _cell: f64) -> (f64, f64) {
    todo!()
}

pub fn aerial_at(
    _mask: &RefMask,
    _optics: &Optics,
    _sources: &[Src],
    _points: &[(f64, f64)],
) -> Vec<f64> {
    todo!()
}

pub fn two_beam_closed_form(_pitch: f64, _cd: f64, _x: f64, _optics: &Optics) -> f64 {
    todo!()
}
