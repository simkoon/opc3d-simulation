// 캔버스 아래의 주석(02.1-UI-SPEC "캔버스 아래 주석"). 첫 줄은 어느 정거장에서나 보이고, 둘째 줄은 지금
// 단계와 표시에 따른 주석의 자리다. 자리를 미리 잡아 둔다.

import { t } from "../i18n/t";

export function SceneNotes() {
  return (
    <div
      data-testid="scene-notes"
      className="flex min-h-8 flex-col text-label font-normal text-ink-secondary"
    >
      <p className="m-0 flex flex-wrap gap-x-2">
        <span>{t("note.conceptual")}</span>
        <span>{t("note.beam")}</span>
      </p>
    </div>
  );
}
