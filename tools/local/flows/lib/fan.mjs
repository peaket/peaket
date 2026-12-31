// 새 팬 하나를 만든다: 로그인(소셜 로그인 뒤 웹 서버가 부르는 gRPC) → 휴대폰 본인확인(시험 기관) → 가입 → 예매할 수 있는 새 세션.
// 소셜 로그인 제공자와 본인확인 기관의 창만 건너뛰고 나머지는 진짜 경로다. 사람마다 계정·기기·번호가 새것이라 되풀이해 돌려도 걸리지 않는다.
import { randomBytes, randomInt } from 'node:crypto';
import { createSession, issueFanReauthToken } from '../../demo-auth.mjs';
import { canEnterQueue, DEMO_VERIFICATION_START, demoVerificationResult } from '../../demo-verify.mjs';
import { Client } from './http.mjs';
import { URLS } from './stage.mjs';

const PROVIDER = 'KAKAO';

/** 토큰의 본문. 서명은 서버가 본다 */
export const claimsOf = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));

const fanCookies = (session) => ({ '__Secure-peaket_at': session.access_token, '__Secure-peaket_rt': session.refresh_token });
const staffCookies = (session) => ({ '__Secure-peaket_staff_at': session.access_token, '__Secure-peaket_staff_rt': session.refresh_token });

/** 시험 사람 하나. 010-0000은 배정하지 않는 국번이라 누구의 번호도 아니다 */
export function newPerson(label, provider = PROVIDER) {
  const tag = randomBytes(5).toString('hex');
  return {
    key: `flow-${label}-${tag}`,
    provider,
    providerUserId: `flow-${label}-${tag}`,
    email: `flow-${label}-${tag}@example.test`,
    nickname: `흐름${tag.slice(0, 6)}`,
    phone: `0100000${String(randomInt(10_000)).padStart(4, '0')}`,
    deviceId: randomBytes(16).toString('base64url'),
  };
}

const grpcPortOf = (stage) => ({ grpcPort: Number(stage.env('identity').PEAKET_GRPC_PORT) });

/** 휴대폰 본인확인. 팬과 현장 스태프가 같은 경로를 쓴다 */
async function verifyPhone(stage, client, person) {
  const { body } = await client.call('본인확인 시작', 'POST /v1/identity/verifications', { body: DEMO_VERIFICATION_START, expected: [201] });
  const result = demoVerificationResult({ verificationId: body.verificationId, person: person.key, phone: person.phone, idvSecret: stage.secrets.idvSecret });
  const done = await client.call('본인확인 결과', `POST /v1/identity/verifications/${body.verificationId}/result`, { body: result });
  if (done.body.status !== 'VERIFIED') throw new Error(`본인확인이 끝나지 않았습니다(${done.body.status})`);
}

/**
 * 예매할 수 있는 새 팬
 * @param {{ provider?: string, phone?: string }} [o] phone은 정해진 번호가 필요할 때만 준다. 없으면 무작위다
 * @returns {Promise<{ person: ReturnType<typeof newPerson>, accountId: string, sessionId: string, client: Client }>}
 */
export async function createFan(stage, label = 'fan', { provider, phone } = {}) {
  const person = { ...newPerson(label, provider), ...(phone === undefined ? {} : { phone }) };
  const client = new Client({ base: URLS.fanApi, origin: URLS.web, refreshPath: '/v1/identity/access-tokens' });
  const login = async () => {
    const session = await createSession({ ...person, kind: 'fan' }, grpcPortOf(stage));
    client.setCookies(fanCookies(session));
    return session;
  };
  await login();
  await verifyPhone(stage, client, person);
  await client.call('가입', 'POST /v1/identity/signup-completions', {
    body: { ageOver14: true, consents: { terms: true, privacy: true, marketing: false, phone: true }, nickname: person.nickname },
  });
  // 가입 전에 받은 토큰에는 구매 권한이 없다
  const session = await login();
  if (!canEnterQueue(claimsOf(session.access_token).scope)) throw new Error('가입한 팬의 토큰에 구매 권한이 없습니다');
  return { person, accountId: session.account_id, sessionId: session.session_id, client };
}

/**
 * 이미 정한 사람으로 소셜 로그인만 한다. 처음 보는 사람이면 본인확인도 가입도 하지 않은 새 계정이 된다
 * @param {ReturnType<typeof newPerson>} person
 */
export async function loginFan(stage, person) {
  const client = new Client({ base: URLS.fanApi, origin: URLS.web, refreshPath: '/v1/identity/access-tokens' });
  const session = await createSession({ ...person, kind: 'fan' }, grpcPortOf(stage));
  client.setCookies(fanCookies(session));
  return { person, accountId: session.account_id, sessionId: session.session_id, client };
}

/**
 * 팬 재인증 토큰(예매 취소·입장용 휴대폰 바꾸기 등). 한 번만 쓸 수 있어 요청마다 새로 받는다
 * @param {'TICKET_CANCEL' | 'DEVICE_KEY_ISSUE' | 'TICKET_TRANSFER' | string} operation
 */
export function reauthFan(stage, fan, operation) {
  return issueFanReauthToken({ sessionId: fan.sessionId, accountId: fan.accountId, provider: fan.person.provider, providerUserId: fan.person.providerUserId, operation }, grpcPortOf(stage));
}

/** 현장 스태프 계정. 팬 계정과 분리돼 있고 스태프 화면의 출처만 쓴다(ADR-0490) */
export async function createStaffAccount(stage, label = 'staff') {
  const person = newPerson(label);
  const session = await createSession({ ...person, kind: 'staff' }, grpcPortOf(stage));
  const client = new Client({ base: URLS.staffApi, origin: URLS.staffWeb, refreshPath: '/v1/staff/identity/access-tokens', cookies: staffCookies(session) });
  await verifyPhone(stage, client, person);
  return { person, accountId: session.account_id, sessionId: session.session_id, client };
}
