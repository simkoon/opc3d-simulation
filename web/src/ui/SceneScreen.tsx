// 3D 화면의 본문(D-26). 장면 상자를 그리고 3D 코드를 지연 청크로 불러온다. 상자의 `data-*`는 e2e가
// 읽는 계약이다.

import {
  type KeyboardEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { t } from "../i18n/t";
import { type CameraCommand, sendCamera } from "../state/cameraBus";
import { onSelectPart, PART_TARGETS, partOfStation } from "../state/parts";
import { flushUrl } from "../state/urlSync";
import { levelOf, type Station } from "../state/viewState";
import { useSimStore } from "../store/simStore";
import { PHONE_QUERY, ThicknessNote } from "./DimLabels";
import { NextLevelButton } from "./NextLevelButton";
import { navigateTo } from "./navigate";
import { focusRing } from "./ParamRow";
import { PartList, usePartDescription } from "./PartList";
import { ScaleBadge, ScaleNote } from "./ScaleBadge";
import { ScaleLadder } from "./ScaleLadder";
import { SceneBoundary, SceneError, SceneLoading } from "./SceneFallback";
import { SceneNotes } from "./SceneNotes";
import { LegendBelow, SceneStatus } from "./SceneStatus";
import { ANALYSIS_SWITCH_ID } from "./ScreenSwitch";
import { SectionBelow, SectionControls } from "./SectionControls";
import { ShowToggle } from "./ShowToggle";
import { arrivalText, useSceneSummary } from "./sceneText";
import { useMedia } from "./useMedia";
import { ViewButtons } from "./ViewButtons";
import { useWheelHint, WheelHint } from "./WheelHint";

// 3D 코드로 가는 길은 이 동적 import 하나다.
const load = () => import("../scene/SceneCanvas");

/** 장면 상자의 키가 보내는 카메라 명령. `Escape`는 보는 곳을 바꾸므로 따로 다룬다. */
const KEY_COMMANDS: Record<string, CameraCommand> = {
  ArrowLeft: { kind: "rotate", azimuthSteps: -1, lookDownSteps: 0 },
  ArrowRight: { kind: "rotate", azimuthSteps: 1, lookDownSteps: 0 },
  ArrowUp: { kind: "rotate", azimuthSteps: 0, lookDownSteps: 1 },
  ArrowDown: { kind: "rotate", azimuthSteps: 0, lookDownSteps: -1 },
  "+": { kind: "zoom", steps: 1 },
  "=": { kind: "zoom", steps: 1 },
  "-": { kind: "zoom", steps: -1 },
  Home: { kind: "reset" },
};

export function SceneScreen({
  onAnnounce,
}: {
  /** 카메라가 도착한 곳을 앱의 알림 문단에 싣는다. */
  onAnnounce: (message: string) => void;
}) {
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
  // 마지막으로 알린 곳. 처음 열 때의 도착과, 같은 곳의 처음 시점으로 돌아오는 것은 알리지 않는다.
  const announced = useRef(view.at);
  const onArrive = useCallback(
    (station: Station) => {
      setArrived(station);
      if (station === announced.current) return;
      announced.current = station;
      onAnnounce(arrivalText(station));
    },
    [onAnnounce],
  );
  // 보는 곳이 그대로인 채 카메라가 움직이는 중(처음 시점으로 돌아가기)
  const [busy, setBusy] = useState(false);
  // 600px보다 좁으면 컨트롤이 캔버스를 덮지 않고 그 아래에 선다.
  const phone = useMedia(PHONE_QUERY);
  // 붙는 블록(사다리 + 장면 상자)의 높이를 문서의 스크롤 여유로 쓴다(index.css).
  const block = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = block.current;
    if (!element) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      // 포커스 링(2px + 2px)의 자리를 더한다.
      root.style.setProperty("--scene-block", `${element.offsetHeight + 4}px`);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--scene-block");
    };
  }, []);
  const keysId = useId();
  const summaryId = useId();
  const summary = useSceneSummary();
  const [hint, showHint] = useWheelHint();
  // 라벨이나 형상으로 부품을 고르면 표의 컨트롤로 간다. 바꿀 값이 없는 부품은 아래에 그 설명을 둔다.
  useEffect(() => onSelectPart((id) => navigateTo(PART_TARGETS[id])), []);
  const part = partOfStation(view.at);
  const fixed = part !== null && PART_TARGETS[part].focus === null;
  const partNote = usePartDescription(fixed ? part : null);

  // 장면 상자 자신에 포커스가 있을 때만 키를 가져간다. Tab은 건드리지 않고, Ctrl·⌘과 함께 누른
  // +와 −는 브라우저의 확대·축소다.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape") {
      useSimStore.getState().goTo("overview");
    } else if (Object.hasOwn(KEY_COMMANDS, event.key)) {
      sendCamera(KEY_COMMANDS[event.key]);
    } else return;
    event.preventDefault();
  };

  // 지금의 화질(장면이 알린다). context를 잃고 돌아오지 않았으면 캔버스 자리에 다음 할 일을 둔다.
  const [tier, setTier] = useState<"high" | "low" | null>(null);
  const [lost, setLost] = useState(false);
  const onContextLost = useCallback(() => setLost(true), []);
  const redraw = () => {
    setLost(false);
    setArrived(null);
    setBusy(false);
    // 캔버스를 새로 만든다. 값, 결과, 보기 상태는 스토어에 있다.
    setAttempt((n) => n + 1);
    // 누른 버튼이 사라지므로 장면 상자에 포커스를 둔다.
    box.current?.focus({ preventScroll: true });
  };

  const retry = () => {
    load().then(
      () => {
        setScene(() => lazy(load));
        setArrived(null);
        setBusy(false);
        setAttempt((n) => n + 1);
        // 누른 버튼이 사라지므로 장면 상자에 포커스를 둔다. 불러오는 동안 다른 곳으로 옮긴 포커스는
        // 건드리지 않는다.
        const focused = document.activeElement;
        if (focused === document.body || box.current?.contains(focused)) {
          focusBox();
        }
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

  const focusBox = () => box.current?.focus({ preventScroll: true });

  // 화면을 바꾸면 누른 버튼이 3D 화면째 사라지므로 먼저 헤더의 "2D 분석" 칸으로 포커스를 옮긴다.
  const toAnalysis = () => {
    document.getElementById(ANALYSIS_SWITCH_ID)?.focus({ preventScroll: true });
    setScreen("2d");
  };

  return (
    // 1280px 미만에서는 감싼 상자 없이 `main`의 자식이 된다. 그래야 캔버스 블록이 사이드바 끝까지 붙어 있다.
    // `absorb`(D-44)에서는 이 열의 높이 한도가 화면에서 정해진다. 100px = 헤더 40 + 단계 띠 48 + `main` 위
    // 여백 8 + 여유 4. 주석이 길어지면 줄 수 있는 것은 장면 상자뿐이라 늘어난 만큼 장면 상자가 준다.
    <div className="flex w-full min-w-0 flex-col gap-2 max-xl:contents absorb:max-h-[calc(100dvh-100px)]">
      {/* 붙는 캔버스 블록(D-33). 바탕을 채워 아래로 지나가는 내용이 비치지 않는다. `absorb`에서는 감싼
        상자 없이 사다리와 장면 상자가 열의 자식이 된다. 그래야 장면 상자가 주석과 높이를 나눈다. */}
      <div
        ref={block}
        data-testid="scene-block"
        className="flex min-w-0 flex-col gap-2 bg-page stick:sticky stick:top-0 stick:z-10 stick:py-1 absorb:contents"
      >
        <ScaleLadder />
        {/* biome-ignore lint/a11y/useSemanticElements: fieldset은 폼 묶음이다. 여기는 그림의 묶음이다. */}
        <div
          ref={box}
          data-testid="scene"
          // 장면이 라벨의 자리를 잡을 때 겹침을 찾는 상자다.
          data-label-host=""
          role="group"
          aria-label={t("scene.aria")}
          aria-describedby={`${summaryId} ${keysId}`}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: 키로 카메라를 다루는 곳이다(02.1-UI-SPEC "Camera and Input").
          tabIndex={0}
          onKeyDown={onKeyDown}
          data-level={levelOf(view.at)}
          data-at={view.at}
          data-camera={arrived === view.at && !busy ? "idle" : "moving"}
          data-show={view.show}
          data-section={view.section ? "1" : "0"}
          className={`relative h-[clamp(260px,48dvh,480px)] w-full overflow-hidden rounded-lg border border-line bg-page xl:h-[clamp(360px,calc(100dvh-176px),820px)] absorb:min-h-[360px] ${focusRing}`}
        >
          {lost ? (
            <SceneError lost onRetry={redraw} onAnalysis={toAnalysis} />
          ) : (
            <SceneBoundary
              key={attempt}
              fallback={<SceneError onRetry={retry} onAnalysis={toAnalysis} />}
            >
              <Suspense fallback={<SceneLoading />}>
                <Scene
                  box={box}
                  onArrive={onArrive}
                  onBusy={setBusy}
                  onWheelBlocked={showHint}
                  onTier={setTier}
                  onContextLost={onContextLost}
                />
                {!phone && <PartList />}
                {/* 장면이 올라온 뒤에만 보인다. 위쪽 겹침: 왼쪽 위의 축척 배지, 오른쪽 위의 상태 칩,
                  그 아래 가운데의 말. 두 칸이라 좁은 상자에서도 겹치지 않는다. */}
                <div className="pointer-events-none absolute inset-x-0 top-0 grid grid-cols-[1fr_auto] items-start gap-2 p-2">
                  <ScaleBadge titleOnly={phone} />
                  <SceneStatus />
                </div>
                {phone ? (
                  <div className="pointer-events-none absolute inset-x-2 bottom-2 flex justify-center">
                    <div className="relative">
                      <WheelHint state={hint} />
                    </div>
                  </div>
                ) : (
                  /* 아래 줄. 세 칸이라 가운데(다음 버튼)가 상자의 가운데에 선다. */
                  <div className="pointer-events-none absolute inset-x-2 bottom-2 grid grid-cols-[1fr_auto_1fr] items-end gap-2">
                    <div className="flex flex-wrap items-end gap-2">
                      <ShowToggle />
                      <SectionControls />
                    </div>
                    <div className="relative flex justify-center">
                      <WheelHint state={hint} />
                      <NextLevelButton onLast={focusBox} />
                    </div>
                    <div className="flex justify-end">
                      <ViewButtons />
                    </div>
                  </div>
                )}
              </Suspense>
            </SceneBoundary>
          )}
          <p id={summaryId} data-testid="scene-summary" className="sr-only">
            {summary}
          </p>
          <p id={keysId} className="sr-only">
            {t("scene.keys")}
          </p>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        {/* 600px보다 좁은 화면의 글과 컨트롤. 장면이 올라온 뒤에만 있고, context를 잃은 동안에는 명령을 들을
            장면이 없어 함께 없다. 배지의 둘째 줄과 두께가 먼저이고, 컨트롤의 순서는 장면 위에서와 같으며 부품
            목록이 끝에 선다. */}
        {phone && tier !== null && !lost && (
          <div className="flex flex-col items-center gap-2">
            <div className="w-full text-label">
              <ScaleNote />
              <ThicknessNote />
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <ShowToggle />
              <SectionControls />
              <NextLevelButton onLast={focusBox} />
            </div>
            <ViewButtons row />
            <div className="w-full">
              <PartList listed />
            </div>
          </div>
        )}
        <LegendBelow />
        {!lost && <SectionBelow />}
        <SceneNotes partNote={partNote} lowQuality={tier === "low"} />
      </div>
    </div>
  );
}
