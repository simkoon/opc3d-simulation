import { formatAxisTick } from "../i18n/format";
import { t } from "../i18n/t";
import { niceTicks } from "../render/ticks";
import type { View } from "../render/view";

export type PanelId = "mask" | "aerial";
/** x축을 쓰는 곳: 두 히트맵과 컷라인 그래프 */
export type AxisId = PanelId | "cutline";

/** 눈금선이 플롯 바깥쪽으로 나가는 길이(px) */
const TICK_LENGTH_PX = 4;
/** y축 영역의 너비와 x축 영역의 높이(px). 레이아웃은 PlotPanel이 같은 값으로 잡는다. */
export const Y_AXIS_WIDTH_PX = 48;
/** 눈금 16px + 축 제목 16px */
export const X_AXIS_HEIGHT_PX = 32;

// 눈금 위치는 플롯 한 변에 대한 백분율이다. 플롯은 CSS로 크기가 바뀌지만 축 SVG는 같은 폭(높이)을
// 가지므로 측정 없이 같은 비율로 놓인다.
const pct = (v: number, lo: number, span: number) => ((v - lo) / span) * 100;

interface AxisProps {
  panel: PanelId;
  view: View;
}

/**
 * 플롯 아래의 x축: 눈금선 4px, 정수 눈금 숫자, 축 제목. 원점은 타일 중심이고 오른쪽이 +x다.
 * 세로선의 그래프는 y를 가로로 놓으므로 `view.cx`에 y 중심을 넣고 제목을 바꿔 쓴다.
 */
export function AxisX({
  panel,
  view,
  title = t("axis.x"),
}: {
  panel: AxisId;
  view: View;
  title?: string;
}) {
  const lo = view.cx - view.halfWidth;
  const span = 2 * view.halfWidth;
  return (
    <div
      data-testid={`axis-x-${panel}`}
      style={{ height: X_AXIS_HEIGHT_PX }}
      className="relative w-full text-label text-ink-secondary"
    >
      <svg
        aria-hidden="true"
        className="absolute inset-0 h-full w-full overflow-visible"
      >
        {niceTicks(lo, lo + span).map((v) => {
          const x = `${pct(v, lo, span)}%`;
          return (
            <g key={v}>
              <line
                x1={x}
                x2={x}
                y1={0}
                y2={TICK_LENGTH_PX}
                stroke="currentColor"
              />
              <text
                data-tick={v}
                x={x}
                y={TICK_LENGTH_PX + 10}
                textAnchor="middle"
                fill="currentColor"
                className="text-label"
              >
                {formatAxisTick(v)}
              </text>
            </g>
          );
        })}
      </svg>
      <span className="absolute bottom-0 left-1/2 -translate-x-1/2 font-semibold">
        {title}
      </span>
    </div>
  );
}

/**
 * 플롯 왼쪽의 y축. 위쪽이 +y다. 축 제목은 플롯 위쪽의 빈 줄에 가로로 둔다(회전하지 않는다).
 * 맨 위 눈금 숫자의 위 절반이 그 줄에 걸리므로 제목은 4px 더 올린다.
 * 이 요소는 플롯과 같은 높이이고, 제목은 요소 위쪽 바깥에 놓인다.
 */
export function AxisY({ panel, view }: AxisProps) {
  const hi = view.cy + view.halfWidth;
  const span = 2 * view.halfWidth;
  return (
    <div
      data-testid={`axis-y-${panel}`}
      className="absolute inset-0 text-label text-ink-secondary"
    >
      <span className="absolute -top-5 right-0 font-semibold">
        {t("axis.y")}
      </span>
      <svg
        aria-hidden="true"
        className="absolute inset-0 h-full w-full overflow-visible"
      >
        {niceTicks(hi - span, hi).map((v) => {
          const y = `${100 - pct(v, hi - span, span)}%`;
          return (
            <g key={v}>
              <line
                x1={Y_AXIS_WIDTH_PX - TICK_LENGTH_PX}
                x2={Y_AXIS_WIDTH_PX}
                y1={y}
                y2={y}
                stroke="currentColor"
              />
              <text
                data-tick={v}
                x={Y_AXIS_WIDTH_PX - TICK_LENGTH_PX - 4}
                y={y}
                textAnchor="end"
                dominantBaseline="central"
                fill="currentColor"
                className="text-label"
              >
                {formatAxisTick(v)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
