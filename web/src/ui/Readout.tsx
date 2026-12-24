import {
  formatCoord,
  formatIntensity,
  formatTransmission,
} from "../i18n/format";
import { t } from "../i18n/t";
import { sampleBilinear } from "../render/sample";
import {
  getAerial,
  getMask,
  useReadCursor,
  useSimStore,
} from "../store/simStore";
import type { PanelId } from "./Axes";

/**
 * 패널 아래의 읽기값 줄(높이 24px 고정). 떠다니는 툴팁은 만들지 않는다(D-04).
 * 값은 표시 격자 배열의 양선형 보간이고, 계산되지 않음 상태에서는 흐려진 옛 값을 읽지 않는다.
 */
export function Readout({ panel }: { panel: PanelId }) {
  const cursor = useReadCursor();
  const meta = useSimStore((s) => s.meta);
  const notComputed = useSimStore((s) => s.violations.length > 0);
  // 새 결과가 오면 같은 커서로 다시 읽는다. 배열은 스토어 밖에 있어 버전 번호로 갱신을 안다.
  useSimStore((s) => s.resultVersion);

  let text = t("readout.placeholder");
  if (notComputed) {
    text = t("readout.stale");
  } else if (cursor && meta) {
    const data = panel === "aerial" ? getAerial() : getMask();
    const value = data
      ? sampleBilinear(data, meta, cursor.xNm, cursor.yNm)
      : null;
    if (value !== null) {
      const x = formatCoord(cursor.xNm);
      const y = formatCoord(cursor.yNm);
      text =
        panel === "aerial"
          ? t("readout.aerial", { x, y, i: formatIntensity(value) })
          : t("readout.mask", { x, y, t: formatTransmission(value) });
    }
  }

  return (
    <div
      id={`readout-line-${panel}`}
      data-testid={`readout-${panel}`}
      className="flex h-6 items-center text-label text-ink-secondary"
    >
      {text}
    </div>
  );
}
