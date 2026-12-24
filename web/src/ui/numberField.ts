// 숫자 입력 칸의 순수 상태 전이. 화면 없이 테스트한다.
//
// 이 파일은 글자를 숫자로 읽을 뿐 값이 허용 범위 안인지는 판단하지 않는다.
// 범위 밖 값, 빈 칸, 숫자가 아닌 글자(NaN)는 그대로 확정되어 코어로 가고,
// 거부는 코어의 validate가 한다(D-07).

import { formatDim } from "../i18n/format";

export interface FieldState {
  /** 칸에 보이는 글자 */
  text: string;
  /** 마지막으로 확정한 값. 빈 칸이나 숫자가 아닌 글자는 NaN이다. */
  committed: number;
}

export type FieldEvent =
  | { type: "input"; text: string }
  | { type: "enter" }
  | { type: "blur" }
  | { type: "key"; key: "ArrowUp" | "ArrowDown"; shift: boolean }
  | { type: "escape" }
  | { type: "external"; value: number };

export interface FieldTransition {
  state: FieldState;
  /** 이번 이벤트로 확정된 값. 확정이 없으면 undefined다. NaN도 확정 값이다. */
  commit?: number;
}

/** 칸에 보일 글자. NaN은 빈 칸이다. */
export const textOf = (value: number): string =>
  Number.isNaN(value) ? "" : formatDim(value);

export const initialFieldState = (value: number): FieldState => ({
  text: textOf(value),
  committed: value,
});

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/** 글자를 숫자로 읽는다. 읽을 수 없으면 NaN. 표시에 쓰는 음수 부호 U+2212도 읽는다. */
export function parseNumber(text: string): number {
  const normalized = text.trim().replace("\u2212", "-");
  return NUMBER.test(normalized) ? Number(normalized) : Number.NaN;
}

/** 슬라이더 썸 위치 전용. 범위 밖 값과 NaN을 가까운 끝으로 붙인다. 보내는 값은 바꾸지 않는다. */
export function sliderValue(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function commitText(state: FieldState): FieldTransition {
  const parsed = parseNumber(state.text);
  if (Object.is(parsed, state.committed)) return { state };
  return { state: { ...state, committed: parsed }, commit: parsed };
}

export function reduceField(
  state: FieldState,
  event: FieldEvent,
): FieldTransition {
  switch (event.type) {
    case "input":
      return { state: { ...state, text: event.text } };
    case "enter":
    case "blur":
      return commitText(state);
    case "key": {
      const typed = parseNumber(state.text);
      const base = Number.isNaN(typed) ? state.committed : typed;
      if (Number.isNaN(base)) return { state };
      const step = event.shift ? 10 : 1;
      // 0.1 + 0.2 같은 부동소수 꼬리가 칸에 보이지 않게 한다.
      const next = Number(
        (base + (event.key === "ArrowUp" ? step : -step)).toFixed(6),
      );
      return {
        state: { text: textOf(next), committed: next },
        commit: next,
      };
    }
    case "escape":
      return { state: { ...state, text: textOf(state.committed) } };
    case "external":
      if (Object.is(event.value, state.committed)) return { state };
      return { state: initialFieldState(event.value) };
  }
}
