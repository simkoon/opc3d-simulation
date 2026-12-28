// aerial image 컬러맵: viridis 256항 LUT, 고정 범위 [0, AERIAL_DISPLAY_MAX] (D-02).
// 이미지의 최소·최대를 읽어 범위를 정하는 코드는 두지 않는다. 패턴마다 색의 뜻이 달라지면 안 된다.

/**
 * 색 범위의 위쪽 끝. 이 파일에 한 번만 정의하고 LUT 인덱스, 범례, 검증 테스트가 모두 이 값을 읽는다.
 * 값 1.2는 스캔 최댓값 1.115(접점 배열 피치 984 nm, CD 593 nm)보다 0.085 크다.
 * 스캔이 훑은 것은 다섯 프리셋의 컨트롤마다 로그 간격 8값의 조합, 프리셋마다 그 가운데 가장 밝은 세 점에서
 * 1 nm까지 좁힌 좌표 패턴 탐색, 코드 리뷰가 찾은 점 하나(접점 배열 피치 1000 nm, CD 590 nm)다.
 * 그 사이의 모든 치수를 계산한 것은 아니므로 범위 전체의 최댓값이라는 보장은 없다.
 * `crates/litho-core/tests/preset_scan.rs`가 아래 상수와 위의 스캔 최댓값을 읽어 매번 확인한다.
 * 상한을 올릴 때는 상수 줄과 이 주석의 상한·여유를 함께 고친다.
 *
 * 위의 값은 기본 광학(C-08의 ICCAD-13 조건)에서 잰 것이다. 조명, NA, 디포커스를 바꾸면 강도가 상한을
 * 넘을 수 있다. 색 범위의 뜻은 바꾸지 않고(D-02) 넘은 픽셀은 맨 위 색으로 그리며, 화면은 범례의
 * "이상" 표시, 컷라인 그래프 위쪽의 선, 통계의 한 줄로 알린다(`overDisplayRange`).
 */
export const AERIAL_DISPLAY_MAX = 1.2;

/** 이 강도가 색 범위를 넘는가. 상한과 같으면 맨 위 색 그대로라 넘은 것이 아니다. */
export function overDisplayRange(v: number): boolean {
  return v > AERIAL_DISPLAY_MAX;
}

// viridis anchor 10개(0, 1/9, ..., 1 위치). 선형 보간으로 256항을 만든다.
const VIRIDIS_ANCHORS = [
  "#440154",
  "#482878",
  "#3e4989",
  "#31688e",
  "#26828e",
  "#1f9e89",
  "#35b779",
  "#6ece58",
  "#b5de2b",
  "#fde725",
] as const;

function parseHex(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function buildLut(): Uint8ClampedArray {
  const anchors = VIRIDIS_ANCHORS.map(parseHex);
  const lut = new Uint8ClampedArray(256 * 4);
  const segments = anchors.length - 1;
  for (let i = 0; i < 256; i++) {
    const pos = (i / 255) * segments;
    const k = Math.min(Math.floor(pos), segments - 1);
    const f = pos - k;
    for (let c = 0; c < 3; c++) {
      lut[i * 4 + c] = Math.round(
        anchors[k][c] * (1 - f) + anchors[k + 1][c] * f,
      );
    }
    lut[i * 4 + 3] = 255;
  }
  return lut;
}

export const aerialLut: Uint8ClampedArray = buildLut();

/** 세기를 LUT 인덱스로 바꾼다. 유한하지 않은 값은 0이다. */
export function aerialIndex(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const i = Math.round((v / AERIAL_DISPLAY_MAX) * 255);
  return Math.max(0, Math.min(255, i));
}

// 마스크 컬러맵: 회색조 LUT. 투과율 0은 크롬(#111827, 어두움), 1은 투과(#FFFFFF, 밝음)이고 선형 보간이다.
// 값은 면적 커버리지에서 온 0~1이라 서브픽셀 에지가 회색으로 보인다. 범위는 aerial처럼 고정이다.
const MASK_DARK = parseHex("#111827");
const MASK_LIGHT = parseHex("#ffffff");

function buildMaskLut(): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const f = i / 255;
    for (let c = 0; c < 3; c++) {
      lut[i * 4 + c] = Math.round(MASK_DARK[c] * (1 - f) + MASK_LIGHT[c] * f);
    }
    lut[i * 4 + 3] = 255;
  }
  return lut;
}

export const maskLut: Uint8ClampedArray = buildMaskLut();

/** 투과율(0~1)을 LUT 인덱스로 바꾼다. 범위 밖은 끝으로 모으고 유한하지 않은 값은 0이다. */
export function maskIndex(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(255, Math.round(v * 255)));
}
