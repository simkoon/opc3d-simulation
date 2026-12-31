// 카메라의 주인. 스토어의 `view.at`이 바뀌면 그 정거장으로 옮겨 가고, 축척 단계가 바뀌면 다가감 →
// 장면 교체 → 마저 다가감으로 간다(D-31, 02.1-UI-SPEC "Motion"). 두 장면의 좌표를 보간하지 않는다.
// 제한과 자세는 controls.ts의 순수 함수에서 온다.

import { CameraControls, CameraControlsImpl } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { Vector3 } from "three";
import { type CameraCommand, onCamera } from "../state/cameraBus";
import { type Level, levelOf, type Station } from "../state/viewState";
import { drawnCutOf, selectDrawnLive, useSimStore } from "../store/simStore";
import {
  APPROACH_MS,
  AZIMUTH_LIMIT_DEG,
  approachGoal,
  approachPose,
  arrivalPose,
  clampAzimuth,
  clampDelta,
  distanceLimits,
  FADE_MS,
  LEVEL_VIEW,
  lookAtToPose,
  MOVE_MS,
  POLAR_MAX_DEG,
  POLAR_MIN_DEG,
  type Pose,
  poseToLookAt,
  ROTATE_STEP_DEG,
  SMOOTH_TIME_S,
  sceneOf,
  sectionPose,
  stationPose,
  topPose,
  touchPolarSpeed,
  wheelMode,
  ZOOM_RANGE,
  ZOOM_STEP,
} from "./controls";
import { noSamples, sampleFrame } from "./tier";
import type { SceneResult } from "./useResult";

/**
 * demand 루프에서는 쉬던 시간이 통째로 delta에 들어온다. 그대로 감쇠에 넘기면 전환이 한 프레임에
 * 끝난다(02.1-RESEARCH B3).
 */
class DemandControls extends CameraControlsImpl {
  override update(delta: number): boolean {
    return super.update(clampDelta(delta));
  }
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
/** 새 장면을 켜는 전환. 시간은 index.css의 토큰이다. */
const FADE_IN = "opacity var(--motion-base) var(--ease-standard)";
/** 한 손가락의 세로 끌기는 페이지 스크롤이다(D-40). 컨트롤은 `none`을 쓰므로 덮는다. */
const TOUCH_ACTION = "pan-y";

/**
 * 인쇄 패턴의 레지스트를 자르고 있으면 컷라인의 방향. 아니면 null이다. 방향은 자르는 평면과 같은 규칙이다
 * (`drawnCutOf`): 그려 둔 결과가 지금 것이 아니면 그 표본의 방향이다.
 */
const sectionOf = (
  state: ReturnType<typeof useSimStore.getState>,
  drawn: SceneResult | null,
) => {
  const { view, cutline } = state;
  if (view.at !== "pattern" || view.show !== "resist" || !view.section) {
    return null;
  }
  const live = selectDrawnLive(state, drawn?.version);
  const cut = drawnCutOf(cutline, live, drawn?.cut ?? null);
  return cut?.orientation ?? "horizontal";
};

const radians = (deg: number) => (deg * Math.PI) / 180;
const degrees = (rad: number) => (rad * 180) / Math.PI;

export function CameraRig({
  drawn: result,
  halfNm,
  box,
  wrapper,
  level,
  onLevel,
  onArrive,
  onBusy,
  onWheelBlocked,
  onFrameSample,
}: {
  /** 장면이 그려 둔 결과. 단면의 방향을 정한다. */
  drawn: SceneResult | null;
  /**
   * 그려 둔 결과의 관심 영역 반폭(nm). 무늬 단계의 거리를 정한다. 결과 전에는 가장 작은 창이다. 스토어의
   * 지금 값을 읽지 않는다: 앞의 입체를 두는 동안에는 카메라도 그 창에 머문다.
   */
  halfNm: number;
  /** 장면 상자. 도착할 때 시험용 속성을 여기에 적는다. */
  box: RefObject<HTMLDivElement | null>;
  /** 캔버스를 감싼 요소. 장면을 바꾸는 순간을 opacity로 가린다. */
  wrapper: RefObject<HTMLDivElement | null>;
  /** 지금 그려진 축척 단계 */
  level: Level;
  onLevel: (level: Level) => void;
  onArrive: (at: Station) => void;
  /** `at`이 그대로인 채 카메라가 움직이기 시작하거나 끝났다. */
  onBusy: (busy: boolean) => void;
  /** 페이지가 휠을 가져갔다. */
  onWheelBlocked: () => void;
  /**
   * 카메라 이동 하나가 끝나면 그 이동의 프레임 간격(ms)을 넘긴다(`sampleFrame`). 끌기는 재지 않는다.
   * null이면 재지 않는다.
   */
  onFrameSample: ((intervalsMs: number[]) => void) | null;
}) {
  const controls = useRef<CameraControlsImpl>(null);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  // 컨트롤은 캔버스에 붙인다. 기본(R3F가 감싼 div)이면 거기의 touch-action이 캔버스의 것을 가린다.
  const canvas = useThree((s) => s.gl.domElement);
  const at = useSimStore((s) => s.view.at);
  const half = useRef(halfNm);
  half.current = halfNm;
  const shown = useRef(result);
  shown.current = result;
  // 좁은 화면에서 장비 전체를 담는 거리에 쓴다. 크기가 바뀐다고 지금 시점을 옮기지는 않는다.
  const aspect = useRef(1);
  aspect.current = useThree((s) => s.size.width / s.size.height);
  const drawn = useRef(level);
  const placed = useRef(false);
  const reduced = useRef(window.matchMedia(REDUCED_MOTION).matches);
  /** 아직 도착을 알리지 않은 이동의 목표 */
  const goal = useRef<Station | null>(null);
  /** 장면 교체가 예약되어 있다(다가감 중이거나 새 장면이 그려지기를 기다림). */
  const swapping = useRef(false);
  /** 컨트롤이 쉬었다. 갱신 도중에는 자세를 바꿀 수 없어 프레임에서 처리한다. */
  const rested = useRef(false);
  /** 다음 프레임 뒤에 알릴 도착 */
  const arriving = useRef<Station | null>(null);
  const timer = useRef(0);
  const frame = useRef(0);
  const reportFrame = useRef(0);
  const releaseFrame = useRef(0);
  const enableTimer = useRef(0);
  /** 사용자가 장면을 잡고 있다. */
  const holding = useRef(false);
  /** 손을 뗐다. 다음 프레임에 알린다. */
  const released = useRef(false);
  /** 지금 이동에서 모은 프레임 간격 */
  const samples = useRef(noSamples());
  /** 새 장면이 올라가는 중. 셰이더를 컴파일하느라 멈춘 시간은 재지 않는다. */
  const mounting = useRef(false);

  /** 입력을 받거나 끈다. 컨트롤의 setter가 touch-action을 고쳐 쓰므로 다시 덮는다. */
  const setInput = useCallback(
    (enabled: boolean) => {
      if (controls.current) controls.current.enabled = enabled;
      canvas.style.touchAction = TOUCH_ACTION;
    },
    [canvas],
  );

  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    cancelAnimationFrame(frame.current);
    cancelAnimationFrame(reportFrame.current);
    clearTimeout(enableTimer.current);
    setInput(true);
    swapping.current = false;
    mounting.current = false;
    rested.current = false;
    arriving.current = null;
  }, [setInput]);

  const poseOf = useCallback((station: Station): Pose => {
    const pose = stationPose(
      station,
      { halfWidthNm: half.current, halfHeightNm: half.current },
      aspect.current,
    );
    // 단면을 켜면 인쇄 패턴의 기본 자세는 잘린 면을 정면에 가깝게 본다.
    const section = sectionOf(useSimStore.getState(), shown.current);
    return station === "pattern" && section
      ? sectionPose(pose, section, aspect.current)
      : pose;
  }, []);

  const go = useCallback(
    (pose: Pose, transition: boolean) => {
      const { position, target } = poseToLookAt(pose);
      controls.current?.setLookAt(...position, ...target, transition);
      // 전환 없는 이동은 컨트롤이 알리지 않는다.
      invalidate();
    },
    [invalidate],
  );

  const limit = useCallback(
    (station: Station) => {
      const c = controls.current;
      if (!c) return;
      [c.minDistance, c.maxDistance] = distanceLimits(poseOf(station).distance);
    },
    [poseOf],
  );

  const show = useCallback(
    (opacity: "0" | "1", animate: boolean) => {
      const element = wrapper.current;
      if (!element) return;
      element.style.transition = animate ? FADE_IN : "none";
      element.style.opacity = opacity;
    },
    [wrapper],
  );

  /** 그려야 할 장면과 그 장면의 near/far를 바꾼다. */
  const enter = useCallback(
    (next: Level) => {
      drawn.current = next;
      onLevel(next);
      const view = LEVEL_VIEW[next];
      camera.near = view.near;
      camera.far = view.far;
      camera.updateProjectionMatrix();
    },
    [camera, onLevel],
  );

  const readouts = useCallback(() => {
    const c = controls.current;
    const element = box.current;
    if (!c || !element) return;
    element.dataset.azimuth = degrees(c.azimuthAngle).toFixed(1);
    element.dataset.polar = degrees(c.polarAngle).toFixed(1);
    element.dataset.distance = c.distance.toPrecision(4);
    element.dataset.zoom = c.camera.zoom.toFixed(2);
    element.dataset.target = c
      .getTarget(new Vector3(), false)
      .toArray()
      .map((v) => v.toFixed(2))
      .join(",");
  }, [box]);

  /** 이동을 끝낸다. 다음 프레임이 그려진 뒤에 도착을 알린다. */
  const finish = useCallback(
    (station: Station) => {
      clearTimeout(timer.current);
      goal.current = null;
      arriving.current = station;
      invalidate();
    },
    [invalidate],
  );

  /** 감쇠의 남은 꼬리를 버리고 목표 자세에 선다. 쉬는 동안 프레임을 그리지 않게 한다. */
  const settle = useCallback(() => {
    const station = goal.current;
    const c = controls.current;
    if (station === null || swapping.current || !c) return;
    c.smoothTime = SMOOTH_TIME_S;
    go(poseOf(station), false);
    finish(station);
  }, [finish, go, poseOf]);

  /**
   * 사용자가 끌거나 휠을 돌리면 이동을 지금 자세에서 멈추고 손을 따른다. `at`은 목표 값으로 남는다.
   * 컨트롤의 `stop()`은 목표로 건너뛰므로 쓰지 않는다.
   */
  const takeOver = useCallback(() => {
    const station = goal.current;
    const c = controls.current;
    if (station === null || swapping.current || !c) return;
    c.smoothTime = SMOOTH_TIME_S;
    const [x, y, z] = c.getTarget(new Vector3(), false).toArray();
    c.moveTo(x, y, z, false);
    c.rotateTo(c.azimuthAngle, c.polarAngle, false);
    // 지금 거리는 목표 정거장의 범위 밖일 수 있다. 범위에 맞춰 건너뛰지 않게 잠깐 넓힌다.
    const { minDistance, maxDistance, distance } = c;
    c.minDistance = Math.min(minDistance, distance);
    c.maxDistance = Math.max(maxDistance, distance);
    c.dollyTo(distance, false);
    c.minDistance = minDistance;
    c.maxDistance = maxDistance;
    c.zoomTo(c.camera.zoom, false);
    finish(station);
  }, [finish]);

  /** 사용자가 장면을 잡았다. 아무 동작도 없는 단추(오른쪽)는 잡은 것이 아니다. */
  const grab = useCallback(() => {
    const c = controls.current;
    if (!c || c.currentAction === CameraControlsImpl.ACTION.NONE) return;
    takeOver();
    holding.current = true;
    onBusy(true);
  }, [onBusy, takeOver]);

  const release = useCallback(() => {
    if (!holding.current) return;
    holding.current = false;
    released.current = true;
    invalidate();
  }, [invalidate]);

  const onRest = useCallback(() => {
    rested.current = true;
    invalidate();
  }, [invalidate]);

  /** 장면을 바꾼다. `fade`면 가린 채 바꾼 뒤 켜면서 마저 다가간다. */
  const swap = useCallback(
    (station: Station, fade: boolean) => {
      const c = controls.current;
      if (!c) return;
      if (fade) show("0", false);
      enter(levelOf(station));
      limit(station);
      c.zoomTo(1, false);
      if (!fade) {
        swapping.current = false;
        show("1", false);
        go(poseOf(station), false);
        finish(station);
        return;
      }
      swapping.current = true;
      mounting.current = true;
      setInput(false);
      go(arrivalPose(poseOf(station)), false);
      // 새 장면이 올라가고 한 번 그려진 뒤에 켠다.
      frame.current = requestAnimationFrame(() => {
        frame.current = requestAnimationFrame(() => {
          swapping.current = false;
          mounting.current = false;
          // 올라가는 중이던 시간은 다음 프레임의 간격에 넣지 않는다.
          samples.current.since = null;
          show("1", true);
          c.smoothTime = SMOOTH_TIME_S / 2;
          go(poseOf(station), true);
          timer.current = window.setTimeout(settle, APPROACH_MS);
          enableTimer.current = window.setTimeout(
            () => setInput(true),
            FADE_MS,
          );
        });
      });
    },
    [enter, finish, go, limit, poseOf, setInput, settle, show],
  );

  const moveTo = useCallback(
    (station: Station) => {
      const c = controls.current;
      if (!c) return;
      const wasSwapping = swapping.current;
      cancel();
      c.smoothTime = SMOOTH_TIME_S;
      goal.current = station;
      if (document.visibilityState === "hidden") samples.current.hidden = true;
      const next = levelOf(station);
      const instant = !placed.current || reduced.current;

      if (!placed.current) {
        // 처음에는 지금 값의 장면과 자세에 그대로 선다.
        placed.current = true;
        swap(station, false);
        return;
      }
      if (sceneOf(next) === sceneOf(drawn.current)) {
        if (next !== drawn.current) enter(next);
        limit(station);
        show("1", false);
        // 정거장의 기본 자세에는 렌즈 확대가 없다.
        c.zoomTo(1, !instant);
        go(poseOf(station), !instant);
        if (instant) finish(station);
        else timer.current = window.setTimeout(settle, MOVE_MS);
        return;
      }
      if (instant) {
        swap(station, false);
        return;
      }
      // 교체가 예약된 동안 온 새 목표는 다가감 없이 바로 그 장면으로 간다.
      if (wasSwapping) {
        swap(station, true);
        return;
      }
      const from = lookAtToPose(
        c.getPosition(new Vector3(), false).toArray(),
        c.getTarget(new Vector3(), false).toArray(),
      );
      const toward = approachGoal(drawn.current, from, station, {
        halfWidthNm: half.current,
        halfHeightNm: half.current,
      });
      swapping.current = true;
      setInput(false);
      c.smoothTime = SMOOTH_TIME_S / 2;
      show("1", false);
      go(approachPose(from, toward), true);
      timer.current = window.setTimeout(() => swap(station, true), APPROACH_MS);
    },
    [cancel, enter, finish, go, limit, poseOf, setInput, settle, show, swap],
  );

  // 첫 프레임 전에 제한과 자세를 정한다.
  useLayoutEffect(() => {
    const c = controls.current;
    if (!c) return;
    const { ACTION } = CameraControlsImpl;
    c.minAzimuthAngle = radians(-AZIMUTH_LIMIT_DEG);
    c.maxAzimuthAngle = radians(AZIMUTH_LIMIT_DEG);
    c.minPolarAngle = radians(POLAR_MIN_DEG);
    c.maxPolarAngle = radians(POLAR_MAX_DEG);
    // 평행 이동은 없다.
    c.mouseButtons.right = ACTION.NONE;
    c.mouseButtons.middle = ACTION.DOLLY;
    c.touches.two = ACTION.TOUCH_DOLLY_ROTATE;
    c.touches.three = ACTION.NONE;
    [c.minZoom, c.maxZoom] = ZOOM_RANGE;
  }, []);

  // 컨트롤이 캔버스에 붙은 다음(자식의 effect가 먼저다) touch-action을 덮는다.
  useEffect(() => {
    canvas.style.touchAction = TOUCH_ACTION;
  }, [canvas]);

  // 휠, 손가락 수, 손을 뗌. 감싼 요소의 capture 단계라 컨트롤보다 먼저 받는다.
  useEffect(() => {
    const element = wrapper.current;
    if (!element) return;
    const pointers = new Set<number>();
    const touches = new Set<number>();
    const onWheel = (event: WheelEvent) => {
      const c = controls.current;
      const page = document.scrollingElement;
      if (!c) return;
      const mode = wheelMode({
        pageScrolls: !!page && page.scrollHeight > page.clientHeight,
        modifier: event.ctrlKey || event.metaKey,
      });
      const { ACTION } = CameraControlsImpl;
      c.mouseButtons.wheel =
        mode === "page"
          ? ACTION.NONE
          : mode === "zoom"
            ? ACTION.ZOOM
            : ACTION.DOLLY;
      if (mode === "page") onWheelBlocked();
      else if (c.enabled) takeOver();
    };
    const onDown = (event: PointerEvent) => {
      const c = controls.current;
      pointers.add(event.pointerId);
      if (event.pointerType === "touch") touches.add(event.pointerId);
      if (c) {
        c.polarRotateSpeed =
          event.pointerType === "touch" ? touchPolarSpeed(touches.size) : 1;
      }
    };
    const onUp = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;
      if (touches.delete(event.pointerId) && controls.current) {
        controls.current.polarRotateSpeed = touchPolarSpeed(touches.size);
      }
      if (pointers.size === 0) release();
    };
    // 놓았다는 알림이 오지 않는 길(오른쪽 메뉴, 창 전환)
    const onLost = () => {
      pointers.clear();
      touches.clear();
      release();
    };
    const capture = { capture: true };
    element.addEventListener("wheel", onWheel, {
      capture: true,
      passive: true,
    });
    element.addEventListener("pointerdown", onDown, capture);
    window.addEventListener("pointerup", onUp, capture);
    window.addEventListener("pointercancel", onUp, capture);
    window.addEventListener("contextmenu", onLost);
    window.addEventListener("blur", onLost);
    return () => {
      element.removeEventListener("wheel", onWheel, capture);
      element.removeEventListener("pointerdown", onDown, capture);
      window.removeEventListener("pointerup", onUp, capture);
      window.removeEventListener("pointercancel", onUp, capture);
      window.removeEventListener("contextmenu", onLost);
      window.removeEventListener("blur", onLost);
    };
  }, [wrapper, onWheelBlocked, release, takeOver]);

  // 장면 위의 라벨은 캔버스 밖의 DOM이다. 거기에서 시작한 끌기, 핀치, 휠을 캔버스에 그대로 넘긴다.
  // 누름(click)은 라벨의 것이다.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const passes = (event: Event) =>
      event.target instanceof Element &&
      event.target.closest("[data-camera-passthrough]") !== null;
    const onDown = (event: PointerEvent) => {
      if (passes(event)) {
        canvas.dispatchEvent(new PointerEvent(event.type, event));
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (!passes(event)) return;
      // 컨트롤이 휠을 가져갔으면 페이지는 움직이지 않는다.
      if (!canvas.dispatchEvent(new WheelEvent(event.type, event))) {
        event.preventDefault();
      }
    };
    element.addEventListener("pointerdown", onDown);
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      element.removeEventListener("pointerdown", onDown);
      element.removeEventListener("wheel", onWheel);
    };
  }, [box, canvas]);

  useLayoutEffect(() => {
    moveTo(at);
  }, [at, moveTo]);

  // 단면을 켜거나 방향을 바꾸거나 끄면 그때의 기본 자세로 옮겨 간다. 단계를 옮길 때는 위의 이동이 이미
  // 그 자세로 간다.
  const section = useSimStore((s) => sectionOf(s, result));
  const cutFrom = useRef({ at, section });
  useLayoutEffect(() => {
    const before = cutFrom.current;
    cutFrom.current = { at, section };
    if (before.at !== at || before.section === section) return;
    onBusy(true);
    moveTo(at);
  }, [at, section, moveTo, onBusy]);

  // 시점 버튼과 키의 명령. 돌리기와 확대는 전환 없이 바로 적용하고, 처음 시점만 옮겨 간다.
  const command = useCallback(
    (next: CameraCommand) => {
      const c = controls.current;
      // 장면을 바꾸는 동안에는 받지 않는다.
      if (!c || swapping.current) return;
      const station = useSimStore.getState().view.at;
      if (next.kind === "reset") {
        onBusy(true);
        moveTo(station);
        return;
      }
      takeOver();
      if (next.kind === "rotate") {
        const azimuth = clampAzimuth(
          degrees(c.azimuthAngle) + next.azimuthSteps * ROTATE_STEP_DEG,
        );
        // 내려다보는 각이 커지면 polar 각은 작아진다.
        c.rotateTo(
          radians(azimuth),
          c.polarAngle - radians(next.lookDownSteps * ROTATE_STEP_DEG),
          false,
        );
      } else if (next.kind === "zoom") {
        c.dollyTo(c.distance / ZOOM_STEP ** next.steps, false);
      } else {
        go(topPose(poseOf(station)), false);
      }
      invalidate();
      readouts();
    },
    [go, invalidate, moveTo, onBusy, poseOf, readouts, takeOver],
  );

  useEffect(() => onCamera(command), [command]);

  // 결과의 창이 바뀌면 무늬 단계의 거리를 같은 비율로 옮긴다. 전환은 없고 돌린 각도는 남는다.
  const framed = useRef(halfNm);
  useEffect(() => {
    const before = framed.current;
    framed.current = halfNm;
    const c = controls.current;
    const scene = sceneOf(drawn.current);
    if (before === halfNm || !c || (scene !== "mask" && scene !== "pattern")) {
      return;
    }
    const station = useSimStore.getState().view.at;
    limit(station);
    if (goal.current !== null) return;
    c.dollyTo((c.distance * halfNm) / before, false);
    arriving.current = station;
    invalidate();
  }, [halfNm, invalidate, limit]);

  useEffect(() => {
    const query = window.matchMedia(REDUCED_MOTION);
    const onChange = () => {
      reduced.current = query.matches;
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  useEffect(
    () => () => {
      cancel();
      cancelAnimationFrame(releaseFrame.current);
    },
    [cancel],
  );

  // 탭 전환 동안 멈춘 시간이 빠른 기기를 `low`로 낮추지 않게, 그 이동은 버린다.
  useEffect(() => {
    const onVisibility = () => {
      const sampling = goal.current !== null || samples.current.since !== null;
      if (document.visibilityState === "hidden" && sampling) {
        samples.current.hidden = true;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // 컨트롤의 갱신(우선순위 -1) 다음, 그리기 직전이다.
  useFrame(({ internal }) => {
    // 화질을 정하는 측정(D-33): 프레임이 이어지는 카메라 이동의 간격만 모은다. 끄는 동안의 프레임은
    // 손이 움직일 때만 생겨, 그 간격은 기기의 속도가 아니라 손의 속도다.
    if (onFrameSample === null) samples.current = noSamples();
    else {
      const intervalsMs = sampleFrame(samples.current, {
        nowMs: performance.now(),
        moving: goal.current !== null,
        mounting: mounting.current,
        // 컨트롤의 갱신이 다음 프레임을 예약했으면 남은 프레임이 이번 것보다 많다.
        continues: internal.frames > 1,
      });
      if (intervalsMs) onFrameSample(intervalsMs);
    }
    const station = arriving.current;
    if (station !== null) {
      arriving.current = null;
      // 그림이 올라간 다음 프레임에 알린다.
      reportFrame.current = requestAnimationFrame(() => {
        readouts();
        onArrive(station);
        onBusy(holding.current);
      });
    }
    if (released.current) {
      released.current = false;
      releaseFrame.current = requestAnimationFrame(() => {
        readouts();
        if (!holding.current && goal.current === null) onBusy(false);
      });
    }
    if (rested.current) {
      rested.current = false;
      if (goal.current !== null) settle();
      else readouts();
    }
  });

  return (
    <CameraControls
      ref={controls}
      impl={DemandControls}
      domElement={canvas}
      smoothTime={SMOOTH_TIME_S}
      draggingSmoothTime={0}
      onRest={onRest}
      onSleep={onRest}
      onControlStart={grab}
    />
  );
}
