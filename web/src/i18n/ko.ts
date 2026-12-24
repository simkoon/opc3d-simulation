// 화면 문자열의 유일한 출처(D-19). 한국어 사전 하나만 둔다.
// 값이 필요한 문구는 (p) => string 함수로 둔다.
export const ko = {
  "app.title": "OPC 3D 리소그래피 시뮬레이션",
  "app.subtitle": "프리셋 마스크의 aerial image를 브라우저에서 직접 계산합니다",
  "panel.aerial.title": "Aerial image",
  "panel.aerial.subtitle": "부분 간섭 강도",
  "stats.center": "패턴 중심 강도",
  "status.loading_engine": "계산 엔진을 불러오는 중…",
  "status.computing": "계산 중…",
  "engine.failed.heading": "계산 엔진을 시작하지 못했습니다",
  "engine.failed.body":
    "이 브라우저에서 WebAssembly 계산 엔진을 불러오지 못했습니다. 페이지를 새로고침해도 같으면 최신 Chrome, Edge, Firefox, Safari에서 열어 주세요.",
  "engine.crashed.heading": "계산 중 오류가 발생했습니다",
  "engine.crashed.body":
    "계산 엔진이 멈춰 다시 시작했습니다. 같은 오류가 반복되면 값을 바꿔 보거나 페이지를 새로고침하세요.",
  "controls.title": "치수",
  "controls.reset": "치수를 기본값으로 되돌리기",
  "field.pitch": "피치",
  "field.cd": "CD",
  "field.gap": "팁 간격",
  "control.unit": "nm",
  "control.range": (p: { min: string; max: string }) =>
    `허용 범위 ${p.min}~${p.max} nm`,
  "control.slider_aria": (p: { field: string }) =>
    `${p.field} 슬라이더, 단위 nm`,
  "control.input_aria": (p: { field: string }) =>
    `${p.field} 숫자 입력, 단위 nm`,
} as const;
