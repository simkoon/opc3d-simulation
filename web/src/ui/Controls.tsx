import { Label, Slider } from "radix-ui";
import type { ReactNode } from "react";
import type { ParamField } from "../compute/types";
import { fieldKey } from "../i18n/fields";
import { formatDim } from "../i18n/format";
import { fixedText } from "../i18n/presets";
import { t } from "../i18n/t";
import { scenarioDim, useSimStore } from "../store/simStore";
import { NumberField } from "./NumberField.tsx";
import { sliderValue } from "./numberField";

/** 위반이 난 컨트롤 바로 아래에 그릴 오류 요소와, 입력이 가리킬 그 요소의 id. */
export type FieldErrors = Partial<
  Record<ParamField, { id: string; node: ReactNode }>
>;

interface ControlsProps {
  fieldErrors?: FieldErrors;
}

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent";

function Skeleton() {
  return (
    <div
      data-testid="controls-skeleton"
      aria-hidden="true"
      className="flex flex-col gap-4"
    >
      {[0, 1].map((i) => (
        <div key={i} className="flex flex-col gap-2">
          <div className="h-5 w-24 bg-secondary" />
          <div className="h-10 w-full bg-secondary" />
        </div>
      ))}
    </div>
  );
}

// 컨트롤 구성은 코어의 카탈로그가 정한다(D-20). 필드 이름을 코드에 적어 두지 않고
// 현재 프리셋의 controls 목록을 돈다. 범위와 기본값도 모두 카탈로그에서 온다(D-07).
export function Controls({ fieldErrors = {} }: ControlsProps) {
  const catalog = useSimStore((s) => s.catalog);
  const scenario = useSimStore((s) => s.scenario);
  const setDim = useSimStore((s) => s.setDim);
  const resetDims = useSimStore((s) => s.resetDims);

  const preset = catalog?.find((p) => p.id === scenario.preset);

  return (
    <section aria-labelledby="controls-title" className="flex flex-col gap-4">
      <h2 id="controls-title" className="m-0 text-body font-semibold">
        {t("controls.title")}
      </h2>
      {!preset ? (
        <Skeleton />
      ) : (
        <>
          {preset.controls.map((spec) => {
            const field = spec.field;
            const label = t(fieldKey(field));
            const value = scenarioDim(scenario, field) ?? spec.default;
            const error = fieldErrors[field];
            const inputId = `control-${field}-field`;
            return (
              <div key={field} className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-2">
                  <Label.Root
                    htmlFor={inputId}
                    className="text-body font-semibold"
                  >
                    {label}
                  </Label.Root>
                  <span
                    data-testid={`control-${field}-range`}
                    className="text-label text-ink-secondary"
                  >
                    {t("control.range", {
                      min: formatDim(spec.min),
                      max: formatDim(spec.max),
                    })}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Slider.Root
                    data-testid={`control-${field}-slider`}
                    className="relative flex h-11 flex-1 touch-none items-center select-none"
                    min={spec.min}
                    max={spec.max}
                    step={1}
                    value={[sliderValue(value, spec.min, spec.max)]}
                    onValueChange={([v]) => setDim(field, v)}
                  >
                    <Slider.Track className="relative h-1 grow bg-line-control">
                      <Slider.Range className="absolute h-full bg-accent" />
                    </Slider.Track>
                    <Slider.Thumb
                      aria-label={t("control.slider_aria", { field: label })}
                      className={`relative block size-5 rounded-full border-2 border-accent bg-page after:absolute after:-inset-3 after:content-[''] ${focusRing}`}
                    />
                  </Slider.Root>
                  <NumberField
                    id={inputId}
                    testId={`control-${field}-input`}
                    ariaLabel={t("control.input_aria", { field: label })}
                    value={value}
                    onCommit={(v) => setDim(field, v)}
                    invalid={error !== undefined}
                    describedBy={error?.id}
                  />
                  <span className="text-body text-ink-secondary">
                    {t("control.unit")}
                  </span>
                </div>
                {error?.node}
              </div>
            );
          })}
          <button
            type="button"
            data-testid="controls-reset"
            onClick={resetDims}
            className={`min-h-10 border border-line-control bg-page px-4 py-2 text-left text-body text-ink ${focusRing}`}
          >
            {t("controls.reset")}
          </button>
          <section
            aria-labelledby="fixed-title"
            data-testid="fixed-dims"
            className="flex flex-col gap-1"
          >
            <h3 id="fixed-title" className="m-0 text-body font-semibold">
              {t("fixed.title")}
            </h3>
            <p
              data-testid="fixed-dims-text"
              className="m-0 text-body text-ink-secondary"
            >
              {fixedText(preset)}
            </p>
          </section>
        </>
      )}
    </section>
  );
}
