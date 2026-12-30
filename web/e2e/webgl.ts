import type { Page } from "@playwright/test";

// "WebGL 없음"을 만든다. 실행 플래그로 WebGL을 끄면 Playwright project가 따로 필요하므로
// 페이지 안에서 getContext를 가린다. init script라 워커 안의 OffscreenCanvas에는 닿지 않는다.

/** 페이지를 열기 전에 부른다. WebGL context만 null이 되고 그 밖의 context는 그대로다. */
export async function blockWebGL(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type GetContext = (type: string, ...rest: unknown[]) => unknown;

    const block = (proto: object) => {
      const target = proto as { getContext: GetContext };
      const real = target.getContext;
      target.getContext = function (this: unknown, type, ...rest) {
        if (type.startsWith("webgl") || type === "experimental-webgl") {
          return null;
        }
        return real.call(this, type, ...rest);
      };
    };

    block(HTMLCanvasElement.prototype);
    if (typeof OffscreenCanvas !== "undefined") {
      block(OffscreenCanvas.prototype);
    }
  });
}
