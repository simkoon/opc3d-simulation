import { describe, expect, it } from "vitest";
import type { ControlSpec, ResistResult } from "../compute/types";
import { contourMessage } from "./resist";

const dose: ControlSpec = {
  field: "dose",
  default: 1,
  min: 0.5,
  max: 1.5,
  step: 0.01,
  unit: "none",
  digits: 2,
};

const message = (
  state: ResistResult["state"],
  opensAt: number,
  remainsAt: number,
) => contourMessage({ state, opensAt, remainsAt }, dose);

const opens = (d: string) =>
  `레지스트가 전면에 남습니다. 도즈를 ${d} 이상으로 올리면 열립니다.`;
const remains = (d: string) =>
  `레지스트가 전면에서 없어집니다. 도즈를 ${d} 이하로 내리면 남습니다.`;
const NEVER_OPENS =
  "레지스트가 전면에 남습니다. 도즈 범위(0.50~1.50) 안에서는 열리지 않습니다. 확산 길이를 줄여 보세요.";
const NEVER_REMAINS =
  "레지스트가 전면에서 없어집니다. 도즈 범위(0.50~1.50) 안에서는 남지 않습니다. 확산 길이를 줄여 보세요.";

describe("contourMessage", () => {
  it("인쇄되는 모양이 있으면 문장이 없다", () => {
    expect(message("patterned", 0.4, 2)).toBeNull();
  });

  it("열리는 도즈는 도즈의 자릿수로 올림한다", () => {
    expect(message("all_resist", 1.235844, 3)).toBe(opens("1.24"));
    expect(message("all_resist", 1.2401, 3)).toBe(opens("1.25"));
    // 그 도즈보다 커야 열린다. 딱 그 값이면 한 칸 위를 말한다.
    expect(message("all_resist", 1.25, 3)).toBe(opens("1.26"));
  });

  it("남는 도즈는 내림한다", () => {
    expect(message("all_removed", 0.2, 0.8799)).toBe(remains("0.87"));
    expect(message("all_removed", 0.2, 0.75)).toBe(remains("0.75"));
  });

  it("범위의 끝은 범위 안이고, 넘으면 범위를 말한다", () => {
    expect(message("all_resist", 1.4999, 3)).toBe(opens("1.50"));
    expect(message("all_resist", 1.5, 3)).toBe(NEVER_OPENS);
    expect(message("all_resist", Number.POSITIVE_INFINITY, 3)).toBe(
      NEVER_OPENS,
    );
    expect(message("all_removed", 0.2, 0.5)).toBe(remains("0.50"));
    expect(message("all_removed", 0.2, 0.4999)).toBe(NEVER_REMAINS);
  });

  it("무한대를 숫자로 적지 않는다", () => {
    expect(message("all_removed", 0.2, Number.POSITIVE_INFINITY)).toBe(
      remains("1.50"),
    );
  });
});
