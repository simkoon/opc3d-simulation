// 숫자 표기 규약(UI-SPEC "숫자 표기 규약")의 유일한 구현. 음수 부호는 U+2212다.
import { t } from "./t";

const MINUS = "\u2212";

function withMinus(text: string): string {
  return text.startsWith("-") ? MINUS + text.slice(1) : text;
}

function fixed(v: number, digits: number): string {
  const text = v.toFixed(digits);
  // 0으로 반올림되는 음수("-0.0000")에는 부호를 붙이지 않는다.
  return Number(text) === 0 ? (0).toFixed(digits) : withMinus(text);
}

/** 강도: 소수 4자리 */
export const formatIntensity = (v: number): string => fixed(v, 4);
/**
 * 레지스트 임계값: 소수 4자리. 값이 4자리로 정해졌다(D-34). 임계선(임계값 ÷ 도즈)은 강도이므로
 * formatIntensity를 쓴다.
 */
export const formatThreshold = (v: number): string => fixed(v, 4);
/** 투과율: 소수 2자리 */
export const formatTransmission = (v: number): string => fixed(v, 2);
/** 좌표: 소수 1자리 */
export const formatCoord = (v: number): string => fixed(v, 1);
/** 축 눈금: 정수 */
export const formatAxisTick = (v: number): string => fixed(v, 0);
/** 범례 눈금과 색 범위의 상한: 소수 1자리 */
export const formatLegendTick = (v: number): string => fixed(v, 1);
/** 타일과 표시 영역의 크기(nm): 0.1 nm까지 반올림하고 뒤의 0은 쓰지 않는다 */
export const formatLength = (v: number): string =>
  withMinus(String(Number(v.toFixed(1))));
/** 피치, CD, 팁 간격: 입력한 값 그대로 */
export const formatDim = (v: number): string => withMinus(String(v));
/** 도즈, σ 같은 무차원 배율: 값 그대로, 정수면 소수 1자리(1 -> "1.0") */
export const formatFactor = (v: number): string =>
  Number.isInteger(v) ? fixed(v, 1) : formatDim(v);
/**
 * 컨트롤의 값: 자릿수가 있으면 맞추고(1.2 -> "1.20"), 더 자세한 값은 반올림하지 않는다.
 * 자릿수가 없으면(null) 입력값 그대로다.
 */
export function formatField(v: number, digits: number | null): string {
  if (digits === null || Number(v.toFixed(digits)) !== v) return formatDim(v);
  return fixed(v, digits);
}
/**
 * 차수가 렌즈를 지나는 비율(0~1): 소수 1자리 %. 0%와 100%는 정확히 그 값일 때만 정수로 쓰고,
 * 반올림하면 그렇게 읽힐 일부 통과는 "0.1% 미만"과 "99.9% 초과"다.
 */
export function formatPercent(ratio: number): string {
  if (ratio <= 0) return "0%";
  if (ratio >= 1) return "100%";
  const percent = ratio * 100;
  if (percent < 0.1) return t("pupil.percent_under");
  if (percent > 99.9) return t("pupil.percent_over");
  return `${percent.toFixed(1)}%`;
}
