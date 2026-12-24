import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    watch: false,
    // 아직 테스트가 없는 단계(01-01)에서도 npm test가 통과하도록 한다.
    passWithNoTests: true,
  },
});
