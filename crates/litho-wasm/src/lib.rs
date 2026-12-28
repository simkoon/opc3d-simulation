//! `litho-core`를 브라우저 워커에 노출하는 wasm-bindgen 바인딩.

use js_sys::{Float32Array, Object, Reflect};
use litho_core::{
    ImageSampler, Scenario, optics_catalog as core_optics, preset_catalog as core_catalog,
    simulate_with_sampler,
};
use serde::Serialize;
use serde_wasm_bindgen::Serializer;
use std::cell::RefCell;
use wasm_bindgen::prelude::*;

thread_local! {
    /// 마지막으로 계산한 영상. 마지막 계산이 입력 위반으로 끝났으면 `None`이다.
    static LAST_IMAGE: RefCell<Option<ImageSampler>> = const { RefCell::new(None) };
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

/// 시나리오를 계산한다.
///
/// 성공하면 `{ ok: true, aerial: Float32Array, mask: Float32Array, stats, meta }`(마스크는
/// aerial과 같은 표시 격자의 면적 커버리지 래스터), 입력 위반이면
/// `{ ok: false, violations }`를 돌려준다. 시나리오의 형식이 틀리면(알 수 없는 프리셋,
/// 객체가 아님) JS 예외를 던진다.
#[wasm_bindgen]
pub fn compute(scenario: JsValue) -> Result<JsValue, JsValue> {
    let scenario: Scenario = serde_wasm_bindgen::from_value(scenario)?;
    let ser = serializer();
    let result = Object::new();
    let computed = simulate_with_sampler(&scenario);
    LAST_IMAGE.set(None);
    match computed {
        Ok((out, sampler)) => {
            LAST_IMAGE.set(Some(sampler));
            set(&result, "ok", &JsValue::TRUE)?;
            set(
                &result,
                "aerial",
                &Float32Array::from(out.aerial.as_slice()),
            )?;
            set(&result, "mask", &Float32Array::from(out.mask.as_slice()))?;
            set(&result, "stats", &out.stats.serialize(&ser)?)?;
            set(&result, "meta", &out.meta.serialize(&ser)?)?;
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
    LAST_IMAGE.with_borrow(|image| image.as_ref()?.sample(x_nm, y_nm))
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
