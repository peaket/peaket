// 호스트 개발 스택(dev-stack.mjs)이 결제사 시험 키로 결제를 어떻게 띄울지 정한다. 순수 함수만 둔다(시험이 바로 부른다).
// 결제창은 브라우저가 진짜 결제사의 스크립트로 연다. 그래서 포트원 회차에 결제사 흉내의 채널 값을 주면 결제창이 열리지 않는다(2026-12-28).

import { createHash } from 'node:crypto';

const PORTONE_API_URL = 'https://api.portone.io';
/** 포트원 결제 설정. 넷이 함께 있어야 켠다(services/payment-svc/src/config.ts loadPortoneGatewayConfig와 같은 규칙) */
export const PORTONE_KEYS = Object.freeze(['PEAKET_PG_PORTONE_SECRET', 'PEAKET_PG_PORTONE_STORE_ID', 'PEAKET_PG_PORTONE_CHANNEL_KEY', 'PEAKET_PG_PORTONE_WEBHOOK_SECRET']);
/** 채널 키마다 실제로 결제를 처리하는 하위 결제사(JSON, 선택) */
export const PORTONE_PROVIDERS_KEY = 'PEAKET_PG_PORTONE_CHANNEL_PROVIDERS';
/** 포트원 시험 키가 있을 때 포트원으로 결제하는 회차: 추가 공연 '한여름 밤의 꿈'(dev-content.mjs) */
export const LOCAL_PORTONE_EVENT_ID = 'e0000002-0000-4000-8000-000000000002';
/** 늘 흉내 결제사로 결제하는 회차: 추가 공연 '겨울밤 재즈 클럽'(dev-content.mjs). 토스·포트원 시험 키가 있어도 결제창이 바로 지나가고 가상계좌도 고를 수 있다 */
export const LOCAL_SIMULATOR_EVENT_ID = 'e0000006-0000-4000-8000-000000000006';
const TOSS_KEY = /^(?:test|live)_g?[sc]k_/;

/** 시험 키 파일(pg-secrets..env)을 읽는다. 이름이 대문자·숫자·밑줄이 아니거나 값이 빈 줄은 버린다 */
export function parsePgSecrets(text) {
  const out = {};
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(raw.trim());
    if (!m) continue;
    const value = m[2].replace(/^(["'])(.*)\1$/, '$2');
    if (value !== '') out[m[1]] = value;
  }
  return out;
}

/** 포트원 시험 결제를 켤 수 있는가. 값이 하나도 없으면 까닭 없이 끄고, 틀렸으면 까닭을 준다(값은 싣지 않는다) */
export function portoneTestKeys(secrets) {
  const missing = PORTONE_KEYS.filter((k) => !secrets[k]);
  if (missing.length === PORTONE_KEYS.length) return { ready: false };
  if (missing.length > 0) return { ready: false, reason: `${missing.join('·')}이 없다` };
  if (TOSS_KEY.test(secrets.PEAKET_PG_PORTONE_SECRET)) {
    return { ready: false, reason: 'PEAKET_PG_PORTONE_SECRET에 토스페이먼츠 키가 들어 있다. 포트원 관리자 콘솔에서 발급한 V2 API Secret을 넣는다' };
  }
  return { ready: true };
}

/** payment-svc에 덧붙일 환경 값. 결제는 진짜 포트원으로 보내고, 지급대행은 결제사 흉내(simulator)에 남긴다. 켤 수 없으면 비었다 */
export function localPortoneEnv(secrets, simulator) {
  if (!portoneTestKeys(secrets).ready) return {};
  const names = secrets[PORTONE_PROVIDERS_KEY] ? [...PORTONE_KEYS, PORTONE_PROVIDERS_KEY] : PORTONE_KEYS;
  return {
    ...Object.fromEntries(names.map((k) => [k, secrets[k]])),
    PEAKET_PG_PORTONE_URL: PORTONE_API_URL,
    PEAKET_PAYOUT_PORTONE_URL: simulator.url,
    PEAKET_PAYOUT_PORTONE_SECRET: simulator.secret,
  };
}

/**
 * 토스 지급대행(파트너에게 정산금을 보내는 기능)을 결제사 흉내에 붙이는 값. 결제가 진짜 토스 시험 키를 써도 지급대행은 늘 흉내로 간다.
 * 본문을 잠그는 보안 키는 흉내 서버의 시험 키에서 만들어, 두 서버가 같은 값을 갖고 비밀 파일에 칸을 더하지 않는다.
 */
export function localTossPayoutEnv(simulator) {
  const securityKey = createHash('sha256').update(`toss-payout:${simulator.secret}`).digest('hex');
  return {
    payment: {
      PEAKET_PG_TOSS_PAYOUT_BASE_URL: simulator.url,
      ...Object.fromEntries(['STANDARD', 'ESCROW'].flatMap((store) => [
        [`PEAKET_PG_TOSS_PAYOUT_SECRET_KEY_${store}`, simulator.secret],
        [`PEAKET_PG_TOSS_PAYOUT_SECURITY_KEYS_${store}`, securityKey],
      ])),
    },
    simulator: { PG_SIMULATOR_TOSS_SECURITY_KEY: securityKey },
  };
}

/** 가상계좌 번호를 잠그는 키. 이 값이 없으면 가상계좌를 받는 회차의 주문서에도 가상계좌가 나오지 않는다. 서버를 다시 켜도 앞서 잠근 번호를 열도록 늘 같은 값을 만든다 */
export function localVirtualAccountEnv(simulator) {
  return { PEAKET_PAYMENT_VA_FIELD_KEY: createHash('sha256').update(`payment-va:${simulator.secret}`).digest('base64') };
}

/**
 * 회차 결제사 지정을 맞추는 SQL. core의 event가 원본이고 payment의 event_pg_config가 사본이다. 지정이 없는 회차는 그대로 둔다(플랫폼 기본값인 토스로 간다).
 * 흉내 결제사는 core가 모르는 값이라 사본에만 쓴다. core는 더 늦은 시각의 지정만 덮으므로, 앞선 시각으로 적어 둬야 다음 날에도 흉내로 남는다.
 */
export function localPgAssignmentSql(portoneReady) {
  const primary = (id) => (portoneReady ? `case when ${id} = '${LOCAL_PORTONE_EVENT_ID}'::uuid then 'PORTONE' else 'TOSS' end` : `'TOSS'`);
  return {
    core: `update event set pg_primary = ${primary('id')}, pg_fallback = null where pg_primary is not null`,
    payment: `update event_pg_config set pg_primary = ${primary('event_id')}, pg_fallback = null, updated_at = now() where pg_primary <> 'SIMULATOR';
insert into event_pg_config (event_id, pg_primary, pg_fallback, updated_at) values ('${LOCAL_SIMULATOR_EVENT_ID}', 'SIMULATOR', null, now()) on conflict (event_id) do update set pg_primary = 'SIMULATOR', pg_fallback = null;
update event_pg_config set updated_at = now() + interval '365 days' where pg_primary = 'SIMULATOR'`,
  };
}
