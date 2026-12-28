//! `litho-core`를 브라우저 워커에 노출하는 wasm-bindgen 바인딩.

use js_sys::{Array, Float32Array, Object, Reflect};
use litho_core::{
    CutOrientation, PupilContent, PupilData, Quality, Scenario, Simulator,
    optics_catalog as core_optics, preset_catalog as core_catalog,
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
