import { describe, expect, it } from "vitest";
import type { PresetId, PresetInfo } from "../compute/types";
import { fixedText } from "./presets";

/** fixedText가 읽는 것은 id와 고정 치수뿐이다. */
const preset = (id: PresetId, fixed: Record<string, number>) =>
  ({ id, fixed }) as unknown as PresetInfo;

describe("고정 치수 문구", () => {
  it("숫자와 단위는 줄 바꿈 없는 공백으로 붙어 단위만 다음 줄로 가지 않는다", () => {
    const texts = [
      fixedText(preset("line_end", { line_length_nm: 1500 })),
      fixedText(
        preset("l_shape", { arm_vertical_nm: 500, arm_horizontal_nm: 250 }),
      ),
    ];
    expect(texts).toEqual([
      "라인 길이 1500\u00a0nm",
      "세로 팔 500\u00a0nm · 가로 팔 250\u00a0nm",
    ]);
  });
});
