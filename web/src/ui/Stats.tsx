import type { PresetId, Stats as StatsValues } from "../compute/types";
import { formatIntensity, formatLegendTick } from "../i18n/format";
import { presetAnchor } from "../i18n/presets";
import { t } from "../i18n/t";
import { AERIAL_DISPLAY_MAX, overDisplayRange } from "../render/lut";

interface StatsProps {
  stats: StatsValues | null;
  /** 계산되지 않음 상태: 마지막 유효 값을 흐린 글자색으로 남기고 캡션을 붙인다. */
  stale: boolean;
  /** 지금 값이 미리보기 영상의 것이다. 흐리게 하지 않고 기준 줄에 적는다. */
  preview: boolean;
  /** 결과의 프리셋. 기준점(+)이 어느 점인지 문장으로 적는 데 쓴다. */
  preset: PresetId | null;
}

const tiles = [
  { key: "min", label: "stats.min" },
  { key: "max", label: "stats.max" },
  { key: "center", label: "stats.center" },
] as const;

/** 바탕 없이 1px 세로선으로 나눈 세 칸과 그 아래의 기준 줄 하나. */
export function Stats({ stats, stale, preview, preset }: StatsProps) {
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-3 divide-x divide-line">
        {tiles.map(({ key, label }) => (
          <div key={key} className="flex min-w-0 flex-col gap-1 px-2">
            <div className="text-label font-semibold text-ink-secondary">
              {t(label)}
            </div>
            <div
              data-testid={`stat-${key}`}
              className={`text-display font-semibold tracking-tight ${
                stale ? "text-ink-secondary" : "text-ink"
              }`}
            >
              {stats ? formatIntensity(stats[key]) : ""}
            </div>
          </div>
        ))}
      </div>
      {/* 넓을 때는 한 줄이고 좁으면 줄을 바꾼다. */}
      <div className="flex min-h-4 flex-wrap items-center justify-between gap-x-2 text-label text-ink-secondary">
        <span className="flex gap-x-2">
          <span>{t("stats.scope")}</span>
          {/* 최종일 때도 자리를 잡아 둔다. 좁은 화면에서 글자가 붙고 떨어질 때 줄 수가 바뀌지 않는다. */}
          <span
            data-testid="stats-preview"
            className={preview ? "" : "invisible"}
          >
            {t("stats.preview")}
          </span>
        </span>
        {stale && stats && (
          <span data-testid="stats-stale">{t("stats.stale")}</span>
        )}
        {preset && (
          <p data-testid="stats-anchor" className="m-0">
            {t("stats.anchor", { anchor: presetAnchor(preset) })}
          </p>
        )}
        {/* 넘었을 때만 생기는 줄이다. 처음 화면의 높이는 그대로다. */}
        {stats && overDisplayRange(stats.max) && (
          <p data-testid="stats-over" className="m-0 basis-full text-ink">
            {t("stats.over", { max: formatLegendTick(AERIAL_DISPLAY_MAX) })}
          </p>
        )}
      </div>
    </div>
  );
}
