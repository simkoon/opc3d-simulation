import { Tooltip } from "radix-ui";
import { useEffect, useRef } from "react";
import { formatAxisTick, formatLegendTick } from "../i18n/format";
import { t } from "../i18n/t";
import {
  AERIAL_DISPLAY_MAX,
  aerialLut,
  maskLut,
  overDisplayRange,
} from "../render/lut";
import { useSimStore } from "../store/simStore";
import { popClass } from "./ParamRow";

/** 범례 열의 너비(px). PlotPanel의 격자가 같은 값을 쓴다. */
export const LEGEND_WIDTH_PX = 48;
/** 막대의 너비(px). 범례 열 안에서 막대 16px, 눈금선, 눈금 숫자가 이어진다. */
const BAR_WIDTH_PX = 16;
const TICK_LENGTH_PX = 4;
const EMPHASIS_TICK_LENGTH_PX = 8;
/** 이 값이 clear field(마스크 없이 통과한 빛)의 강도다. 색 범위의 끝이 아니다. */
const CLEAR_FIELD_VALUE = 1;
const AERIAL_MID_TICK = 0.5;
/** 눈금 글자(16px)의 절반. 상한 숫자 바로 아래가 여기서 시작한다. */
const HALF_LINE_PX = 8;
/** 상한 숫자의 너비와 그 뒤의 틈. 낮은 범례에서 "이상"이 숫자 옆에 선다. */
const INLINE_OVER_PX = 24;

interface LegendTick {
  value: number;
  label: string;
  /** 1.0 눈금: 긴 눈금선, 굵은 글자, 툴팁 */
  emphasis?: boolean;
  testId?: string;
}

// 눈금 위치는 값 / 색 범위의 상한이다. 상한은 lut.ts의 상수 하나에서만 온다(D-02).
function aerialTicks(): { max: number; ticks: LegendTick[] } {
  const max = AERIAL_DISPLAY_MAX;
  return {
    max,
    ticks: [
      { value: 0, label: formatAxisTick(0) },
      { value: AERIAL_MID_TICK, label: formatLegendTick(AERIAL_MID_TICK) },
      {
        value: CLEAR_FIELD_VALUE,
        label: formatLegendTick(CLEAR_FIELD_VALUE),
        emphasis: true,
      },
      { value: max, label: formatLegendTick(max), testId: "legend-max-label" },
    ],
  };
}

function maskTicks(): { max: number; ticks: LegendTick[] } {
  return {
    max: 1,
    ticks: [
      { value: 0, label: formatAxisTick(0) },
      { value: 1, label: formatAxisTick(1) },
    ],
  };
}

// LUT 256항을 1 x 256 canvas에 옮긴다. 위가 큰 값이다. CSS가 막대 높이에 맞춰 늘린다.
function LutBar({ lut }: { lut: Uint8ClampedArray }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const image = ctx.createImageData(1, 256);
    for (let row = 0; row < 256; row++) {
      const li = (255 - row) * 4;
      image.data.set(lut.subarray(li, li + 4), row * 4);
    }
    ctx.putImageData(image, 0, 0);
  }, [lut]);
  return (
    <div
      aria-hidden="true"
      style={{ width: BAR_WIDTH_PX }}
      className="absolute top-0 left-0 h-full border border-line-control"
    >
      <canvas
        ref={ref}
        width={1}
        height={256}
        className="block h-full w-full"
      />
    </div>
  );
}

function TickLabel({ tick, top }: { tick: LegendTick; top: string }) {
  const tickLength = tick.emphasis ? EMPHASIS_TICK_LENGTH_PX : TICK_LENGTH_PX;
  const weight = tick.emphasis ? "font-semibold" : "font-normal";
  const label = (
    <span
      data-testid={tick.testId}
      // 1.0 눈금은 키보드로도 닿고, 호버와 포커스에서 clear field를 설명한다.
      tabIndex={tick.emphasis ? 0 : undefined}
      style={{ left: BAR_WIDTH_PX + tickLength + 2 }}
      className={`absolute -translate-y-1/2 text-label text-ink-secondary ${weight} ${
        tick.emphasis
          ? "cursor-help focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          : ""
      }`}
    >
      {tick.label}
    </span>
  );
  return (
    <div style={{ top }} className="absolute left-0 w-full">
      <span
        aria-hidden="true"
        style={{ left: BAR_WIDTH_PX, width: tickLength }}
        className="absolute h-px bg-ink-secondary forced-colors:bg-[CanvasText]"
      />
      {tick.emphasis ? (
        <Tooltip.Root>
          <Tooltip.Trigger asChild>{label}</Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content
              side="right"
              sideOffset={8}
              className={`${popClass} max-w-[240px] px-2 py-1 text-label`}
            >
              {t("legend.aerial.clear_tooltip")}
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      ) : (
        label
      )}
    </div>
  );
}

/**
 * 상한 숫자 바로 아래의 "이상": 맨 위 색은 상한 이상을 모두 뜻한다. 그려진 결과가 상한을 넘으면
 * 굵게 쓰고 위쪽 삼각형을 붙인다. 색만으로 알리지 않는다. 포커스를 받지 않는다.
 */
function OverLabel({ inline }: { inline: boolean }) {
  const over = useSimStore(
    (s) => s.stats !== null && overDisplayRange(s.stats.max),
  );
  return (
    <>
      <span
        aria-hidden="true"
        data-testid="legend-over-label"
        data-over={over}
        // 삼각형이 붙으면 눈금선 자리부터 써서 범례 열 안에 둔다.
        style={{
          top: inline ? -HALF_LINE_PX : HALF_LINE_PX,
          left: inline
            ? BAR_WIDTH_PX + TICK_LENGTH_PX + 2 + INLINE_OVER_PX
            : over
              ? BAR_WIDTH_PX
              : BAR_WIDTH_PX + TICK_LENGTH_PX + 2,
        }}
        className={`absolute flex items-center text-label whitespace-nowrap ${
          over ? "font-semibold text-ink" : "text-ink-secondary"
        }`}
      >
        {over && (
          <svg
            aria-hidden="true"
            viewBox="0 0 8 8"
            className="size-2 shrink-0 fill-warning forced-colors:fill-[CanvasText]"
          >
            <path d="M4 1 8 7H0Z" />
          </svg>
        )}
        {t("legend.aerial.over")}
      </span>
      <span className="sr-only">
        {t("legend.aerial.over_sr", {
          max: formatLegendTick(AERIAL_DISPLAY_MAX),
        })}
      </span>
    </>
  );
}

interface LegendProps {
  kind: "aerial" | "mask";
  /**
   * 막대가 낮은 곳(3D 장면). "이상"을 상한 숫자 아래가 아니라 옆에 적어 1.0 눈금과 겹치지 않게 한다.
   * 범례 열보다 넓어진다.
   */
  overInline?: boolean;
}

/** 플롯 오른쪽의 고정 범위 범례. 높이는 플롯과 같고 제목은 플롯 위쪽의 빈 줄에 둔다. */
export function Legend({ kind, overInline = false }: LegendProps) {
  const { max, ticks } = kind === "aerial" ? aerialTicks() : maskTicks();
  const lut = kind === "aerial" ? aerialLut : maskLut;
  return (
    <div data-testid={`legend-${kind}`} className="absolute inset-0">
      <span className="absolute -top-5 left-0 text-label font-semibold whitespace-nowrap text-ink-secondary">
        {t(kind === "aerial" ? "legend.aerial.title" : "legend.mask.title")}
      </span>
      <LutBar lut={lut} />
      <Tooltip.Provider delayDuration={100}>
        {ticks.map((tick) => (
          <TickLabel
            key={tick.value}
            tick={tick}
            top={`${100 - (tick.value / max) * 100}%`}
          />
        ))}
      </Tooltip.Provider>
      {kind === "aerial" && <OverLabel inline={overInline} />}
    </div>
  );
}
