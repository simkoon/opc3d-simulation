import { describe, expect, it } from "vitest";
import { SEGMENTS } from "./parts";
import {
  decideTier,
  initialTier,
  isSoftwareRenderer,
  type MoveSamples,
  maxDpr,
  noSamples,
  sampleFrame,
  TIER_FRAME_MS,
  TIER_MIN_FRAMES,
  tierSettings,
} from "./tier";

describe("decideTier", () => {
  it("counts the first interval too: every sample is a frame of the move", () => {
    expect(decideTier([100, 100])).toBe("low");
  });

  it("goes low when the average interval is over 33 ms", () => {
    expect(decideTier([16, 40, 41, 39, 42, 40])).toBe("low");
    expect(TIER_FRAME_MS).toBe(33);
  });

  it("does not decide with fewer than TIER_MIN_FRAMES fast samples", () => {
    const short = Array(TIER_MIN_FRAMES - 1).fill(16);
    expect(decideTier(short)).toBeNull();
    expect(decideTier([...short, 16])).toBe("high");
    expect(decideTier(Array(TIER_MIN_FRAMES).fill(100))).toBe("low");
    expect(decideTier([])).toBeNull();
  });

  // 800 ms의 이동에 프레임이 몇 개 없는 기기다. 다음 이동도 같으므로 여기서 정한다. 앞의 둘은 감속한
  // 브라우저에서 잰 간격이다.
  it.each([
    [[304, 523]],
    [[330, 558]],
    [[300, 300]],
    [[250, 250, 250]],
    [[100, 100]],
  ])("goes low when the few samples %j are all very slow", (samples) => {
    expect(decideTier(samples)).toBe("low");
  });

  it.each([
    [[900]],
    [[300]],
    [[16, 300, 300]],
    [[99, 300]],
    // 빠른 이동의 첫머리에서 한 번 멈췄다.
    [[5000, 16]],
  ])("does not decide from %j", (samples) => {
    expect(decideTier(samples)).toBeNull();
  });

  it.each([
    [[16, 16, 16, 16], "high"],
    [[100, 100, 100, 100], "low"],
    [[160, 160, 160, 160, 160], "low"],
    // 빠른 기기의 첫 프레임이 걸렸다.
    [[120, ...Array(40).fill(16.7)], "high"],
  ])("decides %j", (samples, tier) => {
    expect(decideTier(samples)).toBe(tier);
  });

  it("is not tipped by one pause in an otherwise fast move", () => {
    expect(decideTier([16, 16, 16, 2000, 16])).toBe("high");
    for (const at of [0, 24, 47]) {
      const samples = Array(48).fill(16.7);
      samples[at] = 400;
      expect(decideTier(samples)).toBe("high");
    }
  });
});

describe("sampleFrame", () => {
  /** 이어지는 이동의 프레임 */
  const move = (nowMs: number) => ({
    nowMs,
    moving: true,
    mounting: false,
    continues: true,
  });
  /** 이동이 끝난 뒤의 프레임 */
  const rest = (nowMs: number) => ({
    ...move(nowMs),
    moving: false,
    continues: false,
  });
  const run = (samples: MoveSamples, frames: ReturnType<typeof move>[]) =>
    frames.map((frame) => sampleFrame(samples, frame));

  it("measures each frame of a move up to the next frame", () => {
    const samples = noSamples();
    // 첫 프레임의 앞(쉰 시간)은 재지 않고, 마지막 프레임은 끝난 뒤의 프레임까지 잰다.
    expect(run(samples, [move(5000), move(5300), rest(5820)])).toEqual([
      null,
      null,
      [300, 520],
    ]);
    // 넘긴 뒤에는 남는 것이 없다.
    expect(run(samples, [rest(9000), move(9500), rest(9516)])).toEqual([
      null,
      null,
      [16],
    ]);
  });

  it("does not count the wait after a frame that scheduled no next frame", () => {
    const samples = noSamples();
    const still = { ...move(1000), continues: false };
    expect(run(samples, [still, still, rest(1800)])).toEqual([
      null,
      null,
      null,
    ]);
    expect(
      run(samples, [move(2000), { ...move(2016), continues: false }]),
    ).toEqual([null, null]);
    expect(run(samples, [move(2800), rest(2816)])).toEqual([null, [16, 16]]);
  });

  it("does not count into, during or out of the mounting of a new scene", () => {
    const samples = noSamples();
    const mount = (nowMs: number) => ({ ...move(nowMs), mounting: true });
    expect(
      run(samples, [
        move(0),
        move(16),
        mount(500),
        mount(900),
        move(1000),
        move(1016),
        rest(1032),
      ]).at(-1),
    ).toEqual([16, 16, 16]);
  });

  it("throws away a move during which the page was hidden", () => {
    const samples = noSamples();
    run(samples, [move(0), move(16)]);
    samples.hidden = true;
    expect(run(samples, [move(60_000), rest(60_016)])).toEqual([null, null]);
    // 다음 이동은 다시 잰다.
    expect(run(samples, [move(61_000), rest(61_016)])).toEqual([null, [16]]);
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
