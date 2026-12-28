import type {
  OpticsInfo,
  OpticsInput,
  ShapeGroup,
  SourceShape,
} from "../compute/types";
import { fieldKey } from "../i18n/fields";
import { t } from "../i18n/t";
import { scenarioOptic, selectShape, useSimStore } from "../store/simStore";
import type { FieldErrors } from "./Controls";
import { IlluminationPicker } from "./IlluminationPicker";
import { ParamRow, ParamRowSkeleton, SectionHeading } from "./ParamRow";

interface OpticsControlsProps {
  fieldErrors?: FieldErrors;
}

/**
 * 되돌릴 것이 없는가. 지금 형태에서 숨은 값과 다른 묶음에서 기억하는 방향도 되돌리기가 지우므로
 * 함께 본다.
 */
function opticsAtDefault(
  info: OpticsInfo,
  optics: OpticsInput,
  memory: Partial<Record<ShapeGroup, SourceShape>>,
): boolean {
  const specs = info.shapes.flatMap((s) => s.controls);
  const values = Object.entries(optics).every(([key, value]) =>
    key === "shape"
      ? value === info.default_shape
      : value === specs.find((c) => c.field === key)?.default,
  );
  const directions = Object.entries(memory).every(
    ([group, id]) => id === info.shapes.find((s) => s.group === group)?.id,
  );
  return values && directions;
}

// 사이드바의 "광학" 묶음(D-24). 형태와 컨트롤 목록은 코어의 광학 카탈로그가 정한다(D-07).
export function OpticsControls({ fieldErrors = {} }: OpticsControlsProps) {
  const info = useSimStore((s) => s.opticsInfo);
  const scenario = useSimStore((s) => s.scenario);
  const shape = useSimStore(selectShape);
  const memory = useSimStore((s) => s.shapeMemory);
  const setOptic = useSimStore((s) => s.setOptic);
  const resetOptics = useSimStore((s) => s.resetOptics);

  const controls = info?.shapes.find((s) => s.id === shape)?.controls ?? [];

  return (
    <section
      id="optics-group"
      aria-labelledby="optics-title"
      className="flex flex-col gap-1"
    >
      <SectionHeading
        id="optics-title"
        title={t("optics.title")}
        reset={
          info
            ? {
                testId: "optics-reset",
                label: t("optics.reset"),
                atDefault: opticsAtDefault(info, scenario.optics ?? {}, memory),
                onReset: resetOptics,
              }
            : undefined
        }
      />
      <IlluminationPicker />
      {!info ? (
        // 기본 형태(환형)의 줄 수와 도즈 설명 자리만큼이라 카탈로그가 와도 아래가 밀리지 않는다.
        <>
          <ParamRowSkeleton testId="optics-skeleton" rows={5} />
          <div aria-hidden="true" className="h-4" />
        </>
      ) : (
        <div className="flex flex-col">
          {controls.map((spec) => (
            <ParamRow
              key={spec.field}
              spec={spec}
              label={t(fieldKey(spec.field, shape))}
              value={scenarioOptic(scenario, spec.field) ?? spec.default}
              onChange={(v, mode) => setOptic(spec.field, v, mode)}
              error={fieldErrors[spec.field]}
              hint={
                spec.field === "dose"
                  ? { testId: "dose-hint", text: t("dose.hint") }
                  : undefined
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}
