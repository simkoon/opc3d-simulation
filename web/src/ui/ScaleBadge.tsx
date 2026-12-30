// 축척 배지(D-31, SCN-05). 지금 단계의 단위를 말하고, 장비 밖에서는 앞 화면과 축척이 다르다고 말한다.
// 둘째 줄의 숫자는 결과의 메타와 관심 영역 창에서만 온다. 애니메이션 없이 바뀐다. 600px보다 좁으면 배지가
// 장면을 가리지 않게 첫 줄만 겹치고 둘째 줄은 캔버스 아래에 둔다(`ScaleNote`).

import type { Meta } from "../compute/types";
import { formatDim, formatLength } from "../i18n/format";
import { t } from "../i18n/t";
import { computeView } from "../render/view";
import { type Level, levelOf } from "../state/viewState";
import { useSimStore } from "../store/simStore";

export const SCALE_TITLES = {
  machine: "scale.machine",
  mask: "scale.mask",
  wafer: "scale.wafer",
  field: "scale.field",
  pattern: "scale.pattern",
} as const;

/** 둘째 줄. 결과 전에는 숫자가 드는 문장을 비운다(지어낸 숫자를 적지 않는다). */
function note(level: Level, meta: Meta | null): string {
  switch (level) {
    case "mask":
      return meta
        ? t("scale.note.mask", { m: formatDim(meta.optics.magnification) })
        : "";
    case "pattern": {
      if (!meta) return "";
      const side = formatLength(2 * computeView("roi", meta).halfWidth);
      return t("scale.note.pattern", { w: side, h: side });
    }
    case "machine":
      return t("scale.note.machine");
    case "wafer":
      return t("scale.note.wafer");
    case "field":
      return t("scale.note.field");
  }
}

/** 지금 단계의 둘째 줄. 배지 안이나 캔버스 아래에 한 곳에만 있다. */
export function ScaleNote() {
  const level = useSimStore((s) => levelOf(s.view.at));
  const meta = useSimStore((s) => s.meta);
  return (
    <p data-testid="scale-note" className="m-0 text-ink-secondary">
      {note(level, meta)}
    </p>
  );
}

export function ScaleBadge({ titleOnly = false }: { titleOnly?: boolean }) {
  const level = useSimStore((s) => levelOf(s.view.at));
  return (
    <div
      // 장면 위의 라벨은 이 상자를 비켜 선다.
      data-avoid-labels=""
      className="max-w-full justify-self-start rounded-sm border border-line bg-overlay-chip px-2 py-1 text-label"
    >
      <p data-testid="scale-badge" className="m-0 font-semibold text-ink">
        {t(SCALE_TITLES[level])}
      </p>
      {!titleOnly && <ScaleNote />}
    </div>
  );
}
