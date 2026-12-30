// 카메라의 제한, 정거장 자세, delta 자르기와 장비 치수의 시험. 근거는 02.1-UI-SPEC "Camera and
// Input"(제한과 움직임), "Scale Ladder"(단계와 단위)와 02.1-RESEARCH B3(demand 루프의 delta)이다.

import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { LEVELS, type Level, STATIONS } from "../state/viewState";
import {
  AZIMUTH_LIMIT_DEG,
  approachGoal,
  approachPose,
  arrivalPose,
  clampAzimuth,
  clampDelta,
  DISTANCE_RANGE,
  distanceLimits,
  FOV_DEG,
  LEVEL_VIEW,
  lookAtToPose,
  POLAR_MAX_DEG,
  POLAR_MIN_DEG,
  type Pose,
  poseToLookAt,
  sceneOf,
  sectionPose,
  stationPose,
  topPose,
  touchPolarSpeed,
  wheelMode,
  ZOOM_RANGE,
} from "./controls";
import { UNIT_NM } from "./coords";
import {
  FIELD_MM,
  PARTS,
  RETICLE_PATTERN_SIDE_MM,
  RETICLE_SIDE_MM,
  WAFER_DIAMETER_MM,
  WAFER_PATTERN_SIDE_MM,
} from "./dimensions";
import { beamPoints, buildParts } from "./parts";

const window = (half: number) => ({ halfWidthNm: half, halfHeightNm: half });
const ROI = window(600);
/** 관심 영역 반폭이 가질 수 있는 값의 처음, 두 배, 가장 큰 값(피치 1000의 세 배) */
const HALVES = [600, 1200, 3000];

const stationsOf: Record<Level, (typeof STATIONS)[number][]> = {
  machine: ["overview", "laser", "source", "reticle", "lens", "hood", "stage"],
  mask: ["mask"],
  wafer: ["wafer"],
  field: ["field"],
  pattern: ["pattern"],
};

describe("delta 자르기", () => {
  it("쉬던 시간이 다 들어와도 1/30초만 쓴다", () => {
    expect(clampDelta(5)).toBe(1 / 30);
    expect(clampDelta(0.004)).toBe(0.004);
  });
});

describe("카메라 제한", () => {
  it("방위각은 정면에서 75도, polar 각은 2도에서 85도다", () => {
    expect(AZIMUTH_LIMIT_DEG).toBe(75);
    expect(POLAR_MIN_DEG).toBe(2);
    expect(POLAR_MAX_DEG).toBe(85);
    expect(clampAzimuth(120)).toBe(75);
    expect(clampAzimuth(-90)).toBe(-75);
    expect(clampAzimuth(10)).toBe(10);
  });

  it("거리는 기본 거리의 0.5배에서 1.6배다", () => {
    expect(distanceLimits(4)).toEqual([0.5 * 4, 1.6 * 4]);
  });
});

describe("정거장 자세", () => {
  it("열한 정거장 모두 유한한 값이다", () => {
    expect(STATIONS).toHaveLength(11);
    for (const at of STATIONS) {
      const pose = stationPose(at, ROI);
      for (const value of [
        ...pose.target,
        pose.azimuthDeg,
        pose.lookDownDeg,
        pose.distance,
      ]) {
        expect(Number.isFinite(value), at).toBe(true);
      }
      expect(pose.distance).toBeGreaterThan(0);
      expect(Math.abs(pose.azimuthDeg)).toBeLessThanOrEqual(75);
    }
  });

  it("처음 시점은 방위각 -20도, 내려다보는 각 28도다", () => {
    const pose = stationPose("overview", ROI);
    expect(pose.azimuthDeg).toBe(-20);
    expect(pose.lookDownDeg).toBe(28);
  });

  it("좁은 화면에서는 처음 시점만 화면 비만큼 물러선다", () => {
    const wide = stationPose("overview", ROI);
    expect(stationPose("overview", ROI, 1.7).distance).toBe(wide.distance);
    expect(stationPose("overview", ROI, 0.8).distance).toBeCloseTo(
      wide.distance / 0.8,
      9,
    );
    expect(stationPose("lens", ROI, 0.8)).toEqual(stationPose("lens", ROI));
  });

  it("렌즈 정거장은 퓨필 면을 내려다본다", () => {
    const pose = stationPose("lens", ROI);
    expect(pose.azimuthDeg).toBe(-15);
    expect(pose.lookDownDeg).toBe(34);
    expect(pose.distance).toBe(1.4);
    // 좁거나 정사각인 상자에서는 렌즈의 중심을 본다.
    for (const aspect of [0.5, 358 / 405, 1]) {
      expect(stationPose("lens", ROI, aspect).target).toEqual(
        PARTS.lens.center,
      );
    }
    // 가로로 넓으면 캐비닛을 밀어내려고 대상점만 오른쪽으로 옮긴다.
    const [x, y, z] = PARTS.lens.center;
    const wide = stationPose("lens", ROI, 912 / 544);
    expect(wide.target[0]).toBeCloseTo(x + 0.22 * (912 / 544 - 1), 12);
    expect(wide.target.slice(1)).toEqual([y, z]);
    for (const aspect of [2, 3, 10]) {
      expect(stationPose("lens", ROI, aspect).target[0]).toBeCloseTo(
        x + 0.22,
        12,
      );
    }
    // 부품의 치수를 바꾸지 않는다.
    expect(PARTS.lens.center[0]).toBe(x);
  });

  it("부품 정거장은 그 부품의 중심을 더 가까이에서 본다", () => {
    const overview = stationPose("overview", ROI);
    const parts = {
      laser: PARTS.laser,
      source: PARTS.illuminator,
      reticle: PARTS.reticle,
      lens: PARTS.lens,
      hood: PARTS.hood,
      stage: PARTS.stage,
    } as const;
    for (const [at, part] of Object.entries(parts)) {
      const pose = stationPose(at as keyof typeof parts, ROI);
      expect(pose.target, at).toEqual(part.center);
      expect(pose.distance, at).toBeLessThan(overview.distance);
    }
  });

  it("레이저 정거장에서는 캐비닛 전체와 관의 굽이의 덮개가 상자 안에 든다", () => {
    const { position, target } = poseToLookAt(stationPose("laser", ROI));
    const camera = new PerspectiveCamera(FOV_DEG, 912 / 544, 0.1, 50);
    camera.position.set(...position);
    camera.lookAt(...target);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const { center, size } = PARTS.laser;
    const elbow = new Vector3(...beamPoints.elbow);
    // 굽이의 덮개는 관의 꼭짓점 가운데 굽이에서 0.11 m 안의 것이다.
    const cover = buildParts()
      .parts.filter((part) => part.id === "tube")
      .flatMap((part) => part.faces)
      .flatMap(({ geometry }) => {
        const position = geometry.getAttribute("position");
        return Array.from({ length: position.count }, (_, i) =>
          new Vector3().fromBufferAttribute(position, i),
        );
      })
      .filter((at) => at.distanceTo(elbow) <= 0.11);
    expect(cover.length).toBeGreaterThan(8);
    const points = [elbow, ...cover];
    for (const x of [-1, 1]) {
      for (const y of [-1, 1]) {
        for (const z of [-1, 1]) {
          points.push(
            new Vector3(
              center[0] + (x * size[0]) / 2,
              center[1] + (y * size[1]) / 2,
              center[2] + (z * size[2]) / 2,
            ),
          );
        }
      }
    }
    for (const point of points) {
      const at = point.clone().project(camera);
      expect(Math.abs(at.x), point.toArray().join()).toBeLessThanOrEqual(1);
      expect(Math.abs(at.y), point.toArray().join()).toBeLessThanOrEqual(1);
    }
  });

  it("wafer와 field는 같은 장면의 웨이퍼 중심이고 field가 더 가깝다", () => {
    expect(LEVEL_VIEW.wafer.unitNm).toBe(1e7);
    expect(LEVEL_VIEW.field.unitNm).toBe(LEVEL_VIEW.wafer.unitNm);
    const wafer = stationPose("wafer", ROI);
    const field = stationPose("field", ROI);
    expect(wafer.target).toEqual([0, 0, 0]);
    expect(field.target).toEqual([0, 0, 0]);
    expect(field.distance).toBeLessThan(wafer.distance);
  });

  it("pattern과 mask의 거리는 창 크기에 비례한다", () => {
    expect(LEVEL_VIEW.pattern.unitNm).toBe(100);
    expect(LEVEL_VIEW.mask.unitNm).toBe(100);
    expect(LEVEL_VIEW.pattern.unitNm).toBe(UNIT_NM.pattern);
    expect(LEVEL_VIEW.mask.unitNm).toBe(UNIT_NM.mask);
    for (const at of ["pattern", "mask"] as const) {
      const near = stationPose(at, window(600)).distance;
      const far = stationPose(at, window(1200)).distance;
      expect(far / near).toBeCloseTo(2, 12);
      // 긴 변이 정한다.
      expect(
        stationPose(at, { halfWidthNm: 600, halfHeightNm: 1200 }).distance,
      ).toBe(far);
    }
  });
});

describe("자세와 좌표", () => {
  it("poseToLookAt의 위치는 거리만큼 떨어져 있고 목표보다 높다", () => {
    for (const at of STATIONS) {
      const pose = stationPose(at, ROI);
      const { position, target } = poseToLookAt(pose);
      const distance = Math.hypot(
        position[0] - target[0],
        position[1] - target[1],
        position[2] - target[2],
      );
      expect(Math.abs(distance - pose.distance), at).toBeLessThan(1e-9);
      expect(position[1], at).toBeGreaterThan(target[1]);
    }
  });

  it("lookAtToPose는 poseToLookAt의 역함수다", () => {
    const pose: Pose = {
      target: [1, 2, 3],
      azimuthDeg: -40,
      lookDownDeg: 33,
      distance: 7,
    };
    const { position, target } = poseToLookAt(pose);
    const back = lookAtToPose(position, target);
    expect(back.target).toEqual(pose.target);
    expect(back.azimuthDeg).toBeCloseTo(-40, 9);
    expect(back.lookDownDeg).toBeCloseTo(33, 9);
    expect(back.distance).toBeCloseTo(7, 9);
  });

  it("near와 far가 다섯 단계의 거리 범위를 담는다", () => {
    for (const level of LEVELS) {
      const { near, far } = LEVEL_VIEW[level];
      for (const at of stationsOf[level]) {
        for (const half of HALVES) {
          const base = stationPose(at, window(half)).distance;
          expect(near, level).toBeGreaterThan(0);
          expect(near, `${at} ${half}`).toBeLessThan(base * 0.5 * 0.5);
          expect(far, `${at} ${half}`).toBeGreaterThan(base * 1.6 * 2);
        }
      }
    }
  });

  it("위에서 보기는 88도, 단면은 12도다", () => {
    const pose = stationPose("pattern", ROI);
    const top = topPose(pose);
    expect(top.lookDownDeg).toBe(88);
    expect(top.target).toEqual(pose.target);
    expect(top.distance).toBe(pose.distance);

    const across = sectionPose(pose, "horizontal");
    const along = sectionPose(pose, "vertical");
    expect(across.lookDownDeg).toBe(12);
    expect(along.lookDownDeg).toBe(12);
    // 가로 컷은 정면에서, 세로 컷은 방위각 한계 쪽에서 본다.
    expect(across.azimuthDeg).toBe(0);
    expect(Math.abs(along.azimuthDeg)).toBe(AZIMUTH_LIMIT_DEG);
    expect(along.distance).toBe(pose.distance);
  });

  it("단면은 가로가 넓은 상자에서 다가가고, 좁거나 정사각인 상자에서는 그대로다", () => {
    const pose = stationPose("pattern", ROI);
    const at = (aspect: number) =>
      sectionPose(pose, "horizontal", aspect).distance;
    expect(at(0.8)).toBe(pose.distance);
    expect(at(1)).toBe(pose.distance);
    expect(at(1.25)).toBeCloseTo(pose.distance / 1.25, 12);
    expect(at(3)).toBeCloseTo(pose.distance / 1.3, 12);
  });
});

describe("축척 단계를 바꾸는 이동", () => {
  it("field와 wafer는 같은 장면이고 나머지는 저마다의 장면이다", () => {
    expect(LEVELS.map(sceneOf)).toEqual([
      "machine",
      "mask",
      "wafer",
      "wafer",
      "pattern",
    ]);
  });

  it("다가감은 지금 자세와 목표 자세의 가운데다", () => {
    const from = stationPose("overview", ROI);
    const to = stationPose("stage", ROI);
    const mid = approachPose(from, to);
    expect(mid.distance).toBeCloseTo((from.distance + to.distance) / 2, 12);
    expect(mid.target[1]).toBeCloseTo((from.target[1] + to.target[1]) / 2, 12);
    expect(mid.lookDownDeg).toBeCloseTo(
      (from.lookDownDeg + to.lookDownDeg) / 2,
      12,
    );
  });

  it("다가갈 곳은 지금 장면의 좌표에서만 고른다", () => {
    const here = stationPose("overview", ROI);
    // 장비에서는 마스크 쪽이면 레티클, 웨이퍼 쪽이면 웨이퍼 스테이지다.
    expect(approachGoal("machine", here, "mask", ROI)).toEqual(
      stationPose("reticle", ROI),
    );
    for (const at of ["wafer", "field", "pattern"] as const) {
      expect(approachGoal("machine", here, at, ROI)).toEqual(
        stationPose("stage", ROI),
      );
    }
    // 웨이퍼에서 인쇄 패턴으로는 가운데 필드로 다가간다.
    const wafer = stationPose("wafer", ROI);
    expect(approachGoal("wafer", wafer, "pattern", ROI)).toEqual(
      stationPose("field", ROI),
    );
    // 큰 축척으로 나갈 때는 지금 자리에서 물러난다.
    for (const [level, at] of [
      ["wafer", "overview"],
      ["pattern", "wafer"],
      ["mask", "lens"],
    ] as const) {
      const goal = approachGoal(level, wafer, at, ROI);
      expect(goal.target).toEqual(wafer.target);
      expect(goal.distance).toBeCloseTo(wafer.distance * 1.6, 12);
    }
  });

  it("새 장면에서는 기본 거리의 1.6배에서 시작한다", () => {
    const pose = stationPose("wafer", ROI);
    const arrival = arrivalPose(pose);
    expect(arrival.distance).toBeCloseTo(pose.distance * DISTANCE_RANGE[1], 12);
    expect(arrival.target).toEqual(pose.target);
    expect(arrival.azimuthDeg).toBe(pose.azimuthDeg);
  });
});

describe("장비 치수", () => {
  it("공개된 일반 값과 그림에만 쓰는 값", () => {
    expect(WAFER_DIAMETER_MM).toBe(300);
    expect(RETICLE_SIDE_MM).toBe(152);
    expect(FIELD_MM).toEqual([26, 33]);
    expect(RETICLE_PATTERN_SIDE_MM).toBe(130);
    expect(WAFER_PATTERN_SIDE_MM).toBe(210);
    // 웨이퍼에 그리는 무늬는 원 안에 든다.
    expect(WAFER_PATTERN_SIDE_MM * Math.SQRT2).toBeLessThanOrEqual(
      WAFER_DIAMETER_MM,
    );
  });

  it("부품 여섯이 빛의 순서대로 있다", () => {
    expect(Object.keys(PARTS)).toEqual([
      "laser",
      "illuminator",
      "reticle",
      "lens",
      "hood",
      "stage",
    ]);
    for (const [id, part] of Object.entries(PARTS)) expect(part.id).toBe(id);
    const heights = [PARTS.reticle, PARTS.lens, PARTS.hood, PARTS.stage].map(
      (part) => part.center[1],
    );
    expect([...heights].sort((a, b) => b - a)).toEqual(heights);
    expect(new Set(heights).size).toBe(heights.length);
    // 레이저는 광축 기둥의 왼쪽이다.
    for (const part of [
      PARTS.illuminator,
      PARTS.reticle,
      PARTS.lens,
      PARTS.hood,
      PARTS.stage,
    ]) {
      expect(PARTS.laser.center[0]).toBeLessThan(part.center[0]);
    }
  });
});

describe("휠과 터치의 규칙 (D-40)", () => {
  it("페이지 스크롤이 없으면 휠은 거리를 바꾼다", () => {
    expect(wheelMode({ pageScrolls: false, modifier: false })).toBe("dolly");
  });

  it("페이지 스크롤이 있으면 휠은 페이지의 것이다", () => {
    expect(wheelMode({ pageScrolls: true, modifier: false })).toBe("page");
  });

  it("Ctrl 또는 ⌘와 함께면 어느 쪽이든 확대다", () => {
    expect(wheelMode({ pageScrolls: false, modifier: true })).toBe("zoom");
    expect(wheelMode({ pageScrolls: true, modifier: true })).toBe("zoom");
  });

  it("확대의 범위는 거리의 범위와 같은 배율이다", () => {
    expect(ZOOM_RANGE).toEqual([1 / 1.6, 2]);
  });

  it("한 손가락으로는 내려다보는 각이 바뀌지 않고 두 손가락부터 바뀐다", () => {
    expect(touchPolarSpeed(1)).toBe(0);
    expect(touchPolarSpeed(2)).toBeGreaterThan(0);
  });
});

describe("좁은 장면 상자의 납작한 단계", () => {
  const window = { halfWidthNm: 600, halfHeightNm: 600 };

  it("가로가 세로보다 좁으면 그 비만큼 물러서고, 넓으면 그대로다", () => {
    for (const at of ["mask", "pattern"] as const) {
      const base = stationPose(at, window).distance;
      expect(stationPose(at, window, 0.8).distance).toBeCloseTo(base / 0.8, 9);
      expect(stationPose(at, window, 1.7).distance).toBeCloseTo(base, 9);
    }
  });
});
