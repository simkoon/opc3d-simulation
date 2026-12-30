// 헤더의 화면 전환(D-29). 화면 전체를 바꾸는 선택이라 툴바가 아니라 헤더에 둔다.

import { ToggleGroup, Tooltip } from "radix-ui";
import { t } from "../i18n/t";
import type { Screen } from "../state/viewState";
import { popClass } from "./ParamRow";
import { toggleItemClass } from "./ViewToolbar";

/** "2D 분석" 칸. 3D 화면이 사라질 때 포커스가 서는 곳이다. */
export const ANALYSIS_SWITCH_ID = "screen-switch-2d";

const itemClass = `${toggleItemClass} aria-disabled:cursor-default aria-disabled:border-dashed aria-disabled:border-line-control aria-disabled:hover:bg-transparent aria-disabled:hover:text-ink-secondary`;

interface ScreenSwitchProps {
  /** 지금 보이는 화면 */
  value: Screen;
  /** 이 브라우저에서 3D를 그릴 수 없다. */
  disabled3d: boolean;
  onChange: (screen: Screen) => void;
}

export function ScreenSwitch({
  value,
  disabled3d,
  onChange,
}: ScreenSwitchProps) {
  const scene = (
    <ToggleGroup.Item
      value="3d"
      data-testid="screen-3d"
      aria-disabled={disabled3d ? "true" : undefined}
      className={itemClass}
    >
      {t("screen.scene")}
    </ToggleGroup.Item>
  );
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      // 선택된 항목을 다시 눌러 빈 값이 오면 무시한다(선택 해제 불가).
      onValueChange={(v) => {
        if (v === "2d" || (v === "3d" && !disabled3d)) onChange(v);
      }}
      aria-label={t("screen.group_aria")}
      className="flex shrink-0 rounded-sm bg-panel"
    >
      {disabled3d ? (
        <Tooltip.Provider delayDuration={100}>
          <Tooltip.Root>
            <Tooltip.Trigger asChild>{scene}</Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content
                side="bottom"
                sideOffset={4}
                className={`${popClass} max-w-[320px] px-2 py-1 text-label`}
              >
                {t("screen.scene_disabled")}
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        </Tooltip.Provider>
      ) : (
        scene
      )}
      <ToggleGroup.Item
        value="2d"
        id={ANALYSIS_SWITCH_ID}
        data-testid="screen-2d"
        className={itemClass}
      >
        {t("screen.analysis")}
      </ToggleGroup.Item>
    </ToggleGroup.Root>
  );
}
