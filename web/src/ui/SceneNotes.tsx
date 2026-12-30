// 캔버스 아래의 주석(02.1-UI-SPEC "캔버스 아래 주석"). 첫 줄은 어느 정거장에서나 보이고, 둘째 줄은 지금
// 단계와 표시에 따른 주석의 자리다. 자리를 미리 잡아 둔다.

import { t } from "../i18n/t";
import { levelOf } from "../state/viewState";
import { useSimStore } from "../store/simStore";

export function SceneNotes({
  partNote,
  lowQuality,
}: {
  /** 고른 부품에 바꿀 값이 없을 때 그 부품의 설명. 둘째 줄을 대신한다. */
  partNote: string | null;
  /** 화질을 낮춰 그리는 중이다(D-33, D-41). */
  lowQuality: boolean;
}) {
  const at = useSimStore((s) => s.view.at);
  const show = useSimStore((s) => s.view.show);
  const boundary = useSimStore((s) => s.meta?.boundary);
  const level = levelOf(at);
  // 렌즈에서는 퓨필에 그린 것의 주석이 둘째 줄이다. 결과 전에는 어느 쪽인지 모른다.
  const lens =
    at === "lens" && boundary
      ? t(boundary === "periodic" ? "note.orders" : "note.continuous")
      : null;
  // 두 무늬를 함께 견주는 곳: 장비의 판과 원판, 마스크 무늬.
  const orientation =
    !partNote && at !== "lens" && (level === "machine" || level === "mask");
  // 웨이퍼의 레지스트가 보이는 곳. 규칙(포지티브)과 입체의 한계(수직 측벽)를 말한다.
  const resist =
    at !== "lens" &&
    show === "resist" &&
    (level === "machine" || level === "pattern");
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
      {partNote && <p className="m-0">{partNote}</p>}
      {orientation && <p className="m-0">{t("note.orientation")}</p>}
      {lens && <p className="m-0">{lens}</p>}
      {resist && (
        <p className="m-0 flex flex-wrap gap-x-2">
          <span>{t("note.resist")}</span>
          <span>{t("note.wall")}</span>
        </p>
      )}
    </div>
  );
}
