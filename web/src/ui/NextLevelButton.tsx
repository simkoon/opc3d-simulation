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
