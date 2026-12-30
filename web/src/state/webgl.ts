// 3D 장면을 그릴 수 있는 브라우저인가. three를 가져오지 않아, 그릴 수 없으면 3D 코드를 받지 않는다.

let cached: boolean | null = null;
/** 확인에 쓴 context가 말한 렌더러의 이름. 처음 화질을 정할 때 한 번 내주고 지운다(D-41). */
let renderer: string | null = null;

function rendererOf(gl: WebGL2RenderingContext): string | null {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name =
    (info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) ||
    gl.getParameter(gl.RENDERER);
  return typeof name === "string" && name !== "" ? name : null;
}

/** WebGL2 context를 만들 수 있는가. 한 번만 확인하고, 확인에 쓴 context는 바로 놓는다. */
export function detectWebGL2(): boolean {
  // 문서가 없는 곳(Node의 스토어 시험)에는 그릴 곳이 없다.
  if (typeof document === "undefined") return false;
  if (cached === null) {
    const gl = document.createElement("canvas").getContext("webgl2");
    cached = gl !== null;
    if (gl) renderer = rendererOf(gl);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return cached;
}

/**
 * 렌더러의 이름을 한 번만 내준다. 화질 단계를 정하는 데만 쓰고 저장하거나 적거나 어디에도 보내지 않는다.
 * 읽을 수 없었으면 null이다.
 */
export function takeRendererName(): string | null {
  detectWebGL2();
  const name = renderer;
  renderer = null;
  return name;
}
