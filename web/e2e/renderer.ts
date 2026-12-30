import type { Page } from "@playwright/test";

// 헤드리스는 소프트웨어 렌더러(SwiftShader)라 앱이 낮은 화질로 시작한다(D-41). 높은 화질의 길을 보는
// 검사는 렌더러 이름을 묻는 두 호출의 답만 GPU처럼 바꾼다. 제품 코드에는 시험용 스위치가 없다. 그리는
// 것은 여전히 SwiftShader다. 카메라를 옮기면 프레임이 느려 D-33의 측정이 `low`로 낮추므로, 옮겨 가며
// `high`를 지켜야 하는 검사는 움직임 줄이기(전환 없음)도 함께 켠다.

const HARDWARE =
  "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)";

/** 페이지를 열기 전에 부른다. */
export async function pretendHardwareGpu(page: Page): Promise<void> {
  await page.addInitScript((name) => {
    // WEBGL_debug_renderer_info의 UNMASKED_RENDERER_WEBGL과 RENDERER
    const RENDERER_QUERIES = [0x9246, 0x1f01];
    for (const context of [
      WebGLRenderingContext,
      WebGL2RenderingContext,
    ] as const) {
      const proto = context.prototype as {
        getParameter: (parameter: number) => unknown;
      };
      const real = proto.getParameter;
      proto.getParameter = function (this: unknown, parameter: number) {
        return RENDERER_QUERIES.includes(parameter)
          ? name
          : real.call(this, parameter);
      };
    }
  }, HARDWARE);
}
