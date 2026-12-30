// DOM 라벨을 장면의 점에 붙인다(D-37). 프레임을 그릴 때마다 점을 투영해 등록된 요소의 자리만 쓴다. React
// 상태를 바꾸지 않는다. 같은 상자에 `data-avoid-labels`가 붙은 겹침이 있으면 라벨을 그 아래로 내리고,
// `data-lift-labels`가 붙은 겹침(표시 토글, 시점 버튼)이 있으면 그 위로 올린다.
//
// 치수 라벨은 `style.transform`으로 점 위에 선다. 부품 라벨(`callout`)은 점에서 정한 만큼 떨어져 서고
// 지시선이 점까지 간다. 부품 라벨은 `style.translate`를 써서 누름의 `transform`과 겹치지 않는다.
//
// 점이 장면 밖이거나 겹침 밑에 깔린 부품 라벨은 왼쪽 가장자리의 한 묶음이다(D-42 L7). 겹침은 위의 두
// 표식과 `data-hides-anchor`(다음 축척 버튼)이고, 겹침과 상자 가장자리 사이의 8px 틈도 밑으로 센다. 빛의
// 순서로 위에서부터 서고, `data-docked`에 상자의 가운데에서 본 점의 쪽을 적는다. 모양과 화살표는 `ui/`가
// 그 속성을 따른다. 지시선은 없다. 묶을지는 점과 겹침의 자리만 보고 정한다. 라벨 자신의 자리를 보면
// 묶였다 풀리기를 되풀이해 프레임이 쉬지 않는다.

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { Vector3 } from "three";
import { getLabels, type LabelElement, onLabels } from "../state/labels";
import {
  clampCenter,
  clearOf,
  dockDirection,
  dockStack,
  freeY,
  outsideBox,
  projectPoint,
  underCover,
} from "./project";

export interface Anchor {
  id: string;
  position: [number, number, number];
  /** 라벨의 왼쪽 끝을 점의 오른쪽에 둔다. 없으면 라벨의 가운데가 점이다. */
  align?: "start";
  /**
   * 점에서 떨어뜨려 두고 지시선(`<id>-leader`)을 긋는다. `side`는 점의 어느 쪽인지, `dx`는 점에서
   * 라벨의 가까운 끝까지, `dy`는 아래로 옮기는 px다. 점이 상자 밖이어도 라벨은 상자 안에 남는다.
   */
  callout?: { side: "left" | "right"; dx: number; dy: number };
}

/** 점의 오른쪽에 두는 라벨과 점 사이 */
const START_GAP_PX = 6;

/** 묶음의 왼쪽 끝. 축척 배지와 같은 열이다(겹침은 모서리에서 8px 안쪽). */
const DOCK_LEFT_PX = 8;

/** 묶음의 칸 사이, 열 사이, 겹침과의 사이 */
const DOCK_GAP_PX = 4;

/** 겹침이 상자의 모서리에서 떨어진 거리. 이 틈에 든 점도 겹침 밑으로 센다. */
const COVER_INSET_PX = 8;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 장면 상자 안의 겹침이 차지한 자리. 다른 겹침 안에 있을 수 있어 화면 좌표로 잰다. */
function covers(host: HTMLElement, selector: string): Rect[] {
  const outer = host.getBoundingClientRect();
  return [...host.querySelectorAll<HTMLElement>(selector)].map((element) => {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left - outer.left - host.clientLeft,
      top: rect.top - outer.top - host.clientTop,
      width: rect.width,
      height: rect.height,
    };
  });
}

const show = (element: LabelElement, visible: boolean) => {
  element.style.visibility = visible ? "visible" : "hidden";
};

export function LabelProjector({ anchors }: { anchors: readonly Anchor[] }) {
  const invalidate = useThree((s) => s.invalidate);
  const point = useRef(new Vector3());
  const scratch = useRef(new Vector3());

  // 카메라가 쉬는 중에 라벨이나 자리가 생기면 한 프레임을 더 그린다.
  useEffect(() => onLabels(() => invalidate()), [invalidate]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 자리의 목록이 바뀌면 다시 그린다.
  useEffect(() => invalidate(), [anchors, invalidate]);

  // 컨트롤의 갱신(우선순위 -1) 다음, 그리기 직전이다.
  useFrame(({ camera, size, gl }) => {
    camera.updateMatrixWorld();
    const labels = getLabels();
    // 캔버스를 감싼 장면 상자. 겹침을 여기에서 찾는다.
    const host = gl.domElement.closest<HTMLElement>("[data-label-host]");
    if (!host) return;
    const avoids = covers(host, "[data-avoid-labels]");
    const lifts = covers(host, "[data-lift-labels]");
    /** 먼저 선 라벨(묶음, 치수 라벨). 뒤에 서는 라벨이 비켜 선다. */
    const taken: Rect[] = [];
    const covered = [...avoids, ...lifts];
    const project = (anchor: Anchor) =>
      projectPoint(
        point.current.set(...anchor.position),
        camera,
        size.width,
        size.height,
        scratch.current,
      );

    const callouts = anchors.flatMap((anchor) => {
      const { callout, id } = anchor;
      const element = labels.get(id);
      if (!callout || !(element instanceof HTMLElement)) return [];
      return [{ id, element, callout, at: project(anchor) }];
    });
    // 점이 장면 밖이거나 겹침 밑인 라벨이 묶인다.
    const hiding = [...covered, ...covers(host, "[data-hides-anchor]")];
    const off = callouts.filter(
      (c) =>
        outsideBox(c.at, size.width, size.height) ||
        underCover(c.at, hiding, size.width, size.height, COVER_INSET_PX),
    );
    // 크기를 재기 전에 속성을 쓴다. 묶인 모양은 굵기와 화살표가 달라 너비가 바뀐다.
    for (const { id, element, at } of callouts) {
      if (off.some((c) => c.id === id)) {
        const towards = dockDirection(at, size.width, size.height);
        if (element.dataset.docked !== towards)
          element.dataset.docked = towards;
      } else if (element.dataset.docked !== undefined) {
        delete element.dataset.docked;
      }
    }

    // 묶음이 먼저 자리를 잡는다. 자리 목록의 순서(빛의 순서)다.
    const sizes = off.map(({ element }) => ({
      width: element.offsetWidth,
      height: element.offsetHeight,
    }));
    const columnWidth = Math.max(0, ...sizes.map((b) => b.width));
    const inColumn = (r: Rect) =>
      r.left < DOCK_LEFT_PX + columnWidth && r.left + r.width > DOCK_LEFT_PX;
    // 위의 겹침(축척 배지) 바로 아래에서 시작해 아래의 겹침(표시 토글)에 닿기 전에 열을 바꾼다.
    const start = Math.max(
      DOCK_LEFT_PX,
      ...avoids
        .filter((r) => inColumn(r) && r.top < size.height / 2)
        .map((r) => r.top + r.height + DOCK_GAP_PX),
    );
    const end = Math.min(
      size.height - DOCK_GAP_PX,
      ...lifts.filter(inColumn).map((r) => r.top - DOCK_GAP_PX),
    );
    const docked: Rect[] = dockStack(
      sizes.map((b) => b.height),
      start,
      end,
      DOCK_GAP_PX,
    ).map(({ column, y }, i) => ({
      left: DOCK_LEFT_PX + column * (columnWidth + DOCK_GAP_PX),
      top: y - sizes[i].height / 2,
      ...sizes[i],
    }));
    taken.push(...docked);
    for (const [i, { id, element, at }] of off.entries()) {
      element.style.translate = `${docked[i].left}px ${docked[i].top}px`;
      element.dataset.anchorX = at.x.toFixed(1);
      element.dataset.anchorY = at.y.toFixed(1);
      show(element, true);
      const leader = labels.get(`${id}-leader`);
      if (leader) show(leader, false);
    }

    for (const [id, element] of labels) {
      const anchor = anchors.find((a) => a.id === id);
      // 부품 라벨과 지시선은 아래에서 자리를 잡는다. 지시선은 그때까지 숨긴다.
      if (anchor?.callout) continue;
      const at = anchor && project(anchor);
      // 자리가 없거나, 카메라 뒤이거나, 상자 밖이면 숨긴다.
      if (
        !(element instanceof HTMLElement) ||
        !at?.visible ||
        at.x < 0 ||
        at.x > size.width ||
        at.y < 0 ||
        at.y > size.height
      ) {
        show(element, false);
        continue;
      }
      // 좁은 상자에서 글자가 옆으로 잘리지 않게 한다.
      const shift =
        anchor?.align === "start" ? element.offsetWidth / 2 + START_GAP_PX : 0;
      const box = {
        width: element.offsetWidth,
        height: element.offsetHeight,
      };
      const x = clampCenter(at.x + shift, box.width, size.width);
      // 위쪽의 겹침(축척 배지, 상태 칩, 가운데의 말)은 위에서부터 차례로 피하고, 아래의 겹침은 그 위로
      // 올린다.
      let y = at.y;
      for (const avoid of avoids) y = clearOf(x, y, box, avoid);
      for (const lift of lifts) y = clearOf(x, y, box, lift, true);
      // 묶음에 닿으면 겹침까지 함께 피하는 가장 가까운 자리로 간다.
      if (docked.length > 0) {
        y = freeY(x, y, box, [...covered, ...docked], size.height) ?? y;
      }
      element.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
      show(element, true);
      taken.push({ left: x - box.width / 2, top: y - box.height / 2, ...box });
    }

    // 묶이지 않은 부품 라벨은 점의 옆에 선다.
    for (const { id, element, callout, at } of callouts) {
      if (off.some((c) => c.id === id)) continue;
      const wanted = at.y + callout.dy;
      const box = {
        width: element.offsetWidth,
        height: element.offsetHeight,
      };
      const away = callout.side === "right" ? 1 : -1;
      const beside = (side: number) =>
        clampCenter(
          at.x + side * (callout.dx + box.width / 2),
          box.width,
          size.width,
        );
      // 좁은 화면에서 그 열이 다 차면 점의 반대쪽, 그다음 상자의 양 끝에서 빈 자리를 찾는다.
      let x = beside(away);
      let y = clampCenter(wanted, box.height, size.height);
      for (const column of [
        x,
        beside(-away),
        clampCenter(0, box.width, size.width),
        clampCenter(size.width, box.width, size.width),
      ]) {
        const free = freeY(
          column,
          wanted,
          box,
          [...covered, ...taken],
          size.height,
        );
        if (free === null) continue;
        x = column;
        y = free;
        break;
      }
      const rect = { left: x - box.width / 2, top: y - box.height / 2, ...box };
      taken.push(rect);
      element.style.translate = `${rect.left}px ${rect.top}px`;
      element.dataset.anchorX = at.x.toFixed(1);
      element.dataset.anchorY = at.y.toFixed(1);
      show(element, true);

      const leader = labels.get(`${id}-leader`);
      if (!leader) continue;
      // 지시선은 라벨의 점 쪽 끝에서 점까지다. 라벨이 점을 덮으면 긋지 않는다.
      const side = x >= at.x ? 1 : -1;
      const from = side === 1 ? rect.left : rect.left + rect.width;
      const reaches = (from - at.x) * side > 0;
      if (reaches) {
        leader.setAttribute("x1", String(at.x));
        leader.setAttribute("y1", String(at.y));
        leader.setAttribute("x2", String(from));
        leader.setAttribute("y2", String(y));
      }
      show(leader, reaches);
    }
  });
  return null;
}
