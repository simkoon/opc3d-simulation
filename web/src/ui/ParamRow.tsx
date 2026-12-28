import { Label, Slider } from "radix-ui";
import type { ReactNode } from "react";
import type { ControlSpec } from "../compute/types";
import { formatField } from "../i18n/format";
import { t } from "../i18n/t";
import { NumberField } from "./NumberField.tsx";
import { sliderValue } from "./numberField";

export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent";

/** 카탈로그가 오기 전의 자리 막대. */
export function ParamRowSkeleton({
  testId,
  rows,
}: {
  testId: string;
  rows: number;
}) {
  return (
    <div
      data-testid={testId}
      aria-hidden="true"
      className="flex flex-col gap-4"
    >
      {Array.from({ length: rows }, (_, i) => (
        // 자리 막대는 순서가 바뀌지 않고 상태가 없다.
        // biome-ignore lint/suspicious/noArrayIndexKey: 막대에는 id가 없다
        <div key={i} className="flex flex-col gap-2">
          <div className="h-5 w-24 bg-secondary" />
          <div className="h-10 w-full bg-secondary" />
        </div>
      ))}
    </div>
  );
}

interface ParamRowProps {
  /** 범위, 한 칸 크기, 단위, 자릿수는 모두 코어가 준 이 항목에서 온다(D-07). */
  spec: ControlSpec;
  label: string;
  value: number;
  /** 범위 밖 값과 NaN도 그대로 넘긴다. 거부는 코어가 한다. */
  onChange: (value: number) => void;
  /** 이 컨트롤의 위반 문장과, 입력이 가리킬 그 요소의 id. */
  error?: { id: string; node: ReactNode };
}

/** 치수와 광학이 함께 쓰는 컨트롤 한 줄: 라벨, 허용 범위, 슬라이더, 숫자 칸, 단위, 위반 문장. */
export function ParamRow({
  spec,
  label,
  value,
  onChange,
  error,
}: ParamRowProps) {
  const { field, unit, digits } = spec;
  const inputId = `control-${field}-field`;
  const range = {
    min: formatField(spec.min, digits),
    max: formatField(spec.max, digits),
  };
  const plain = unit === "none";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <Label.Root htmlFor={inputId} className="text-body font-semibold">
          {label}
        </Label.Root>
        <span
          data-testid={`control-${field}-range`}
          className="text-label text-ink-secondary"
        >
          {plain ? t("control.range_plain", range) : t("control.range", range)}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Slider.Root
          data-testid={`control-${field}-slider`}
          className="relative flex h-11 flex-1 touch-none items-center select-none"
          min={spec.min}
          max={spec.max}
          step={spec.step}
          value={[sliderValue(value, spec.min, spec.max)]}
          onValueChange={([v]) => onChange(v)}
        >
          <Slider.Track className="relative h-1 grow bg-line-control">
            <Slider.Range className="absolute h-full bg-accent" />
          </Slider.Track>
          <Slider.Thumb
            aria-label={
              plain
                ? t("control.slider_aria_plain", { field: label })
                : t("control.slider_aria", { field: label })
            }
            className={`relative block size-5 rounded-full border-2 border-accent bg-page after:absolute after:-inset-3 after:content-[''] ${focusRing}`}
          />
        </Slider.Root>
        <NumberField
          id={inputId}
          testId={`control-${field}-input`}
          ariaLabel={
            plain
              ? t("control.input_aria_plain", { field: label })
              : t("control.input_aria", { field: label })
          }
          value={value}
          step={spec.step}
          digits={digits}
          onCommit={onChange}
          invalid={error !== undefined}
          describedBy={error?.id}
        />
        {/* 단위가 없어도 칸을 비워 두어 줄이 맞는다. */}
        <span className="w-5 shrink-0 text-body text-ink-secondary">
          {plain ? null : t("control.unit")}
        </span>
      </div>
      {error?.node}
    </div>
  );
}
