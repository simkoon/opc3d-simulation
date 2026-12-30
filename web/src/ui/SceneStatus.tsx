// 장면 위의 상태(02.1-UI-SPEC "상태", "인쇄되는 것이 없을 때"). 오른쪽 위에 2D와 같은 상태 칩(그
// 아래에 빛의 세기 범례. 결과를 그리지 않는 웨이퍼와 노광 필드 단계에는 없다), 가운데 위에 그때그때의 말이다: 엔진을 불러오는 중, 이전 결과, 계산되지 않음, 전면에 남음·제거. 스크린
// 리더에는 App의 live 영역 하나가 알리므로 여기서는 알리지 않는다. 장면 코드를 가져오지 않고 스토어의
// 같은 값을 읽는다.
//
// 장면 상자의 위쪽 두 칸 격자에 축척 배지와 함께 놓인다. 좁은 상자에서는 배지가 줄을 바꿔 겹치지 않는다.

import { useSyncExternalStore } from "react";
import { contourMessage } from "../i18n/resist";
import { t } from "../i18n/t";
import { levelOf } from "../state/viewState";
import { getResist, useControlSpecs, useSimStore } from "../store/simStore";
import { NotComputedBadge } from "./ErrorText";
import { Legend } from "./Legend";
import { StatusChip } from "./StatusChip";

const CHIP =
  "rounded-sm border border-line bg-overlay-chip px-2 py-1 text-label text-ink";

/**
 * 범례가 장면 위에 들어가는 화면(02.1-UI-SPEC "다른 폭"). 촘촘한 크기(`compact`)이거나, 시점 버튼이 두
 * 칸씩 140px로 서는 화면에서는 장면 상자가 그 위에 범례를 둘 만큼 높은 곳. 그 밖에는 장면 아래로 간다.
 */
const ROOMY =
  "(min-width: 900px) and (pointer: fine), (min-width: 600px) and (min-height: 800px)";

function subscribeRoomy(changed: () => void) {
  const query = window.matchMedia(ROOMY);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

export const useRoomy = () =>
  useSyncExternalStore(subscribeRoomy, () => window.matchMedia(ROOMY).matches);

/** 인쇄 패턴 단계의 빛의 세기 지도를 보는가. 결과 전에는 지도가 없다. */
const useLightLegend = () =>
  useSimStore(
    (s) =>
      levelOf(s.view.at) === "pattern" &&
      s.view.show === "light" &&
      s.meta !== null,
  );

/** 2D와 같은 범례. 막대의 높이는 낮은 장면 상자에서 시점 버튼에 닿지 않는 값이다. */
function LegendPanel({ className }: { className: string }) {
  return (
    <div
      className={`pointer-events-auto w-fit rounded-sm bg-overlay-chip px-2 pt-6 pb-2 ${className}`}
    >
      <div className="relative h-36 w-20">
        <Legend kind="aerial" overInline />
      </div>
    </div>
  );
}

/** 좁거나 낮은 화면에서 장면 상자 아래에 두는 범례 */
export function LegendBelow() {
  const shown = useLightLegend();
  const roomy = useRoomy();
  return shown && !roomy ? <LegendPanel className="" /> : null;
}

export function SceneStatus() {
  const legend = useLightLegend();
  const roomy = useRoomy();
  const status = useSimStore((s) => s.status);
  const quality = useSimStore((s) => s.resultQuality);
  const computing = useSimStore(
    (s) => s.showComputing && s.status === "recomputing",
  );
  const violations = useSimStore((s) => s.violations);
  const level = useSimStore((s) => levelOf(s.view.at));
  // 컨투어는 React 상태가 아니다. resistVersion이 바뀜을 알린다.
  useSimStore((s) => s.resistVersion);
  const resist = getResist();
  const dose = useControlSpecs().find((c) => c.field === "dose");

  const notComputed = violations.length > 0;
  // 웨이퍼의 결과가 보이는 단계에서만 말한다.
  const message =
    resist && dose && (level === "machine" || level === "pattern")
      ? contourMessage(resist, dose)
      : null;
  // 웨이퍼와 노광 필드 단계는 결과를 그리지 않는다(D-42 L3).
  const chip =
    level !== "wafer" &&
    level !== "field" &&
    (notComputed || quality !== null || status === "computing-first");
  const loading = status === "engine-loading";
  const stale = computing && !notComputed;

  return (
    <>
      {(chip || (legend && roomy)) && (
        <div
          data-avoid-labels=""
          className="relative col-start-2 row-start-1 justify-self-end"
        >
          {chip && (
            <div className="rounded-sm bg-overlay-chip px-2 py-1">
              <StatusChip fit />
            </div>
          )}
          {/* 흐름에서 빼 가운데 위의 말이 범례의 높이만큼 내려가지 않게 한다. */}
          {legend && roomy && (
            <LegendPanel className="absolute top-full right-0 mt-2" />
          )}
        </div>
      )}
      {/* 말이 있을 때만 있고 내용만큼만 넓다. 장면의 라벨이 비켜 선다. */}
      {(loading || stale || notComputed || message !== null) && (
        <div
          data-avoid-labels=""
          className="col-span-2 flex flex-col items-center gap-2 justify-self-center text-center"
        >
          {loading && (
            <p className={`m-0 ${CHIP}`}>{t("status.loading_engine")}</p>
          )}
          {stale && (
            <p data-testid="scene-stale" className={`m-0 ${CHIP}`}>
              {t("scene.stale")}
            </p>
          )}
          {notComputed && <NotComputedBadge violations={violations} />}
          {message !== null && (
            <p data-testid="scene-message" className={`m-0 ${CHIP}`}>
              {message}
            </p>
          )}
        </div>
      )}
    </>
  );
}
