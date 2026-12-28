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
