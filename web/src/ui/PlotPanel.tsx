import type { ReactNode } from "react";
import type { Meta } from "../compute/types";
import { formatLegendTick } from "../i18n/format";
import { toneText } from "../i18n/presets";
import { t } from "../i18n/t";
import { AERIAL_DISPLAY_MAX } from "../render/lut";
import { tileRectInPlot, type View, type ViewMeta } from "../render/view";
import { AxisX, AxisY, type PanelId, X_AXIS_HEIGHT_PX } from "./Axes";
import { Legend } from "./Legend";

interface PlotPanelProps {
  panel: PanelId;
  title: string;
  subtitle: string;
  /** 제목 줄 오른쪽 끝의 상태 슬롯("계산 중…"). 너비가 고정이라 제목이 밀리지 않는다. */
  slot?: ReactNode;
  /** 두 패널이 공유하는 표시 영역. 결과가 아직 없으면 null이고 축과 범례를 그리지 않는다. */
  view: View | null;
  /** 정사각 플롯(`Heatmap`) */
  plot: ReactNode;
  /** 플롯 아래 자리: 마스크 패널은 톤 타일, aerial 패널은 통계 타일 */
  below: ReactNode;
}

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
    <section className="flex w-full min-w-0 flex-col gap-3">
      <div className="flex min-h-12 items-start justify-between gap-2">
        <div>
          <h2 className="m-0 text-body font-semibold">{title}</h2>
          <p className="m-0 text-body text-ink-secondary">{subtitle}</p>
        </div>
        <div className="min-h-5 w-[120px] shrink-0">{slot}</div>
      </div>
      {/* 위쪽 24px(pt-6)는 y축 제목과 범례 제목이 들어가는 빈 줄이다. 열 너비는 y축 56px, 범례 48px. */}
      <div className="pt-6">
        <div className="grid grid-cols-[56px_minmax(0,480px)_48px]">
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
      {/* 읽기값 줄은 높이 24px로 고정한다. 값은 Plan 10에서 채운다. */}
      <div
        data-testid={`readout-${panel}`}
        className="flex h-6 items-center text-label text-ink-secondary"
      >
        {t("readout.placeholder")}
      </div>
      <p
        data-testid={`legend-caption-${panel}`}
        className="m-0 text-label text-ink-secondary"
      >
        {caption}
      </p>
      {below}
    </section>
  );
}

/** 마스크 패널 아래의 톤 타일. 톤은 프리셋마다 고정이라 글자로만 보인다(D-08). */
export function ToneTile({ tone }: { tone: Meta["tone"] | null }) {
  return (
    <div data-testid="mask-tone" className="bg-secondary px-4 py-2">
      <div className="text-label font-semibold text-ink-secondary">
        {t("tone.label")}
      </div>
      <div className="text-body font-semibold text-ink">
        {tone ? toneText(tone) : ""}
      </div>
    </div>
  );
}

const DASH = "6 4";

/**
 * 전체 보기의 타일 경계: `overlay-line` 점선 사각형(흰색 1.5px 선 + 어두운 3px 후광).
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
  const box = {
    x: `${r.x}%`,
    y: `${r.y}%`,
    width: `${r.w}%`,
    height: `${r.h}%`,
    fill: "none",
    strokeDasharray: DASH,
  };
  return (
    <g data-testid={`tile-boundary-${panel}`}>
      <rect {...box} stroke="rgba(15, 23, 42, 0.6)" strokeWidth={3} />
      <rect {...box} stroke="#ffffff" strokeWidth={1.5} />
    </g>
  );
}
