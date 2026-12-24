// aerial image 컬러맵: viridis 256항 LUT, 고정 범위 [0, AERIAL_DISPLAY_MAX] (D-02).
// 이미지의 최소·최대를 읽어 범위를 정하는 코드는 두지 않는다. 패턴마다 색의 뜻이 달라지면 안 된다.

/**
 * 색 범위의 위쪽 끝. 이 파일에 한 번만 정의하고 LUT 인덱스, 범례, 검증 테스트가 모두 이 값을 읽는다.
 * 값 1.2는 다섯 프리셋의 허용 치수 범위 전체를 훑은 최대 강도(1.0803, 접점 배열 피치 1000 nm, CD 800 nm)보다 크다.
 * `crates/litho-core/tests/preset_scan.rs`가 이 줄의 숫자를 읽어 매번 그 사실을 확인한다. 올릴 때는 이 줄만 고친다.
 */
export const AERIAL_DISPLAY_MAX = 1.2;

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
