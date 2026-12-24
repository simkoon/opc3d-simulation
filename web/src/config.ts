// 빌드 시점 설정. vite.config.ts가 `define`으로 넣는 상수를 한 곳에서 내보낸다.

/** vite.config.ts가 정한다. https 주소이거나 빈 문자열이다. */
declare const __VERIFICATION_DOC_URL__: string;

/**
 * 헤더의 "검증 근거 보기" 링크가 가리킬 주소(README의 Validation 절).
 * 빌드에서 주소를 정하지 못했으면 빈 문자열이고 링크는 그려지지 않는다.
 */
export const VERIFICATION_DOC_URL: string =
  typeof __VERIFICATION_DOC_URL__ === "string" ? __VERIFICATION_DOC_URL__ : "";
