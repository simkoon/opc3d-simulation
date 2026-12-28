import { createRoot } from "react-dom/client";
import { App } from "./App";
import { t } from "./i18n/t";
import "./index.css";
import { startUrlSync } from "./state/urlSync";
import { startEngine } from "./store/simStore";

const container = document.getElementById("root");
if (!container) {
  throw new Error("#root element not found");
}

document.title = t("app.title");
createRoot(container).render(<App />);
startEngine(undefined, location.search);
// 경로와 해시는 그대로 두고 쿼리만 바꾼다. 저장소 경로 아래(GitHub Pages)에서도 같다.
startUrlSync((query) => {
  history.replaceState(
    history.state,
    "",
    `${location.pathname}${query}${location.hash}`,
  );
});
