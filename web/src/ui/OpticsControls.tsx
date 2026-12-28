import { fieldKey } from "../i18n/fields";
import { t } from "../i18n/t";
import { scenarioOptic, useSimStore } from "../store/simStore";
import type { FieldErrors } from "./Controls";
import { focusRing, ParamRow, ParamRowSkeleton } from "./ParamRow";

interface OpticsControlsProps {
  fieldErrors?: FieldErrors;
}

// 사이드바의 "광학" 묶음(D-24). 컨트롤 목록은 코어의 광학 카탈로그가 정한다(D-07).
export function OpticsControls({ fieldErrors = {} }: OpticsControlsProps) {
  const info = useSimStore((s) => s.opticsInfo);
  const scenario = useSimStore((s) => s.scenario);
  const setOptic = useSimStore((s) => s.setOptic);
  const resetOptics = useSimStore((s) => s.resetOptics);

  return (
    <section aria-labelledby="optics-title" className="flex flex-col gap-4">
      <h2 id="optics-title" className="m-0 text-body font-semibold">
        {t("optics.title")}
      </h2>
      {!info ? (
        <ParamRowSkeleton testId="optics-skeleton" rows={1} />
      ) : (
        <>
          {info.controls.map((spec) => (
            <ParamRow
              key={spec.field}
              spec={spec}
              label={t(fieldKey(spec.field))}
              value={scenarioOptic(scenario, spec.field) ?? spec.default}
              onChange={(v) => setOptic(spec.field, v)}
              error={fieldErrors[spec.field]}
            />
          ))}
          <button
            type="button"
            data-testid="optics-reset"
            onClick={resetOptics}
            className={`min-h-10 border border-line-control bg-page px-4 py-2 text-left text-body text-ink ${focusRing}`}
          >
            {t("optics.reset")}
          </button>
        </>
      )}
    </section>
  );
}
