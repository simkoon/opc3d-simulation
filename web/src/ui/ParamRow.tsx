import { Label, Slider } from "radix-ui";
import { type ReactNode, useEffect, useRef } from "react";
import type { ControlSpec } from "../compute/types";
import { formatField } from "../i18n/format";
import { t } from "../i18n/t";
import { useSimStore, type ValueMode } from "../store/simStore";
import { ResetIcon } from "./icons";
import { NumberField } from "./NumberField.tsx";
import { sliderValue } from "./numberField";

/** 2px accent 링, 오프셋 2px. 모든 컨트롤이 같은 링을 쓴다. */
export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * 고르는 칸(프리셋, 조명, 방향, 표시 영역, 컷라인 방향)의 공통 모양. 테두리 대신 면으로 서 있고,
 * 고른 칸만 `accent-soft` 바탕에 1px `accent` 테두리와 `accent` 글자다. 투명한 1px 테두리는 자리를
 * 지키고 강제 색 모드에서 칸의 윤곽이 된다. radix의 라디오는 aria-checked, 토글은 data-state로 온다.
 */
export const choiceClass = `press cursor-pointer rounded-sm border border-transparent py-0 text-ink-secondary hover:bg-raised hover:text-ink aria-checked:border-accent aria-checked:bg-accent-soft aria-checked:text-accent aria-checked:hover:bg-accent-soft aria-checked:hover:text-accent data-[state=on]:border-accent data-[state=on]:bg-accent-soft data-[state=on]:text-accent data-[state=on]:hover:bg-accent-soft data-[state=on]:hover:text-accent ${focusRing}`;

/** 글자 버튼(링크 복사, 알림의 버튼). 조용한 1px 선과 면. 쓸 수 없으면 점선이다. */
export const buttonClass = `press cursor-pointer rounded-sm border border-line bg-panel py-0 text-body text-ink hover:bg-raised aria-disabled:cursor-default aria-disabled:border-dashed aria-disabled:border-line-control aria-disabled:text-ink-secondary aria-disabled:hover:bg-panel ${focusRing}`;

/** 툴팁과 작은 상자의 면. 폭은 쓰는 곳이 정한다. */
export const popClass =
  "pop z-10 rounded-sm border border-line bg-raised text-ink";

/**
 * 묶음 제목 줄의 오른쪽 끝에 놓는 "기본값으로 되돌리기" 글자 버튼. 이미 기본값이면
 * `aria-disabled`라 포커스는 받지만 아무것도 하지 않는다. 제목 줄 20px를 늘리지 않는다.
 */
export function SectionHeading({
  id,
  title,
  reset,
}: {
  id: string;
  title: string;
  reset?: {
    testId: string;
    label: string;
    atDefault: boolean;
    onReset: () => void;
  };
}) {
  return (
    <div className="flex items-center justify-between gap-2 compact:h-5">
      <h2 id={id} className="m-0 text-body font-semibold">
        {title}
      </h2>
      {reset && (
        <button
          type="button"
          data-testid={reset.testId}
          aria-disabled={reset.atDefault ? "true" : undefined}
          onClick={() => {
            if (!reset.atDefault) reset.onReset();
          }}
          // 이미 기본값이면 보조 글자색으로 물러난다. 오른쪽 끝은 아래 줄의 범위 글자와 맞춘다.
          className={`press -mr-1 inline-flex h-11 cursor-pointer items-center gap-1 rounded-sm border border-transparent bg-transparent px-1 py-0 text-label text-ink hover:bg-raised aria-disabled:cursor-default aria-disabled:text-ink-secondary aria-disabled:hover:bg-transparent compact:h-6 ${focusRing}`}
        >
          <ResetIcon />
          {reset.label}
        </button>
      )}
    </div>
  );
}

const FILL = "absolute h-full bg-accent forced-colors:bg-[Highlight]";

/**
 * 0을 걸치는 범위의 채움: 왼쪽 끝이 아니라 0에서 썸까지 채우고 0 자리에 표시를 둔다. 왼쪽부터
 * 채우면 0이 절반쯤 찬 것처럼 보인다. radix의 Range는 늘 왼쪽 끝에서 시작해 여기서는 쓰지 않는다.
 */
function ZeroFill({ spec, value }: { spec: ControlSpec; value: number }) {
  const at = (v: number) => ((v - spec.min) / (spec.max - spec.min)) * 100;
  const zero = at(0);
  const thumb = at(sliderValue(value, spec.min, spec.max));
  return (
    <>
      <span
        data-testid={`control-${spec.field}-fill`}
        style={{
          left: `${Math.min(zero, thumb)}%`,
          width: `${Math.abs(thumb - zero)}%`,
        }}
        className={FILL}
      />
      <span
        data-testid={`control-${spec.field}-zero`}
        style={{ left: `${zero}%` }}
        className="absolute top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 bg-ink-secondary forced-colors:bg-[CanvasText]"
      />
    </>
  );
}

/** 카탈로그가 오기 전의 자리 막대. */
export function ParamRowSkeleton({
  testId,
  rows,
}: {
  testId: string;
  rows: number;
}) {
  return (
    <div data-testid={testId} aria-hidden="true" className="flex flex-col">
      {Array.from({ length: rows }, (_, i) => (
        // 자리 막대는 순서가 바뀌지 않고 상태가 없다. 줄의 높이는 실제 줄과 같고, 막대는 줄보다
        // 얇아 이웃 줄과 붙지 않는다.
        // biome-ignore lint/suspicious/noArrayIndexKey: 막대에는 id가 없다
        <div key={i} className="flex flex-col gap-1">
          <div className="flex h-4 items-center">
            <div className="h-3 w-24 rounded-sm bg-panel" />
          </div>
          <div className="flex h-11 items-center compact:h-6">
            <div className="h-4 w-full rounded-sm bg-panel" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** 단위마다 쓰는 문구의 사전 키. 단위 칸이 빈 것은 unit이 null이다. */
const UNIT_KEYS = {
  nm: {
    range: "control.range",
    slider: "control.slider_aria",
    input: "control.input_aria",
    unit: "control.unit",
  },
  degree: {
    range: "control.range_deg",
    slider: "control.slider_aria_deg",
    input: "control.input_aria_deg",
    unit: "control.unit_deg",
  },
  none: {
    range: "control.range_plain",
    slider: "control.slider_aria_plain",
    input: "control.input_aria_plain",
    unit: null,
  },
} as const;

interface ParamRowProps {
  /** 범위, 한 칸 크기, 단위, 자릿수는 모두 코어가 준 이 항목에서 온다(D-07). */
  spec: ControlSpec;
  label: string;
  value: number;
  /**
   * 범위 밖 값과 NaN도 그대로 넘긴다. 거부는 코어가 한다. 슬라이더는 live, 숫자 칸은 final이다.
   */
  onChange: (value: number, mode: ValueMode) => void;
  /** 이 컨트롤의 위반 문장과, 입력이 가리킬 그 요소의 id. */
  error?: { id: string; node: ReactNode };
  /** 줄 바로 아래의 설명 한 줄. 입력의 설명으로도 읽힌다. */
  hint?: { testId: string; text: string };
}

/** 치수와 광학이 함께 쓰는 컨트롤 한 줄: 라벨, 허용 범위, 슬라이더, 숫자 칸, 단위, 위반 문장. */
export function ParamRow({
  spec,
  label,
  value,
  onChange,
  error,
  hint,
}: ParamRowProps) {
  const { field, unit, digits } = spec;
  const inputId = `control-${field}-field`;
  const hintId = hint ? `control-${field}-hint` : undefined;
  // 오류가 있으면 오류를 먼저 읽는다.
  const describedBy = [error?.id, hintId].filter(Boolean).join(" ");
  const range = {
    min: formatField(spec.min, digits),
    max: formatField(spec.max, digits),
  };
  const keys = UNIT_KEYS[unit];
  const beginSlide = useSimStore((s) => s.beginSlide);
  const settle = useSimStore((s) => s.settle);
  // radix의 onValueCommit은 끌기 전과 값이 같으면 불리지 않고 취소에도 불리지 않는다. 포인터를
  // 붙잡고 놓치는 것으로 끌기의 처음과 끝을 안다.
  const held = useRef(false);
  const release = () => {
    held.current = false;
    settle();
  };
  // 잡은 채로 줄이 사라지면(형태가 바뀌어 컨트롤이 없어지면) 놓침 이벤트가 오지 않는다.
  useEffect(
    () => () => {
      if (held.current) settle();
    },
    [settle],
  );
  return (
    <div
      data-region={field}
      className="flash flex flex-col gap-1 [--flash-inset:-2px] [--flash-radius:4px]"
    >
      <div className="flex h-4 items-baseline justify-between gap-2">
        <Label.Root htmlFor={inputId} className="text-label font-semibold">
          {label}
        </Label.Root>
        <span
          data-testid={`control-${field}-range`}
          className="text-label text-ink-secondary"
        >
          {t(keys.range, range)}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Slider.Root
          data-testid={`control-${field}-slider`}
          className="relative flex h-11 min-w-0 flex-1 touch-none items-center select-none compact:h-6"
          min={spec.min}
          max={spec.max}
          step={spec.step}
          value={[sliderValue(value, spec.min, spec.max)]}
          onValueChange={([v]) => onChange(v, "live")}
          onPointerDown={() => {
            held.current = true;
            beginSlide();
          }}
          onLostPointerCapture={release}
          onPointerCancel={release}
        >
          <Slider.Track className="relative h-0.5 grow rounded-full bg-line-control forced-colors:bg-[CanvasText]">
            {spec.min < 0 && spec.max > 0 ? (
              <ZeroFill spec={spec} value={value} />
            ) : (
              <Slider.Range className={`rounded-full ${FILL}`} />
            )}
          </Slider.Track>
          <Slider.Thumb
            aria-label={t(keys.slider, { field: label })}
            className={`relative block size-5 rounded-full border-2 border-accent bg-page after:absolute after:-inset-3 after:content-[''] compact:size-4 compact:after:-inset-1 ${focusRing}`}
          />
        </Slider.Root>
        <NumberField
          id={inputId}
          testId={`control-${field}-input`}
          ariaLabel={t(keys.input, { field: label })}
          value={value}
          step={spec.step}
          digits={digits}
          signed={spec.min < 0}
          onCommit={(v) => onChange(v, "final")}
          invalid={error !== undefined}
          describedBy={describedBy || undefined}
        />
        {/* 단위가 없어도 칸을 비워 두어 줄이 맞는다. */}
        <span className="w-5 shrink-0 text-label whitespace-nowrap text-ink-secondary">
          {keys.unit && t(keys.unit)}
        </span>
      </div>
      {hint && (
        <p
          id={hintId}
          data-testid={hint.testId}
          className="m-0 text-label text-ink-secondary"
        >
          {hint.text}
        </p>
      )}
      {error?.node}
    </div>
  );
}
