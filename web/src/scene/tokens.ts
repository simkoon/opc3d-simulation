// 3D 장면의 색과 재질 상수(D-30, 02.1-UI-SPEC "장면 토큰"). 색 값은 index.css의
// `--color-scene-*`와 몇 개의 기존 토큰에만 있고, 장면은 실행 때 CSS 변수로 읽는다.
// 이 파일은 three를 가져오지 않고 document를 직접 만지지 않는다.

/** 장면이 읽는 토큰의 이름(`--color-` 뒤) */
export const SCENE_COLOR_NAMES = [
  "scene-body",
  "scene-body-dim",
  "scene-edge",
  "scene-glass",
  "scene-water",
  "scene-wafer",
  "scene-substrate",
  "scene-resist",
  "scene-resist-side",
  "scene-resist-cut",
  "scene-cut",
  "scene-base",
  "beam",
  "overlay-before",
  "overlay-line",
  "overlay-halo",
  "page",
  "ink",
] as const;

export type SceneColorName = (typeof SCENE_COLOR_NAMES)[number];
export type SceneColors = Record<SceneColorName, string>;

/**
 * CSS 변수에서 장면의 색을 읽는다. 브라우저에서는 `getComputedStyle(document.documentElement)`를
 * 넘긴다. 빌드가 CSS를 줄이면 값의 표기가 달라질 수 있으므로(여섯 자리가 세 자리로) 받은 글자를
 * 그대로 색으로 넘긴다. 빈 토큰이 있으면 던진다.
 */
export function readSceneColors(style: {
  getPropertyValue(name: string): string;
}): SceneColors {
  return Object.fromEntries(
    SCENE_COLOR_NAMES.map((name) => {
      const value = style.getPropertyValue(`--color-${name}`).trim();
      if (value === "") {
        throw new Error(`CSS 변수 --color-${name}이 비어 있다`);
      }
      return [name, value];
    }),
  ) as SceneColors;
}

/** 렌즈 알과 레티클 유리 */
export const GLASS_OPACITY = 0.28;
/** 액침수 */
export const WATER_OPACITY = 0.45;
/** 빛의 원뿔 */
export const CONE_OPACITY = 0.18;
/** 계산되지 않음 상태의 결과 요소 */
export const NOT_COMPUTED_OPACITY = 0.4;
