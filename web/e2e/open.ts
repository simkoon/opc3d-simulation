import type { Page } from "@playwright/test";

// 2D 분석 화면의 주소를 짓는 한 곳이다. 앱의 첫 화면은 3D 장면이라(D-26) 2D 요소를 보는 spec은
// 여기를 거쳐 연다. 주소에 붙이는 2D 키는 이 파일에만 적는다.

/**
 * 앱의 상대 주소를 2D 화면의 주소로 바꾼다. 쿼리 끝(`#` 앞)에 2D 키를 더한다. 이미 `screen` 키가
 * 있는 주소는 그대로다.
 */
export function analysis(address = "./"): string {
  const hashAt = address.indexOf("#");
  const path = hashAt < 0 ? address : address.slice(0, hashAt);
  const hash = hashAt < 0 ? "" : address.slice(hashAt);
  const queryAt = path.indexOf("?");
  if (queryAt >= 0 && new URLSearchParams(path.slice(queryAt)).has("screen")) {
    return address;
  }
  return `${path}${queryAt < 0 ? "?" : "&"}screen=2d${hash}`;
}

/** 쿼리 없는 2D 주소 */
export const ANALYSIS = analysis();

/** 2D 화면을 연다. */
export function openAnalysis(page: Page, address = "./") {
  return page.goto(analysis(address));
}
