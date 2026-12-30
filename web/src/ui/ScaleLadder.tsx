// 축척 사다리(D-31, 02.1-UI-SPEC "Scale Ladder"). 장면 위에 빛의 순서로 다섯 칸을 두고, 아무 칸이나
// 바로 간다. `scene/`을 가져오지 않는다.

import { ToggleGroup } from "radix-ui";
import { t } from "../i18n/t";
import { LEVELS, levelOf, stationOfLevel } from "../state/viewState";
import { useSimStore } from "../store/simStore";
import { toggleItemClass } from "./ViewToolbar";

export const LEVEL_NAMES = {
  machine: "ladder.machine",
  mask: "ladder.mask",
  wafer: "ladder.wafer",
  field: "ladder.field",
  pattern: "ladder.pattern",
} as const;

export function ScaleLadder() {
  const level = useSimStore((s) => levelOf(s.view.at));
  const goTo = useSimStore((s) => s.goTo);
  return (
    <ToggleGroup.Root
      type="single"
      value={level}
      // 고른 칸을 다시 눌러 빈 값이 오면 지금 단계의 대표 정거장으로 간다(선택 해제 불가). 부품
      // 정거장에서는 "장비" 칸이 이미 켜져 있어 이 길이 장비 전체로 돌아가는 길이다. 이미 그곳이면
      // 아무 일도 없다.
      onValueChange={(value) => {
        const next = LEVELS.find((l) => l === value) ?? level;
        goTo(stationOfLevel(next));
      }}
      aria-label={t("ladder.group_aria")}
      // 좁으면 두 줄까지 꺾인다.
      className="flex w-fit max-w-full flex-wrap rounded-sm bg-panel"
    >
      {LEVELS.map((l) => (
        <ToggleGroup.Item
          key={l}
          value={l}
          data-testid={`ladder-${l}`}
          className={toggleItemClass}
        >
          {t(LEVEL_NAMES[l])}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
