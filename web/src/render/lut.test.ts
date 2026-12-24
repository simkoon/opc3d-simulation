import { describe, expect, it } from "vitest";
import { AERIAL_DISPLAY_MAX, aerialIndex, aerialLut } from "./lut";

const rgb = (i: number) => [
  aerialLut[i * 4],
  aerialLut[i * 4 + 1],
  aerialLut[i * 4 + 2],
];
const hex = (i: number) =>
  `#${rgb(i)
    .map((c) => c.toString(16).padStart(2, "0"))
    .join("")}`;

// 인코딩된 채널의 가중합(Rec.709 계수). 구간마다 보간이 선형이라 단조성이 그대로 보인다.
const luma = (i: number) => {
  const [r, g, b] = rgb(i);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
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

  it("인덱스가 커질수록 휘도가 단조 증가한다", () => {
    for (let i = 1; i < 256; i++) {
      expect(luma(i), `index ${i}`).toBeGreaterThan(luma(i - 1));
    }
  });

  it("anchor 10개가 정확한 위치에서 그대로 나온다", () => {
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
      expect(hex(Math.round((k * 255) / 9))).toBe(a);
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

  it("범위는 이미지가 아니라 상수로 고정이다(절반은 128 근처)", () => {
    expect(aerialIndex(AERIAL_DISPLAY_MAX / 2)).toBe(
      Math.round(127.5) === 128 ? 128 : 127,
    );
  });
});
