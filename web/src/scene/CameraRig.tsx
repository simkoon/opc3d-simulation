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
import { computeView, ROI_MIN_HALF_WIDTH_NM } from "../render/view";
import { type CameraCommand, onCamera } from "../state/cameraBus";
import { type Level, levelOf, type Station } from "../state/viewState";
import { useSimStore } from "../store/simStore";
import {
  APPROACH_MS,
  AZIMUTH_LIMIT_DEG,
  approachGoal,
  approachPose,
  arrivalPose,
  clampAzimuth,
  clampDelta,
  distanceLimits,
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
  stationPose,
  topPose,
  ZOOM_STEP,
} from "./controls";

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

const radians = (deg: number) => (deg * Math.PI) / 180;
const degrees = (rad: number) => (rad * 180) / Math.PI;

export function CameraRig({
  box,
  wrapper,
  level,
  onLevel,
  onArrive,
  onBusy,
}: {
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
}) {
  const controls = useRef<CameraControlsImpl>(null);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const at = useSimStore((s) => s.view.at);
  // 무늬 단계의 거리는 결과의 관심 영역 창이 정한다. 결과 전에는 가장 작은 창으로 본다.
  const halfNm = useSimStore((s) =>
    s.meta ? computeView("roi", s.meta).halfWidth : ROI_MIN_HALF_WIDTH_NM,
  );

  const half = useRef(halfNm);
  half.current = halfNm;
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

  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    cancelAnimationFrame(frame.current);
    cancelAnimationFrame(reportFrame.current);
    swapping.current = false;
    rested.current = false;
    arriving.current = null;
  }, []);

  const poseOf = useCallback(
    (station: Station): Pose =>
      stationPose(station, {
        halfWidthNm: half.current,
        halfHeightNm: half.current,
      }),
    [],
  );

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

  /** 사용자가 끌거나 휠을 돌리면 이동을 멈추고 손을 따른다. `at`은 목표 값으로 남는다. */
  const takeOver = useCallback(() => {
    if (goal.current !== null && !swapping.current) finish(goal.current);
  }, [finish]);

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
      if (!fade) {
        swapping.current = false;
        show("1", false);
        go(poseOf(station), false);
        finish(station);
        return;
      }
      swapping.current = true;
      go(arrivalPose(poseOf(station)), false);
      // 새 장면이 올라가고 한 번 그려진 뒤에 켠다.
      frame.current = requestAnimationFrame(() => {
        frame.current = requestAnimationFrame(() => {
          swapping.current = false;
          show("1", true);
          c.smoothTime = SMOOTH_TIME_S / 2;
          go(poseOf(station), true);
          timer.current = window.setTimeout(settle, APPROACH_MS);
        });
      });
    },
    [enter, finish, go, limit, poseOf, settle, show],
  );

  const moveTo = useCallback(
    (station: Station) => {
      const c = controls.current;
      if (!c) return;
      const wasSwapping = swapping.current;
      cancel();
      c.smoothTime = SMOOTH_TIME_S;
      goal.current = station;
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
      c.smoothTime = SMOOTH_TIME_S / 2;
      show("1", false);
      go(approachPose(from, toward), true);
      timer.current = window.setTimeout(() => swap(station, true), APPROACH_MS);
    },
    [cancel, enter, finish, go, limit, poseOf, settle, show, swap],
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
    c.touches.two = ACTION.TOUCH_DOLLY;
    c.touches.three = ACTION.NONE;
  }, []);

  useLayoutEffect(() => {
    moveTo(at);
  }, [at, moveTo]);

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

  useEffect(() => cancel, [cancel]);

  // 컨트롤의 갱신(우선순위 -1) 다음, 그리기 직전이다.
  useFrame(() => {
    const station = arriving.current;
    if (station !== null) {
      arriving.current = null;
      // 그림이 올라간 다음 프레임에 알린다.
      reportFrame.current = requestAnimationFrame(() => {
        readouts();
        onArrive(station);
        onBusy(false);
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
      smoothTime={SMOOTH_TIME_S}
      draggingSmoothTime={0}
      onRest={onRest}
      onSleep={onRest}
      onControlStart={takeOver}
      onControl={takeOver}
    />
  );
}
