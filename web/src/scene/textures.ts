// 코어의 배열을 3D의 데이터 텍스처로 옮긴다(D-02, D-30, SCN-02). 색은 2D와 같은 LUT와 같은 색
// 범위에서만 온다(render/lut.ts의 aerialLut, maskLut).
//
// 방향: 코어의 배열은 행 0이 -y다(C-03). 2D canvas는 그릴 때 행을 뒤집지만 텍스처는 뒤집지 않는다.
// 행 0이 v 0이고, x축으로 -90도 돌린 평면에서 v 0은 앞쪽(+z, 웨이퍼의 -y)이다(coords.ts).

import {
  DataTexture,
  LinearFilter,
  MeshBasicMaterial,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from "three";
import { aerialIndex, aerialLut, maskIndex, maskLut } from "../render/lut";
import { type View, type ViewMeta, viewToSourceRect } from "../render/view";

/** 값마다 LUT의 RGBA 하나. 행의 순서는 입력 그대로다. */
function lutBytes(
  values: Float32Array,
  width: number,
  height: number,
  lut: Uint8ClampedArray,
  index: (v: number) => number,
): Uint8Array<ArrayBuffer> {
  if (values.length !== width * height) {
    throw new Error(
      `배열 길이 ${values.length}가 격자 ${width} x ${height}와 다르다`,
    );
  }
  const bytes = new Uint8Array(values.length * 4);
  for (let k = 0; k < values.length; k++) {
    const i = index(values[k]) * 4;
    bytes[4 * k] = lut[i];
    bytes[4 * k + 1] = lut[i + 1];
    bytes[4 * k + 2] = lut[i + 2];
    bytes[4 * k + 3] = lut[i + 3];
  }
  return bytes;
}

/** aerial 강도의 색(0 ~ AERIAL_DISPLAY_MAX, 넘으면 마지막 색) */
export function aerialBytes(
  values: Float32Array,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  return lutBytes(values, width, height, aerialLut, aerialIndex);
}

/** 마스크 투과율의 색(0 ~ 1) */
export function maskBytes(
  values: Float32Array,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  return lutBytes(values, width, height, maskLut, maskIndex);
}

/**
 * 이어진 스펙트럼의 크기를 한 색의 RGBA로. 크기는 알파다. 0행(-y)이 맨 앞이라 다른 텍스처와 방향이 같다.
 */
export function spectrumBytes(
  { nx, ny, magnitude }: { nx: number; ny: number; magnitude: Float32Array },
  [r, g, b]: readonly [number, number, number],
): Uint8Array<ArrayBuffer> {
  if (magnitude.length !== nx * ny) {
    throw new Error(
      `배열 길이 ${magnitude.length}가 격자 ${nx} x ${ny}와 다르다`,
    );
  }
  const bytes = new Uint8Array(magnitude.length * 4);
  for (let k = 0; k < magnitude.length; k++) {
    bytes[4 * k] = r;
    bytes[4 * k + 1] = g;
    bytes[4 * k + 2] = b;
    bytes[4 * k + 3] = Math.round(magnitude[k] * 255);
  }
  return bytes;
}

/** RGBA 바이트의 텍스처. 조명 없는 재질에 `toneMapped: false`로 쓰면 LUT의 색이 그대로 나온다. */
export function makeDataTexture(
  bytes: Uint8Array<ArrayBuffer>,
  width: number,
  height: number,
): DataTexture {
  const texture = new DataTexture(
    bytes,
    width,
    height,
    RGBAFormat,
    UnsignedByteType,
  );
  texture.colorSpace = SRGBColorSpace;
  texture.flipY = false;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * 표시 영역만 보이게 하는 텍스처의 `offset`과 `repeat`. 2D가 canvas에서 잘라 그리는 사각형
 * (`viewToSourceRect`)과 같다. `sy`는 위에서 센 값이라 v는 아래에서 다시 센다.
 */
export function roiTransform(
  view: View,
  meta: ViewMeta,
): { offset: [number, number]; repeat: [number, number] } {
  const [gw, gh] = meta.display_grid;
  const { sx, sy, sw, sh } = viewToSourceRect(view, meta);
  return {
    offset: [sx / gw, (gh - sy - sh) / gh],
    repeat: [sw / gw, sh / gh],
  };
}

/** 데이터 텍스처를 그대로 보이는 재질. 조명도 톤 매핑도 거치지 않아 2D의 색과 같다. */
export function unlitMaterial(texture: DataTexture): MeshBasicMaterial {
  return new MeshBasicMaterial({ map: texture, toneMapped: false });
}
