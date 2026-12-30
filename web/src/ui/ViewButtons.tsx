// 시점 버튼(02.1-UI-SPEC "Camera and Input"). 끌기와 핀치를 대신하는 길이다(WCAG 2.5.7). 장면 상자의
// 아래 줄 오른쪽에, 600px보다 좁으면 캔버스 아래 한 줄로 놓고(자리는 SceneScreen이 정한다), 버튼은 명령만
// 보낸다. `scene/`을 가져오지 않는다.

import type { ReactNode } from "react";
import { t } from "../i18n/t";
import { type CameraCommand, sendCamera } from "../state/cameraBus";
import { levelOf } from "../state/viewState";
import { useSimStore } from "../store/simStore";
import {
  HomeIcon,
  RotateLeftIcon,
  RotateRightIcon,
  TopViewIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "./icons";
import { focusRing } from "./ParamRow";

interface ViewButton {
  testId: string;
  label:
    | "camera.left"
    | "camera.right"
    | "camera.zoom_in"
    | "camera.zoom_out"
    | "camera.reset"
    | "camera.top";
  command: CameraCommand;
  icon: ReactNode;
}

const BUTTONS: ViewButton[] = [
  {
    testId: "rotate-left",
    label: "camera.left",
    command: { kind: "rotate", azimuthSteps: -1, lookDownSteps: 0 },
    icon: <RotateLeftIcon />,
  },
  {
    testId: "rotate-right",
    label: "camera.right",
    command: { kind: "rotate", azimuthSteps: 1, lookDownSteps: 0 },
    icon: <RotateRightIcon />,
  },
  {
    testId: "zoom-in",
    label: "camera.zoom_in",
    command: { kind: "zoom", steps: 1 },
    icon: <ZoomInIcon />,
  },
  {
    testId: "zoom-out",
    label: "camera.zoom_out",
    command: { kind: "zoom", steps: -1 },
    icon: <ZoomOutIcon />,
  },
  {
    testId: "view-reset",
    label: "camera.reset",
    command: { kind: "reset" },
    icon: <HomeIcon />,
  },
];

/** 납작한 물체를 보는 단계에서만 있다. */
const TOP: ViewButton = {
  testId: "view-top",
  label: "camera.top",
  command: { kind: "top" },
  icon: <TopViewIcon />,
};

export function ViewButtons({ row = false }: { row?: boolean }) {
  const level = useSimStore((s) => levelOf(s.view.at));
  const buttons =
    level === "pattern" || level === "mask" ? [...BUTTONS, TOP] : BUTTONS;
  return (
    // biome-ignore lint/a11y/useSemanticElements: fieldset은 폼 묶음이다. 여기는 버튼의 묶음이다.
    <div
      role="group"
      aria-label={t("camera.group")}
      data-testid="view-buttons"
      data-lift-labels=""
      // 좁거나 터치인 화면에서는 두 칸씩 쌓아 장면의 왼쪽 아래를 비운다.
      // `w-max`가 없으면 아래 줄이 좁을 때 칸이 44px보다 눌린다.
      className={`pointer-events-auto w-max gap-1 compact:flex ${
        row ? "flex" : "grid grid-cols-2 justify-self-end"
      }`}
    >
      {buttons.map(({ testId, label, command, icon }) => (
        <button
          key={testId}
          type="button"
          data-testid={testId}
          aria-label={t(label)}
          title={t(label)}
          onClick={() => sendCamera(command)}
          className={`press inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-sm border border-line bg-overlay-chip p-0 text-ink hover:bg-raised compact:h-7 compact:w-7 ${focusRing}`}
        >
          {icon}
        </button>
      ))}
    </div>
  );
}
