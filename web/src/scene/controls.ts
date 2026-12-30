// 카메라의 제한, 정거장 자세, delta 자르기. 순수 함수와 숫자만 있고 three를 가져오지 않는다.
// 근거는 02.1-UI-SPEC "Camera and Input"(방위각 ±75도, 내려다보는 각 5~88도, 거리 0.5~1.6배, 800ms
// 안에 끝나는 이동)과 02.1-RESEARCH B3(demand 루프에서 쉬던 시간이 delta로 들어온다)이다. 렌즈
// 정거장의 자세는 D-42 L8(퓨필의 광원 모양이 읽혀야 한다)이 근거이고 구도는 `composition.test.ts`가 잰다.
//
// 좌표는 지금 장면의 것이다. 장면마다 단위가 다르므로(`LEVEL_VIEW`) 두 장면의 좌표를 섞거나 보간하지
// 않는다(D-31).

import { type Level, levelOf, type Station } from "../state/viewState";
import { UNIT_NM } from "./coords";
import { PARTS, type PartId } from "./dimensions";

export const AZIMUTH_LIMIT_DEG = 75;
/** polar 각은 위(0)에서 잰다. 내려다보는 각 = 90 - polar이므로 88도에서 5도까지다. */
export const POLAR_MIN_DEG = 2;
export const POLAR_MAX_DEG = 85;
/** 정거장의 기본 거리에 곱하는 범위 */
export const DISTANCE_RANGE: readonly [number, number] = [0.5, 1.6];
export const ROTATE_STEP_DEG = 15;
export const ZOOM_STEP = 1.25;
/** 감쇠 시간(초). 800ms(`--motion-camera`)의 0.3배다. 0.8초에 남은 거리가 약 1%다. */
export const SMOOTH_TIME_S = 0.24;
/** 같은 장면 안의 이동이 끝나야 하는 시간. `--motion-camera`와 같다. */
export const MOVE_MS = 800;
/** 축척 단계가 바뀌는 이동의 앞 절반과 뒤 절반 */
export const APPROACH_MS = 400;
/** 새 장면을 켜는 전환. `--motion-base`와 같다. 이때까지 입력을 받지 않는다. */
export const FADE_MS = 160;
/** 세로 화각(도) */
export const FOV_DEG = 35;
/** 렌즈 확대(`camera.zoom`)의 범위. 거리의 범위와 같은 배율이다. */
export const ZOOM_RANGE: readonly [number, number] = [
  1 / DISTANCE_RANGE[1],
  1 / DISTANCE_RANGE[0],
];

/** 휠이 하는 일: 거리를 바꾸기, 렌즈로 확대하기, 페이지에 넘기기 */
export type WheelMode = "dolly" | "zoom" | "page";

/**
 * 휠을 장면에 가두지 않는다(D-40). 페이지에 세로 스크롤이 있으면 휠은 페이지의 것이고, `Ctrl`·`⌘`과
 * 함께면(트랙패드의 핀치 포함) 확대다.
 */
export function wheelMode({
  pageScrolls,
  modifier,
}: {
  pageScrolls: boolean;
  modifier: boolean;
}): WheelMode {
  if (modifier) return "zoom";
  return pageScrolls ? "page" : "dolly";
}

/** 터치의 내려다보는 각 속도. 한 손가락의 세로 끌기는 페이지의 것이라 0이다. */
export function touchPolarSpeed(activeTouches: number): number {
  return activeTouches >= 2 ? 1 : 0;
}

const TOP_LOOK_DOWN_DEG = 90 - POLAR_MIN_DEG;
const SECTION_LOOK_DOWN_DEG = 12;
/** 단면에서 다가가는 비의 위 끝. 이보다 가까우면 오른쪽의 두께 라벨이 설 자리가 없어 면을 덮는다. */
const SECTION_CLOSE_MAX = 1.3;
/** 창의 긴 변이 화면 높이에 들어오고 남는 여유 */
const WINDOW_MARGIN = 1.25;

export interface Pose {
  target: [number, number, number];
  /** 정면(+z)에서 오른쪽으로 잰 각 */
  azimuthDeg: number;
  /** 수평면에서 내려다보는 각 */
  lookDownDeg: number;
  distance: number;
}

/** 관심 영역 창의 반폭(웨이퍼 nm) */
export interface WindowNm {
  halfWidthNm: number;
  halfHeightNm: number;
}

/** 장면마다의 단위(장면 단위 1의 nm)와 카메라의 near/far(장면 단위) */
export const LEVEL_VIEW: Record<
  Level,
  { unitNm: number; near: number; far: number }
> = {
  machine: { unitNm: 1e9, near: 0.1, far: 50 },
  mask: { unitNm: UNIT_NM.mask, near: 1, far: 1000 },
  wafer: { unitNm: 1e7, near: 0.5, far: 500 },
  field: { unitNm: 1e7, near: 0.5, far: 500 },
  pattern: { unitNm: UNIT_NM.pattern, near: 1, far: 1000 },
};

/** 그려야 할 장면. `field`는 `wafer`와 같은 장면이고 카메라만 다르다. */
export type SceneKey = Exclude<Level, "field">;

export function sceneOf(level: Level): SceneKey {
  return level === "field" ? "wafer" : level;
}

const radians = (deg: number) => (deg * Math.PI) / 180;
const degrees = (rad: number) => (rad * 180) / Math.PI;
const midpoint = (a: number, b: number) => (a + b) / 2;

/** 창의 긴 변이 화면에 들어오는 거리(장면 단위) */
function fitDistance(window: WindowNm, unitNm: number): number {
  const half = Math.max(window.halfWidthNm, window.halfHeightNm) / unitNm;
  return (half / Math.tan(radians(FOV_DEG) / 2)) * WINDOW_MARGIN;
}

/** 부품 하나를 보는 자세. 거리와 각도는 부품의 크기에 맞춘 값이다. */
function partPose(
  id: PartId,
  azimuthDeg: number,
  lookDownDeg: number,
  distance: number,
): Pose {
  return {
    target: [...PARTS[id].center],
    azimuthDeg,
    lookDownDeg,
    distance,
  };
}

/** 납작한 물체(웨이퍼, 무늬)를 원점에 두고 정면에서 본다. 화면의 좌우가 2D와 같다. */
function flatPose(lookDownDeg: number, distance: number): Pose {
  return { target: [0, 0, 0], azimuthDeg: 0, lookDownDeg, distance };
}

/** 장비 전체가 가로로 다 드는 가장 좁은 화면 비(가로 / 세로). 이보다 좁으면 그 비만큼 물러선다. */
const OVERVIEW_ASPECT = 1;

/**
 * 렌즈 정거장에서 대상점을 오른쪽으로 옮기는 거리의 위 끝(m). 상자가 가로로 넓을 때만 옮긴다. 시선을
 * 올리면 왼쪽 레이저 캐비닛의 윗면이 드러나 화면에서 차지하는 몫이 커지는데, 대상점을 옮기면 캐비닛이
 * 상자 밖으로 밀린다. 912 x 544에서 약 0.15다. 비가 1 이하인 좁은 상자에서는 옮기지 않아 렌즈가 가운데에
 * 남는다.
 */
const LENS_PAN_M = 0.22;

/**
 * 렌즈 정거장은 퓨필 단계가 서는 곳이다. 시선이 낮으면 수평인 퓨필 면이 눌려 광원의 모양이 읽히지
 * 않으므로 34도로 내려다본다(D-42 L8).
 */
function lensPose(aspect: number): Pose {
  const pose = partPose("lens", -15, 34, 1.4);
  pose.target[0] +=
    LENS_PAN_M * Math.min(1, Math.max(0, aspect - OVERVIEW_ASPECT));
  return pose;
}

/** 납작한 단계의 창이 가로로 다 드는 거리. 가로가 세로보다 좁은 상자에서는 그 비만큼 물러선다. */
function narrowFit(window: WindowNm, unitNm: number, aspect: number): number {
  return fitDistance(window, unitNm) * Math.max(1, 1 / aspect);
}

/**
 * 정거장의 기본 자세. `window`는 `mask`와 `pattern`의 거리만 정한다. `aspect`(장면 상자의 가로 /
 * 세로)는 좁은 화면에서 `overview`, `mask`, `pattern`의 거리를 늘리고, 가로로 넓은 화면에서 `lens`의
 * 대상점을 오른쪽으로 옮긴다.
 */
export function stationPose(
  at: Station,
  window: WindowNm,
  aspect: number = OVERVIEW_ASPECT,
): Pose {
  switch (at) {
    case "overview":
      return {
        target: [-0.27, 0.58, 0],
        azimuthDeg: -20,
        lookDownDeg: 28,
        distance: 2.03 * Math.max(1, OVERVIEW_ASPECT / aspect),
      };
    case "laser":
      // 캐비닛의 중심을 보면서 위의 관의 굽이까지 담으려면 위에서 내려다본다.
      return partPose("laser", -30, 56, 2);
    case "source":
      return partPose("illuminator", -20, 18, 1.4);
    case "reticle":
      return partPose("reticle", -20, 32, 1.5);
    case "lens":
      return lensPose(aspect);
    case "hood":
      return partPose("hood", -20, 14, 0.8);
    case "stage":
      return partPose("stage", -20, 32, 1.2);
    case "wafer":
      // 지름 30 단위의 원판. 아래 가장자리의 노치가 다음 축척 버튼에 가리지 않는 거리다.
      return flatPose(55, 58);
    case "field":
      // 2.6 x 3.3 단위의 필드 하나와 둘레
      return flatPose(65, 12);
    case "mask":
      return flatPose(60, narrowFit(window, LEVEL_VIEW.mask.unitNm, aspect));
    case "pattern":
      return flatPose(45, narrowFit(window, LEVEL_VIEW.pattern.unitNm, aspect));
  }
}

/** 자세를 카메라 위치와 보는 점으로 */
export function poseToLookAt(pose: Pose): {
  position: [number, number, number];
  target: [number, number, number];
} {
  const azimuth = radians(pose.azimuthDeg);
  const lookDown = radians(pose.lookDownDeg);
  const flat = pose.distance * Math.cos(lookDown);
  const [x, y, z] = pose.target;
  return {
    position: [
      x + flat * Math.sin(azimuth),
      y + pose.distance * Math.sin(lookDown),
      z + flat * Math.cos(azimuth),
    ],
    target: [x, y, z],
  };
}

/** `poseToLookAt`의 역함수 */
export function lookAtToPose(
  position: [number, number, number],
  target: [number, number, number],
): Pose {
  const [dx, dy, dz] = [0, 1, 2].map((i) => position[i] - target[i]);
  const distance = Math.hypot(dx, dy, dz);
  return {
    target: [...target],
    azimuthDeg: degrees(Math.atan2(dx, dz)),
    lookDownDeg: degrees(Math.asin(dy / distance)),
    distance,
  };
}

export function distanceLimits(distance: number): [number, number] {
  return [DISTANCE_RANGE[0] * distance, DISTANCE_RANGE[1] * distance];
}

export function clampAzimuth(deg: number): number {
  return Math.max(-AZIMUTH_LIMIT_DEG, Math.min(AZIMUTH_LIMIT_DEG, deg));
}

/**
 * 카메라 갱신에 넘기는 시간(초)을 자른다. demand 루프에서는 쉬던 시간이 통째로 delta에 들어오고, 그대로
 * 넘기면 감쇠가 한 번에 끝나 전환이 순간 이동이 된다.
 */
export function clampDelta(delta: number): number {
  return Math.min(delta, 1 / 30);
}

/** 위에서 보기 */
export function topPose(pose: Pose): Pose {
  return { ...pose, lookDownDeg: TOP_LOOK_DOWN_DEG };
}

/**
 * 단면을 정면에 가깝게 본다. 가로 컷의 면은 앞에서, 세로 컷의 면은 옆이라 방위각 한계 쪽에서 본다
 * (02.1-RESEARCH B7). 거의 옆에서 보면 창이 낮은 띠가 되어 위아래가 비므로, 상자(`aspect`는 가로 /
 * 세로)가 가로로 넓은 만큼 다가가 90 nm의 면이 읽히게 한다.
 */
export function sectionPose(
  pose: Pose,
  orientation: "horizontal" | "vertical",
  aspect: number = 1,
): Pose {
  return {
    ...pose,
    distance: pose.distance / Math.min(SECTION_CLOSE_MAX, Math.max(1, aspect)),
    azimuthDeg: orientation === "horizontal" ? 0 : -AZIMUTH_LIMIT_DEG,
    lookDownDeg: SECTION_LOOK_DOWN_DEG,
  };
}

/**
 * 축척 단계가 바뀔 때 지금 장면에서 어느 쪽으로 다가가는가. 결과도 지금 장면의 좌표다. 더 작은 축척으로
 * 들어가면 그것이 있는 부품이나 자리이고, 더 큰 축척으로 나가면 지금 자리에서 물러난다.
 */
export function approachGoal(
  level: Level,
  from: Pose,
  at: Station,
  window: WindowNm,
): Pose {
  const next = levelOf(at);
  if (level === "machine") {
    return stationPose(next === "mask" ? "reticle" : "stage", window);
  }
  if (sceneOf(level) === "wafer" && next === "pattern") {
    return stationPose("field", window);
  }
  return { ...from, distance: from.distance * DISTANCE_RANGE[1] };
}

/** 앞 절반: 지금 자세에서 목표 쪽으로 절반을 간 자세. 둘 다 지금 장면의 좌표다. */
export function approachPose(from: Pose, to: Pose): Pose {
  return {
    target: [
      midpoint(from.target[0], to.target[0]),
      midpoint(from.target[1], to.target[1]),
      midpoint(from.target[2], to.target[2]),
    ],
    azimuthDeg: midpoint(from.azimuthDeg, to.azimuthDeg),
    lookDownDeg: midpoint(from.lookDownDeg, to.lookDownDeg),
    distance: midpoint(from.distance, to.distance),
  };
}

/** 뒤 절반의 시작: 새 장면에서 기본 거리의 1.6배에 선다. */
export function arrivalPose(pose: Pose): Pose {
  return { ...pose, distance: pose.distance * DISTANCE_RANGE[1] };
}
