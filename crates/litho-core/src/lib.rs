//! Lithography imaging engine. 마스크 패턴과 광학 조건에서 aerial image를 계산하는
//! 물리 코어로, 브라우저 의존성 없이 네이티브 테스트와 WASM 빌드가 같은 코드를 쓴다.

/// 크레이트 버전 문자열(`CARGO_PKG_VERSION`).
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
