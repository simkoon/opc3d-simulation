// 숫자 입력 칸의 순수 상태 전이. 화면 없이 테스트한다.
//
// 이 파일은 글자를 숫자로 읽을 뿐 값이 허용 범위 안인지는 판단하지 않는다.
// 범위 밖 값, 빈 칸, 숫자가 아닌 글자(NaN)는 그대로 확정되어 코어로 가고,
// 거부는 코어의 validate가 한다(D-07).

import { formatField } from "../i18n/format";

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

/** 칸의 방향키 한 칸과 글자의 자릿수. 코어의 컨트롤 목록에서 온다. */
export interface FieldFormat {
  step: number;
  digits: number | null;
}

/** 1씩 움직이고 값을 그대로 보이는 칸(치수). */
const PLAIN: FieldFormat = { step: 1, digits: null };

export interface FieldTransition {
  state: FieldState;
  /** 이번 이벤트로 확정된 값. 확정이 없으면 undefined다. NaN도 확정 값이다. */
  commit?: number;
}

/** 칸에 보일 글자. NaN은 빈 칸이다. */
export const textOf = (value: number, digits: number | null = null): string =>
  Number.isNaN(value) ? "" : formatField(value, digits);

export const initialFieldState = (
  value: number,
  digits: number | null = null,
): FieldState => ({
  text: textOf(value, digits),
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

function commitText(state: FieldState, digits: number | null): FieldTransition {
  const parsed = parseNumber(state.text);
  // 자릿수가 정해진 칸은 읽은 숫자를 그 자릿수로 다시 쓴다. 그 밖에는 친 글자를 남기되,
  // 앞의 하이픈은 화면의 음수 부호(U+2212)로 바꾼다.
  const text = Number.isNaN(parsed)
    ? state.text
    : digits === null
      ? state.text.replace(/^\s*-/, "\u2212")
      : formatField(parsed, digits);
  if (Object.is(parsed, state.committed)) {
    return { state: text === state.text ? state : { ...state, text } };
  }
  return { state: { text, committed: parsed }, commit: parsed };
}

export function reduceField(
  state: FieldState,
  event: FieldEvent,
  { step, digits }: FieldFormat = PLAIN,
): FieldTransition {
  switch (event.type) {
    case "input":
      return { state: { ...state, text: event.text } };
    case "enter":
    case "blur":
      return commitText(state, digits);
    case "key": {
      const typed = parseNumber(state.text);
      const base = Number.isNaN(typed) ? state.committed : typed;
      if (Number.isNaN(base)) return { state };
      const delta = event.shift ? step * 10 : step;
      // 0.1 + 0.2 같은 부동소수 꼬리가 칸에 보이지 않게 한다.
      const next = Number(
        (base + (event.key === "ArrowUp" ? delta : -delta)).toFixed(6),
      );
      return {
        state: { text: textOf(next, digits), committed: next },
        commit: next,
      };
    }
    case "escape":
      return { state: { ...state, text: textOf(state.committed, digits) } };
    case "external":
      if (Object.is(event.value, state.committed)) return { state };
      return { state: initialFieldState(event.value, digits) };
  }
}
