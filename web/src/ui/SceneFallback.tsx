// 3D 장면이 아직 없거나 만들 수 없을 때 장면 상자 안에 그리는 것. 상자의 크기는 바뀌지 않는다.

import { Component, type ReactNode } from "react";
import { t } from "../i18n/t";
import { buttonClass } from "./ParamRow";

export function SceneLoading() {
  return (
    <div
      data-testid="scene-loading"
      className="flex size-full items-center justify-center bg-panel p-4 text-body text-ink-secondary"
    >
      <p className="m-0">{t("scene.loading")}</p>
    </div>
  );
}

interface SceneErrorProps {
  onRetry: () => void;
  onAnalysis: () => void;
  /** 그리던 중에 context를 잃었다. 아니면 3D 코드를 불러오지 못한 것이다. */
  lost?: boolean;
}

/** 무엇이 안 됐는지와 다음에 할 일 둘 */
export function SceneError({ onRetry, onAnalysis, lost }: SceneErrorProps) {
  return (
    <div
      role="alert"
      data-testid="scene-error"
      className="flex size-full flex-col items-center justify-center gap-4 p-4 text-center"
    >
      <p className="m-0 max-w-[480px] text-body text-error">
        {t(lost ? "webgl.lost" : "scene.load_failed")}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          type="button"
          data-testid="scene-retry"
          onClick={onRetry}
          className={`${buttonClass} h-11 px-4 font-semibold compact:h-7`}
        >
          {t(lost ? "webgl.redraw" : "scene.retry")}
        </button>
        <button
          type="button"
          data-testid="scene-to-analysis"
          onClick={onAnalysis}
          className={`${buttonClass} h-11 px-4 font-semibold compact:h-7`}
        >
          {t("scene.to_analysis")}
        </button>
      </div>
    </div>
  );
}

interface SceneBoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}

/**
 * 청크를 못 받은 것과 렌더러를 못 만든 것을 함께 잡는다. Canvas 안의 오류도 R3F가 밖으로 던진다.
 * 다시 시도하려면 `key`를 바꿔 새로 만든다.
 */
export class SceneBoundary extends Component<
  SceneBoundaryProps,
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
