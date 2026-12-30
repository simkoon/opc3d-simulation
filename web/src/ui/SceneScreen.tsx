// 3D 화면의 본문(D-26). 장면 상자를 그리고 3D 코드를 지연 청크로 불러온다. 상자의 `data-*`는 e2e가
// 읽는 계약이다.

import { lazy, Suspense, useRef, useState } from "react";
import { t } from "../i18n/t";
import { flushUrl } from "../state/urlSync";
import { levelOf, type Station } from "../state/viewState";
import { useSimStore } from "../store/simStore";
import { SceneBoundary, SceneError, SceneLoading } from "./SceneFallback";

// 3D 코드로 가는 길은 이 동적 import 하나다.
const load = () => import("../scene/SceneCanvas");

export function SceneScreen() {
  const view = useSimStore((s) => s.view);
  const setScreen = useSimStore((s) => s.setScreen);
  const box = useRef<HTMLDivElement>(null);
  // lazy는 실패를 기억한다. 다시 시도할 때 새로 만들고 경계도 새로 둔다.
  const [Scene, setScene] = useState(() => lazy(load));
  const [attempt, setAttempt] = useState(0);
  // 카메라가 도착한 곳. 목표가 바뀌면 렌더에서 바로 지워, 누른 직후부터 `moving`이다. 떠난 곳으로
  // 곧바로 되돌아와도 지난 도착을 다시 쓰지 않는다.
  const [arrived, setArrived] = useState<Station | null>(null);
  const [target, setTarget] = useState(view.at);
  if (target !== view.at) {
    setTarget(view.at);
    setArrived(null);
  }

  const retry = () => {
    load().then(
      () => {
        setScene(() => lazy(load));
        setArrived(null);
        setAttempt((n) => n + 1);
      },
      () => {
        // 브라우저가 실패한 import를 기억할 수 있어 페이지를 다시 불러온다. 값과 보기 상태는 주소에
        // 있다. 연결이 없으면 다시 불러온 페이지조차 없으므로 그대로 둔다.
        if (!navigator.onLine) return;
        flushUrl();
        window.location.reload();
      },
    );
  };

  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      {/* biome-ignore lint/a11y/useSemanticElements: fieldset은 폼 묶음이다. 여기는 그림의 묶음이다. */}
      <div
        ref={box}
        data-testid="scene"
        role="group"
        aria-label={t("scene.aria")}
        data-level={levelOf(view.at)}
        data-at={view.at}
        data-camera={arrived === view.at ? "idle" : "moving"}
        data-show={view.show}
        data-section={view.section ? "1" : "0"}
        className="h-[clamp(260px,48dvh,480px)] w-full overflow-hidden rounded-lg border border-line bg-page xl:h-[clamp(360px,calc(100dvh-176px),820px)]"
      >
        <SceneBoundary
          key={attempt}
          fallback={
            <SceneError onRetry={retry} onAnalysis={() => setScreen("2d")} />
          }
        >
          <Suspense fallback={<SceneLoading />}>
            <Scene box={box} onArrive={setArrived} />
          </Suspense>
        </SceneBoundary>
      </div>
    </div>
  );
}
