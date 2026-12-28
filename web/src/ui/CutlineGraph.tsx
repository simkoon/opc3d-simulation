import type { CutData, Meta } from "../compute/types";
import {
  formatAxisTick,
  formatDim,
  formatField,
  formatIntensity,
  formatLegendTick,
  formatThreshold,
} from "../i18n/format";
import { t } from "../i18n/t";
import { AERIAL_DISPLAY_MAX } from "../render/lut";
import type { View } from "../render/view";
import { getCut, useSimStore, useView } from "../store/simStore";
import { AxisX, X_AXIS_HEIGHT_PX, Y_AXIS_WIDTH_PX } from "./Axes";
import { PLOT_COLUMNS } from "./PlotPanel";

// 컷라인 위의 강도와 임계선(02-UI-SPEC "1D 그래프"). 표시 격자가 아니라 코어가 대역 제한 영상에서
// 읽은 표본을 그대로 잇는다(C-13). 곡선과 임계선이 만나는 점을 표시하거나 폭을 재지 않는다.

/** y축 눈금. 0.5와 1.0에만 가로선을 긋는다. */
const GRID_VALUES = [0.5, 1];
const Y_TICKS = [
  { value: 0, label: formatAxisTick(0) },
  ...[...GRID_VALUES, AERIAL_DISPLAY_MAX].map((value) => ({
    value,
    label: formatLegendTick(value),
  })),
];
const TICK_LENGTH_PX = 4;
const DASH = "6 4";

/** 플롯 위에서부터 잰 높이의 비율(0~1) */
const heightOf = (value: number) => 1 - value / AERIAL_DISPLAY_MAX;
const percent = (ratio: number) => `${ratio * 100}%`;

/** 표본마다의 "x,y". x는 지금 표시 영역에 대한 백분율, y는 플롯 높이에 대한 비율이다. */
function curvePoints(cut: CutData, view: View): string {
  const center = cut.orientation === "horizontal" ? view.cx : view.cy;
  const lo = center - view.halfWidth;
  const span = 2 * view.halfWidth;
  const step = (cut.toNm - cut.fromNm) / (cut.values.length - 1);
  return Array.from(cut.values, (v, i) => {
    const x = ((cut.fromNm + step * i - lo) / span) * 100;
    return `${x},${heightOf(v)}`;
  }).join(" ");
}

/** 가로축은 컷라인이 따라가는 좌표다. 세로선이면 y다. */
function XAxis({ cut, view }: { cut: CutData; view: View }) {
  return cut.orientation === "horizontal" ? (
    <AxisX panel="cutline" view={view} />
  ) : (
    <AxisX
      panel="cutline"
      view={{ ...view, cx: view.cy }}
      title={t("axis.y")}
    />
  );
}

/** 스크린 리더가 읽는 한 문장: 컷라인의 자리, 곡선의 범위, 임계선. */
function graphLabel(cut: CutData, meta: Meta): string {
  // 조밀한 배열이 아니라 513점이라 펼쳐도 된다.
  return t("plot.cutline_aria", {
    axis: cut.orientation === "horizontal" ? "y" : "x",
    v: formatDim(cut.positionNm),
    min: formatIntensity(Math.min(...cut.values)),
    max: formatIntensity(Math.max(...cut.values)),
    l: formatIntensity(meta.threshold_over_dose),
  });
}

export function CutlineGraph() {
  const meta = useSimStore((s) => s.meta);
  const view = useView();
  const notComputed = useSimStore((s) => s.violations.length > 0);
  // 표본 배열은 React 상태가 아니다. resultVersion이 새 결과를, cutVersion이 새 표본을 알린다.
  useSimStore((s) => s.resultVersion);
  useSimStore((s) => s.cutVersion);
  const cut = getCut();
  const opacity = notComputed ? 0.4 : 1;
  const threshold = meta ? heightOf(meta.threshold_over_dose) : null;

  return (
    <section
      aria-labelledby="cutline-title"
      className="flex w-full min-w-0 flex-col rounded-lg border border-line bg-panel p-2"
    >
      <h2 id="cutline-title" className="m-0 h-5 text-body font-semibold">
        {t("panel.cutline.title")}
      </h2>
      {/* 위의 8px은 맨 위 눈금 글자의 위 절반이 들어가는 자리다. */}
      <div className="mt-1 pt-2">
        <div
          className="grid justify-center"
          style={{ gridTemplateColumns: PLOT_COLUMNS }}
        >
          <div className="relative text-label text-ink-secondary">
            <svg
              aria-hidden="true"
              className="absolute inset-0 h-full w-full overflow-visible"
            >
              {Y_TICKS.map(({ value, label }) => {
                const y = percent(heightOf(value));
                return (
                  <g key={value}>
                    <line
                      x1={Y_AXIS_WIDTH_PX - TICK_LENGTH_PX}
                      x2={Y_AXIS_WIDTH_PX}
                      y1={y}
                      y2={y}
                      stroke="currentColor"
                    />
                    <text
                      x={Y_AXIS_WIDTH_PX - TICK_LENGTH_PX - 4}
                      y={y}
                      textAnchor="end"
                      dominantBaseline="central"
                      fill="currentColor"
                      className="text-label"
                    >
                      {label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
          <div
            data-testid="plot-cutline"
            role="img"
            aria-label={
              cut && meta ? graphLabel(cut, meta) : t("panel.cutline.title")
            }
            className="relative h-44 w-full max-w-[480px] bg-page"
          >
            <svg
              aria-hidden="true"
              className="absolute inset-0 h-full w-full overflow-visible"
            >
              {GRID_VALUES.map((value) => (
                <line
                  key={value}
                  x1="0%"
                  x2="100%"
                  y1={percent(heightOf(value))}
                  y2={percent(heightOf(value))}
                  className="stroke-line forced-colors:stroke-[GrayText]"
                  strokeWidth={1}
                />
              ))}
              {cut && view && (
                // 상한을 넘는 부분과 표시 영역 밖은 이 안쪽 svg가 자른다. 좌표는 가로가 백분율,
                // 세로가 비율이라 플롯의 폭이 히트맵과 같이 변한다.
                <svg
                  aria-hidden="true"
                  data-testid="cutline-curve"
                  viewBox="0 0 100 1"
                  preserveAspectRatio="none"
                  width="100%"
                  height="100%"
                  style={{ opacity }}
                >
                  <polyline
                    points={curvePoints(cut, view)}
                    fill="none"
                    className="stroke-ink forced-colors:stroke-[CanvasText]"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              )}
              {threshold !== null && (
                <line
                  data-testid="threshold-line"
                  x1="0%"
                  x2="100%"
                  y1={percent(threshold)}
                  y2={percent(threshold)}
                  className="stroke-accent forced-colors:stroke-[Highlight]"
                  strokeWidth={2}
                  strokeDasharray={DASH}
                  style={{ opacity }}
                />
              )}
            </svg>
            <div className="pointer-events-none absolute inset-0 border border-line-control" />
          </div>
          <div className="relative">
            {threshold !== null && meta && (
              <div
                style={{ top: percent(threshold) }}
                className="absolute left-1 -translate-y-1/2 text-label whitespace-nowrap text-ink"
              >
                <span className="block">{t("threshold.label")}</span>
                <span className="block">
                  {formatIntensity(meta.threshold_over_dose)}
                </span>
              </div>
            )}
          </div>
          <div />
          <div style={{ minHeight: X_AXIS_HEIGHT_PX }}>
            {cut && view && <XAxis cut={cut} view={view} />}
          </div>
          <div />
        </div>
      </div>
      <p
        data-testid="threshold-explain"
        className="m-0 mt-1 min-h-4 text-label text-ink-secondary"
      >
        {meta &&
          t("threshold.explain", {
            t: formatThreshold(meta.threshold),
            d: formatField(meta.optics.dose, 2),
            l: formatIntensity(meta.threshold_over_dose),
          })}
      </p>
    </section>
  );
}
