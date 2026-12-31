// 장면의 글자 대안(02.1-UI-SPEC "Accessibility Contract"): 장면 상자가 가리키는 요약과, 카메라가 도착했을
// 때 스크린 리더에 알리는 글. 값은 지금 시나리오의 것이고 없으면 코어의 기본값이다. `scene/`을 가져오지
// 않는다.

import { formatDim, formatField } from "../i18n/format";
import { presetName } from "../i18n/presets";
import { t } from "../i18n/t";
import { partOfStation } from "../state/parts";
import { levelOf, type Station } from "../state/viewState";
import { selectShape, useSimStore } from "../store/simStore";
import { PART_NAMES } from "./PartList";
import { SCALE_TITLES } from "./ScaleBadge";
import { LEVEL_NAMES } from "./ScaleLadder";

/** 숫자 칸의 빈 값과 글자는 `NaN`으로 시나리오에 든다(D-07). 값 자리에 "NaN"을 읽지 않는다. */
const spoken = (v: number, format: (v: number) => string): string =>
  Number.isFinite(v) ? format(v) : t("compute.none");

/** 코어의 카탈로그가 오기 전에는 값을 모르므로 null이다. */
export function useSceneSummary(): string | null {
  const shape = useSimStore(selectShape);
  const preset = useSimStore((s) => s.scenario.preset);
  const na = useSimStore((s) => opticsValue(s, "na"));
  const defocus = useSimStore((s) => opticsValue(s, "defocus"));
  if (!shape || na === undefined || defocus === undefined) return null;
  return t("scene.summary", {
    shape: t(`shape.${shape}`),
    preset: presetName(preset),
    na: spoken(na, (v) => formatField(v, 2)),
    f: spoken(defocus, formatDim),
  });
}

function opticsValue(
  state: ReturnType<typeof useSimStore.getState>,
  field: "na" | "defocus",
): number | undefined {
  const shape = selectShape(state);
  return (
    state.scenario.optics?.[field] ??
    state.opticsInfo?.shapes
      .find((s) => s.id === shape)
      ?.controls.find((c) => c.field === field)?.default
  );
}

/** "보는 곳: 투영 렌즈. 장비 · 단위 m" */
export function arrivalText(at: Station): string {
  const level = levelOf(at);
  const part = partOfStation(at);
  const name = part
    ? t(PART_NAMES[part])
    : t(at === "overview" ? "scene.overview" : LEVEL_NAMES[level]);
  return t("scene.moved_sr", { name, scale: t(SCALE_TITLES[level]) });
}
