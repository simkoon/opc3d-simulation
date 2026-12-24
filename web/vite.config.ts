import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// GitHub Pages 프로젝트 페이지는 /<저장소이름>/ 아래에서 서비스된다.
const repository = process.env.GITHUB_REPOSITORY?.split("/")[1];

export default defineConfig({
  base: repository ? `/${repository}/` : "/",
  worker: { format: "es" },
  build: { target: "esnext" },
  plugins: [react(), tailwindcss()],
});
