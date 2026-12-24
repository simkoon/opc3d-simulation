import { createRoot } from "react-dom/client";
import "./index.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("#root element not found");
}

// 화면 문자열 없음(D-19). 앱 본체는 이후 plan이 채운다.
createRoot(container).render(null);
