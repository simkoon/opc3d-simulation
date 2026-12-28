import { statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// 방문자가 내려받는 .wasm의 크기 예산. `wasm-release` 프로필(Cargo.toml)을 속도 쪽으로 바꾸거나
// 의존성을 더했을 때 여기서 드러난다. `npm run build:wasm`이 만든 파일을 본다.

const BUDGET_BYTES = 1_500_000;

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath = resolve(here, "../wasm-pkg/litho_wasm_bg.wasm");

describe(".wasm 크기", () => {
  it("1.5 MB 이하다", () => {
    const { size } = statSync(wasmPath);
    console.log(`.wasm 크기: ${size} 바이트`);
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThanOrEqual(BUDGET_BYTES);
  });
});
