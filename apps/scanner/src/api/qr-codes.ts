// 카메라로 읽은 글자에서 부스 코드와 기기 등록 코드를 꺼낸다(offline-gate §6.1·§9.1). 모양이 틀리면 undefined다.
import { enrollmentCodeFromHash } from './enrollment-link.ts';

/** 혼동 글자 I·O·0·1을 뺀 32글자 가운데 8자 */
const BOOTH_CODE = /^[A-HJ-NP-Z2-9]{8}$/;
/** 등록 코드는 하이픈·공백을 빼고 12자다 */
const ENROLLMENT_CODE = /^[A-Z0-9]{12}$/i;

export function boothCodeFromQr(raw: string): string | undefined {
  return BOOTH_CODE.test(raw) ? raw : undefined;
}

/** 관제 콘솔이 만든 등록 주소(`…/enroll#code=`)나 코드 글자 그대로를 받는다 */
export function enrollmentCodeFromQr(raw: string): string | undefined {
  const hashAt = raw.indexOf('#');
  const code = hashAt === -1 ? raw : enrollmentCodeFromHash(raw.slice(hashAt));
  if (code === undefined) return undefined;
  return ENROLLMENT_CODE.test(code.replace(/[-\s]/g, '')) ? code : undefined;
}
