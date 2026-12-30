// 페이지가 휠을 가져갈 때 확대하는 법을 잠깐 알린다(D-40). 장면 상자의 가운데 아래, 다음 축척 버튼이
// 있으면 그 위에 겹친다. 좁은 화면에서는 시점 버튼에 닿지 않게 두 줄로 꺾는다.

import { useCallback, useEffect, useState } from "react";
import { t } from "../i18n/t";

const SHOWN_MS = 2000;
/** `--motion-base`와 같다. 사라지는 전환이 끝나면 뺀다. */
const LEAVE_MS = 160;

export type HintState = "open" | "closing" | null;

/** 안내의 상태와 여는 함수. 다시 부르면 2초를 새로 센다. */
export function useWheelHint(): [HintState, () => void] {
  const [state, setState] = useState<HintState>(null);
  const [calls, setCalls] = useState(0);
  const show = useCallback(() => {
    setState("open");
    setCalls((n) => n + 1);
  }, []);
  useEffect(() => {
    if (calls === 0) return;
    let leave = 0;
    const close = window.setTimeout(() => {
      setState("closing");
      leave = window.setTimeout(() => setState(null), LEAVE_MS);
    }, SHOWN_MS);
    return () => {
      clearTimeout(close);
      clearTimeout(leave);
    };
  }, [calls]);
  return [state, show];
}

export function WheelHint({ state }: { state: HintState }) {
  if (state === null) return null;
  return (
    <div className="pointer-events-none absolute bottom-full left-1/2 mb-1 w-max max-w-[160px] -translate-x-1/2 min-[600px]:max-w-none">
      <p
        data-testid="wheel-hint"
        className={`pop m-0 rounded-sm border border-line bg-overlay-chip px-2 py-1 text-center text-label text-ink ${state === "closing" ? "opacity-0" : ""}`}
      >
        {t("camera.wheel_hint")}
      </p>
    </div>
  );
}
