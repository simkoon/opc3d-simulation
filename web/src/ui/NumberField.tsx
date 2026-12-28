import { useEffect, useState } from "react";
import { type FieldEvent, initialFieldState, reduceField } from "./numberField";

interface NumberFieldProps {
  /** 지금 시나리오의 값. 슬라이더나 초기화로 바뀌면 칸의 글자가 따라간다. NaN도 올 수 있다. */
  value: number;
  /** Enter, 포커스 아웃, 방향키에서만 불린다. 범위를 걸러내지 않고 NaN도 그대로 넘긴다(D-07). */
  onCommit: (value: number) => void;
  /** 방향키 한 칸의 크기 */
  step: number;
  /** 글자의 소수 자릿수. null이면 값 그대로다. */
  digits: number | null;
  /** 음수를 받는 칸인가. 숫자 전용 키패드에는 빼기 키가 없어 글자 키패드를 띄운다. */
  signed?: boolean;
  id: string;
  testId: string;
  ariaLabel: string;
  invalid?: boolean;
  describedBy?: string;
  /**
   * 주면 범위 밖 값은 가까운 끝으로 당기고, 숫자가 아니면 직전 값으로 돌린다. 물리 입력이 아닌
   * 칸(컷라인의 위치)에 쓴다. 치수와 광학 칸은 주지 않아 값이 그대로 코어로 간다(D-07).
   */
  limits?: { min: number; max: number };
  /** 포커스는 받지만 고칠 수 없다. */
  disabled?: boolean;
}

// type="number"는 범위 보정과 스피너가 위반 값을 가리므로 쓰지 않는다(UI-SPEC).
export function NumberField({
  value,
  onCommit,
  step,
  digits,
  signed = false,
  id,
  testId,
  ariaLabel,
  invalid = false,
  describedBy,
  limits,
  disabled = false,
}: NumberFieldProps) {
  const [state, setState] = useState(() => initialFieldState(value, digits));

  useEffect(() => {
    setState(
      (prev) =>
        reduceField(prev, { type: "external", value }, { step, digits }).state,
    );
  }, [value, step, digits]);

  const apply = (event: FieldEvent) => {
    const r = reduceField(state, event, { step, digits });
    if (limits && r.commit !== undefined) {
      const next = Number.isNaN(r.commit)
        ? value
        : Math.min(limits.max, Math.max(limits.min, r.commit));
      setState(initialFieldState(next, digits));
      if (next !== value) onCommit(next);
      return;
    }
    setState(r.state);
    if (r.commit !== undefined) onCommit(r.commit);
  };

  return (
    <input
      id={id}
      data-testid={testId}
      type="text"
      inputMode={signed ? "text" : "decimal"}
      autoComplete="off"
      spellCheck={false}
      aria-label={ariaLabel}
      aria-invalid={invalid ? "true" : undefined}
      aria-describedby={describedBy}
      aria-disabled={disabled ? "true" : undefined}
      readOnly={disabled}
      value={state.text}
      onChange={(e) => apply({ type: "input", text: e.target.value })}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => apply({ type: "blur" })}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          apply({ type: "enter" });
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          if (!disabled) {
            apply({ type: "key", key: e.key, shift: e.shiftKey });
          }
        } else if (e.key === "Escape") {
          e.preventDefault();
          apply({ type: "escape" });
        }
      }}
      className={`h-11 w-16 rounded-sm border bg-page px-2 py-0 text-right text-body text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-disabled:border-dashed aria-disabled:text-ink-secondary compact:h-6 ${
        invalid ? "border-error" : "border-line-control"
      }`}
    />
  );
}
