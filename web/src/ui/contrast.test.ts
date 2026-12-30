import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { aerialLut, maskLut } from "../render/lut";

// 토큰 짝과 히트맵 위의 선의 대비(02-UI-SPEC "Color", UX-03). 값은 index.css에서 읽는다.
// 글자는 4.5:1, 글자가 아닌 것은 3:1 이상이어야 한다.

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(resolve(here, "../index.css"), "utf8");

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

function parseColor(text: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(text);
  if (rgba) {
    return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
  }
  throw new Error(`읽을 수 없는 색: ${text}`);
}

/** index.css의 `--color-<name>` 값. 없으면 실패한다. */
function token(name: string): Rgba {
  const found = new RegExp(`--color-${name}:\\s*([^;]+);`).exec(css);
  if (!found) throw new Error(`index.css에 --color-${name}이 없다`);
  return parseColor(found[1].trim());
}

function opaque(name: string): Rgb {
  const [r, g, b, a] = token(name);
  expect(a, `--color-${name}은 불투명해야 한다`).toBe(1);
  return [r, g, b];
}

/** 반투명한 색을 바탕 위에 겹친 색 */
function over([r, g, b, a]: Rgba, back: Rgb): Rgb {
  return [
    r * a + back[0] * (1 - a),
    g * a + back[1] * (1 - a),
    b * a + back[2] * (1 - a),
  ];
}

// WCAG 2.x 상대 휘도
function luminance(color: Rgb): number {
  const [r, g, b] = color.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const lutColors = (lut: Uint8ClampedArray): Rgb[] =>
  Array.from({ length: 256 }, (_, i) => [
    lut[i * 4],
    lut[i * 4 + 1],
    lut[i * 4 + 2],
  ]);

/**
 * 심과 후광을 가진 선이 LUT 위에서 가장 안 보이는 곳의 대비. 색마다 심과 후광 가운데 더 잘 보이는
 * 쪽을 잡는다. 반투명한 후광은 그 색 위에 겹쳐서 잰다.
 */
function worstLine(core: Rgb, halo: Rgba, lut: Uint8ClampedArray): number {
  return Math.min(
    ...lutColors(lut).map((back) =>
      Math.max(contrast(core, back), contrast(over(halo, back), back)),
    ),
  );
}

const BACKGROUNDS = ["page", "panel", "raised", "accent-soft"] as const;
const LUTS = [
  ["aerial", aerialLut],
  ["mask", maskLut],
] as const;
const OVERLAY_CORES = ["overlay-line", "overlay-before", "overlay-after"];

describe("대비 식", () => {
  it("검은색과 흰색은 21:1이다", () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 10);
    expect(contrast([128, 128, 128], [128, 128, 128])).toBeCloseTo(1, 10);
  });
});

describe("토큰 짝의 대비", () => {
  for (const back of BACKGROUNDS) {
    it.each(["ink", "ink-secondary", "error"])(
      `%s 글자는 ${back} 위에서 4.5:1 이상이다`,
      (name) => {
        expect(contrast(opaque(name), opaque(back))).toBeGreaterThanOrEqual(
          4.5,
        );
      },
    );
    it.each(["accent", "line-control"])(
      `%s은 ${back} 위에서 3:1 이상이다`,
      (name) => {
        expect(contrast(opaque(name), opaque(back))).toBeGreaterThanOrEqual(3);
      },
    );
  }

  it("on-accent는 accent 위에서 4.5:1 이상이다", () => {
    expect(
      contrast(opaque("on-accent"), opaque("accent")),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["warning", "good", "series-before", "series-after"])(
    "%s은 panel 위에서 3:1 이상이다",
    (name) => {
      expect(contrast(opaque(name), opaque("panel"))).toBeGreaterThanOrEqual(3);
    },
  );
});

// Phase 2가 더한 그림의 짝(컷라인 그래프, 퓨필 뷰, 알림 줄, 단계 띠). 위의 토큰 짝과 값이 겹쳐도
// 어느 요소의 것인지 이름으로 남긴다. 곡선과 임계선은 서로를 색이 아니라 점선으로 구분한다.
const PHASE_2_PAIRS: [string, string, string, number][] = [
  ["컷라인 그래프의 곡선", "ink", "page", 3],
  ["컷라인 그래프의 임계선", "accent", "page", 3],
  ["퓨필의 광원 채움", "accent", "page", 3],
  ["퓨필의 NA 원", "ink", "page", 3],
  ["퓨필의 차수 윤곽", "line-control", "page", 3],
  ["퓨필의 채움과 윤곽 후광", "page", "accent", 3],
  ["퓨필 후광 위의 0차 윤곽", "ink", "page", 3],
  ["퓨필 후광 위의 다른 차수 윤곽", "line-control", "page", 3],
  ["알림 줄의 띠와 아이콘", "warning", "raised", 3],
  ["알림 줄의 글자", "ink", "raised", 4.5],
  ["띠의 준비 중 글자", "ink-secondary", "page", 4.5],
  ["띠의 광축(켜진 선과 마디)", "beam", "page", 3],
  ["지금 단계 위의 광축", "beam", "accent-soft", 3],
  ["띠의 광축(꺼진 점선과 빈 마디)", "line-control", "page", 3],
  ["고른 칸의 글자와 테두리", "accent", "accent-soft", 4.5],
  ["고르지 않은 칸의 글자", "ink-secondary", "panel", 4.5],
  ["고르지 않은 칸의 글자(호버)", "ink", "raised", 4.5],
  ["패널 안 토글 묶음의 글자", "ink-secondary", "page", 4.5],
];

describe("Phase 2 그림의 짝", () => {
  it.each(PHASE_2_PAIRS)(
    "%s: %s / %s가 %f:1 이상이다",
    (_, front, back, least) => {
      expect(contrast(opaque(front), opaque(back))).toBeGreaterThanOrEqual(
        least,
      );
    },
  );
});

// Phase 2.1이 더한 그림의 짝.
const PHASE_2_1_PAIRS: [string, string, string, number][] = [
  ["그래프의 확산 뒤 곡선", "series-before", "page", 3],
  ["3D 장비 몸체", "scene-body", "page", 3],
  ["3D 부품의 모서리선", "scene-edge", "page", 3],
  ["3D 막힌 회절 차수", "scene-edge", "scene-body-dim", 3],
  ["3D 안쪽 벽 앞의 빛", "beam", "scene-body-dim", 3],
  ["3D 빛", "beam", "page", 3],
  // 웨이퍼의 면은 어두운 실리콘이라 바탕과 갈리지 않는다(D-42 L3). 둘레의 선이 맞닿는 색과의 대비로
  // 알아본다(WCAG 1.4.11). 선과 바탕의 짝은 위의 "3D 부품의 모서리선"이다. 선이 실제로 그려지는 것은
  // parts.test, fields.test와 e2e의 `data-wafer-rim`이 본다.
  ["3D 웨이퍼의 가장자리 선", "scene-edge", "scene-wafer", 3],
  ["3D 웨이퍼의 가장자리 선과 척", "scene-edge", "scene-body-dim", 3],
  ["레지스트 윗면", "scene-resist", "scene-substrate", 3],
  ["레지스트 측벽", "scene-resist-side", "scene-substrate", 3],
  ["레지스트 단면", "scene-resist-cut", "scene-substrate", 3],
  ["3D 인쇄 컨투어", "overlay-before", "scene-substrate", 3],
  ["3D 타깃 점선", "overlay-line", "scene-substrate", 3],
  ["3D 잘린 면", "scene-cut", "scene-body", 3],
  ["3D 잘린 면과 안쪽 벽", "scene-cut", "scene-body-dim", 3],
  ["3D 하우징과 받침", "scene-body", "scene-base", 3],
  // 3D의 마스크는 석영(어두운 유리) 위의 크롬(밝은 금속)이다(D-42 L10). 크롬은 흰색이 아니고 잘린 면보다
  // 명도가 한 단계 낮다.
  ["3D 마스크의 크롬과 석영", "scene-chrome", "scene-quartz", 3],
  ["3D 크롬과 잘린 면", "scene-cut", "scene-chrome", 1.5],
  // 이어진 스펙트럼은 어두운 바탕 원판 위에 빛의 색 한 가지의 농담이다(D-42 L8).
  ["3D 스펙트럼의 빛과 바탕", "beam", "scene-base", 3],
];

describe("Phase 2.1 그림의 짝", () => {
  it.each(PHASE_2_1_PAIRS)(
    "%s: %s / %s가 %f:1 이상이다",
    (_, front, back, least) => {
      expect(contrast(opaque(front), opaque(back))).toBeGreaterThanOrEqual(
        least,
      );
    },
  );
});

// 3D 캔버스 위의 글자는 칩 위에 둔다. 가장 밝은 장면색은 흰색(overlay-line)이다.
describe("3D 캔버스 위 칩의 글자", () => {
  it.each(["ink", "ink-secondary"])(
    "%s는 가장 밝은 장면 위의 칩에서 4.5:1 이상이다",
    (name) => {
      const back = over(token("overlay-chip"), opaque("overlay-line"));
      expect(contrast(opaque(name), back)).toBeGreaterThanOrEqual(4.5);
    },
  );
});

describe("히트맵 위의 선", () => {
  for (const [name, lut] of LUTS) {
    it.each(OVERLAY_CORES)(
      `%s과 overlay-halo는 ${name} LUT 256색 모두에서 3:1 이상이다`,
      (core) => {
        const halo = token("overlay-halo");
        expect(halo[3], "후광은 불투명해야 한다").toBe(1);
        expect(worstLine(opaque(core), halo, lut)).toBeGreaterThanOrEqual(3);
      },
    );

    it(`스케일 바 칩의 글자는 ${name} LUT 어디에서도 4.5:1 이상이다`, () => {
      const chip = token("overlay-chip");
      const worst = Math.min(
        ...lutColors(lut).map((back) =>
          contrast(opaque("overlay-line"), over(chip, back)),
        ),
      );
      expect(worst).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("후광을 반투명하게 바꾸면 같은 검사에서 걸린다", () => {
    const [r, g, b] = opaque("overlay-halo");
    const worst = worstLine(
      opaque("overlay-before"),
      [r, g, b, 0.6],
      aerialLut,
    );
    expect(worst).toBeLessThan(3);
  });
});
