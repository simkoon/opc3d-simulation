import { execFileSync } from "node:child_process";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// GitHub Pages 프로젝트 페이지는 /<저장소이름>/ 아래에서 서비스된다.
const repository = process.env.GITHUB_REPOSITORY?.split("/")[1];

// 헤더의 "검증 근거 보기" 링크가 가리킬 주소(README의 Validation 절). 빌드 시점 상수로 넣는다(T-01-18).
// 값의 순서: (1) VITE_VERIFICATION_DOC_URL, (2) GITHUB_REPOSITORY, (3) git의 origin 주소. 주소를 지어내지 않는다.
// 결과가 https://로 시작하는 올바른 주소가 아니면 빈 문자열이고, 그러면 링크를 그리지 않는다.
const VALIDATION_ANCHOR = "#validation";

/** https 주소만 통과시킨다. 계정 정보(user:token@)는 번들에 남기지 않도록 지운다. */
function onlyHttps(value: string | undefined): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return "";
    url.username = "";
    url.password = "";
    return url.toString();
  } catch {
    return "";
  }
}

/** git remote 주소를 https 저장소 주소로 바꾼다. 바꿀 수 없으면 빈 문자열. */
function httpsRepositoryUrl(remote: string): string {
  const trimmed = remote.trim().replace(/\.git$/, "");
  // git@host:owner/repo
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(trimmed);
  if (scp) return onlyHttps(`https://${scp[1]}/${scp[2]}`);
  // https://, ssh://git@host/owner/repo 등
  const scheme = /^(?:https?|ssh|git):\/\/(?:[^@/]*@)?([^/]+)\/(.+)$/.exec(
    trimmed,
  );
  if (scheme) return onlyHttps(`https://${scheme[1]}/${scheme[2]}`);
  return "";
}

function verificationDocUrl(): string {
  const fromEnv = process.env.VITE_VERIFICATION_DOC_URL;
  if (fromEnv) return onlyHttps(fromEnv);
  const repo = process.env.GITHUB_REPOSITORY;
  if (repo) return onlyHttps(`https://github.com/${repo}${VALIDATION_ANCHOR}`);
  try {
    const remote = execFileSync("git", ["remote", "get-url", "origin"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const base = httpsRepositoryUrl(remote);
    return base ? onlyHttps(`${base}${VALIDATION_ANCHOR}`) : "";
  } catch {
    return "";
  }
}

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
  define: { __VERIFICATION_DOC_URL__: JSON.stringify(verificationDocUrl()) },
  plugins: [react(), tailwindcss(), cspMeta()],
});
