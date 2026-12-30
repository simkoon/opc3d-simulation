import { ToggleGroup } from "radix-ui";
import { formatLength } from "../i18n/format";
import { t } from "../i18n/t";
import type { ViewMode } from "../render/view";
import { useSimStore, useView } from "../store/simStore";
import { Minimap } from "./Minimap";
import { focusRing } from "./ParamRow";

/** 두 갈래를 고르는 토글의 모양. 컷라인 방향도 쓴다. */
export const toggleItemClass = `press h-11 min-w-11 cursor-pointer border border-line-control bg-panel px-4 py-0 text-body font-semibold text-ink hover:bg-raised data-[state=on]:border-accent data-[state=on]:bg-accent data-[state=on]:text-on-accent data-[state=on]:hover:bg-accent compact:h-7 ${focusRing}`;

/**
 * 고립 패턴에서 검증한 가운데 영역의 반폭(nm). 코어의 `ISOLATED_HALF_WINDOW_NM`(C-10)이고
 * presets.spec이 화면의 문장을 그 값과 견준다.
 */
const VERIFIED_HALF_NM = 600;

/**
 * 본문 맨 위의 한 줄. 두 패널이 공유하는 표시 영역을 바꾼다(관심 영역 또는 계산 타일 전체).
 * 타일 크기와 표시 크기는 결과 메타와 표시 영역에서만 온다. 휠, 드래그, 핀치 확대는 없다(D-03).
 * 계산되지 않음 상태에서 캡션의 크기는 마지막 유효 결과의 것이라고 글자로 덧붙인다. 고립 패턴의
 * 타일 전체를 볼 때는 검증한 범위를 함께 적는다.
 */
export function ViewToolbar() {
  const viewMode = useSimStore((s) => s.viewMode);
  const setViewMode = useSimStore((s) => s.setViewMode);
  const meta = useSimStore((s) => s.meta);
  const stale = useSimStore((s) => s.violations.length > 0);
  const view = useView();

  const tx = meta ? formatLength(meta.tile_nm[0]) : "";
  const ty = meta ? formatLength(meta.tile_nm[1]) : "";
  const caption =
    meta && view
      ? viewMode === "roi"
        ? t("view.caption.roi", {
            tx,
            ty,
            vx: formatLength(2 * view.halfWidth),
            vy: formatLength(2 * view.halfWidth),
          })
        : t("view.caption.full", { tx, ty })
      : "";
  const boundary = meta
    ? t(
        meta.boundary === "window"
          ? "view.boundary.window"
          : "view.boundary.periodic",
      )
    : "";

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 min-[900px]:flex-nowrap">
      <ToggleGroup.Root
        type="single"
        value={viewMode}
        // 선택된 항목을 다시 눌러 빈 값이 오면 무시한다(선택 해제 불가).
        onValueChange={(v) => {
          if (v === "roi" || v === "full") setViewMode(v as ViewMode);
        }}
        aria-label={t("view.group_aria")}
        className="flex shrink-0"
      >
        <ToggleGroup.Item
          value="roi"
          data-testid="view-roi"
          className={`${toggleItemClass} rounded-l-sm border-r-0`}
        >
          {t("view.roi")}
        </ToggleGroup.Item>
        <ToggleGroup.Item
          value="full"
          data-testid="view-full"
          className={`${toggleItemClass} rounded-r-sm`}
        >
          {t("view.full")}
        </ToggleGroup.Item>
      </ToggleGroup.Root>
      <div className="flex size-7 shrink-0 items-center justify-center">
        {meta && view && <Minimap view={view} meta={meta} />}
      </div>
      {/* 넓은 화면에서 글자가 한 줄을 넘으면 두 줄(32px)이 된다. 높이를 28px로 고정해 아래를 밀지 않는다. */}
      <div className="flex min-w-0 flex-wrap gap-x-4 text-label text-ink-secondary min-[900px]:h-7 min-[900px]:content-center">
        <span data-testid="tile-caption">{caption}</span>
        <span data-testid="boundary-caption">{boundary}</span>
        {viewMode === "full" && meta?.boundary === "window" && (
          <span data-testid="verified-caption">
            {t("view.caption.verified", {
              half: formatLength(VERIFIED_HALF_NM),
            })}
          </span>
        )}
        {stale && meta && (
          <span data-testid="tile-caption-stale">{t("stats.stale")}</span>
        )}
      </div>
    </div>
  );
}
