import { describe, expect, it } from "vitest";
import { SEGMENTS } from "./parts";
import {
  decideTier,
  initialTier,
  isSoftwareRenderer,
  maxDpr,
  TIER_FRAME_MS,
  TIER_MIN_FRAMES,
  tierSettings,
} from "./tier";

describe("decideTier", () => {
  it("drops the first interval, which holds the idle time", () => {
    expect(decideTier([5000, 16, 17, 16, 18, 16])).toBe("high");
  });

  it("goes low when the average interval is over 33 ms", () => {
    expect(decideTier([16, 40, 41, 39, 42, 40])).toBe("low");
    expect(TIER_FRAME_MS).toBe(33);
  });

  it("does not decide with fewer than TIER_MIN_FRAMES fast samples", () => {
    const short = Array(TIER_MIN_FRAMES).fill(16);
    expect(decideTier(short)).toBeNull();
    expect(decideTier([...short, 16])).toBe("high");
    expect(decideTier(Array(TIER_MIN_FRAMES + 1).fill(100))).toBe("low");
    expect(decideTier([])).toBeNull();
  });

  // 800 ms의 이동에 프레임이 몇 개 남지 않는 기기다. 다음 이동도 같으므로 여기서 정한다.
  it.each([[[300, 300]], [[250, 250, 250]], [[100, 100]]])(
    "goes low when the few samples %j are all very slow",
    (samples) => {
      expect(decideTier([16, ...samples])).toBe("low");
    },
  );

  it.each([[[300]], [[16, 300, 300]], [[99, 300]]])(
    "does not decide from %j",
    (samples) => {
      expect(decideTier([16, ...samples])).toBeNull();
    },
  );

  it("is not tipped by one pause in an otherwise fast drag", () => {
    // 끌다가 손을 멈추면 그 시간이 다음 간격에 통째로 들어온다.
    expect(decideTier([16, 16, 16, 2000, 16, 16])).toBe("high");
  });
});

describe("maxDpr", () => {
  it("is 2 on a wide screen with a fine pointer", () => {
    expect(maxDpr({ tier: "high", coarse: false, narrow: false })).toBe(2);
  });

  it("is 1.5 for touch or a narrow window", () => {
    expect(maxDpr({ tier: "high", coarse: true, narrow: false })).toBe(1.5);
    expect(maxDpr({ tier: "high", coarse: false, narrow: true })).toBe(1.5);
  });

  it("is always 1 at low", () => {
    for (const coarse of [false, true]) {
      for (const narrow of [false, true]) {
        expect(maxDpr({ tier: "low", coarse, narrow })).toBe(1);
      }
    }
  });
});

describe("tierSettings", () => {
  it("halves the segments and drops glass faces, environment and shadows", () => {
    const high = tierSettings("high");
    const low = tierSettings("low");
    expect(high).toEqual({
      cylinderSegments: SEGMENTS,
      glassFaces: true,
      environment: true,
      contactShadows: true,
    });
    expect(low).toEqual({
      cylinderSegments: SEGMENTS / 2,
      glassFaces: false,
      environment: false,
      contactShadows: false,
    });
  });
});

describe("software renderers start at low (D-41)", () => {
  const software = [
    "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
    "Mesa/X.org llvmpipe (LLVM 15.0.7, 256 bits)",
    "Apple Software Renderer",
  ];
  const hardware = [
    "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)",
    "",
    null,
  ];

  it.each(software)("%s", (name) => {
    expect(isSoftwareRenderer(name)).toBe(true);
    expect(initialTier(name)).toBe("low");
  });

  it.each(hardware)("%s starts high", (name) => {
    expect(isSoftwareRenderer(name)).toBe(false);
    expect(initialTier(name)).toBe("high");
  });
});
