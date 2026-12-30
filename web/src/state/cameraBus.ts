// UI에서 장면으로 가는 카메라 명령. 상태가 아니라 한 번의 명령이라 스토어에 넣지 않는다. 크기는 칸
// 수로만 보내고, 한 칸의 각도와 배율은 장면 쪽이 정한다. three를 가져오지 않는다.

export type CameraCommand =
  | { kind: "rotate"; azimuthSteps: number; lookDownSteps: number }
  | { kind: "zoom"; steps: number }
  | { kind: "reset" }
  | { kind: "top" };

type Listener = (command: CameraCommand) => void;

const listeners = new Set<Listener>();

export function sendCamera(command: CameraCommand): void {
  for (const listener of listeners) listener(command);
}

/** 등록을 푸는 함수를 돌려준다. */
export function onCamera(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
