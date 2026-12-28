import type { ReactNode } from "react";
import type { ParamField } from "../compute/types";
import { fieldKey } from "../i18n/fields";
import { fixedText } from "../i18n/presets";
import { t } from "../i18n/t";
import { scenarioDim, useSimStore } from "../store/simStore";
import { focusRing, ParamRow, ParamRowSkeleton } from "./ParamRow";

/** 위반이 난 컨트롤 바로 아래에 그릴 오류 요소와, 입력이 가리킬 그 요소의 id. */
export type FieldErrors = Partial<
  Record<ParamField, { id: string; node: ReactNode }>
>;

interface ControlsProps {
  fieldErrors?: FieldErrors;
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
        <ParamRowSkeleton testId="controls-skeleton" rows={2} />
      ) : (
        <>
          {preset.controls.map((spec) => (
            <ParamRow
              key={spec.field}
              spec={spec}
              label={t(fieldKey(spec.field))}
              value={scenarioDim(scenario, spec.field) ?? spec.default}
              onChange={(v) => setDim(spec.field, v)}
              error={fieldErrors[spec.field]}
            />
          ))}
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
