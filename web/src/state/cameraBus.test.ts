import { describe, expect, it } from "vitest";
import { type CameraCommand, onCamera, sendCamera } from "./cameraBus";

describe("cameraBus", () => {
  it("명령은 등록한 모든 리스너에 보낸 순서로 간다", () => {
    const first: CameraCommand[] = [];
    const second: CameraCommand[] = [];
    const offFirst = onCamera((c) => first.push(c));
    const offSecond = onCamera((c) => second.push(c));
    const commands: CameraCommand[] = [
      { kind: "rotate", azimuthSteps: 1, lookDownSteps: 0 },
      { kind: "zoom", steps: -1 },
      { kind: "reset" },
      { kind: "top" },
    ];
    for (const command of commands) sendCamera(command);
    expect(first).toEqual(commands);
    expect(second).toEqual(commands);
    offFirst();
    offSecond();
  });

  it("등록을 푼 리스너에는 가지 않는다", () => {
    const kept: CameraCommand[] = [];
    const dropped: CameraCommand[] = [];
    const offKept = onCamera((c) => kept.push(c));
    const offDropped = onCamera((c) => dropped.push(c));
    offDropped();
    sendCamera({ kind: "reset" });
    expect(kept).toEqual([{ kind: "reset" }]);
    expect(dropped).toEqual([]);
    offKept();
  });
});
