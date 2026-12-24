import { useEffect, useState } from "react";
import { type FieldEvent, initialFieldState, reduceField } from "./numberField";

interface NumberFieldProps {
  /** 지금 시나리오의 값. 슬라이더나 초기화로 바뀌면 칸의 글자가 따라간다. NaN도 올 수 있다. */
  value: number;
  /** Enter, 포커스 아웃, 방향키에서만 불린다. 범위를 걸러내지 않고 NaN도 그대로 넘긴다(D-07). */
  onCommit: (value: number) => void;
  id: string;
  testId: string;
  ariaLabel: string;
  invalid?: boolean;
  describedBy?: string;
}

// type="number"는 범위 보정과 스피너가 위반 값을 가리므로 쓰지 않는다(UI-SPEC).
export function NumberField({
  value,
  onCommit,
  id,
  testId,
  ariaLabel,
  invalid = false,
  describedBy,
}: NumberFieldProps) {
  const [state, setState] = useState(() => initialFieldState(value));

  useEffect(() => {
    setState((prev) => reduceField(prev, { type: "external", value }).state);
  }, [value]);

  const apply = (event: FieldEvent) => {
    const r = reduceField(state, event);
    setState(r.state);
    if (r.commit !== undefined) onCommit(r.commit);
  };

  return (
    <input
      id={id}
      data-testid={testId}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      aria-label={ariaLabel}
      aria-invalid={invalid ? "true" : undefined}
      aria-describedby={describedBy}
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
          apply({ type: "key", key: e.key, shift: e.shiftKey });
        } else if (e.key === "Escape") {
          e.preventDefault();
          apply({ type: "escape" });
        }
      }}
      className={`h-10 w-20 border bg-page px-2 text-right text-body text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent ${
        invalid ? "border-error" : "border-line-control"
      }`}
    />
  );
}
