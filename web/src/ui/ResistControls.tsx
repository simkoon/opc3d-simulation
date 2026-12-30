import { fieldKey } from "../i18n/fields";
import { t } from "../i18n/t";
import { scenarioDiffusion, useSimStore } from "../store/simStore";
import type { FieldErrors } from "./Controls";
import { ParamRow, ParamRowSkeleton, SectionHeading } from "./ParamRow";

interface ResistControlsProps {
  fieldErrors?: FieldErrors;
}

// 사이드바의 "레지스트" 묶음(D-32, D-35). 범위, 기본값, 한 칸은 코어의 resist_catalog()가 정한다(D-07).
export function ResistControls({ fieldErrors = {} }: ResistControlsProps) {
  const info = useSimStore((s) => s.resistInfo);
  const scenario = useSimStore((s) => s.scenario);
  const setDiffusion = useSimStore((s) => s.setDiffusion);
  const resetResist = useSimStore((s) => s.resetResist);
  const diffusion = scenarioDiffusion(scenario);

  return (
    <section
      id="resist-group"
      data-region="resist"
      aria-labelledby="resist-title"
      className="flash flex flex-col gap-1 [--flash-inset:-4px] [--flash-radius:4px]"
    >
      <SectionHeading
        id="resist-title"
        title={t("resist.title")}
        reset={
          info
            ? {
                testId: "resist-reset",
                label: t("resist.reset"),
                atDefault:
                  diffusion === undefined ||
                  info.controls.every((spec) => diffusion === spec.default),
                onReset: resetResist,
              }
            : undefined
        }
      />
      {!info ? (
        <ParamRowSkeleton testId="resist-skeleton" rows={1} />
      ) : (
        <div className="flex flex-col">
          {info.controls.map((spec) => (
            <ParamRow
              key={spec.field}
              spec={spec}
              label={t(fieldKey(spec.field))}
              value={diffusion ?? spec.default}
              onChange={(v, mode) => setDiffusion(v, mode)}
              error={fieldErrors[spec.field]}
            />
          ))}
        </div>
      )}
    </section>
  );
}
