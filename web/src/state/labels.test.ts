import { describe, expect, it, vi } from "vitest";
import { getLabels, onLabels, registerLabel } from "./labels";

const element = () => ({}) as HTMLElement;

describe("labels", () => {
  it("등록하고 해제하면 빠진다", () => {
    const a = element();
    const off = registerLabel("a", a);
    expect(getLabels().get("a")).toBe(a);
    off();
    expect(getLabels().has("a")).toBe(false);
  });

  it("같은 id를 다시 등록하면 새 요소가 남고, 앞의 해제는 그것을 지우지 않는다", () => {
    const first = element();
    const second = element();
    const offFirst = registerLabel("a", first);
    const offSecond = registerLabel("a", second);
    offFirst();
    expect(getLabels().get("a")).toBe(second);
    offSecond();
    expect(getLabels().has("a")).toBe(false);
  });

  it("등록을 듣는 쪽에 알리고, 그만 들으면 알리지 않는다", () => {
    const listener = vi.fn();
    const stop = onLabels(listener);
    registerLabel("b", element())();
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    registerLabel("b", element())();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
