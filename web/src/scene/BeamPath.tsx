// 빛의 길(D-28, SCN-02). 레이저에서 조명계, 레티클, 투영 렌즈, 액침 후드를 지나 웨이퍼까지의 원뿔과
// 심선, 그리고 퓨필의 조리개다. 심선은 두 무늬의 위를 비우고 렌즈의 끝에서 끝난다(parts.ts coreRuns). 조리개와 렌즈 아래 원뿔은 NA를 따라 입력 즉시 바뀐다. 결과를 기다리지 않는다.
//
// 양식화한 그림이다. 모두 조명 없는 고정 색이고 색과 밝기는 세기를 말하지 않는다. 시간에 따라 움직이는
// 것이 없고, 값이 바뀔 때만 다시 그린다. 회절 차수 선은 결과에 묶이며 여기에 없다.

import { useThree } from "@react-three/fiber";
import { type RefObject, useEffect, useMemo, useRef } from "react";
import {
  type BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  MeshBasicMaterial,
  Quaternion,
  RingGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { scenarioOptic, selectShape, useSimStore } from "../store/simStore";
import { apertureRatio, coneHalfAngleDeg } from "./beam";
import { CORE_RADIUS } from "./dimensions";
import {
  apertureCenter,
  apertureMaxRadius,
  barrelArc,
  barrelInnerRadius,
  beamPath,
  beamPoints,
  coreRuns,
  type Point3,
  reticlePatternRect,
  sourceCenter,
  sourceRadius,
} from "./parts";
import { CONE_OPACITY, type SceneColors } from "./tokens";

/** 심선과 원뿔의 원둘레 분할 수 */
const SEGMENTS = 48;
/** 조리개 고리의 굵기와 조리개 날의 불투명도 */
const RING_TUBE = 0.008;
const IRIS_OPACITY = 0.85;

const UP = new Vector3(0, 1, 0);

/** `from`에서 `to`까지의 옆면. 반지름은 양끝에서 정한다. */
function between(
  from: Point3,
  to: Point3,
  fromRadius: number,
  toRadius: number,
): BufferGeometry {
  const a = new Vector3(...from);
  const b = new Vector3(...to);
  const along = a.clone().sub(b);
  const geometry = new CylinderGeometry(
    fromRadius,
    toRadius,
    along.length(),
    SEGMENTS,
    1,
    true,
  );
  geometry.applyQuaternion(
    new Quaternion().setFromUnitVectors(UP, along.normalize()),
  );
  const middle = a.add(b).multiplyScalar(0.5);
  return geometry.translate(middle.x, middle.y, middle.z);
}

function merge(geometries: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(geometries);
  if (!merged) throw new Error("geometry를 합치지 못했다");
  for (const g of geometries) g.dispose();
  return merged;
}

const { reticle, nose, wafer } = beamPoints;

/** NA와 상관없는 심선과 조명의 원뿔 */
function fixed() {
  return {
    // 무늬의 위에서 끊긴 구간만 그린다.
    core: merge(
      coreRuns().flatMap((run) =>
        run
          .slice(1)
          .map((to, i) => between(run[i], to, CORE_RADIUS, CORE_RADIUS)),
      ),
    ),
    cone: between(
      sourceCenter,
      reticle,
      sourceRadius * 0.6,
      reticlePatternRect.side / 2,
    ),
  };
}

/** NA를 따르는 것: 조리개 고리와 날, 퓨필에서 웨이퍼까지의 원뿔 */
function bound(ratio: number) {
  const radius = apertureMaxRadius * ratio;
  // 끝 렌즈에서 원뿔의 반지름. 웨이퍼의 한 점에서 반각만큼 벌어진다.
  const atNose =
    (nose[1] - wafer[1]) * Math.tan((coneHalfAngleDeg(ratio) * Math.PI) / 180);
  const [, y] = apertureCenter;
  return {
    ring: new TorusGeometry(radius, RING_TUBE, 8, SEGMENTS * 2)
      .rotateX(Math.PI / 2)
      .translate(...apertureCenter),
    // 앞을 연 경통처럼 날도 앞을 열어 둔다. RingGeometry의 각은 원통의 θ - 90도다.
    iris: new RingGeometry(
      radius,
      barrelInnerRadius,
      SEGMENTS,
      1,
      barrelArc.start - Math.PI / 2,
      barrelArc.length,
    )
      .rotateX(-Math.PI / 2)
      .translate(0, y, 0),
    cone: merge([
      between(apertureCenter, nose, radius, atNose),
      between(nose, wafer, atNose, 0.001),
    ]),
  };
}

const disposeAll = (geometries: Record<string, BufferGeometry>) => () => {
  for (const g of Object.values(geometries)) g.dispose();
};

export function BeamPath({
  colors,
  box,
}: {
  colors: SceneColors;
  /** 장면 상자. 시험용 속성을 적는다. */
  box: RefObject<HTMLDivElement | null>;
}) {
  const info = useSimStore((s) => s.opticsInfo);
  const shape = useSimStore(selectShape);
  const chosen = useSimStore((s) => scenarioOptic(s.scenario, "na"));
  const spec = info?.shapes
    .find((s) => s.id === shape)
    ?.controls.find((c) => c.field === "na");
  // 숫자가 아닌 값이 오면 직전의 모양을 남긴다.
  const last = useRef<number | null>(null);
  if (spec) {
    last.current = apertureRatio(chosen ?? spec.default, spec) ?? last.current;
  }
  const ratio = spec ? last.current : null;
  const invalidate = useThree((s) => s.invalidate);

  const still = useMemo(fixed, []);
  useEffect(() => disposeAll(still), [still]);
  const moving = useMemo(() => (ratio === null ? null : bound(ratio)), [ratio]);
  useEffect(() => (moving ? disposeAll(moving) : undefined), [moving]);

  const material = useMemo(() => {
    const flat = { toneMapped: false } as const;
    const clear = {
      ...flat,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    } as const;
    return {
      core: new MeshBasicMaterial({ color: colors.beam, ...flat }),
      cone: new MeshBasicMaterial({
        color: colors.beam,
        opacity: CONE_OPACITY,
        ...clear,
      }),
      ring: new MeshBasicMaterial({ color: colors.ink, ...flat }),
      iris: new MeshBasicMaterial({
        color: colors["scene-body"],
        opacity: IRIS_OPACITY,
        ...clear,
      }),
    };
  }, [colors]);
  useEffect(
    () => () => {
      for (const m of Object.values(material)) m.dispose();
    },
    [material],
  );

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    element.dataset.beam = ratio === null ? "0" : "1";
    element.dataset.beamPoints = String(beamPath.length);
    element.dataset.coreRuns = String(coreRuns().length);
    if (ratio !== null) element.dataset.aperture = ratio.toFixed(3);
    invalidate();
    return () => {
      delete element.dataset.beam;
      delete element.dataset.beamPoints;
      delete element.dataset.coreRuns;
      delete element.dataset.aperture;
    };
  }, [box, ratio, invalidate]);

  if (!moving) return null;
  return (
    <group name="beam">
      {(
        [
          [still.core, material.core],
          [still.cone, material.cone],
          [moving.cone, material.cone],
          [moving.ring, material.ring],
          [moving.iris, material.iris],
        ] as const
      ).map(([geometry, m]) => (
        <mesh
          key={geometry.uuid}
          geometry={geometry}
          material={m}
          dispose={null}
        />
      ))}
    </group>
  );
}
