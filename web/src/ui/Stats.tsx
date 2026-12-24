import type { PresetId, Stats as StatsValues } from "../compute/types";
import { formatIntensity } from "../i18n/format";
import { presetAnchor } from "../i18n/presets";
import { t } from "../i18n/t";

interface StatsProps {
  stats: StatsValues | null;
  /** 계산되지 않음 상태: 마지막 유효 값을 흐린 글자색으로 남기고 캡션을 붙인다. */
  stale: boolean;
  /** 결과의 프리셋. 기준점(+)이 어느 점인지 문장으로 적는 데 쓴다. */
  preset: PresetId | null;
}

const tiles = [
  { key: "min", label: "stats.min" },
  { key: "max", label: "stats.max" },
  { key: "center", label: "stats.center" },
] as const;

export function Stats({ stats, stale, preset }: StatsProps) {
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-3 gap-2">
        {tiles.map(({ key, label }) => (
          <div key={key} className="bg-secondary px-4 py-2">
            <div className="text-label font-semibold text-ink-secondary">
              {t(label)}
            </div>
            <div
              data-testid={`stat-${key}`}
              className={`text-display font-semibold ${
                stale ? "text-ink-secondary" : "text-ink"
              }`}
            >
              {stats ? formatIntensity(stats[key]) : ""}
            </div>
          </div>
        ))}
      </div>
      <div className="flex justify-between gap-2 text-label text-ink-secondary">
        <span>{t("stats.scope")}</span>
        {stale && stats && (
          <span data-testid="stats-stale">{t("stats.stale")}</span>
        )}
      </div>
      {preset && (
        <p
          data-testid="stats-anchor"
          className="m-0 text-label text-ink-secondary"
        >
          {t("stats.anchor", { anchor: presetAnchor(preset) })}
        </p>
      )}
    </div>
  );
}
