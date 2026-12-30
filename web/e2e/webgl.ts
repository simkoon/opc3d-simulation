import type { Page } from "@playwright/test";

/** 페이지를 열기 전에 부른다. 아직 아무것도 막지 않는다. */
export async function blockWebGL(_page: Page): Promise<void> {}
