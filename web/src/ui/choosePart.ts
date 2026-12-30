// 부품을 골랐을 때 카메라가 하는 일. 라벨 버튼과 3D 형상이 같은 길을 쓴다. `scene/`을 가져오지 않는다.

import { sendCamera } from "../state/cameraBus";
import { type PartId, stationOfPart } from "../state/parts";
import { useSimStore } from "../store/simStore";

/**
 * 부품의 정거장으로 간다. 이미 그곳을 보고 있으면 처음 시점으로 돌아온다. 누르면서 멈춘 이동이나 돌려 둔
 * 시점이 남지 않는다.
 */
export function goToPart(id: PartId): void {
  const station = stationOfPart(id);
  const { view, goTo } = useSimStore.getState();
  if (view.at === station) sendCamera({ kind: "reset" });
  else goTo(station);
}
