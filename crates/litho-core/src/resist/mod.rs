//! 레지스트의 결과: 창 안에 인쇄된 모양. see docs/CONVENTIONS.md C-13, C-16, C-17
//!
//! 확산은 영상 쪽([`BandLimited::gaussian_blurred`](crate::BandLimited::gaussian_blurred))이
//! 맡고, 여기의 [`contour::extract`]는 흐린 영상 하나와 창과 임계선을 받아 컨투어를
//! 돌려주는 순수 함수다. 시나리오와 캐시는 모른다. 그것은
//! [`Simulator::resist`](crate::Simulator::resist)가 맡는다.

pub mod contour;

use crate::LithoError;
use serde::Serialize;

/// 컨투어 격자의 가장 넓은 간격(nm, C-17).
pub const CONTOUR_STEP_NM: f64 = 4.0;

/// 컨투어 격자의 한 축 노드 수 상한. 넘는 요청은 거절하고 간격을 키우지 않는다.
pub const CONTOUR_MAX_NODES_PER_AXIS: usize = 4097;

/// 컨투어를 뽑는 직사각형(nm, 타일 중심 기준, y는 위쪽이 양수).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Window {
    /// 왼쪽 변.
    pub x0: f64,
    /// 오른쪽 변.
    pub x1: f64,
    /// 아래 변.
    pub y0: f64,
    /// 위 변.
    pub y1: f64,
}

impl Window {
    /// `x0 < x1`이고 `y0 < y1`인 유한한 창.
    ///
    /// # Errors
    ///
    /// 네 값이나 두 변의 길이가 유한하지 않거나, `x1 <= x0` 또는 `y1 <= y0`이면
    /// [`LithoError::InvalidWindow`]다.
    pub fn new(x0: f64, x1: f64, y0: f64, y1: f64) -> Result<Window, LithoError> {
        let side = |from: f64, to: f64| (to - from).is_finite() && to > from;
        if side(x0, x1) && side(y0, y1) {
            Ok(Window { x0, x1, y0, y1 })
        } else {
            Err(LithoError::InvalidWindow { x0, x1, y0, y1 })
        }
    }
}

/// 창 안의 결과가 어떤 종류인지.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ResistState {
    /// 컨투어가 있다.
    Patterned,
    /// 창 전체에 레지스트가 남는다.
    AllResist,
    /// 창 안에 레지스트가 없다.
    AllRemoved,
}

/// 레지스트가 남은 한 덩어리. 고리는 첫 점을 끝에 되풀이하지 않는다.
#[derive(Clone, Debug, PartialEq)]
pub struct Polygon {
    /// 바깥 고리, 반시계.
    pub outer: Vec<[f64; 2]>,
    /// 안의 구멍, 시계.
    pub holes: Vec<Vec<[f64; 2]>>,
}

/// 한 창의 컨투어.
#[derive(Clone, Debug, PartialEq)]
pub struct Contours {
    /// 결과의 종류.
    pub state: ResistState,
    /// 컨투어를 뽑은 창.
    pub window: Window,
    /// 쓴 격자 간격(nm). 두 축 가운데 넓은 쪽이다.
    pub step_nm: f64,
    /// 인쇄 경계만 담은 선. 창 가장자리는 들어가지 않는다. 창 안에서 닫히는 선은 첫 점을
    /// 끝에 한 번 더 담는다. 레지스트는 진행 방향의 왼쪽이다.
    pub lines: Vec<Vec<[f64; 2]>>,
    /// 창으로 잘라 닫은 레지스트 영역.
    pub polygons: Vec<Polygon>,
    /// 격자 노드 값의 `(최솟값, 최댓값)`.
    pub value_range: (f64, f64),
}

/// 계산기가 들고 있는 영상에서 한 창을 읽은 결과([`Simulator::resist`](crate::Simulator::resist)).
#[derive(Clone, Debug, PartialEq)]
pub struct ResistRead {
    /// 컨투어. `contours.window`는 실제로 읽은 창이다(고립 패턴은 타일 안으로 잘린다).
    pub contours: Contours,
    /// 컨투어의 임계선 `임계값 ÷ 도즈`(C-14).
    pub level: f64,
    /// 영상에 적용한 확산 길이(nm, C-16).
    pub diffusion_nm: f64,
}
