import {
  Color,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshBasicMaterial,
  NoColorSpace,
  PlaneGeometry,
  RGBAFormat,
  ShaderMaterial,
  SRGBColorSpace,
  UnsignedByteType,
  Vector2,
  Vector3,
} from "three";
import { describe, expect, it } from "vitest";
import { AERIAL_DISPLAY_MAX, aerialLut, maskLut } from "../render/lut";
import { computeView, type View, type ViewMeta } from "../render/view";
import { waferToScene } from "./coords";
import {
  aerialBytes,
  coverageBytes,
  edgeMix,
  glslColor,
  MASK_EDGE,
  makeCoverageTexture,
  makeDataTexture,
  maskMaterial,
  roiTransform,
  spectrumBytes,
  unlitMaterial,
} from "./textures";

// 3D의 데이터 텍스처는 2D와 같은 LUT, 같은 색 범위, 같은 방향이다(SCN-02, D-02). 마스크만은 색이 아니라
// 투과율을 그대로 올리고 셰이더가 50%에서 갈라 크롬과 석영으로 칠한다(D-42 L10).

const texel = (bytes: ArrayLike<number>, i: number) =>
  Array.from({ length: 4 }, (_, c) => bytes[i * 4 + c]);

describe("aerialBytes", () => {
  it("0은 LUT의 0번, 표시 상한 이상은 마지막 색이고 행을 뒤집지 않는다", () => {
    const values = new Float32Array([0, AERIAL_DISPLAY_MAX, 5, 0.6]);
    const bytes = aerialBytes(values, 2, 2);
    expect(bytes).toHaveLength(16);
    expect(texel(bytes, 0)).toEqual(texel(aerialLut, 0));
    expect(texel(bytes, 1)).toEqual(texel(aerialLut, 255));
    expect(texel(bytes, 2)).toEqual(texel(aerialLut, 255));
    expect(texel(bytes, 3)).toEqual(texel(aerialLut, 128));
    for (let i = 0; i < 4; i++) expect(bytes[i * 4 + 3]).toBe(255);
  });

  it("배열의 길이가 격자와 다르면 던진다", () => {
    expect(() => aerialBytes(new Float32Array(3), 2, 2)).toThrow(/2 x 2/);
  });
});

describe("coverageBytes", () => {
  it("투과율 0은 0, 0.5는 128, 1은 255이고 알파는 255, 행을 뒤집지 않는다", () => {
    const bytes = coverageBytes(new Float32Array([0, 1, 0.5, 0.25]), 2, 2);
    expect(bytes).toHaveLength(16);
    expect(texel(bytes, 0)).toEqual([0, 0, 0, 255]);
    expect(texel(bytes, 1)).toEqual([255, 255, 255, 255]);
    expect(texel(bytes, 2)).toEqual([128, 128, 128, 255]);
    expect(texel(bytes, 3)).toEqual([64, 64, 64, 255]);
  });

  it("범위 밖은 끝으로 모으고 유한하지 않은 값은 0이다", () => {
    const bytes = coverageBytes(
      new Float32Array([-1, 2, Number.NaN, Number.POSITIVE_INFINITY]),
      4,
      1,
    );
    expect([0, 1, 2, 3].map((i) => bytes[4 * i])).toEqual([0, 255, 0, 0]);
  });

  it("배열의 길이가 격자와 다르면 던진다", () => {
    expect(() => coverageBytes(new Float32Array(5), 2, 2)).toThrow(/2 x 2/);
  });
});

describe("마스크의 가장자리", () => {
  it("가르는 값은 투과율 50%다", () => {
    expect(MASK_EDGE).toBe(0.5);
  });

  it("edgeMix는 0.5에서 0.5, 폭 밖에서 0과 1이고 줄지 않는다", () => {
    for (const width of [0.02, 0.2, 1]) {
      expect(edgeMix(0.5, width)).toBeCloseTo(0.5, 12);
      expect(edgeMix(0.5 + width / 2, width)).toBe(1);
      expect(edgeMix(0.5 + width, width)).toBe(1);
      expect(edgeMix(0.5 - width / 2, width)).toBe(0);
      expect(edgeMix(0.5 - width, width)).toBe(0);
      let last = 0;
      for (let i = 0; i <= 100; i++) {
        const next = edgeMix(i / 100, width);
        expect(next).toBeGreaterThanOrEqual(last);
        last = next;
      }
    }
  });

  it("투과율 텍스처는 색 공간 변환이 없고 확대는 선형, 축소는 밉맵이다", () => {
    const texture = makeCoverageTexture(3, 2);
    expect(texture.colorSpace).toBe(NoColorSpace);
    expect(texture.flipY).toBe(false);
    expect(texture.magFilter).toBe(LinearFilter);
    expect(texture.minFilter).toBe(LinearMipmapLinearFilter);
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.format).toBe(RGBAFormat);
    expect(texture.type).toBe(UnsignedByteType);
    expect([texture.image.width, texture.image.height]).toEqual([3, 2]);
    expect((texture.image.data as Uint8Array).length).toBe(3 * 2 * 4);
  });

  it("재질의 셰이더는 MASK_EDGE에서 만든 값을 화면 미분의 폭으로 가른다", () => {
    const material = maskMaterial(makeCoverageTexture(1, 1), {
      "scene-chrome": "#9aa5b6",
      "scene-quartz": "#18202b",
    });
    expect(material).toBeInstanceOf(ShaderMaterial);
    expect(material.fragmentShader).toContain(
      `const float MASK_EDGE = ${MASK_EDGE.toFixed(4)};`,
    );
    expect(material.fragmentShader).toContain("fwidth");
    expect(material.fragmentShader).toContain("#include <colorspace_fragment>");
    expect(material.toneMapped).toBe(false);
    // 투과율이 낮은 쪽이 크롬, 높은 쪽이 석영이다.
    expect(material.uniforms.chrome.value).toEqual(new Color("#9aa5b6"));
    expect(material.uniforms.quartz.value).toEqual(new Color("#18202b"));
    expect(material.fragmentShader).toMatch(/mix\(\s*chrome,\s*quartz,/);
    expect(material.uniforms.opacity.value).toBe(1);
  });
});

describe("2D의 마스크 색", () => {
  it("3D를 크롬과 석영으로 그려도 maskLut는 #111827에서 흰색까지의 선형 회색 그대로다", () => {
    const [dark, light] = [
      [0x11, 0x18, 0x27],
      [255, 255, 255],
    ];
    for (let i = 0; i < 256; i++) {
      const f = i / 255;
      expect(texel(maskLut, i)).toEqual([
        ...dark.map((d, c) => Math.round(d * (1 - f) + light[c] * f)),
        255,
      ]);
    }
  });
});

describe("makeDataTexture", () => {
  it("sRGB이고 뒤집지 않으며 확대는 선형 필터다", () => {
    const bytes = new Uint8Array(3 * 2 * 4);
    const texture = makeDataTexture(bytes, 3, 2);
    expect(texture.colorSpace).toBe(SRGBColorSpace);
    expect(texture.flipY).toBe(false);
    expect(texture.magFilter).toBe(LinearFilter);
    expect(texture.minFilter).toBe(LinearFilter);
    expect(texture.format).toBe(RGBAFormat);
    expect(texture.type).toBe(UnsignedByteType);
    expect([texture.image.width, texture.image.height]).toEqual([3, 2]);
    expect(texture.image.data).toBe(bytes);
    // needsUpdate는 쓰기 전용이고 켜면 version이 는다.
    expect(texture.version).toBe(1);
  });
});

/** 타일 800 nm, 40 x 40(한 칸 20 nm), 기준점을 왼쪽 위에 둔 고립 패턴 */
const META: ViewMeta = {
  tile_nm: [800, 800],
  display_grid: [40, 40],
  anchor_nm: [-30, 250],
  boundary: "window",
  dims: { pitch_nm: null, cd_nm: 60, gap_nm: null },
};

describe("roiTransform", () => {
  it("표시 영역이 타일 전체면 offset 0, repeat 1이다", () => {
    const full = computeView("full", META);
    expect(roiTransform(full, META)).toEqual({
      offset: [0, 0],
      repeat: [1, 1],
    });
  });

  it("관심 영역이면 그 사각형이고 v는 아래(-y)에서 센다", () => {
    // x는 [-200, 200], y는 [0, 400]. 위에서 센 sy는 0, sh는 20이다.
    const view: View = { cx: 0, cy: 200, halfWidth: 200 };
    expect(roiTransform(view, META)).toEqual({
      offset: [0.25, 0.5],
      repeat: [0.5, 0.5],
    });
  });
});

/**
 * 한 변 `widthNm`인 평면을 (cx, cy)에 놓고 x축으로 -90도 돌렸을 때 메시 uv가 오는 장면의 (x, z).
 * 화면의 지도 평면과 같은 규칙이다.
 */
function planePoint(
  cx: number,
  cy: number,
  widthNm: number,
  unit: number,
  uv: Vector2,
): [number, number] {
  const geometry = new PlaneGeometry(widthNm / unit, widthNm / unit);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(...waferToScene(cx, cy, 0, unit));
  const position = geometry.getAttribute("position");
  const corners = geometry.getAttribute("uv");
  // 평면의 uv는 위치에 대해 일차식이므로 (0,0), (1,0), (0,1) 모서리로 옮긴다.
  const corner = (u: number, v: number) => {
    for (let i = 0; i < corners.count; i++) {
      if (corners.getX(i) === u && corners.getY(i) === v) {
        return new Vector3().fromBufferAttribute(position, i);
      }
    }
    throw new Error(`모서리 (${u}, ${v})가 없다`);
  };
  const origin = corner(0, 0);
  const point = origin
    .clone()
    .addScaledVector(corner(1, 0).sub(origin), uv.x)
    .addScaledVector(corner(0, 1).sub(origin), uv.y);
  return [point.x, point.z];
}

describe("방향", () => {
  // L 형상처럼 좌우와 위아래가 다른 한 점. 0행이 -y인 배열에서 (-30, 250)의 텍셀은 i=18, j=32다.
  const [width, height] = META.display_grid;
  const values = new Float32Array(width * height);
  values[32 * width + 18] = AERIAL_DISPLAY_MAX;

  /** 텍스처에서 밝은 텍셀을 찾아 그 가운데의 uv를 돌려준다. 뒤집지 않으므로 0행이 v 0이다. */
  function brightUv(): Vector2 {
    const data = aerialBytes(values, width, height);
    const last = texel(aerialLut, 255).join();
    for (let k = 0; k < width * height; k++) {
      if (texel(data, k).join() === last) {
        return new Vector2(
          ((k % width) + 0.5) / width,
          (Math.floor(k / width) + 0.5) / height,
        );
      }
    }
    throw new Error("밝은 텍셀이 없다");
  }

  const [sceneX, , sceneZ] = waferToScene(-30, 250, 0, 100);

  it("타일 전체 평면에서 그 텍셀은 (-0.3, -2.5) 위에 놓인다", () => {
    const [x, z] = planePoint(0, 0, 800, 100, brightUv());
    expect(x).toBeCloseTo(sceneX, 6);
    expect(z).toBeCloseTo(sceneZ, 6);
  });

  it("관심 영역 평면에서도 offset과 repeat를 거쳐 같은 자리다", () => {
    const view: View = { cx: -40, cy: 200, halfWidth: 200 };
    const { offset, repeat } = roiTransform(view, META);
    const texture = makeDataTexture(
      aerialBytes(values, width, height),
      width,
      height,
    );
    texture.offset.set(...offset);
    texture.repeat.set(...repeat);
    texture.updateMatrix();
    // three의 uv 변환이 메시 uv를 텍스처 uv로 옮긴다. 거꾸로 풀어 밝은 텍셀의 메시 uv를 얻는다.
    const origin = texture.transformUv(new Vector2(0, 0));
    const unit = texture.transformUv(new Vector2(1, 1)).sub(origin);
    const mesh = brightUv().sub(origin).divide(unit);
    const [x, z] = planePoint(view.cx, view.cy, 400, 100, mesh);
    expect(x).toBeCloseTo(sceneX, 6);
    expect(z).toBeCloseTo(sceneZ, 6);
  });
});

describe("unlitMaterial", () => {
  it("조명 없는 재질이고 toneMapped를 끄며 그 텍스처를 map으로 쓴다", () => {
    const texture = makeDataTexture(new Uint8Array(4), 1, 1);
    const material = unlitMaterial(texture);
    expect(material).toBeInstanceOf(MeshBasicMaterial);
    expect(material.map).toBe(texture);
    expect(material.toneMapped).toBe(false);
    expect(texture.colorSpace).toBe(SRGBColorSpace);
    expect(texture.flipY).toBe(false);
  });
});

describe("텍스처의 0행", () => {
  it("배열의 0행(-y)이 바이트의 맨 앞에 있다. 행을 뒤집지 않는다", () => {
    const values = new Float32Array(16);
    values.fill(AERIAL_DISPLAY_MAX, 0, 4);
    const texture = makeDataTexture(aerialBytes(values, 4, 4), 4, 4);
    const data = texture.image.data as Uint8Array;
    for (let i = 0; i < 4; i++) {
      expect(texel(data, i)).toEqual(texel(aerialLut, 255));
    }
    expect(texel(data, 4)).toEqual(texel(aerialLut, 0));
  });
});

describe("spectrumBytes", () => {
  it("크기가 알파이고 색은 받은 색 그대로이며 0행이 맨 앞이다", () => {
    // 0행(-y)은 [1, 0], 1행은 [0, 0.5]
    const bytes = spectrumBytes(
      { nx: 2, ny: 2, magnitude: new Float32Array([1, 0, 0, 0.5]) },
      [151, 164, 186],
    );
    expect(bytes).toHaveLength(16);
    expect(texel(bytes, 0)).toEqual([151, 164, 186, 255]);
    expect(texel(bytes, 1)).toEqual([151, 164, 186, 0]);
    expect(texel(bytes, 3)).toEqual([151, 164, 186, 128]);
  });

  it("길이가 격자와 다르면 던진다", () => {
    expect(() =>
      spectrumBytes(
        { nx: 2, ny: 2, magnitude: new Float32Array(3) },
        [0, 0, 0],
      ),
    ).toThrow();
  });
});

describe("glslColor", () => {
  it("토큰의 값 그대로 0 ~ 1의 세 성분이다", () => {
    expect(glslColor("#0c0f14")).toBe("0.0471, 0.0588, 0.0784");
    expect(glslColor("#ffffff")).toBe("1.0000, 1.0000, 1.0000");
  });

  it("빌드가 세 자리로 줄인 값도 같은 색이다", () => {
    expect(glslColor("#111")).toBe(glslColor("#111111"));
    expect(glslColor("#f80")).toBe("1.0000, 0.5333, 0.0000");
  });
});
