import type { ReactNode } from "react";
import type { Meta } from "../compute/types";
import {
  formatDim,
  formatFactor,
  formatField,
  formatLength,
} from "../i18n/format";
import { t } from "../i18n/t";
import { useSimStore } from "../store/simStore";

// 읽기 전용 영역이다. 컨트롤 요소를 두지 않는다(D-11). 모든 숫자는 코어가 돌려준 meta에서 온다.

function Row({
  label,
  testId,
  stale = false,
  children,
}: {
  label: string;
  testId?: string;
  /** 직전 유효 결과의 값이면 흐린 글자색으로 보인다. */
  stale?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:gap-4">
      <dt className="shrink-0 text-ink-secondary sm:w-32">{label}</dt>
      <dd
        data-testid={testId}
        className={`m-0 min-w-0 ${stale ? "text-ink-secondary" : "text-ink"}`}
      >
        {children}
      </dd>
    </div>
  );
}

function nm(value: number): string {
  return `${formatDim(value)} ${t("control.unit")}`;
}

function OpticalConditions({ meta }: { meta: Meta | null }) {
  const none = t("compute.none");
  const o = meta?.optics;
  const cutoff = meta?.cutoff_pitch_nm ?? null;
  return (
    <section
      data-testid="conditions-panel"
      aria-labelledby="conditions-title"
      className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-2"
    >
      <h2 id="conditions-title" className="m-0 text-body font-semibold">
        {t("conditions.title")}
      </h2>
      <p className="m-0 text-label text-ink-secondary">
        {t("conditions.fixed_note")}
      </p>
      <dl className="m-0 flex flex-col gap-1 text-body">
        <Row label={t("conditions.lambda")}>{o ? nm(o.lambda_nm) : none}</Row>
        <Row label={t("conditions.na")}>
          {o ? t("conditions.na.value", { na: formatField(o.na, 2) }) : none}
        </Row>
        <Row label={t("conditions.illum")}>
          {o
            ? t("conditions.illum.value", {
                sin: formatDim(o.sigma_in),
                sout: formatDim(o.sigma_out),
              })
            : none}
        </Row>
        <Row label={t("conditions.defocus")}>{o ? nm(o.defocus_nm) : none}</Row>
        <Row label={t("conditions.dose")}>
          {o ? formatFactor(o.dose) : none}
        </Row>
        <Row label={t("conditions.mag")}>
          {o
            ? t("conditions.mag.value", { m: formatDim(o.magnification) })
            : none}
        </Row>
        <Row label={t("conditions.mask_type")}>
          {t("conditions.mask_type.value")}
        </Row>
        <Row label={t("conditions.coords")}>{t("conditions.coords.value")}</Row>
        {cutoff !== null && (
          <Row label={t("conditions.cutoff")} testId="conditions-cutoff">
            {t("conditions.cutoff.value", { p: formatLength(cutoff) })}
            <span className="block text-label text-ink-secondary">
              {t("conditions.cutoff.hint")}
            </span>
          </Row>
        )}
      </dl>
    </section>
  );
}

function ComputeInfo({
  meta,
  stale,
}: {
  meta: Meta | null;
  /** 계산되지 않음 상태: 통계 타일과 같이 마지막 유효 값을 흐리게 남기고 캡션을 붙인다. */
  stale: boolean;
}) {
  const none = t("compute.none");
  // 보일 값이 없으면 "마지막 유효 결과"라고 말할 것도 없다.
  const old = stale && meta !== null;
  return (
    <section
      data-testid="compute-info"
      aria-labelledby="compute-title"
      className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-2"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="compute-title" className="m-0 text-body font-semibold">
          {t("compute.title")}
        </h2>
        {old && (
          <span
            data-testid="compute-info-stale"
            className="text-label text-ink-secondary"
          >
            {t("stats.stale")}
          </span>
        )}
      </div>
      <dl className="m-0 flex flex-col gap-1 text-body">
        <Row label={t("compute.pixel")} stale={old}>
          {meta
            ? t("compute.pixel.value", {
                p: formatLength(meta.pixel_nm),
                d: formatLength(meta.display_pixel_nm),
              })
            : none}
        </Row>
        <Row label={t("compute.grid")} stale={old}>
          {meta
            ? t("compute.grid.value", {
                nx: formatDim(meta.grid[0]),
                ny: formatDim(meta.grid[1]),
              })
            : none}
        </Row>
        <Row label={t("compute.tile")} stale={old}>
          {meta
            ? t("compute.tile.value", {
                tx: formatLength(meta.tile_nm[0]),
                ty: formatLength(meta.tile_nm[1]),
              })
            : none}
        </Row>
        <Row label={t("compute.sources")} stale={old}>
          {meta
            ? t("compute.sources.value", { n: formatDim(meta.source_points) })
            : none}
        </Row>
      </dl>
    </section>
  );
}

/**
 * 본문 맨 아래의 광학 조건과 계산 정보. 마지막 유효 결과의 meta를 보인다.
 * 광학 조건은 안내 문구(conditions.fixed_note)가 마지막으로 계산한 조건이라고 말하므로
 * 계산되지 않음 표시는 계산 정보에만 붙인다.
 */
export function ConditionsPanel() {
  const meta = useSimStore((s) => s.meta);
  const stale = useSimStore((s) => s.violations.length > 0);
  return (
    <div className="mt-4 grid w-full min-w-0 grid-cols-1 gap-2 min-[900px]:grid-cols-2 min-[900px]:gap-4">
      <OpticalConditions meta={meta} />
      <ComputeInfo meta={meta} stale={stale} />
    </div>
  );
}
