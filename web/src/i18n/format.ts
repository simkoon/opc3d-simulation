// 숫자 표기 규약(UI-SPEC "숫자 표기 규약")의 유일한 구현. 음수 부호는 U+2212다.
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
/** 투과율: 소수 2자리 */
export const formatTransmission = (v: number): string => fixed(v, 2);
/** 좌표: 소수 1자리 */
export const formatCoord = (v: number): string => fixed(v, 1);
/** 축 눈금: 정수 */
export const formatAxisTick = (v: number): string => fixed(v, 0);
/** 피치, CD, 팁 간격: 입력한 값 그대로 */
export const formatDim = (v: number): string => withMinus(String(v));
