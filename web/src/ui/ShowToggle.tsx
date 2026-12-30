// 웨이퍼 표시 [빛의 세기 | 레지스트](D-32, 02.1-UI-SPEC "Wafer Result"). 캔버스 왼쪽 아래에 겹치며 결과
// 무늬를 그리는 장비와 인쇄 패턴 단계에만 있다. 선택은 보기 상태(`show`)라 주소에 남는다. `scene/`을
// 가져오지 않는다.

import { ToggleGroup } from "radix-ui";
import { t } from "../i18n/t";
import { levelOf, SHOWS } from "../state/viewState";
import { useSimStore } from "../store/simStore";
import { toggleItemClass } from "./ViewToolbar";

const LABELS = { light: "show.light", resist: "show.resist" } as const;
const TEST_IDS = { light: "show-light", resist: "show-resist" } as const;

export function ShowToggle() {
  const level = useSimStore((s) => levelOf(s.view.at));
  const show = useSimStore((s) => s.view.show);
  const setShow = useSimStore((s) => s.setShow);
  if (level !== "machine" && level !== "pattern") return null;
  return (
    <ToggleGroup.Root
      type="single"
      value={show}
      // 고른 칸을 다시 눌러 빈 값이 오면 무시한다(선택 해제 불가).
      onValueChange={(value) => {
        const next = SHOWS.find((s) => s === value);
        if (next) setShow(next);
      }}
      aria-label={t("show.group")}
      // 부품 라벨은 이 위로 비킨다.
      data-lift-labels
      className="pointer-events-auto flex w-fit rounded-sm bg-overlay-chip"
    >
      {SHOWS.map((s) => (
        <ToggleGroup.Item
          key={s}
          value={s}
          data-testid={TEST_IDS[s]}
          className={toggleItemClass}
        >
          {t(LABELS[s])}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
