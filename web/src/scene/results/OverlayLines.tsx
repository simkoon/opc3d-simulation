// 결과 면 위의 선(컨투어, 타깃): 불투명한 어두운 후광 위에 밝은 심. 2D의 `ContourOverlay`와 같은 두 겹이고
// 굵기와 점선은 화면 px다.
//
// 굵은 선은 화면에서 넓힌 띠라, 기울여 보는 면 위에 그대로 놓으면 띠의 아래 절반이 면에 가린다. 두
// 끝점을 시선을 따라 카메라 쪽으로 조금 당긴다. 화면에서의 자리는 그대로이고 깊이만 가까워진다.
//
// 재질은 한 번만 만들고 점이 바뀌면 형상만, 점선의 칸이 바뀌면 유니폼만 바꾼다. 값이 바뀔 때마다
// 셰이더를 다시 만들지 않는다. 점선인가 아닌가만 셰이더가 갈린다.
//
// 무늬를 작게 놓는 곳(장비의 웨이퍼)에서는 `Hairlines`를 쓴다. GL의 기본 선 하나라 후광이 없다.

import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry, type Plane } from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";

/** 당기는 비율. 내려다보는 각 28도에서 5px 띠가 면에 묻히지 않는 값이다. */
const PULL = 0.012;

/** three의 선 정점 셰이더에서 두 끝점(카메라 좌표)을 당긴다. 모양이 바뀌면 던진다. */
export function pullShader(vertexShader: string): string {
  let shader = vertexShader;
  for (const [name, attribute] of [
    ["start", "instanceStart"],
    ["end", "instanceEnd"],
  ]) {
    const line = `vec4 ${name} = modelViewMatrix * vec4( ${attribute}, 1.0 );`;
    if (!shader.includes(line)) {
      throw new Error(`선 셰이더에 ${name}를 정하는 줄이 없다`);
    }
    shader = shader.replace(line, `${line} ${name}.xyz *= ${1 - PULL};`);
  }
  return shader;
}

export interface Dash {
  size: number;
  gap: number;
}

function material(
  color: string,
  linewidth: number,
  dashed: boolean,
): LineMaterial {
  const m = new LineMaterial({ color, linewidth, dashed });
  m.toneMapped = false;
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = pullShader(shader.vertexShader);
  };
  m.customProgramCacheKey = () => "overlay-line";
  return m;
}

export function OverlayLines({
  segments,
  color,
  haloColor,
  width,
  dash,
  order,
  visible = true,
  clip = null,
}: {
  /** 선분의 쌍. 점마다 xyz */
  segments: Float32Array;
  color: string;
  haloColor: string;
  width: { core: number; halo: number };
  dash?: Dash;
  /** 그리는 차례. 후광이 `order`, 심이 `order + 1`이다. */
  order: number;
  /**
   * 재질의 `visible`. 거짓이어도 형상은 GPU에 올라가 있어, 켜고 끌 때 자원의 수가 바뀌지 않는다.
   */
  visible?: boolean;
  /** 단면의 평면. 자르는 쪽의 선이 숨는다. */
  clip?: Plane[] | null;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const dashed = dash !== undefined;
  const dashSize = dash?.size;
  const gapSize = dash?.gap;
  const lines = useMemo(() => {
    const halo = new LineSegments2(
      new LineSegmentsGeometry(),
      material(haloColor, width.halo, dashed),
    );
    // 심이 후광과 같은 깊이에서 그려진다.
    halo.material.depthWrite = false;
    halo.renderOrder = order;
    const core = new LineSegments2(
      new LineSegmentsGeometry(),
      material(color, width.core, dashed),
    );
    core.renderOrder = order + 1;
    return [halo, core];
  }, [color, haloColor, width.core, width.halo, dashed, order]);
  useEffect(
    () => () => {
      for (const line of lines) {
        line.geometry.dispose();
        line.material.dispose();
      }
    },
    [lines],
  );

  useLayoutEffect(() => {
    if (dashSize === undefined || gapSize === undefined) return;
    for (const line of lines) {
      line.material.dashSize = dashSize;
      line.material.gapSize = gapSize;
    }
    invalidate();
  }, [lines, dashSize, gapSize, invalidate]);

  useLayoutEffect(() => {
    for (const line of lines) {
      line.material.visible = visible;
      line.material.clippingPlanes = clip;
    }
    invalidate();
  }, [lines, visible, clip, invalidate]);

  useLayoutEffect(() => {
    const geometry = new LineSegmentsGeometry().setPositions(segments);
    for (const line of lines) {
      line.geometry.dispose();
      line.geometry = geometry;
    }
    // 점선의 길이. 두 선이 형상을 나눠 쓴다.
    lines[1].computeLineDistances();
    invalidate();
    return () => geometry.dispose();
  }, [lines, segments, invalidate]);

  return lines.map((line) => (
    <primitive key={line.uuid} object={line} dispose={null} />
  ));
}

/**
 * 장치 픽셀 1px의 선. 후광이 지도를 덮지 않고, 선분 수만 개를 띠로 넓히는 굵은 선보다 훨씬 싸다
 * (소프트웨어 GL에서 장비 장면의 프레임 시간이 굵은 선은 약 세 배, 이 선은 선이 없을 때와 같다).
 */
export function Hairlines({
  segments,
  color,
  order = 0,
  clip = null,
}: {
  /** 선분의 쌍. 점마다 xyz */
  segments: Float32Array;
  color: string;
  /** 그리는 차례 */
  order?: number;
  clip?: Plane[] | null;
}) {
  const geometry = useMemo(
    () =>
      new BufferGeometry().setAttribute(
        "position",
        new BufferAttribute(segments, 3),
      ),
    [segments],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry} renderOrder={order}>
      <lineBasicMaterial
        color={color}
        toneMapped={false}
        clippingPlanes={clip}
      />
    </lineSegments>
  );
}
