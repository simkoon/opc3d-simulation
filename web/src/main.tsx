import { createRoot } from "react-dom/client";
import { App } from "./App";
import { t } from "./i18n/t";
import "./index.css";
import { startEngine } from "./store/simStore";

const container = document.getElementById("root");
if (!container) {
  throw new Error("#root element not found");
}

document.title = t("app.title");
createRoot(container).render(<App />);
startEngine();
