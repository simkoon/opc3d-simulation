import type { ReactNode } from "react";
import { formatLegendTick } from "../i18n/format";
import { fixedText, toneText } from "../i18n/presets";
import { contourMessage } from "../i18n/resist";
import { t } from "../i18n/t";
import { AERIAL_DISPLAY_MAX } from "../render/lut";
import { tileRectInPlot, type View, type ViewMeta } from "../render/view";
import {
  getResist,
  selectMaskPreset,
  useControlSpecs,
  useSimStore,
} from "../store/simStore";
import {
  AxisX,
  AxisY,
  type PanelId,
  X_AXIS_HEIGHT_PX,
  Y_AXIS_WIDTH_PX,
} from "./Axes";
import { LEGEND_WIDTH_PX, Legend } from "./Legend";
import { focusRing } from "./ParamRow";
import { OVERLAY_WIDTHS, OverlayRect } from "./PlotInteraction";
import { Readout } from "./Readout";

interface PlotPanelProps {
  panel: PanelId;
  title: string;
  subtitle: string;
  /** 제목 줄 오른쪽 끝의 상태 칩. 너비가 고정이라 제목이 밀리지 않는다. */
  slot?: ReactNode;
  /** 두 패널이 공유하는 표시 영역. 결과가 아직 없으면 null이고 축과 범례를 그리지 않는다. */
  view: View | null;
  /** 정사각 플롯(`Heatmap`) */
  plot: ReactNode;
  /** 플롯 아래 자리: 마스크 패널은 톤 타일, aerial 패널은 통계 타일 */
  below: ReactNode;
}

/**
 * 플롯 한 변의 최대 크기(02-UI-SPEC "픽셀 예산"). 창이 낮아도 두 패널이 한 화면에 든다.
 * 352px는 1280 x 720에서 플롯 위아래에 쌓이는 것의 높이다.
 */
const PLOT_MAX = "clamp(280px, calc(100dvh - 352px), 480px)";
/**
 * y축 열, 플롯, 범례 열. 패널이 좁으면 플롯이 줄고, 플롯이 상한에 닿으면 세 열이 가운데에 모인다.
 * 컷라인 그래프도 이 열을 써서 히트맵과 x 위치가 맞는다.
 */
export const PLOT_COLUMNS = `${Y_AXIS_WIDTH_PX}px minmax(0, ${PLOT_MAX}) ${LEGEND_WIDTH_PX}px`;

// 마스크 패널과 aerial 패널이 같은 구조와 같은 플롯 크기를 쓰게 하는 틀이다(D-01).
export function PlotPanel({
  panel,
  title,
  subtitle,
  slot,
  view,
  plot,
  below,
}: PlotPanelProps) {
  const caption =
    panel === "aerial"
      ? t("legend.aerial.caption", {
          max: formatLegendTick(AERIAL_DISPLAY_MAX),
        })
      : t("legend.mask.caption");
  return (
    <section
      id={`${panel}-panel`}
      data-region={panel}
      aria-labelledby={`${panel}-title`}
      className="flash flex w-full min-w-0 flex-col rounded-lg border border-line bg-panel p-2"
    >
      {/* 글꼴은 운영체제마다 폭이 다르다. 좁은 화면에서 부제가 들어가지 않으면 자르지 않고 줄을 바꾼다. */}
      <div className="flex min-h-5 items-start justify-between gap-2 min-[900px]:h-5 min-[900px]:items-center">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 min-[900px]:flex-nowrap">
          {/* 단계 띠가 포커스를 옮겨 오는 곳이다. */}
          <h2
            id={`${panel}-title`}
            tabIndex={-1}
            className={`m-0 shrink-0 text-body font-semibold ${focusRing}`}
          >
            {title}
          </h2>
          <p className="m-0 truncate text-label text-ink-secondary">
            {subtitle}
          </p>
        </div>
        {/* 상태 자리는 폭이 고정이라 글자가 바뀌어도 제목이 밀리지 않는다. */}
        {panel === "aerial" && (
          <div className="flex w-28 shrink-0 justify-end">{slot}</div>
        )}
      </div>
      {/* 위쪽 16px(pt-4)는 y축 제목과 범례 제목이 들어가는 빈 줄이다. */}
      <div className="mt-1 pt-4">
        <div
          className="grid justify-center"
          style={{ gridTemplateColumns: PLOT_COLUMNS }}
        >
          <div className="relative">
            {view && <AxisY panel={panel} view={view} />}
          </div>
          {plot}
          <div className="relative">
            {view && <Legend kind={panel === "aerial" ? "aerial" : "mask"} />}
          </div>
          <div />
          <div style={{ minHeight: X_AXIS_HEIGHT_PX }}>
            {view && <AxisX panel={panel} view={view} />}
          </div>
          <div />
        </div>
      </div>
      {/* 읽기값 줄은 높이 20px로 고정한다. */}
      <Readout panel={panel} />
      <p
        data-testid={`legend-caption-${panel}`}
        className="m-0 text-label text-ink-secondary"
      >
        {caption}
      </p>
      <ContourKey panel={panel} />
      <div className="mt-1">{below}</div>
    </section>
  );
}

/** 범례의 선 표본. 히트맵 위의 선과 같은 색과 모양이다. */
function Swatch({ className, dash }: { className: string; dash?: string }) {
  return (
    <svg aria-hidden="true" width="16" height="8" className="shrink-0">
      <line
        x1="0"
        y1="4"
        x2="16"
        y2="4"
        className={className}
        strokeWidth={OVERLAY_WIDTHS.contour.core}
        strokeDasharray={dash}
      />
    </svg>
  );
}

/**
 * 캡션 아래의 16px 줄: 플롯 위의 점선과 실선이 무엇인지. 인쇄되는 모양이 없으면 그 자리에 제목과
 * 어느 도즈부터 바뀌는지를 적는다(D-34). 긴 문장은 줄을 바꿔 아래를 민다. aerial 쪽 줄은 뒤의 단계
 * 띠가 포커스를 옮겨 오는 곳이다.
 */
function ContourKey({ panel }: { panel: PanelId }) {
  const aerial = panel === "aerial";
  // 컨투어는 React 상태가 아니다. resistVersion이 바뀜을 알린다.
  useSimStore((s) => s.resistVersion);
  const resist = getResist();
  const dose = useControlSpecs().find((c) => c.field === "dose");
  const message = resist && dose ? contourMessage(resist, dose) : null;
  return (
    <div>
      {message !== null && (
        <p className="m-0 text-label font-semibold text-ink">
          {t("contour.empty_heading")}
        </p>
      )}
      <p
        id={aerial ? "contour-key" : undefined}
        data-testid={aerial ? "contour-key" : "contour-key-mask"}
        data-region={aerial ? "contour" : undefined}
        tabIndex={aerial ? -1 : undefined}
        className={`m-0 flex min-h-4 items-center gap-2 text-label text-ink-secondary ${focusRing}`}
      >
        {message === null && (
          <>
            <Swatch className="stroke-overlay-line" dash="3 3" />
            <Swatch className="stroke-overlay-before" />
          </>
        )}
        <span className="min-w-0">{message ?? t("contour.key")}</span>
      </p>
    </div>
  );
}

/**
 * 마스크 패널 아래의 두 칸: 마스크 톤과 이 패턴의 고정 치수. 둘 다 프리셋마다 고정이라 글자로만
 * 보이고(D-08) 코어의 카탈로그에서 온다. 두 칸 모두 위에 그려진 마스크의 것이다.
 */
export function MaskFacts() {
  const preset = useSimStore(selectMaskPreset);
  return (
    <div className="grid grid-cols-2 gap-4">
      <div data-testid="mask-tone" className="min-w-0">
        <div className="text-label font-semibold text-ink-secondary">
          {t("tone.label")}
        </div>
        <div className="text-body font-semibold text-ink">
          {preset ? toneText(preset.tone) : ""}
        </div>
      </div>
      {preset && (
        <section
          aria-labelledby="fixed-title"
          data-testid="fixed-dims"
          className="min-w-0 border-l border-line pl-2"
        >
          <h3
            id="fixed-title"
            className="m-0 text-label font-semibold text-ink-secondary"
          >
            {t("fixed.title")}
          </h3>
          <p data-testid="fixed-dims-text" className="m-0 text-body text-ink">
            {fixedText(preset)}
          </p>
        </section>
      )}
    </div>
  );
}

const DASH = "6 4";

/**
 * 전체 보기의 타일 경계: `overlay-line` 점선 사각형(심 1.5px + 후광 4px).
 * 좌표는 플롯을 100으로 둔 백분율이라 `Heatmap`의 overlay SVG에 그대로 들어간다.
 */
export function TileBoundary({
  panel,
  view,
  meta,
}: {
  panel: PanelId;
  view: View;
  meta: ViewMeta;
}) {
  const r = tileRectInPlot(view, 100, meta);
  return (
    <g data-testid={`tile-boundary-${panel}`}>
      <OverlayRect
        x={`${r.x}%`}
        y={`${r.y}%`}
        w={`${r.w}%`}
        h={`${r.h}%`}
        width={OVERLAY_WIDTHS.tile}
        dash={DASH}
      />
    </g>
  );
}
