// 장면 위의 상태(02.1-UI-SPEC "상태", "인쇄되는 것이 없을 때"). 오른쪽 위에 2D와 같은 상태 칩, 가운데
// 위에 그때그때의 말이다: 엔진을 불러오는 중, 이전 결과, 계산되지 않음, 전면에 남음·제거. 스크린
// 리더에는 App의 live 영역 하나가 알리므로 여기서는 알리지 않는다. 장면 코드를 가져오지 않고 스토어의
// 같은 값을 읽는다.
//
// 장면 상자의 위쪽 격자에 축척 배지와 함께 놓인다. 좁은 상자에서는 배지 아래로 내려가 겹치지 않는다.

import { contourMessage } from "../i18n/resist";
import { t } from "../i18n/t";
import { levelOf } from "../state/viewState";
import { getResist, useControlSpecs, useSimStore } from "../store/simStore";
import { NotComputedBadge } from "./ErrorText";
import { StatusChip } from "./StatusChip";

const CHIP =
  "rounded-sm border border-line bg-overlay-chip px-2 py-1 text-label text-ink";

export function SceneStatus() {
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
  const chip = notComputed || quality !== null || status === "computing-first";
  const loading = status === "engine-loading";
  const stale = computing && !notComputed;

  return (
    <>
      {chip && (
        <div
          data-avoid-labels=""
          className="justify-self-end rounded-sm bg-overlay-chip px-2 py-1 min-[600px]:col-start-2 min-[600px]:row-start-1"
        >
          <StatusChip />
        </div>
      )}
      {/* 말이 있을 때만 있고 내용만큼만 넓다. 장면의 라벨이 비켜 선다. */}
      {(loading || stale || notComputed || message !== null) && (
        <div
          data-avoid-labels=""
          className="flex flex-col items-center gap-2 justify-self-center text-center min-[600px]:col-span-2"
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
