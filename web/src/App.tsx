import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "./i18n/t";
import { aerialIndex, aerialLut, maskIndex, maskLut } from "./render/lut";
import { STEP_HIGHLIGHT } from "./state/parts";
import { stationOfStep, stepOfStation } from "./state/viewState";
import { detectWebGL2 } from "./state/webgl";
import {
  getAerial,
  getMask,
  retryEngine,
  selectDoneAnnounced,
  useSimStore,
  useView,
} from "./store/simStore";
import { ConditionsPanel } from "./ui/ConditionsPanel";
import { ContourOverlay } from "./ui/ContourOverlay";
import { Controls } from "./ui/Controls";
import { CutlineHandle, CutMark } from "./ui/Cutline";
import { CutlineGraph } from "./ui/CutlineGraph";
import { EngineError } from "./ui/EngineError";
import {
  buildFieldErrors,
  NotComputedBadge,
  useViolationMessage,
} from "./ui/ErrorText";
import { Heatmap } from "./ui/Heatmap";
import { LinkNotice, WebglNotice } from "./ui/LinkNotice";
import { navigateTo } from "./ui/navigate";
import { OpticsControls } from "./ui/OpticsControls";
import { PlotInteraction, PlotMarks } from "./ui/PlotInteraction";
import { MaskFacts, PlotPanel, TileBoundary } from "./ui/PlotPanel";
import { PresetPicker } from "./ui/PresetPicker";
import { ProcessRail } from "./ui/ProcessRail";
import { PupilView } from "./ui/PupilView";
import { PROCESS_STEPS, type StepId, stepOfRegion } from "./ui/processSteps";
import { ResistControls } from "./ui/ResistControls";
import { SceneScreen } from "./ui/SceneScreen";
import { ScreenSwitch } from "./ui/ScreenSwitch";
import { ShareLink } from "./ui/ShareLink";
import { Stats } from "./ui/Stats";
import { StatusChip } from "./ui/StatusChip";
import { useMedia } from "./ui/useMedia";
import { VerifiedBadge } from "./ui/VerifiedBadge";
import { ViewToolbar } from "./ui/ViewToolbar";

export function App() {
  // 2D에서 지금 보는 단계. 화면의 상태일 뿐이라 스토어에 두지 않고 링크에도 싣지 않는다.
  const [step, setStep] = useState<StepId>("aerial");
  const screen = useSimStore((s) => s.view.screen);
  const at = useSimStore((s) => s.view.at);
  const show = useSimStore((s) => s.view.show);
  const setScreen = useSimStore((s) => s.setScreen);
  const goTo = useSimStore((s) => s.goTo);
  // WebGL2가 없으면 3D를 마운트하지 않는다. 주소의 screen은 바꾸지 않는다.
  const webgl = detectWebGL2();
  const scene = screen === "3d" && webgl;
  // 1280px 미만의 3D 화면은 본문이 사이드바보다 먼저다. DOM 순서가 화면 순서다.
  const wide = useMedia("(min-width: 1280px)");
  const bodyFirst = scene && !wide;
  // 순서가 바뀌며 옮겨지는 쪽은 포커스를 잃는다. 바뀌기 전의 요소를 붙잡아 두었다가 돌려준다.
  const ordered = useRef(bodyFirst);
  const held = useRef<Element | null>(null);
  if (ordered.current !== bodyFirst) held.current = document.activeElement;
  useLayoutEffect(() => {
    ordered.current = bodyFirst;
    const element = held.current;
    held.current = null;
    if (
      element instanceof HTMLElement &&
      element !== document.body &&
      element.isConnected &&
      element !== document.activeElement
    ) {
      element.focus({ preventScroll: true });
    }
  }, [bodyFirst]);
  // 3D에서는 카메라의 자리가 지금 단계다. 2D로 갈 때 가져갈 수 있게 맞춰 둔다.
  const sceneStep = scene ? stepOfStation(at, show) : null;
  if (scene && step !== (sceneStep ?? "aerial")) {
    setStep(sceneStep ?? "aerial");
  }
  // 링크 복사의 결과. 아래의 알림 문단이 읽는다.
  const [shared, setShared] = useState("");
  // 3D에서 카메라가 도착한 곳. 아래의 알림 문단이 읽는다.
  const [moved, setMoved] = useState("");
  // 2D에서는 포커스가 들어간 영역이 지금 보는 단계다. focusin은 위로 올라와 문서에서 한 번에 받는다.
  useEffect(() => {
    if (scene) return;
    const onFocusIn = (e: FocusEvent) => {
      const region = (e.target as Element).closest("[data-region]");
      const next = stepOfRegion(region?.getAttribute("data-region"));
      if (next) setStep(next);
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [scene]);
  const status = useSimStore((s) => s.status);
  const done = useSimStore(selectDoneAnnounced);
  const resultQuality = useSimStore((s) => s.resultQuality);
  const stats = useSimStore((s) => s.stats);
  const meta = useSimStore((s) => s.meta);
  const violations = useSimStore((s) => s.violations);
  const message = useViolationMessage();
  const lastEditedField = useSimStore((s) => s.lastEditedField);
  const fatalMessage = useSimStore((s) => s.fatalMessage);
  const resultVersion = useSimStore((s) => s.resultVersion);
  // 두 패널은 같은 표시 영역 하나를 읽는다(D-01).
  const view = useView();
  const viewMode = useSimStore((s) => s.viewMode);
  // 전체 보기에서는 계산 타일 경계가 점선으로 보인다. 관심 영역에서는 캡션과 미니맵이 그 몫을 한다.
  // 타깃과 컨투어, 컷라인, 기준점(+), 읽기 커서의 십자선은 두 패널에 같은 위치로 그린다. 읽는
  // 선(컷라인, 십자선)이 컨투어 위에 온다.
  const overlay = (panel: "mask" | "aerial") => (
    <>
      {viewMode === "full" && view && meta ? (
        <TileBoundary panel={panel} view={view} meta={meta} />
      ) : null}
      <ContourOverlay panel={panel} />
      <CutMark panel={panel} />
      <PlotMarks panel={panel} />
    </>
  );

  const failed = status === "engine-failed";
  const crashed = status === "engine-crashed";

  // 위반은 다음 응답이 올 때까지 남는다. 응답을 기다리는 동안 배지가 깜빡이지 않는다.
  const notComputed = violations.length > 0;
  const hasData = resultVersion > 0;
  const reason = notComputed ? message(violations[0]) : "";

  // 엔진을 불러오는 동안에는 두 플롯 안에 그 사실을 적는다. 상태 슬롯에는 들어가지 않는 길이다.
  const loading =
    status === "engine-loading" ? (
      <p className="m-0">{t("status.loading_engine")}</p>
    ) : null;

  const fieldErrors = buildFieldErrors(violations, lastEditedField);

  // 스크린 리더에는 최종 결과와 계산되지 않음만 알린다. 미리보기는 알리지 않는다. 도즈만 바꾸면
  // 영상이 같으므로 글자를 그대로 두어 완료를 다시 알리지 않는다.
  const announcement = notComputed
    ? t("status.not_computed_sr", { reason })
    : done
      ? t("status.done_sr")
      : "";

  // 결과의 알림과 카메라의 알림은 뒤에 생긴 하나만 둔다. 결과의 글이 새로 생기면 이동의 글을 지우고,
  // 2D에는 이동의 글이 없다. 이동의 글에 자리를 내준 결과의 글은 새 결과가 올 때까지 비워 둔다. 2D로
  // 바꿔 이동의 글이 지워질 때 같은 완료 문장이 다시 들어오면 계산한 것처럼 다시 읽힌다.
  const [heard, setHeard] = useState(announcement);
  const [spent, setSpent] = useState(false);
  if (heard !== announcement) {
    setHeard(announcement);
    setSpent(false);
    if (announcement) setMoved("");
  } else if (moved && !spent) {
    setSpent(true);
  }
  if (!scene && moved) setMoved("");

  const content =
    failed || crashed ? (
      <EngineError
        key="content"
        kind={failed ? "failed" : "crashed"}
        details={fatalMessage}
        onRetry={retryEngine}
      />
    ) : scene ? (
      <SceneScreen key="content" onAnnounce={setMoved} />
    ) : (
      <div key="content" className="flex w-full min-w-0 flex-col gap-2">
        <div data-region="view">
          <ViewToolbar />
        </div>
        {/* 마스크(왼쪽)와 aerial(오른쪽)은 같은 틀, 같은 플롯 크기로 나란히 놓는다(D-01).
            900px 미만에서는 세로로 쌓고, 툴바는 그래도 패널 위에 한 번만 온다. */}
        <div className="grid w-full min-w-0 grid-cols-1 gap-2 min-[900px]:grid-cols-2 min-[900px]:gap-4">
          <PlotPanel
            panel="mask"
            view={view}
            title={t("panel.mask.title")}
            subtitle={t("panel.mask.subtitle")}
            plot={
              <Heatmap
                testId="plot-mask"
                scalebarTestId="scalebar-mask"
                overlay={overlay("mask")}
                interaction={<PlotInteraction panel="mask" />}
                view={view}
                meta={meta}
                getData={getMask}
                width={meta?.display_grid[0] ?? 0}
                height={meta?.display_grid[1] ?? 0}
                lut={maskLut}
                toIndex={maskIndex}
                version={resultVersion}
                dimmed={notComputed}
                badge={
                  notComputed && hasData ? (
                    <NotComputedBadge
                      violations={violations}
                      testId="badge-not-computed-mask"
                    />
                  ) : null
                }
                empty={loading}
              />
            }
            below={<MaskFacts />}
          />
          <PlotPanel
            panel="aerial"
            view={view}
            title={t("panel.aerial.title")}
            subtitle={t("panel.aerial.subtitle")}
            slot={<StatusChip />}
            plot={
              <Heatmap
                testId="plot-aerial"
                scalebarTestId="scalebar-aerial"
                overlay={overlay("aerial")}
                interaction={
                  <>
                    <PlotInteraction panel="aerial" />
                    {/* Tab 순서는 aerial 플롯 바로 다음이다. */}
                    <CutlineHandle />
                  </>
                }
                view={view}
                meta={meta}
                getData={getAerial}
                width={meta?.display_grid[0] ?? 0}
                height={meta?.display_grid[1] ?? 0}
                lut={aerialLut}
                toIndex={aerialIndex}
                version={resultVersion}
                dimmed={notComputed}
                badge={
                  notComputed && hasData ? (
                    <NotComputedBadge violations={violations} />
                  ) : null
                }
                empty={
                  loading ??
                  (notComputed ? (
                    <>
                      <p className="m-0 font-semibold text-ink">
                        {t("empty.heading")}
                      </p>
                      <p className="m-0">{t("empty.body", { reason })}</p>
                    </>
                  ) : (
                    <p className="m-0">{t("empty.initial")}</p>
                  ))
                }
              />
            }
            below={
              <Stats
                stats={stats}
                stale={notComputed}
                preview={resultQuality === "preview"}
                preset={meta?.preset ?? null}
              />
            }
          />
        </div>
        {/* 둘째 줄. 그래프는 aerial 패널 아래, 퓨필 패널은 마스크 아래다. DOM과 좁은 화면에서는
                그래프가 먼저다. */}
        <div className="grid w-full min-w-0 grid-cols-1 gap-2 min-[900px]:grid-cols-2 min-[900px]:gap-4">
          <div className="min-w-0 min-[900px]:col-start-2 min-[900px]:row-start-1">
            <CutlineGraph />
          </div>
          <div className="min-w-0 min-[900px]:col-start-1 min-[900px]:row-start-1">
            <PupilView />
          </div>
        </div>
        <ConditionsPanel />
      </div>
    );
  /* 1280px 이상에서는 화면에 붙어 따라온다. 길어지면 사이드바만 스크롤한다. 4px 안쪽 여유(p-1)는
     포커스 링 자리이고 -m-1이 상쇄해 내용 폭은 320px다. 3D 화면은 1280 x 720에서 페이지 스크롤이
     없어야 해서 main의 아래 여백 32px(2D의 것)을 없애고, 사이드바의 링 자리 4px가 스크롤을 만들지
     않게 main에서 자른다. */
  const sidebar = (
    <aside
      key="sidebar"
      className="grid w-full min-w-0 grid-cols-1 gap-4 min-[900px]:grid-cols-2 min-[900px]:items-start xl:sticky xl:top-1 xl:-m-1 xl:flex xl:max-h-[calc(100dvh-8px)] xl:w-[328px] xl:shrink-0 xl:flex-col xl:items-stretch xl:self-start xl:overflow-y-auto xl:p-1"
    >
      <div className="flex min-w-0 flex-col gap-4">
        <PresetPicker />
        <Controls fieldErrors={fieldErrors} />
      </div>
      {/* 레지스트는 광학 바로 아래다. 두 열일 때도 같은 열에 두고 묶음 사이는 16px다. */}
      <div className="flex min-w-0 flex-col gap-4">
        <OpticsControls fieldErrors={fieldErrors} />
        <ResistControls fieldErrors={fieldErrors} />
      </div>
    </aside>
  );

  return (
    <div className="min-h-screen bg-page text-body text-ink">
      {/* 촘촘할 때 한 줄 40px. 좁거나 터치면 버튼 줄이 제목 아래로 내려간다. */}
      <header className="border-b border-line bg-page compact:h-10">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-4 px-4 py-1 compact:h-full compact:flex-nowrap compact:py-0">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-4">
            <h1
              data-testid="app-title"
              className="m-0 text-heading font-semibold"
            >
              {t("app.title")}
            </h1>
            {/* 900~1279px에서는 부제를 숨긴다(UI-SPEC). */}
            <p className="m-0 text-body text-ink-secondary min-[900px]:max-xl:hidden">
              {t("app.subtitle")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <ScreenSwitch
              value={scene ? "3d" : "2d"}
              disabled3d={!webgl}
              onChange={setScreen}
            />
            <ShareLink onAnnounce={setShared} />
            <VerifiedBadge />
          </div>
        </div>
      </header>

      <ProcessRail
        steps={PROCESS_STEPS}
        current={scene ? sceneStep : step}
        onSelect={(id) => {
          if (!scene) return setStep(id);
          const to = stationOfStep(id);
          goTo(to.at, to.show);
          // 포커스는 누른 띠 버튼에 남고 관련 묶음의 테두리만 켜진다.
          navigateTo(
            { scroll: null, focus: null, highlight: STEP_HIGHLIGHT[id] },
            { focus: false },
          );
        }}
        navigate={!scene}
      />

      {/* 문단은 통째로 읽는 영역(atomic)이 아니라 바뀐 조각만 읽힌다. 복사 결과가 나타나고 사라져도
          완료 문장은 다시 읽히지 않는다. */}
      <p aria-live="polite" className="sr-only">
        <span>{moved}</span>
        <span>{spent ? "" : announcement}</span>
        <span>{shared}</span>
      </p>

      {webgl ? null : <WebglNotice />}
      <LinkNotice />

      {/* 반응형(UI-SPEC): 1280px 이상은 사이드바 320px + 본문, 900~1279px은 사이드바가 본문 위의 두 열
          (왼쪽 패턴 선택과 치수, 오른쪽 광학), 900px 미만은 한 열. 페이지는 최대 1440px에 가운데 정렬이다. */}
      <main
        className={`mx-auto flex max-w-[1440px] flex-col gap-4 px-4 pt-2 pb-8 max-[900px]:max-w-[600px] xl:flex-row ${
          scene ? "xl:overflow-clip xl:pb-0" : ""
        }`}
      >
        {bodyFirst ? [content, sidebar] : [sidebar, content]}
      </main>
    </div>
  );
}
