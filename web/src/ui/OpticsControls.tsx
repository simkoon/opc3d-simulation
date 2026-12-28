import { fieldKey } from "../i18n/fields";
import { t } from "../i18n/t";
import { scenarioOptic, useSimStore } from "../store/simStore";
import type { FieldErrors } from "./Controls";
import { ParamRow, ParamRowSkeleton, SectionHeading } from "./ParamRow";

interface OpticsControlsProps {
  fieldErrors?: FieldErrors;
}

// 사이드바의 "광학" 묶음(D-24). 컨트롤 목록은 코어의 광학 카탈로그가 정한다(D-07).
export function OpticsControls({ fieldErrors = {} }: OpticsControlsProps) {
  const info = useSimStore((s) => s.opticsInfo);
  const scenario = useSimStore((s) => s.scenario);
  const setOptic = useSimStore((s) => s.setOptic);
  const resetOptics = useSimStore((s) => s.resetOptics);

  const atDefault =
    info?.controls.every(
      (spec) =>
        (scenarioOptic(scenario, spec.field) ?? spec.default) === spec.default,
    ) ?? true;

  return (
    <section aria-labelledby="optics-title" className="flex flex-col gap-1">
      <SectionHeading
        id="optics-title"
        title={t("optics.title")}
        reset={
          info
            ? {
                testId: "optics-reset",
                label: t("optics.reset"),
                atDefault,
                onReset: resetOptics,
              }
            : undefined
        }
      />
      {!info ? (
        <ParamRowSkeleton testId="optics-skeleton" rows={1} />
      ) : (
        <div className="flex flex-col">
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
        </div>
      )}
    </section>
  );
}
