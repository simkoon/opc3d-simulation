// 캔버스 아래의 주석(02.1-UI-SPEC "캔버스 아래 주석"). 첫 줄은 어느 정거장에서나 보이고, 둘째 줄은 지금
// 단계와 표시에 따른 주석의 자리다. 자리를 미리 잡아 둔다.

import { t } from "../i18n/t";
import { levelOf } from "../state/viewState";
import { useSimStore } from "../store/simStore";

export function SceneNotes() {
  const level = useSimStore((s) => levelOf(s.view.at));
  // 두 무늬를 함께 견주는 곳: 장비의 판과 원판, 마스크 무늬.
  const orientation = level === "machine" || level === "mask";
  return (
    <div
      data-testid="scene-notes"
      className="flex min-h-8 flex-col text-label font-normal text-ink-secondary"
    >
      <p className="m-0 flex flex-wrap gap-x-2">
        <span>{t("note.conceptual")}</span>
        <span>{t("note.beam")}</span>
      </p>
      {orientation && <p className="m-0">{t("note.orientation")}</p>}
    </div>
  );
}
