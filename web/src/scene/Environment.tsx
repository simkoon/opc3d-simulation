// 장비 단계의 빛: 방향광 하나, 코드로 만든 방을 한 번 구운 환경 반사, 바닥의 접촉 그림자(D-30,
// 02.1-UI-SPEC "재질과 조명"). 낮은 화질에서는 환경과 그림자 대신 반구광 하나다(D-33, D-41). 내려받는
// 파일이 없다. 환경은 배경으로 그리지 않는다. `Environment`는 장비 단계에서만 마운트한다. 웨이퍼와 노광
// 필드 단계는 높은 화질에서 `RoomReflection`만 쓴다(D-42 L3).

import { useFrame, useThree } from "@react-three/fiber";
import { memo, useEffect, useMemo, useRef } from "react";
import {
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  OrthographicCamera,
  PlaneGeometry,
  PMREMGenerator,
  ShaderMaterial,
  UniformsUtils,
  WebGLRenderTarget,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { HorizontalBlurShader } from "three/examples/jsm/shaders/HorizontalBlurShader.js";
import { VerticalBlurShader } from "three/examples/jsm/shaders/VerticalBlurShader.js";
import { FLOOR_SIZE_M, FLOOR_X_M } from "./dimensions";
import type { SceneColors } from "./tokens";

/** 하이라이트가 흰색으로 날아가지 않는 세기 */
const ENVIRONMENT_INTENSITY = 0.75;
/**
 * 굽는 큐브맵 한 면의 크기(px)와 첫 흐림. 소프트웨어 GL에서는 셰이더를 컴파일하는 시간이 길어 흐림
 * 셰이더를 쓰지 않는다. 거친 면의 흐린 반사는 PMREM의 mip이 만든다.
 */
const ENVIRONMENT_SIZE = 128;
const ENVIRONMENT_BLUR = 0;
/** 방을 돌려 밝은 창이 웨이퍼의 거울 방향에 오게 한다(y축, rad). */
const ENVIRONMENT_YAW = 0.6;
/** 환경이 없을 때 그 자리를 채우는 반구광의 세기 */
const HEMISPHERE_INTENSITY = 2.4;

/** 접촉 그림자: 장비 발자국의 넓이, 바닥 위 높이, 올려다보는 거리(m), 텍스처 크기(px), 흐림, 진하기 */
const SHADOW = {
  width: FLOOR_SIZE_M[0],
  depth: FLOOR_SIZE_M[2],
  y: 0.001,
  far: 1.8,
  resolution: 512,
  blur: 2.2,
  opacity: 0.85,
};

/**
 * 바닥의 접촉 그림자를 한 번 굽는다. 아래에서 올려다본 깊이를 두 번 흐린 것이다. drei `ContactShadows`는
 * 만든 렌더 타깃과 형상을 버리지 않아 장비 단계를 나갈 때마다 GPU에 쌓인다. 여기는 만든 것을 모두 버린다.
 */
function createShadow(color: string) {
  const { width, depth, resolution, far, opacity } = SHADOW;
  const target = () => {
    const t = new WebGLRenderTarget(resolution, resolution);
    t.texture.generateMipmaps = false;
    return t;
  };
  const shadow = target();
  const scratch = target();
  const geometry = new PlaneGeometry(width, depth).rotateX(Math.PI / 2);
  const depthMaterial = new MeshDepthMaterial();
  depthMaterial.depthTest = false;
  depthMaterial.depthWrite = false;
  depthMaterial.onBeforeCompile = (shader) => {
    // 가까울수록 진하고 토큰의 색으로 칠한다.
    shader.fragmentShader = shader.fragmentShader.replace(
      "vec4( vec3( 1.0 - fragCoordZ ), opacity );",
      `vec4( vec3( ${glsl(color)} ) * fragCoordZ * 2.0, 1.0 - fragCoordZ );`,
    );
  };
  const blurMaterial = (
    source: typeof HorizontalBlurShader | typeof VerticalBlurShader,
  ) =>
    new ShaderMaterial({
      uniforms: UniformsUtils.clone(source.uniforms),
      vertexShader: source.vertexShader,
      fragmentShader: source.fragmentShader,
      depthTest: false,
    });
  const horizontal = blurMaterial(HorizontalBlurShader);
  const vertical = blurMaterial(VerticalBlurShader);
  const surface = new MeshBasicMaterial({
    map: shadow.texture,
    opacity,
    transparent: true,
    depthWrite: false,
  });
  const camera = new OrthographicCamera(
    -width / 2,
    width / 2,
    depth / 2,
    -depth / 2,
    0,
    far,
  );
  // 흐림을 그리는 판은 올려다보는 카메라의 앞에 있어야 한다.
  const quad = new Mesh(geometry);
  quad.position.set(FLOOR_X_M, far / 2, 0);
  return {
    shadow,
    scratch,
    geometry,
    depthMaterial,
    horizontal,
    vertical,
    surface,
    camera,
    quad,
    dispose() {
      for (const resource of [
        shadow,
        scratch,
        geometry,
        depthMaterial,
        horizontal,
        vertical,
        surface,
      ]) {
        resource.dispose();
      }
    },
  };
}

/** `#rrggbb`를 셰이더의 vec3 값으로. 색 변환을 거치지 않고 토큰의 값 그대로 칠한다. */
const glsl = (hex: string) =>
  [1, 3, 5]
    .map((i) => (Number.parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4))
    .join(", ");

function ContactShadow({ color }: { color: string }) {
  const resources = useMemo(() => createShadow(color), [color]);
  useEffect(() => () => resources.dispose(), [resources]);
  const mesh = useRef<Mesh>(null);
  const baked = useRef<typeof resources | null>(null);

  // 장비는 움직이지 않으므로 한 번만 굽는다. 첫 프레임에는 형상이 모두 올라와 있다.
  useFrame(({ gl, scene }) => {
    if (baked.current === resources || !mesh.current) return;
    baked.current = resources;
    const { shadow, scratch, depthMaterial, horizontal, vertical } = resources;
    const { camera, quad } = resources;
    const background = scene.background;
    const override = scene.overrideMaterial;
    mesh.current.visible = false;
    scene.background = null;
    scene.overrideMaterial = depthMaterial;
    gl.setRenderTarget(shadow);
    gl.render(scene, camera);
    scene.overrideMaterial = override;
    scene.background = background;
    mesh.current.visible = true;
    for (const amount of [SHADOW.blur, SHADOW.blur * 0.4]) {
      quad.material = horizontal;
      horizontal.uniforms.tDiffuse.value = shadow.texture;
      horizontal.uniforms.h.value = amount / 256;
      gl.setRenderTarget(scratch);
      gl.render(quad, camera);
      quad.material = vertical;
      vertical.uniforms.tDiffuse.value = scratch.texture;
      vertical.uniforms.v.value = amount / 256;
      gl.setRenderTarget(shadow);
      gl.render(quad, camera);
    }
    gl.setRenderTarget(null);
  });

  return (
    <group
      name="contact-shadow"
      position={[FLOOR_X_M, SHADOW.y, 0]}
      rotation-x={Math.PI / 2}
    >
      <mesh
        ref={mesh}
        geometry={resources.geometry}
        material={resources.surface}
        scale={[1, -1, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        dispose={null}
      />
      <primitive object={resources.camera} />
    </group>
  );
}

/** 코드로 만든 방을 한 번 구워 장면의 환경으로 둔다. 벗어나면 버린다. */
export function RoomReflection({
  pitch = 0,
  yaw = ENVIRONMENT_YAW,
}: {
  /** 방을 x축, y축으로 돌리는 각(rad). 밝은 판이 그 카메라의 거울 방향에 오게 한다. */
  pitch?: number;
  yaw?: number;
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    const generator = new PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = generator.fromScene(room, ENVIRONMENT_BLUR, 0.1, 100, {
      size: ENVIRONMENT_SIZE,
    });
    scene.environment = target.texture;
    scene.environmentIntensity = ENVIRONMENT_INTENSITY;
    scene.environmentRotation.set(pitch, yaw, 0);
    room.dispose();
    generator.dispose();
    invalidate();
    return () => {
      scene.environment = null;
      scene.environmentIntensity = 1;
      scene.environmentRotation.set(0, 0, 0);
      target.dispose();
    };
  }, [gl, scene, invalidate, pitch, yaw]);

  return null;
}

/** `memo`: 결과가 바뀌어 장비 단계가 다시 그려져도 여기는 다시 렌더하지 않는다. */
export const Environment = memo(function Environment({
  colors,
  environment,
  contactShadows,
}: {
  colors: SceneColors;
  /** 환경 반사. 끄면 반구광이다. */
  environment: boolean;
  contactShadows: boolean;
}) {
  return (
    <>
      {/* 왼쪽 위 앞 */}
      <directionalLight position={[-2, 4, 3]} intensity={1.6} />
      {environment ? (
        <RoomReflection />
      ) : (
        <hemisphereLight
          args={[colors.ink, colors["scene-body-dim"], HEMISPHERE_INTENSITY]}
        />
      )}
      {contactShadows && <ContactShadow color={colors.page} />}
    </>
  );
});
