import { t } from "../i18n/t";
import {
  computeView,
  nmToPlot,
  type View,
  type ViewMeta,
} from "../render/view";

/** 미니맵 SVG의 한 변(px) */
export const MINIMAP_SIZE_PX = 32;
const MARGIN_PX = 2;

interface MinimapProps {
  view: View;
  meta: ViewMeta;
}

/**
 * 계산 타일 안에서 지금 표시 중인 영역을 보여 주는 32px 지도. 타일 사각형은 1px 테두리,
 * 표시 영역은 accent 테두리다. 전체 보기에서는 두 사각형이 겹친다. 위치는 보기 전환으로 움직이지 않는다.
 */
export function Minimap({ view, meta }: MinimapProps) {
  // 타일 전체가 들어가는 정사각 영역(전체 보기의 표시 영역)을 지도의 좌표계로 쓴다.
  const world = computeView("full", meta);
  const inner = MINIMAP_SIZE_PX - 2 * MARGIN_PX;
  const [tx, ty] = meta.tile_nm;
  const toMap = (xNm: number, yNm: number) => {
    const p = nmToPlot(world, inner, xNm, yNm);
    return { x: p.x + MARGIN_PX, y: p.y + MARGIN_PX };
  };
  const tileTL = toMap(-tx / 2, ty / 2);
  const tileBR = toMap(tx / 2, -ty / 2);
  const viewTL = toMap(view.cx - view.halfWidth, view.cy + view.halfWidth);
  const viewBR = toMap(view.cx + view.halfWidth, view.cy - view.halfWidth);
  return (
    <svg
      data-testid="minimap"
      role="img"
      aria-label={t("view.minimap_aria")}
      width={MINIMAP_SIZE_PX}
      height={MINIMAP_SIZE_PX}
      viewBox={`0 0 ${MINIMAP_SIZE_PX} ${MINIMAP_SIZE_PX}`}
      className="shrink-0"
    >
      <rect
        x={tileTL.x}
        y={tileTL.y}
        width={tileBR.x - tileTL.x}
        height={tileBR.y - tileTL.y}
        fill="none"
        className="stroke-line-control"
        strokeWidth={1}
      />
      <rect
        x={viewTL.x}
        y={viewTL.y}
        width={viewBR.x - viewTL.x}
        height={viewBR.y - viewTL.y}
        fill="none"
        className="stroke-accent"
        strokeWidth={1.5}
      />
    </svg>
  );
}
