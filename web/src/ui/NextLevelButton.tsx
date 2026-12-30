// 다음 축척 버튼(D-31). 누를 때마다 한 단계만 내려간다. 갈 곳과 문구는 viewState의 표에서 온다.

import { t } from "../i18n/t";
import { nextStation } from "../state/viewState";
import { useSimStore } from "../store/simStore";
import { buttonClass } from "./ParamRow";

export function NextLevelButton({
  onLast,
}: {
  /** 마지막 단계로 가서 버튼이 사라진다. 포커스를 옮길 곳을 정한다. */
  onLast: () => void;
}) {
  const at = useSimStore((s) => s.view.at);
  const goTo = useSimStore((s) => s.goTo);
  const next = nextStation(at);
  if (!next) return null;
  return (
    <button
      type="button"
      data-testid="next-level"
      // 이 버튼 밑에 점이 깔린 부품 라벨은 왼쪽 묶음으로 간다. `data-lift-labels`를 붙이지 않는 것은 그
      // 표식이 다른 라벨의 자리까지 바꾸기 때문이다.
      data-hides-anchor=""
      onClick={() => {
        goTo(next.at);
        if (!nextStation(next.at)) onLast();
      }}
      className={`${buttonClass} pointer-events-auto h-11 px-4 font-semibold compact:h-7`}
    >
      {t(next.key)}
    </button>
  );
}
