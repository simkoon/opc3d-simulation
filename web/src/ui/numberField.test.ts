import { describe, expect, it } from "vitest";
import {
  type FieldState,
  initialFieldState,
  reduceField,
  sliderValue,
} from "./numberField";

const at = (n: number): FieldState => initialFieldState(n);

describe("numberField: 확정 전에는 값이 바뀌지 않는다", () => {
  it("글자를 치는 동안은 commit이 없고 글자만 바뀐다", () => {
    let s = at(60);
    for (const text of ["6", "61", "610"]) {
      const r = reduceField(s, { type: "input", text });
      expect(r.commit).toBeUndefined();
      expect(r.state.text).toBe(text);
      expect(r.state.committed).toBe(60);
      s = r.state;
    }
  });

  it("Enter와 blur는 글자를 숫자로 확정한다", () => {
    const typed = reduceField(at(60), { type: "input", text: "61" }).state;
    for (const type of ["enter", "blur"] as const) {
      const r = reduceField(typed, { type });
      expect(r.commit).toBe(61);
      expect(r.state.committed).toBe(61);
      expect(r.state.text).toBe("61");
    }
  });

  it("소수와 범위 밖 값도 걸러지지 않는다", () => {
    const commitOf = (text: string) =>
      reduceField(reduceField(at(60), { type: "input", text }).state, {
        type: "enter",
      }).commit;
    expect(commitOf("60.5")).toBe(60.5);
    expect(commitOf("61")).toBe(61);
    expect(commitOf("5")).toBe(5);
    expect(commitOf("5000")).toBe(5000);
    expect(commitOf("-3")).toBe(-3);
  });

  it("빈 문자열과 숫자가 아닌 글자는 NaN으로 확정되고 글자는 그대로 남는다", () => {
    for (const text of ["", "   ", "abc", "1,5", "6 0"]) {
      const typed = reduceField(at(60), { type: "input", text }).state;
      const r = reduceField(typed, { type: "enter" });
      expect(r.commit, JSON.stringify(text)).toBeNaN();
      expect(r.state.text).toBe(text);
    }
  });

  it("이미 확정된 값과 같으면 다시 확정하지 않는다", () => {
    const same = reduceField(at(60), { type: "input", text: "60" }).state;
    expect(reduceField(same, { type: "blur" }).commit).toBeUndefined();
    const nan = reduceField(
      reduceField(at(60), { type: "input", text: "abc" }).state,
      { type: "enter" },
    ).state;
    expect(reduceField(nan, { type: "blur" }).commit).toBeUndefined();
  });
});

describe("numberField: 방향키와 Esc", () => {
  it("ArrowUp은 +1, Shift+ArrowUp은 +10, ArrowDown은 -1을 확정한다", () => {
    const up = reduceField(at(60), {
      type: "key",
      key: "ArrowUp",
      shift: false,
    });
    expect(up.commit).toBe(61);
    expect(up.state.text).toBe("61");
    const up10 = reduceField(at(60), {
      type: "key",
      key: "ArrowUp",
      shift: true,
    });
    expect(up10.commit).toBe(70);
    const down = reduceField(at(60), {
      type: "key",
      key: "ArrowDown",
      shift: false,
    });
    expect(down.commit).toBe(59);
    const down10 = reduceField(at(60), {
      type: "key",
      key: "ArrowDown",
      shift: true,
    });
    expect(down10.commit).toBe(50);
  });

  it("치다 만 글자가 있으면 그 글자를 기준으로 더한다", () => {
    const typed = reduceField(at(60), { type: "input", text: "100" }).state;
    const r = reduceField(typed, { type: "key", key: "ArrowUp", shift: false });
    expect(r.commit).toBe(101);
  });

  it("기준이 될 숫자가 없으면 방향키는 아무것도 확정하지 않는다", () => {
    const nan = reduceField(
      reduceField(at(60), { type: "input", text: "" }).state,
      { type: "enter" },
    ).state;
    const r = reduceField(nan, { type: "key", key: "ArrowUp", shift: false });
    expect(r.commit).toBeUndefined();
  });

  it("Esc는 마지막으로 확정한 값으로 글자를 되돌린다", () => {
    const typed = reduceField(at(60), { type: "input", text: "999" }).state;
    const r = reduceField(typed, { type: "escape" });
    expect(r.commit).toBeUndefined();
    expect(r.state.text).toBe("60");
    expect(r.state.committed).toBe(60);
  });
});

describe("numberField: 바깥 값(슬라이더, 초기화)", () => {
  it("바깥 값이 확정 값과 다르면 글자가 따라간다", () => {
    const r = reduceField(at(60), { type: "external", value: 75 });
    expect(r.state).toEqual({ text: "75", committed: 75 });
    expect(r.commit).toBeUndefined();
  });

  it("바깥 값이 확정 값과 같으면 사용자가 친 글자를 건드리지 않는다", () => {
    const nan = reduceField(
      reduceField(at(60), { type: "input", text: "abc" }).state,
      { type: "enter" },
    ).state;
    const r = reduceField(nan, { type: "external", value: Number.NaN });
    expect(r.state.text).toBe("abc");
  });

  it("음수는 U+2212로 보이고 같은 글자도 숫자로 읽는다", () => {
    const s = reduceField(at(60), { type: "external", value: -5 }).state;
    expect(s.text).toBe("\u22125");
    const typed = reduceField(s, { type: "input", text: "\u22125" }).state;
    const same = reduceField(typed, { type: "enter" });
    expect(same.commit).toBeUndefined();
  });
});

describe("sliderValue", () => {
  it("범위 안은 그대로, 밖과 NaN은 가까운 끝으로 붙인다", () => {
    expect(sliderValue(70, 10, 800)).toBe(70);
    expect(sliderValue(5, 10, 800)).toBe(10);
    expect(sliderValue(5000, 10, 800)).toBe(800);
    expect(sliderValue(Number.POSITIVE_INFINITY, 10, 800)).toBe(800);
    expect(sliderValue(Number.NEGATIVE_INFINITY, 10, 800)).toBe(10);
    expect(sliderValue(Number.NaN, 10, 800)).toBe(10);
  });
});

describe("numberField: 한 칸 크기와 자릿수", () => {
  const na = { step: 0.01, digits: 2 };
  const key = (key: "ArrowUp" | "ArrowDown", shift = false) =>
    ({ type: "key", key, shift }) as const;

  it("방향키는 한 칸, Shift는 열 칸을 움직인다", () => {
    const down = reduceField(initialFieldState(1.35, 2), key("ArrowDown"), na);
    expect(down.commit).toBe(1.34);
    expect(down.state.text).toBe("1.34");
    const down10 = reduceField(
      initialFieldState(1.35, 2),
      key("ArrowDown", true),
      na,
    );
    expect(down10.commit).toBe(1.25);
    expect(down10.state.text).toBe("1.25");
    const up = reduceField(initialFieldState(1.1, 2), key("ArrowUp"), na);
    expect(up.commit).toBe(1.11);
  });

  it("칸의 글자는 자릿수를 맞추고, 더 자세히 넣은 값은 그대로 둔다", () => {
    expect(initialFieldState(1.2, 2).text).toBe("1.20");
    const commit = (text: string) =>
      reduceField(
        reduceField(initialFieldState(1.35, 2), { type: "input", text }, na)
          .state,
        { type: "enter" },
        na,
      );
    expect(commit("0.8").state.text).toBe("0.80");
    expect(commit("0.905").state.text).toBe("0.905");
    // 값이 같아 확정은 없어도 글자는 맞춘다.
    const same = commit("1.3500");
    expect(same.commit).toBeUndefined();
    expect(same.state.text).toBe("1.35");
    // 숫자가 아니면 친 글자를 남긴다.
    expect(commit("abc").state.text).toBe("abc");
    expect(
      reduceField(
        initialFieldState(1.35, 2),
        { type: "external", value: 0.9 },
        na,
      ).state.text,
    ).toBe("0.90");
  });
});

describe("numberField: 음수", () => {
  const typed = (text: string) =>
    reduceField(reduceField(at(0), { type: "input", text }).state, {
      type: "enter",
    });

  it("-120을 확정하면 U+2212 부호로 보인다", () => {
    const r = typed("-120");
    expect(r.commit).toBe(-120);
    expect(r.state.text).toBe("\u2212120");
  });

  it("보이는 글자를 다시 고쳐도 같은 값으로 읽는다", () => {
    const shown = typed("-120").state;
    const same = reduceField(shown, { type: "blur" });
    expect(same.commit).toBeUndefined();
    expect(same.state.text).toBe("\u2212120");
    const edited = reduceField(
      reduceField(shown, { type: "input", text: "\u2212121" }).state,
      { type: "enter" },
    );
    expect(edited.commit).toBe(-121);
    expect(edited.state.text).toBe("\u2212121");
  });

  it("같은 값을 하이픈으로 다시 쳐도 부호가 바뀌어 보인다", () => {
    const shown = typed("-120").state;
    const again = reduceField(
      reduceField(shown, { type: "input", text: "-120" }).state,
      { type: "blur" },
    );
    expect(again.commit).toBeUndefined();
    expect(again.state.text).toBe("\u2212120");
  });

  it("부호만 바꾸고 친 글자는 그대로 둔다", () => {
    expect(typed("-120.50").state.text).toBe("\u2212120.50");
    expect(typed("-abc").state.text).toBe("-abc");
  });
});
