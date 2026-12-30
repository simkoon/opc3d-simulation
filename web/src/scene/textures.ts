// 코어의 배열을 3D의 데이터 텍스처로 옮긴다(D-02, D-30, SCN-02). 빛의 세기의 색은 2D와 같은 LUT와 같은 색
// 범위에서만 온다(render/lut.ts의 aerialLut). 마스크는 색이 아니라 투과율을 그대로 올리고, 재질이 50%에서
// 갈라 석영 위의 크롬으로 칠한다(D-42 L10). 2D의 마스크 색(maskLut)은 쓰지 않는다.
//
// 방향: 코어의 배열은 행 0이 -y다(C-03). 2D canvas는 그릴 때 행을 뒤집지만 텍스처는 뒤집지 않는다.
// 행 0이 v 0이고, x축으로 -90도 돌린 평면에서 v 0은 앞쪽(+z, 웨이퍼의 -y)이다(coords.ts).

import {
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshBasicMaterial,
  NoColorSpace,
  RGBAFormat,
  ShaderMaterial,
  SRGBColorSpace,
  UnsignedByteType,
  Vector2,
} from "three";
import { aerialIndex, aerialLut, maskIndex } from "../render/lut";
import { type View, type ViewMeta, viewToSourceRect } from "../render/view";
import type { SceneColors } from "./tokens";

/** 마스크를 크롬과 석영으로 가르는 투과율. 셰이더도 이 값에서 만든다(T-02.1-73). */
export const MASK_EDGE = 0.5;

function checkGrid(values: Float32Array, width: number, height: number): void {
  if (values.length !== width * height) {
    throw new Error(
      `배열 길이 ${values.length}가 격자 ${width} x ${height}와 다르다`,
    );
  }
}

/** aerial 강도의 색(0 ~ AERIAL_DISPLAY_MAX, 넘으면 마지막 색). 행의 순서는 입력 그대로다. */
export function aerialBytes(
  values: Float32Array,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  checkGrid(values, width, height);
  const bytes = new Uint8Array(values.length * 4);
  for (let k = 0; k < values.length; k++) {
    const i = aerialIndex(values[k]) * 4;
    bytes[4 * k] = aerialLut[i];
    bytes[4 * k + 1] = aerialLut[i + 1];
    bytes[4 * k + 2] = aerialLut[i + 2];
    bytes[4 * k + 3] = aerialLut[i + 3];
  }
  return bytes;
}

/**
 * 마스크 투과율(0 ~ 1)을 색 없이 바이트로. R, G, B가 같은 값이고 알파는 255다. 0 ~ 255로 옮기는 반올림과
 * 범위 밖, 유한하지 않은 값의 처리는 2D의 `maskIndex`와 같다. 행의 순서는 입력 그대로다.
 */
export function coverageBytes(
  values: Float32Array,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  checkGrid(values, width, height);
  const bytes = new Uint8Array(values.length * 4);
  for (let k = 0; k < values.length; k++) {
    const v = maskIndex(values[k]);
    bytes[4 * k] = v;
    bytes[4 * k + 1] = v;
    bytes[4 * k + 2] = v;
    bytes[4 * k + 3] = 255;
  }
  return bytes;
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

/**
 * 투과율을 담는 텍스처. 색이 아니라 값이라 색 공간 변환이 없다. 확대는 선형이고, 무늬가 작게 보이는
 * 곳(장비 단계)에서는 밉맵이 평균 투과율을 준다. 비스듬히 보는 면이라 비등방 표본을 쓴다.
 */
export function makeCoverageTexture(
  width: number,
  height: number,
): DataTexture {
  const texture = new DataTexture(
    new Uint8Array(width * height * 4),
    width,
    height,
    RGBAFormat,
    UnsignedByteType,
  );
  texture.colorSpace = NoColorSpace;
  texture.flipY = false;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * 가장자리의 계단. 투과율 `t`가 `MASK_EDGE`에서 폭 `width` 안이면 매끄럽게 오르고, 밖이면 0(크롬)이나
 * 1(석영)이다. 셰이더의 `smoothstep`과 같은 식이다.
 */
export function edgeMix(t: number, width: number): number {
  const low = MASK_EDGE - 0.5 * width;
  const high = MASK_EDGE + 0.5 * width;
  const x = Math.min(1, Math.max(0, (t - low) / (high - low)));
  return x * x * (3 - 2 * x);
}

/** 한 화소에 텍셀이 이만큼 들어가면 가르기를 그만두기 시작하고, 끝 값부터는 평균 투과율 그대로다. */
const UNRESOLVED_TEXELS = [1.5, 4];

const MASK_VERTEX = `
uniform vec2 offset;
uniform vec2 repeat;
varying vec2 vCoverageUv;

void main() {
  vCoverageUv = offset + uv * repeat;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// 폭은 화면 미분(`fwidth`)이라 가장자리가 어느 배율에서나 한 화소 안에서 매끄럽다. 무늬가 화소보다 작아지면
// 밉맵의 평균을 50%에서 가르면 한 색의 판이 되므로, 가르기를 풀고 평균 투과율로 섞는다.
const MASK_FRAGMENT = `
const float MASK_EDGE = ${MASK_EDGE.toFixed(4)};

uniform sampler2D coverage;
uniform vec3 chrome;
uniform vec3 quartz;
uniform float opacity;
varying vec2 vCoverageUv;

void main() {
  float t = texture2D(coverage, vCoverageUv).r;
  float width = max(fwidth(t), 1e-4);
  float edge = smoothstep(MASK_EDGE - 0.5 * width, MASK_EDGE + 0.5 * width, t);
  vec2 texel = vCoverageUv * vec2(textureSize(coverage, 0));
  float footprint = max(length(dFdx(texel)), length(dFdy(texel)));
  float unresolved = smoothstep(${UNRESOLVED_TEXELS[0].toFixed(1)}, ${UNRESOLVED_TEXELS[1].toFixed(1)}, footprint);
  gl_FragColor = vec4(mix(chrome, quartz, mix(edge, t, unresolved)), opacity);
  #include <colorspace_fragment>
}
`;

export type MaskColors = Pick<SceneColors, "scene-chrome" | "scene-quartz">;

/** 마스크 재질의 색 유니폼을 토큰의 값으로 바꾼다. */
export function setMaskColors(
  material: ShaderMaterial,
  colors: MaskColors,
): void {
  material.uniforms.chrome.value.set(colors["scene-chrome"]);
  material.uniforms.quartz.value.set(colors["scene-quartz"]);
}

/**
 * 투과율 텍스처를 50%에서 갈라 크롬과 석영으로 칠하는 재질. 조명도 환경도 톤 매핑도 거치지 않아 두 화질
 * 단계에서 같고 토큰의 색 그대로다. 관심 영역은 `offset`, `repeat` 유니폼이다.
 */
export function maskMaterial(
  texture: DataTexture,
  colors: MaskColors,
): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      coverage: { value: texture },
      chrome: { value: new Color(colors["scene-chrome"]) },
      quartz: { value: new Color(colors["scene-quartz"]) },
      opacity: { value: 1 },
      offset: { value: new Vector2(0, 0) },
      repeat: { value: new Vector2(1, 1) },
    },
    vertexShader: MASK_VERTEX,
    fragmentShader: MASK_FRAGMENT,
    toneMapped: false,
  });
}

/**
 * CSS의 색 글자를 셰이더의 vec3 값으로. 색 변환을 거치지 않고 토큰의 값 그대로 칠한다. 빌드가 값을 세
 * 자리로 줄일 수 있어(tokens.ts) 글자를 직접 자르지 않는다.
 */
export function glslColor(color: string): string {
  const hex = new Color(color).getHex(SRGBColorSpace);
  return [hex >> 16, (hex >> 8) & 255, hex & 255]
    .map((value) => (value / 255).toFixed(4))
    .join(", ");
}
