// 3D 장면을 그릴 수 있는 브라우저인가. three를 가져오지 않아, 그릴 수 없으면 3D 코드를 받지 않는다.

let cached: boolean | null = null;

/** WebGL2 context를 만들 수 있는가. 한 번만 확인하고, 확인에 쓴 context는 바로 놓는다. */
export function detectWebGL2(): boolean {
  // 문서가 없는 곳(Node의 스토어 시험)에는 그릴 곳이 없다.
  if (typeof document === "undefined") return false;
  if (cached === null) {
    const gl = document.createElement("canvas").getContext("webgl2");
    cached = gl !== null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return cached;
}
