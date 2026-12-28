// 데모·E2E가 시험 기관 창을 열지 않고 휴대폰 본인확인을 마치는 데 쓰는 요청 본문과 결과 값(ADR-0631).
// 기관이 서명해 돌려주는 값과 같은 모양이다(services/identity-svc/scripts/mock-idv.mjs의 sealResult와 같은 HMAC). 비밀은 부르는 쪽이 메모리에서 넘긴다.
import { createHash, createHmac } from 'node:crypto';

/** 번호까지 확인해 가입·예매에 모두 쓰는 본인확인 목적 */
export const DEMO_VERIFICATION_START = Object.freeze({ purpose: 'CONTACT', next: '/my' });

/** 사람마다 하나인 합성 번호. 010-0000은 실제로 배정하지 않는 국번이라 누구의 번호도 아니다 */
export const demoPhoneOf = (person) => `0100000${String(createHash('sha256').update(`demo-phone:${person}`).digest().readUInt32BE(0) % 10_000).padStart(4, '0')}`;

/**
 * POST /v1/identity/verifications/{id}/result의 본문
 * @param {{ verificationId: string, person: string, idvSecret: string, phone?: string, nowMs?: number }} o idvSecret은 base64
 */
export function demoVerificationResult(o) {
  const value = { v: 1, tx: o.verificationId, outcome: 'VERIFIED', person: o.person, birth: '2000-01-01', phone: o.phone ?? demoPhoneOf(o.person), iat: o.nowMs ?? Date.now() };
  const result = Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  const mac = createHmac('sha256', Buffer.from(o.idvSecret, 'base64')).update(`peaket-test-idv-result:v1:${result}`).digest('base64url');
  return { providerResult: { verificationId: o.verificationId, result, mac } };
}

/** 구매 권한이 있고 본인확인의 유효기간도 남은 토큰인가 */
export const canEnterQueue = (scope) => {
  const scopes = String(scope ?? '').split(' ');
  return scopes.includes('ticket:buy') && !scopes.includes('idv:expired');
};
