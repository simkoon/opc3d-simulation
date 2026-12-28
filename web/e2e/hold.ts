import type { Page } from "@playwright/test";

// 계산 요청을 붙잡아 결과를 기다리는 구간을 만든다. 컷라인과 한 점 읽기는 막지 않는다.

type Held = Window & { __hold: boolean; __release: () => void };

/** 페이지를 열기 전에 부른다. 처음에는 붙잡지 않는다. */
export async function installHold(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const held: (() => void)[] = [];
    const w = window as unknown as Held;
    w.__hold = false;
    w.__release = () => {
      w.__hold = false;
      for (const send of held.splice(0)) send();
    };
    const post = Worker.prototype.postMessage as (
      this: Worker,
      message: { type: string },
    ) => void;
    Worker.prototype.postMessage = function (
      this: Worker,
      message: { type: string },
    ) {
      if (w.__hold && message.type === "compute") {
        held.push(() => post.call(this, message));
      } else {
        post.call(this, message);
      }
    } as Worker["postMessage"];
  });
}

/** 지금부터 나가는 계산 요청을 붙잡는다. */
export const hold = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as Held).__hold = true;
  });

/** 붙잡은 요청을 보내고 더는 붙잡지 않는다. */
export const release = (page: Page) =>
  page.evaluate(() => (window as unknown as Held).__release());
