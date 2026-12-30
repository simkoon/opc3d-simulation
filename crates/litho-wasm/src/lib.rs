//! `litho-core`를 브라우저 워커에 노출하는 wasm-bindgen 바인딩.

use js_sys::{Array, Float32Array, Object, Reflect, Uint32Array};
use litho_core::{
    Axis, CutOrientation, LithoError, PupilContent, PupilData, Quality, Scenario, Simulator,
    optics_catalog as core_optics, preset_catalog as core_catalog,
    resist::{ResistRead, Window},
    resist_catalog as core_resist,
};
use serde::Serialize;
use serde_wasm_bindgen::Serializer;
use std::cell::RefCell;
use wasm_bindgen::prelude::*;

thread_local! {
    /// 마지막으로 푼 영상과 그 재사용(C-14). 점과 줄 읽기도 여기서 한다.
    static SIMULATOR: RefCell<Simulator> = RefCell::new(Simulator::new());
}

/// 엔진(`litho-core`)의 버전 문자열.
#[wasm_bindgen]
pub fn engine_version() -> String {
    litho_core::VERSION.to_string()
}

/// Plain JS objects (not `Map`) and `null` for missing options, as the TypeScript contract says.
fn serializer() -> Serializer {
    Serializer::new()
        .serialize_maps_as_objects(true)
        .serialize_missing_as_null(true)
}

fn set(obj: &Object, key: &str, value: &JsValue) -> Result<(), JsValue> {
    Reflect::set(obj, &JsValue::from_str(key), value).map(|_| ())
}

/// 퓨필 데이터를 `{ na, source, content }`로 옮긴다. 차수는 한 개에 여섯 수
/// `[m, n, x, y, amplitude, pass]`인 `Float32Array` 하나이고, 이어진 스펙트럼은 크기 배열이다.
fn pupil_value(pupil: &PupilData, ser: &Serializer) -> Result<Object, JsValue> {
    let content = Object::new();
    match &pupil.content {
        PupilContent::Orders { spacing, orders } => {
            let flat: Vec<f32> = orders
                .iter()
                .flat_map(|o| {
                    [
                        o.m as f32,
                        o.n as f32,
                        o.x as f32,
                        o.y as f32,
                        o.amplitude as f32,
                        o.pass as f32,
                    ]
                })
                .collect();
            set(&content, "kind", &"orders".into())?;
            set(&content, "spacing", &(*spacing).into())?;
            set(&content, "orders", &Float32Array::from(flat.as_slice()))?;
        }
        PupilContent::Continuous {
            nx,
            ny,
            step,
            background,
            magnitude,
        } => {
            set(&content, "kind", &"continuous".into())?;
            set(&content, "nx", &(*nx as f64).into())?;
            set(&content, "ny", &(*ny as f64).into())?;
            set(&content, "step", &(*step).into())?;
            set(&content, "background", &(*background).into())?;
            set(
                &content,
                "magnitude",
                &Float32Array::from(magnitude.as_slice()),
            )?;
        }
    }
    let value = Object::new();
    set(&value, "na", &pupil.na.into())?;
    set(&value, "source", &pupil.source.serialize(ser)?)?;
    set(&value, "content", &content)?;
    Ok(value)
}

/// `compute`의 둘째 인자에서 등급을 읽는다. 없으면 `final`이다.
///
/// 받는 항목은 `quality` 하나다. 모르는 항목이나 모르는 등급은 예외다. 점 수 같은 계산량은
/// 밖에서 정하지 못한다. serde-wasm-bindgen은 구조체의 모르는 항목을 건너뛰므로 키를 직접 본다.
fn quality_of(options: Option<Object>) -> Result<Quality, JsValue> {
    let Some(options) = options else {
        return Ok(Quality::default());
    };
    if !options.is_object() || Array::is_array(&options) {
        return Err(js_sys::Error::new("options must be an object").into());
    }
    if let Some(key) = Object::keys(&options)
        .iter()
        .find(|key| key.as_string().as_deref() != Some("quality"))
    {
        let name = key.as_string().unwrap_or_default();
        return Err(js_sys::Error::new(&format!("unknown option: {name}")).into());
    }
    let value = Reflect::get(&options, &JsValue::from_str("quality"))?;
    if value.is_undefined() {
        return Ok(Quality::default());
    }
    Ok(serde_wasm_bindgen::from_value(value)?)
}

/// 시나리오를 계산한다. `options`는 `{ quality: "preview" | "final" }`이고 생략할 수 있다.
///
/// 성공하면 `{ ok: true, aerial: Float32Array, mask: Float32Array, stats, meta, pupil }`(마스크는
/// aerial과 같은 표시 격자의 면적 커버리지 래스터, pupil은 C-15의 퓨필 데이터), 입력 위반이면
/// `{ ok: false, violations }`를 돌려준다. 시나리오의 형식이 틀리면(알 수 없는 프리셋,
/// 객체가 아님) JS 예외를 던진다.
#[wasm_bindgen]
pub fn compute(scenario: JsValue, options: Option<Object>) -> Result<JsValue, JsValue> {
    let scenario: Scenario = serde_wasm_bindgen::from_value(scenario)?;
    let quality = quality_of(options)?;
    let ser = serializer();
    let result = Object::new();
    match SIMULATOR.with_borrow_mut(|sim| sim.compute(&scenario, quality)) {
        Ok(out) => {
            set(&result, "ok", &JsValue::TRUE)?;
            set(
                &result,
                "aerial",
                &Float32Array::from(out.aerial.as_slice()),
            )?;
            set(&result, "mask", &Float32Array::from(out.mask.as_slice()))?;
            set(&result, "stats", &out.stats.serialize(&ser)?)?;
            set(&result, "meta", &out.meta.serialize(&ser)?)?;
            set(&result, "pupil", &pupil_value(&out.pupil, &ser)?.into())?;
        }
        Err(violations) => {
            set(&result, "ok", &JsValue::FALSE)?;
            set(&result, "violations", &violations.serialize(&ser)?)?;
        }
    }
    Ok(result.into())
}

/// 마지막으로 계산한 영상의 `(x_nm, y_nm)` 강도(타일 중심 기준).
///
/// `stats.center`와 같은 대역 제한 보간이다(C-13). 영상이 없거나 점이 타일 밖이면
/// `undefined`를 돌려준다.
#[wasm_bindgen]
pub fn sample_aerial(x_nm: f64, y_nm: f64) -> Option<f32> {
    SIMULATOR.with_borrow(|sim| sim.sample(x_nm, y_nm))
}

/// 마지막으로 계산한 영상의 한 줄. `orientation`은 `"horizontal"`(y가 `position_nm`) 또는
/// `"vertical"`(x가 `position_nm`)이고, `from_nm`부터 `to_nm`까지 양 끝을 포함해 513점이다.
///
/// [`sample_aerial`]과 같은 영상이다(C-13). 영상이 없거나 줄이 타일 밖이면 `undefined`이고,
/// 모르는 방향은 JS 예외다.
#[wasm_bindgen]
pub fn cutline(
    orientation: JsValue,
    position_nm: f64,
    from_nm: f64,
    to_nm: f64,
) -> Result<Option<Float32Array>, JsValue> {
    let orientation: CutOrientation = serde_wasm_bindgen::from_value(orientation)?;
    Ok(SIMULATOR
        .with_borrow(|sim| sim.line(orientation, position_nm, from_nm, to_nm))
        .map(|line| Float32Array::from(line.as_slice())))
}

/// 프리셋 카탈로그: 프리셋마다 컨트롤 목록(`field`, `default`, `min`, `max`), 톤, 경계, 기준점.
///
/// UI는 슬라이더 범위와 기본값을 여기서만 읽는다(D-07). 일반 객체의 배열을 돌려준다.
#[wasm_bindgen]
pub fn preset_catalog() -> Result<JsValue, JsValue> {
    Ok(core_catalog().serialize(&serializer())?)
}

/// 광학 카탈로그: 조명 형태마다의 광학 컨트롤 목록과 기본 형태(`shapes`, `default_shape`).
/// 컨트롤 항목의 모양은 [`preset_catalog`]의 컨트롤과 같다.
///
/// UI는 광학 슬라이더의 범위, 기본값, 한 칸 크기, 단위, 자릿수를 여기서만 읽는다(D-07).
#[wasm_bindgen]
pub fn optics_catalog() -> Result<JsValue, JsValue> {
    Ok(core_optics().serialize(&serializer())?)
}

/// 코어의 오류를 JS 예외로 옮긴다. 창과 간격은 화면의 입력이 아니라 워커가 만드는 값이라
/// 위반 목록이 아니라 예외다.
fn thrown(error: LithoError) -> JsValue {
    js_sys::Error::new(&error.to_string()).into()
}

/// 꺾은선 여럿을 `[x, y, x, y, …]`의 `Float32Array` 하나와 시작 점 번호의 `Uint32Array`로
/// 옮긴다. 번호의 단위는 점이고 끝에 전체 점 수를 더한다.
fn flattened<'a>(paths: impl Iterator<Item = &'a Vec<[f64; 2]>>) -> (Float32Array, Uint32Array) {
    let mut points: Vec<f32> = Vec::new();
    let mut offsets: Vec<u32> = vec![0];
    for path in paths {
        points.extend(path.iter().flat_map(|&[x, y]| [x as f32, y as f32]));
        offsets.push((points.len() / 2) as u32);
    }
    (
        Float32Array::from(points.as_slice()),
        Uint32Array::from(offsets.as_slice()),
    )
}

fn resist_value(read: &ResistRead) -> Result<JsValue, JsValue> {
    let contours = &read.contours;
    let value = Object::new();
    set(&value, "state", &contours.state.serialize(&serializer())?)?;
    let w = contours.window;
    let window: Array = [w.x0, w.x1, w.y0, w.y1]
        .into_iter()
        .map(JsValue::from_f64)
        .collect();
    set(&value, "window_nm", &window)?;
    // 숫자는 직접 넣는다. 한계 도즈는 무한대일 수 있다.
    for (key, number) in [
        ("step_nm", contours.step_nm),
        ("level", read.level),
        ("diffusion_nm", read.diffusion_nm),
        ("opens_at", read.limit.opens_at),
        ("remains_at", read.limit.remains_at),
    ] {
        set(&value, key, &number.into())?;
    }
    let (points, offsets) = flattened(contours.lines.iter());
    set(&value, "line_points", &points)?;
    set(&value, "line_offsets", &offsets)?;
    let (points, offsets) = flattened(
        contours
            .polygons
            .iter()
            .flat_map(|p| std::iter::once(&p.outer).chain(&p.holes)),
    );
    set(&value, "polygon_points", &points)?;
    set(&value, "ring_offsets", &offsets)?;
    let mut rings = vec![0u32];
    for polygon in &contours.polygons {
        rings.push(rings[rings.len() - 1] + 1 + polygon.holes.len() as u32);
    }
    set(
        &value,
        "polygon_rings",
        &Uint32Array::from(rings.as_slice()),
    )?;
    let (points, offsets) = flattened(read.target.iter());
    set(&value, "target_points", &points)?;
    set(&value, "target_offsets", &offsets)?;
    Ok(value.into())
}

/// 마지막으로 계산한 영상에서 창 `[x0, x1] × [y0, y1]`(웨이퍼 nm)의 인쇄 컨투어와 타깃 윤곽을
/// 읽는다(C-16, C-17). `max_step_nm`은 격자 간격의 상한이고 코어가 4 nm와 견줘 작은 쪽을 쓴다.
///
/// 영상이 없거나 마지막 계산이 위반이면 `null`이다. 있으면
/// `{ state, window_nm, step_nm, level, diffusion_nm, opens_at, remains_at, line_points,
/// line_offsets, polygon_points, ring_offsets, polygon_rings, target_points, target_offsets }`다.
/// `polygon_rings`는 폴리곤마다 첫 고리 번호이고 그 고리가 바깥, 나머지가 구멍이다. 잘못된 창과
/// 간격은 JS 예외다.
#[wasm_bindgen]
pub fn resist(
    x0_nm: f64,
    x1_nm: f64,
    y0_nm: f64,
    y1_nm: f64,
    max_step_nm: f64,
) -> Result<JsValue, JsValue> {
    let window = Window {
        x0: x0_nm,
        x1: x1_nm,
        y0: y0_nm,
        y1: y1_nm,
    };
    match SIMULATOR.with_borrow_mut(|sim| sim.resist(window, max_step_nm)) {
        Ok(Some(read)) => resist_value(&read),
        Ok(None) => Ok(JsValue::NULL),
        Err(error) => Err(thrown(error)),
    }
}

/// [`cutline`]과 같은 줄에서 확산 뒤 표본과 레지스트가 남는 구간을 읽는다.
///
/// 영상이 없거나 마지막 계산이 위반이면 `null`이다. 있으면 `{ blurred, intervals }`이고
/// `intervals`는 구간마다 `from, to`(nm) 두 수다. 고립 패턴은 범위를 타일 안으로 자른다. 타일 밖의
/// 줄과 모르는 방향은 JS 예외다.
#[wasm_bindgen]
pub fn resist_cutline(
    orientation: JsValue,
    position_nm: f64,
    from_nm: f64,
    to_nm: f64,
) -> Result<JsValue, JsValue> {
    let along = match serde_wasm_bindgen::from_value(orientation)? {
        CutOrientation::Horizontal => Axis::X,
        CutOrientation::Vertical => Axis::Y,
    };
    let read = SIMULATOR.with_borrow_mut(|sim| sim.resist_line(along, position_nm, from_nm, to_nm));
    let Some(line) = read.map_err(thrown)? else {
        return Ok(JsValue::NULL);
    };
    let intervals: Vec<f32> = line
        .intervals
        .iter()
        .flat_map(|&[from, to]| [from as f32, to as f32])
        .collect();
    let value = Object::new();
    set(
        &value,
        "blurred",
        &Float32Array::from(line.blurred.as_slice()),
    )?;
    set(
        &value,
        "intervals",
        &Float32Array::from(intervals.as_slice()),
    )?;
    Ok(value.into())
}

/// 확산을 씌운 영상의 `(x_nm, y_nm)` 값. `undefined`인 조건은 [`sample_aerial`]과 같다.
#[wasm_bindgen]
pub fn sample_resist(x_nm: f64, y_nm: f64) -> Option<f32> {
    SIMULATOR.with_borrow_mut(|sim| sim.sample_blurred(x_nm, y_nm))
}

/// 레지스트 카탈로그: `{ controls, thickness_nm }`. 컨트롤의 모양은 [`preset_catalog`]와 같다.
#[wasm_bindgen]
pub fn resist_catalog() -> Result<JsValue, JsValue> {
    Ok(core_resist().serialize(&serializer())?)
}
