import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// GitHub Pages 프로젝트 페이지는 /<저장소이름>/ 아래에서 서비스된다.
const repository = process.env.GITHUB_REPOSITORY?.split("/")[1];

// 프로덕션 빌드에서만 index.html에 CSP meta를 넣는다(T-01-11). 개발 서버의 HMR은 인라인 스크립트를 쓰므로 제외한다.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

function cspMeta(): Plugin {
  return {
    name: "csp-meta",
    apply: "build",
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
          injectTo: "head-prepend",
        },
      ];
    },
  };
}

export default defineConfig({
  base: repository ? `/${repository}/` : "/",
  worker: { format: "es" },
  build: { target: "esnext" },
  plugins: [react(), tailwindcss(), cspMeta()],
});
