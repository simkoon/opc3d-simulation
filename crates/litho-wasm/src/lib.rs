//! `litho-core`를 브라우저 워커에 노출하는 wasm-bindgen 바인딩.

use wasm_bindgen::prelude::*;

/// 엔진(`litho-core`)의 버전 문자열.
#[wasm_bindgen]
pub fn engine_version() -> String {
    litho_core::VERSION.to_string()
}
