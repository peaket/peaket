import { createHmac, timingSafeEqual } from 'node:crypto';
import { KST } from '../catalog/cards.ts';

// 휴대폰 본인확인(openapi /v1/identity/verifications*, docs/features/identity.md §5 '모의 기관과 기관 창 흐름').
// 기관 창은 정본의 모의 기관(services/identity-svc/scripts/mock-idv.mjs)이 그린다. 가짜 API는 그 결과 값을 identity-svc와 같은 규칙으로 읽는다:
// 시험 어댑터(openTestAgencyResult·TestVerificationProvider: 꼴·서명·건 ID·만든 지 10분·이름표), 유스케이스(confirm-verification.ts: 정리 중
// 계정, 기록 없는 REVERIFY, 만 나이 ageOnKst, 본인확인한 계정은 같은 사람만), 조회 기간(처리 중 10분, 확정 뒤 1일).
// 가짜 API만의 흉내: 다른 계정의 본인(409)은 이름표 'duplicate'다. 이 계정의 기록 이름표는 fan=member면 'tester-1'이다
const IDV_LABEL = 'peaket-test-idv-result:v1:';
const IDV_DEV_SECRET = 'peaket-test-verification-secret-v1';
/** 기관 결과와 본인확인 건을 쓸 수 있는 기간 */
export const IDV_TTL_MS = 10 * 60_000;
const IDV_FUTURE_SKEW_MS = 60_000;
const IDV_B64U = /^[A-Za-z0-9_-]+$/;
const IDV_MAC = /^[A-Za-z0-9_-]{43}$/;
const IDV_BIRTH = /^(\d{4})-(\d{2})-(\d{2})$/;
const IDV_OUTCOMES = ['VERIFIED', 'CANCELLED', 'FAILED', 'DOWN'];
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

export type AgencyResult = { outcome: 'CANCELLED' | 'FAILED' | 'DOWN' } | { outcome: 'VERIFIED'; person: string; birth?: string; phone?: string };

/** 모의 기관과 같은 비밀(PEAKET_TEST_VERIFICATION_SECRET, base64). 없으면 개발용 값 */
export function idvSecretFromEnv(raw = process.env.PEAKET_TEST_VERIFICATION_SECRET) {
  return raw ? Buffer.from(raw, 'base64') : Buffer.from(IDV_DEV_SECRET);
}

/**
 * 기관이 돌려준 값(verificationId·result·mac)을 시험 어댑터와 같은 규칙으로 읽는다. 어긋나면 FAILED
 */
export function readAgencyResult(f: Record<string, string>, id: string, now: number, secret: Uint8Array): AgencyResult {
  const failed: AgencyResult = { outcome: 'FAILED' };
  const result = f?.result;
  const mac = f?.mac;
  if (f?.verificationId !== id || typeof result !== 'string' || result.length > 2048 || !IDV_B64U.test(result) || typeof mac !== 'string' || !IDV_MAC.test(mac)) return failed;
  const want = createHmac('sha256', secret).update(IDV_LABEL + result).digest();
  const got = Buffer.from(mac, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return failed;
  let b: any;
  try {
    b = JSON.parse(Buffer.from(result, 'base64url').toString('utf8'));
  } catch {
    return failed;
  }
  if (typeof b !== 'object' || b === null || b.v !== 1 || !isText(b.tx, 64) || !IDV_OUTCOMES.includes(b.outcome)) return failed;
  if (typeof b.iat !== 'number' || !Number.isFinite(b.iat)) return failed;
  if ((b.person !== undefined && typeof b.person !== 'string') || (b.birth !== undefined && !(typeof b.birth === 'string' && IDV_BIRTH.test(b.birth))) || (b.phone !== undefined && !isText(b.phone, 32))) return failed;
  if (b.tx !== id) return failed;
  const age = now - b.iat;
  if (age > IDV_TTL_MS || age < -IDV_FUTURE_SKEW_MS) return failed;
  if (b.outcome !== 'VERIFIED') return { outcome: b.outcome };
  if (!isText(b.person, 64)) return failed;
  return { outcome: 'VERIFIED', person: b.person, ...(b.birth === undefined ? {} : { birth: b.birth }), ...(b.phone === undefined ? {} : { phone: b.phone }) };
}

/** 생년월일로 now의 한국 날짜 기준 만 나이. 있을 수 없는 날(달력에 없는 날, 1900년 전, 오늘 뒤)이면 null(identity-svc ageOnKst와 같다) */
export function ageOnKst(birth: string | undefined, now: number) {
  const m = birth === undefined ? null : IDV_BIRTH.exec(birth);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])] as const;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || y < 1900) return null;
  const today = new Date(now + KST);
  const [ty, tm, td] = [today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate()] as const;
  if (y > ty || (y === ty && (mo > tm || (mo === tm && d > td)))) return null;
  return ty - y - (tm < mo || (tm === mo && td < d) ? 1 : 0);
}


const PHONE = /^(010[0-9]{8}|01[16789][0-9]{7,8})$/;
/** 데모 계정에 등록한 휴대폰 번호(주문 연락처, ADR-0503). /__mock/state?phone=none이면 없음 */
export const DEMO_ACCOUNT_PHONE = '01012341234';
/** 기관 번호 → 계정 연락처 꼴(숫자만, 국내 휴대폰). identity-svc contactPhoneOf와 같다 */
export function contactPhoneOf(raw: unknown) {
  if (typeof raw !== 'string') return undefined;
  let d = raw.replace(/[^0-9+]/g, '');
  if (d.startsWith('+82')) d = `0${d.slice(3).replace(/^0/, '')}`;
  else if (d.startsWith('0082')) d = `0${d.slice(4).replace(/^0/, '')}`;
  d = d.replace(/[^0-9]/g, '');
  return PHONE.test(d) ? d : undefined;
}
