import { describe, expect, it } from "vitest";
import {
  AERIAL_DISPLAY_MAX,
  aerialIndex,
  aerialLut,
  maskIndex,
  maskLut,
} from "./lut";

const rgb = (i: number) => [
  aerialLut[i * 4],
  aerialLut[i * 4 + 1],
  aerialLut[i * 4 + 2],
];
const hex = (i: number) =>
  `#${rgb(i)
    .map((c) => c.toString(16).padStart(2, "0"))
    .join("")}`;

// WCAG 상대 휘도(sRGB를 선형 광으로 풀어 가중합).
const lin = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luma = (i: number) => {
  const [r, g, b] = rgb(i);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

describe("aerialLut", () => {
  it("길이 256x4의 Uint8ClampedArray이고 알파는 모두 255다", () => {
    expect(aerialLut).toBeInstanceOf(Uint8ClampedArray);
    expect(aerialLut.length).toBe(256 * 4);
    for (let i = 0; i < 256; i++) expect(aerialLut[i * 4 + 3]).toBe(255);
  });

  it("양 끝은 viridis의 #440154와 #fde725다", () => {
    expect(hex(0)).toBe("#440154");
    expect(hex(255)).toBe("#fde725");
  });

  it("인덱스가 커질수록 휘도가 단조 증가한다(8비트 반올림 오차 안에서)", () => {
    // 각 채널을 정수로 반올림하면 이웃 항의 휘도가 최대 한 단계(약 0.0013) 어긋날 수 있다.
    // 그래서 이웃 항은 그 오차 안에서, 8항 떨어진 항은 엄격하게 증가를 요구한다.
    const quantization = 0.0013;
    for (let i = 1; i < 256; i++) {
      expect(luma(i) - luma(i - 1), `index ${i}`).toBeGreaterThan(
        -quantization,
      );
    }
    for (let i = 8; i < 256; i++) {
      expect(luma(i), `index ${i}`).toBeGreaterThan(luma(i - 8));
    }
  });

  it("anchor 10개 위치(k/9)에서 채널당 2 이하로 anchor 색이 나온다", () => {
    // 위치 k*255/9는 정수가 아니라 가장 가까운 인덱스에서 보간 오차 1~2가 남는다.
    const anchors = [
      "#440154",
      "#482878",
      "#3e4989",
      "#31688e",
      "#26828e",
      "#1f9e89",
      "#35b779",
      "#6ece58",
      "#b5de2b",
      "#fde725",
    ];
    anchors.forEach((a, k) => {
      const i = Math.round((k * 255) / 9);
      const want = [1, 3, 5].map((o) => Number.parseInt(a.slice(o, o + 2), 16));
      rgb(i).forEach((c, ch) => {
        expect(
          Math.abs(c - want[ch]),
          `anchor ${k} ch ${ch}`,
        ).toBeLessThanOrEqual(2);
      });
    });
  });
});

describe("aerialIndex", () => {
  it("0은 0, AERIAL_DISPLAY_MAX는 255다", () => {
    expect(aerialIndex(0)).toBe(0);
    expect(aerialIndex(AERIAL_DISPLAY_MAX)).toBe(255);
  });

  it("범위 밖과 유한하지 않은 값은 끝으로 모은다", () => {
    expect(aerialIndex(-1)).toBe(0);
    expect(aerialIndex(99)).toBe(255);
    expect(aerialIndex(Number.NaN)).toBe(0);
    expect(aerialIndex(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("색 범위는 이미지가 아니라 상수로 고정이다(절반 값은 128)", () => {
    expect(aerialIndex(AERIAL_DISPLAY_MAX / 2)).toBe(128);
  });
});

describe("maskLut", () => {
  const maskRgb = (i: number) => [
    maskLut[i * 4],
    maskLut[i * 4 + 1],
    maskLut[i * 4 + 2],
  ];
  const maskHex = (i: number) =>
    `#${maskRgb(i)
      .map((c) => c.toString(16).padStart(2, "0"))
      .join("")}`;
  const maskLuma = (i: number) => {
    const [r, g, b] = maskRgb(i);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };

  it("길이 256x4이고 알파는 모두 255다", () => {
    expect(maskLut).toBeInstanceOf(Uint8ClampedArray);
    expect(maskLut.length).toBe(256 * 4);
    for (let i = 0; i < 256; i++) expect(maskLut[i * 4 + 3]).toBe(255);
  });

  it("투과율 0은 크롬색 #111827, 1은 흰색이다", () => {
    expect(maskHex(0)).toBe("#111827");
    expect(maskHex(255)).toBe("#ffffff");
  });

  it("인덱스가 커질수록 휘도가 단조 증가한다", () => {
    for (let i = 1; i < 256; i++) {
      expect(maskLuma(i), `index ${i}`).toBeGreaterThan(maskLuma(i - 1));
    }
  });

  it("절반 투과율은 두 끝의 중간색이다(채널당 1 이하 차이)", () => {
    const mid = maskRgb(maskIndex(0.5));
    const dark = [0x11, 0x18, 0x27];
    mid.forEach((c, ch) => {
      expect(Math.abs(c - (dark[ch] + 255) / 2)).toBeLessThanOrEqual(1);
    });
  });
});

describe("maskIndex", () => {
  it("0은 0, 1은 255, 절반은 128이다", () => {
    expect(maskIndex(0)).toBe(0);
    expect(maskIndex(1)).toBe(255);
    expect(maskIndex(0.5)).toBe(128);
  });

  it("범위 밖은 끝으로 모으고 유한하지 않은 값은 0이다", () => {
    expect(maskIndex(-0.2)).toBe(0);
    expect(maskIndex(7)).toBe(255);
    expect(maskIndex(Number.NaN)).toBe(0);
    expect(maskIndex(Number.POSITIVE_INFINITY)).toBe(0);
  });
});
