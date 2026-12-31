// 캔버스 아래의 주석(02.1-UI-SPEC "캔버스 아래 주석"). 첫 줄은 어느 정거장에서나 보이고, 둘째 줄은 지금
// 단계와 표시에 따른 주석의 자리다. 자리를 미리 잡아 둔다. 둘째 줄의 주석은 많아야 하나라
// (`sceneNote.ts`) 문단은 둘 이하다. 글의 줄 수는 글꼴에 달려 있고, 1280px 이상에서는 늘어난 높이를 장면
// 상자가 흡수한다(D-44). 주석은 자르지 않는다.

import { useShallow } from "zustand/react/shallow";
import { t } from "../i18n/t";
import {
  selectControlSpecs,
  selectShape,
  useSimStore,
} from "../store/simStore";
import { isIsoFocal, secondNote } from "./sceneNote";

export function SceneNotes({
  partNote,
  lowQuality,
}: {
  /** 고른 부품에 바꿀 값이 없을 때 그 부품의 설명 */
  partNote: string | null;
  /** 화질을 낮춰 그리는 중이다(D-33, D-41). */
  lowQuality: boolean;
}) {
  const at = useSimStore((s) => s.view.at);
  const show = useSimStore((s) => s.view.show);
  const boundary = useSimStore((s) => s.meta?.boundary);
  const scenario = useSimStore((s) => s.scenario);
  const specs = useSimStore(useShallow(selectControlSpecs));
  const shape = useSimStore(selectShape);
  const defaultShape = useSimStore((s) => s.opticsInfo?.default_shape);
  const note = secondNote({
    at,
    show,
    hasPartNote: partNote !== null,
    isoFocal: isIsoFocal(scenario, specs, shape, defaultShape),
  });
  return (
    <div
      data-testid="scene-notes"
      className="flex min-h-8 flex-col text-label font-normal text-ink-secondary"
    >
      <p className="m-0 flex flex-wrap gap-x-2">
        <span>{t("note.conceptual")}</span>
        <span>{t("note.beam")}</span>
        {lowQuality && <span>{t("scene.tier_low")}</span>}
      </p>
      {note === "part" && <p className="m-0">{partNote}</p>}
      {note === "orientation" && <p className="m-0">{t("note.orientation")}</p>}
      {note === "isofocal" && <p className="m-0">{t("note.isofocal")}</p>}
      {/* 렌즈에서는 퓨필에 그린 것의 주석이다. 결과 전에는 어느 쪽인지 모른다. */}
      {note === "pupil" && boundary && (
        <p className="m-0">
          {t(boundary === "periodic" ? "note.orders" : "note.continuous")}
        </p>
      )}
      {note === "resist" && (
        <p className="m-0 flex flex-wrap gap-x-2">
          <span>{t("note.resist")}</span>
          <span>{t("note.wall")}</span>
        </p>
      )}
    </div>
  );
}
