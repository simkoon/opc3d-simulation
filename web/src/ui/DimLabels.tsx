// 치수선의 값(D-31, D-37). 장면 위에 겹치는 보통의 글자이고 포인터를 가로채지 않는다. 등록만 하면 자리는
// 장면이 투영해 쓴다. 장비와 웨이퍼의 글자는 장면이 치수에서 지어 넘기고, nm 단계의 바닥 치수선 값은
// 여기에서 장면이 그려 둔 결과의 메타로 짓는다. 600px보다 좁으면 두께의 값은 장면 위에 자리가 없어 캔버스 아래의 글
// (`ThicknessNote`)이다. `scene/`을 가져오지 않는다.

import { useLayoutEffect, useRef } from "react";
import type { Meta } from "../compute/types";
import { formatAxisTick, formatDim } from "../i18n/format";
import { t } from "../i18n/t";
import { scaleBarLength } from "../render/ticks";
import { computeView } from "../render/view";
import { registerLabel } from "../state/labels";
import { levelOf } from "../state/viewState";
import { useSimStore } from "../store/simStore";
import { useMedia } from "./useMedia";

export interface DimLabel {
  /** 치수선의 id. testid이기도 하다. */
  id: string;
  text: string;
}

function Label({ id, text }: DimLabel) {
  const element = useRef<HTMLSpanElement>(null);
  useLayoutEffect(
    () => (element.current ? registerLabel(id, element.current) : undefined),
    [id],
  );
  return (
    <span
      ref={element}
      data-testid={id}
      // 자리를 잡기 전에는 보이지 않는다. 뒤의 visibility와 transform은 LabelProjector가 쓴다.
      style={{ visibility: "hidden" }}
      // 부품 라벨의 지시선 위에 그린다.
      className="pointer-events-none absolute top-0 left-0 z-[1] rounded-sm border border-line bg-overlay-chip px-2 text-label whitespace-nowrap text-ink"
    >
      {text}
    </span>
  );
}

/** 캔버스 아래에 컨트롤과 긴 글을 두는 폭(02.1-UI-SPEC "다른 폭") */
export const PHONE_QUERY = "(max-width: 599.98px)";

/** 레지스트의 두께. 코어의 예시 값이라는 말까지가 한 글이다. */
const thicknessText = (nm: number) => t("dim.thickness", { t: formatDim(nm) });

/** 좁은 화면에서 캔버스 아래에 두는 두께의 값. 인쇄 패턴의 레지스트 표시에만 있다. */
export function ThicknessNote() {
  const level = useSimStore((s) => levelOf(s.view.at));
  const show = useSimStore((s) => s.view.show);
  const nm = useSimStore((s) => s.meta?.resist_thickness_nm);
  if (level !== "pattern" || show !== "resist" || nm === undefined) return null;
  return (
    <p data-testid="dim-thickness" className="m-0 text-ink-secondary">
      {thicknessText(nm)}
    </p>
  );
}

/**
 * nm 단계의 치수선 값. 바닥의 길이는 2D의 스케일 바와 같은 함수다. 인쇄 패턴은 2D와 같은 글자이고, 마스크
 * 무늬는 배율을 곱한 레티클 위의 nm다. 인쇄 패턴의 레지스트 표시에는 두께(코어의 예시 값)가 더해진다.
 * 결과 전에는 없다.
 */
function useBarLabels(meta: Meta | null): DimLabel[] {
  const level = useSimStore((s) => levelOf(s.view.at));
  const show = useSimStore((s) => s.view.show);
  const phone = useMedia(PHONE_QUERY);
  if (!meta || (level !== "pattern" && level !== "mask")) return [];
  const barNm = scaleBarLength(2 * computeView("roi", meta).halfWidth);
  const floor = {
    id: "dim-pattern-bar",
    text: t("scalebar.label", { len: formatAxisTick(barNm) }),
  };
  const thickness = {
    id: "dim-thickness",
    text: thicknessText(meta.resist_thickness_nm),
  };
  // 남은 것이 없으면 치수선이 없고, 등록한 라벨도 자리를 쓰지 않는다.
  return level === "pattern"
    ? show === "resist" && !phone
      ? [floor, thickness]
      : [floor]
    : [
        {
          id: "dim-mask-bar",
          text: t("dim.mask_bar", {
            len: formatAxisTick(barNm * meta.optics.magnification),
          }),
        },
      ];
}

export function DimLabels({
  labels,
  meta,
}: {
  labels: readonly DimLabel[];
  /** 장면이 그려 둔 결과의 메타. 바닥 치수의 값은 그려진 선의 것이다. */
  meta: Meta | null;
}) {
  const bars = useBarLabels(meta);
  return [...labels, ...bars].map((label) => (
    <Label key={label.id} {...label} />
  ));
}
