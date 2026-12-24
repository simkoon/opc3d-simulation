// 화면 문자열의 유일한 출처(D-19). 한국어 사전 하나만 둔다.
// 값이 필요한 문구는 (p) => string 함수로 둔다.
export const ko = {
  "app.title": "OPC 3D 리소그래피 시뮬레이션",
  "app.subtitle": "프리셋 마스크의 aerial image를 브라우저에서 직접 계산합니다",
  "panel.aerial.title": "Aerial image",
  "panel.aerial.subtitle": "부분 간섭 강도",
  "stats.min": "최소 강도",
  "stats.max": "최대 강도",
  "stats.center": "패턴 중심 강도",
  "stats.scope": "계산 타일 전체 기준",
  "stats.stale": "마지막 유효 결과",
  "status.loading_engine": "계산 엔진을 불러오는 중…",
  "status.computing": "계산 중…",
  "status.done_sr": "계산이 끝났습니다",
  "status.not_computed": "계산되지 않음",
  "status.not_computed_more": (p: { n: string }) => `외 ${p.n}건`,
  "status.not_computed_sr": (p: { reason: string }) =>
    `계산되지 않았습니다. ${p.reason}`,
  "empty.heading": "이 조건에서는 결과를 계산할 수 없습니다",
  "empty.body": (p: { reason: string }) => p.reason,
  "empty.initial": "첫 계산을 기다리는 중입니다.",
  "engine.failed.heading": "계산 엔진을 시작하지 못했습니다",
  "engine.failed.body":
    "이 브라우저에서 WebAssembly 계산 엔진을 불러오지 못했습니다. 페이지를 새로고침해도 같으면 최신 Chrome, Edge, Firefox, Safari에서 열어 주세요.",
  "engine.failed.retry": "계산 엔진 다시 불러오기",
  "engine.failed.details": "기술 정보",
  "engine.crashed.heading": "계산 중 오류가 발생했습니다",
  "engine.crashed.body":
    "계산 엔진이 멈춰 다시 시작했습니다. 같은 오류가 반복되면 값을 바꿔 보거나 페이지를 새로고침하세요.",
  "error.cd_not_less_than_pitch": (p: { cd_nm: string; pitch_nm: string }) =>
    `CD ${p.cd_nm} nm, 피치 ${p.pitch_nm} nm: CD는 피치보다 작아야 합니다. CD를 줄이거나 피치를 늘리세요.`,
  "error.out_of_range": (p: {
    field: string;
    value: string;
    min: string;
    max: string;
  }) =>
    `${p.field} ${p.value} nm: 허용 범위(${p.min}~${p.max} nm) 밖입니다. 범위 안의 값으로 바꾸세요.`,
  "error.not_finite": (p: { field: string }) =>
    `${p.field}: 숫자를 입력해 주세요.`,
  "error.pixel_too_coarse": (p: { pixel_nm: string; max_pixel_nm: string }) =>
    `계산 픽셀 ${p.pixel_nm} nm: λ/(4·NA) = ${p.max_pixel_nm} nm 이하여야 합니다. 그리드를 더 촘촘하게 잡아야 합니다.`,
  "error.isolated_tile_too_small": (p: {
    tile_nm: string;
    min_tile_nm: string;
  }) =>
    `고립 패턴의 계산 타일 ${p.tile_nm} nm: 최소 ${p.min_tile_nm} nm 이상이어야 합니다. 타일을 키워야 합니다.`,
  "error.grid_too_large": (p: { n: string; max_n: string }) =>
    `계산 그리드 ${p.n}: 최대 ${p.max_n}까지 허용됩니다. 타일을 줄이거나 픽셀을 키워야 합니다.`,
  "error.overlapping_features":
    "겹치는 도형이 있어 계산하지 않았습니다. 도형이 서로 겹치지 않게 정의해야 합니다.",
  "error.unknown": (p: { code: string }) =>
    `알 수 없는 오류로 계산하지 않았습니다. 치수를 바꿔 다시 계산하고, 계속되면 페이지를 새로 고치세요. (코드: ${p.code})`,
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
