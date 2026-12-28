import {
  formatCoord,
  formatDim,
  formatIntensity,
  formatTransmission,
} from "../i18n/format";
import { t } from "../i18n/t";
import { sampleBilinear } from "../render/sample";
import { getMask, useReadCursor, useSimStore } from "../store/simStore";
import type { PanelId } from "./Axes";

/**
 * 패널 아래의 읽기값 줄(높이 20px 고정). 떠다니는 툴팁은 만들지 않는다(D-04).
 * 강도는 워커가 통계와 같은 대역 제한 보간으로 읽은 값이고(C-13), 투과율은 마스크 래스터의 양선형
 * 보간이다. 계산되지 않음 상태에서는 흐려진 옛 값을 읽지 않는다.
 */
export function Readout({ panel }: { panel: PanelId }) {
  const cursor = useReadCursor();
  const meta = useSimStore((s) => s.meta);
  const aerialSample = useSimStore((s) => s.aerialSample);
  const notComputed = useSimStore((s) => s.violations.length > 0);
  const focused = useSimStore((s) => s.focusedPlot === panel);
  // 끄는 동안에는 컷라인의 자리를 보인다. 끌지 않으면 null이다.
  const dragged = useSimStore((s) => (s.cutGrip === "drag" ? s.cutline : null));
  // 새 결과가 오면 같은 커서로 다시 읽는다. 배열은 스토어 밖에 있어 버전 번호로 갱신을 안다.
  useSimStore((s) => s.resultVersion);

  let text = t("readout.placeholder");
  if (notComputed) {
    text = t("readout.stale");
  } else if (dragged) {
    text = t("cutline.dragging", {
      axis: dragged.orientation === "horizontal" ? "y" : "x",
      v: formatDim(dragged.position_nm),
    });
  } else if (cursor && meta) {
    if (panel === "aerial") {
      // 좌표도 답에 든 것을 쓴다. 값과 좌표가 늘 같은 점의 것이다.
      if (aerialSample && aerialSample.value !== null) {
        text = t("readout.aerial", {
          x: formatCoord(aerialSample.xNm),
          y: formatCoord(aerialSample.yNm),
          i: formatIntensity(aerialSample.value),
        });
      }
    } else {
      const data = getMask();
      const value = data
        ? sampleBilinear(data, meta, cursor.xNm, cursor.yNm)
        : null;
      if (value !== null) {
        text = t("readout.mask", {
          x: formatCoord(cursor.xNm),
          y: formatCoord(cursor.yNm),
          t: formatTransmission(value),
        });
      }
    }
  }

  return (
    // 포커스된 플롯의 줄만 알린다. 두 줄이 겹쳐 읽히거나 포인터를 따라 읽히지 않게 한다.
    <div
      id={`readout-line-${panel}`}
      data-testid={`readout-${panel}`}
      aria-live={focused ? "polite" : "off"}
      aria-atomic="true"
      className="flex h-5 items-center text-label text-ink-secondary"
    >
      {text}
    </div>
  );
}
