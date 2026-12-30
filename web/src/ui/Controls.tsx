import type { ReactNode } from "react";
import type { ParamField } from "../compute/types";
import { fieldKey } from "../i18n/fields";
import { t } from "../i18n/t";
import { scenarioDim, useSimStore } from "../store/simStore";
import { ParamRow, ParamRowSkeleton, SectionHeading } from "./ParamRow";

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
  // 기본값은 코어의 카탈로그에서 온다(D-07).
  const atDefault =
    preset?.controls.every(
      (spec) =>
        (scenarioDim(scenario, spec.field) ?? spec.default) === spec.default,
    ) ?? true;

  return (
    <section
      id="dims-group"
      aria-labelledby="controls-title"
      className="flash flex flex-col gap-1 [--flash-inset:-4px] [--flash-radius:4px]"
    >
      <SectionHeading
        id="controls-title"
        title={t("controls.title")}
        reset={
          preset && {
            testId: "controls-reset",
            label: t("controls.reset"),
            atDefault,
            onReset: resetDims,
          }
        }
      />
      {!preset ? (
        <ParamRowSkeleton testId="controls-skeleton" rows={2} />
      ) : (
        <div className="flex flex-col">
          {preset.controls.map((spec) => (
            <ParamRow
              key={spec.field}
              spec={spec}
              label={t(fieldKey(spec.field))}
              value={scenarioDim(scenario, spec.field) ?? spec.default}
              onChange={(v, mode) => setDim(spec.field, v, mode)}
              error={fieldErrors[spec.field]}
            />
          ))}
        </div>
      )}
    </section>
  );
}
