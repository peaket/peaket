// 호스트 개발 스택이 결제사 시험 키를 읽어 어느 결제사를 켜고 회차에 무엇을 지정하는지(local-pg.mjs) 본다(2026-12-28).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOCAL_PORTONE_EVENT_ID, localPgAssignmentSql, localPortoneEnv, localTossPayoutEnv, localVirtualAccountEnv, parsePgSecrets, portoneTestKeys } from './local-pg.mjs';

const TOSS = { PEAKET_PG_TOSS_SECRET_KEY: 'test_sk_a', PEAKET_PG_TOSS_CLIENT_KEY: 'test_ck_a' };
const PORTONE = {
  PEAKET_PG_PORTONE_SECRET: 'v2-secret',
  PEAKET_PG_PORTONE_STORE_ID: 'store-1',
  PEAKET_PG_PORTONE_CHANNEL_KEY: 'channel-key-1',
  PEAKET_PG_PORTONE_WEBHOOK_SECRET: 'whsec_1',
};
const SIM = { url: 'http://127.0.0.1:28085', secret: 'sim_sk_x' };

test('LCH-150 로컬 결제사 ① 키 파일은 BOM·CRLF·따옴표·주석을 견디고 빈 값은 싣지 않는다', () => {
  assert.deepEqual(parsePgSecrets('\uFEFF# 주석\r\nPEAKET_A = "x=y"\r\nPEAKET_B=\r\n소문자=1\r\nPEAKET_C=\'z\''), { PEAKET_A: 'x=y', PEAKET_C: 'z' });
});

test('LCH-150 로컬 결제사 ② 포트원 값 넷이 모두 있으면 켜고, 하나도 없으면 조용히 끈다', () => {
  assert.deepEqual(portoneTestKeys({ ...TOSS, ...PORTONE }), { ready: true });
  assert.deepEqual(portoneTestKeys(TOSS), { ready: false });
});

test('LCH-150 로컬 결제사 ③ 일부만 있으면 끄고 빠진 이름을 알린다', () => {
  const { PEAKET_PG_PORTONE_WEBHOOK_SECRET: _w, ...partial } = PORTONE;
  assert.deepEqual(portoneTestKeys(partial), { ready: false, reason: 'PEAKET_PG_PORTONE_WEBHOOK_SECRET이 없다' });
});

test('LCH-150 로컬 결제사 ④ 포트원 시크릿 칸에 토스 키가 들어 있으면 끄고, 까닭에 값을 싣지 않는다', () => {
  const r = portoneTestKeys({ ...TOSS, ...PORTONE, PEAKET_PG_PORTONE_SECRET: 'test_sk_a' });
  assert.equal(r.ready, false);
  assert.match(r.reason, /PEAKET_PG_PORTONE_SECRET에 토스페이먼츠 키가 들어 있다/);
  assert.doesNotMatch(r.reason, /test_sk_a/);
});

test('LCH-150 로컬 결제사 ⑤ 켜면 결제는 진짜 포트원으로, 지급대행은 결제사 흉내로 보낸다', () => {
  assert.deepEqual(localPortoneEnv({ ...TOSS, ...PORTONE }, SIM), {
    ...PORTONE,
    PEAKET_PG_PORTONE_URL: 'https://api.portone.io',
    PEAKET_PAYOUT_PORTONE_URL: 'http://127.0.0.1:28085',
    PEAKET_PAYOUT_PORTONE_SECRET: 'sim_sk_x',
  });
});

test('LCH-150 로컬 결제사 ⑥ 채널의 하위 결제사 표가 있으면 함께 넘기고, 켜지 않으면 흉내 설정을 그대로 둔다', () => {
  const providers = '{"channel-key-1":"KCP_V2"}';
  assert.equal(localPortoneEnv({ ...PORTONE, PEAKET_PG_PORTONE_CHANNEL_PROVIDERS: providers }, SIM).PEAKET_PG_PORTONE_CHANNEL_PROVIDERS, providers);
  assert.deepEqual(localPortoneEnv(TOSS, SIM), {});
});

test('LCH-150 로컬 결제사 ⑧ 토스 지급대행은 두 상점 모두 결제사 흉내로 보내고, 두 서버가 같은 보안 키를 갖는다', () => {
  const { payment, simulator } = localTossPayoutEnv(SIM);
  const key = simulator.PG_SIMULATOR_TOSS_SECURITY_KEY;
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.deepEqual(payment, {
    PEAKET_PG_TOSS_PAYOUT_BASE_URL: 'http://127.0.0.1:28085',
    PEAKET_PG_TOSS_PAYOUT_SECRET_KEY_STANDARD: 'sim_sk_x',
    PEAKET_PG_TOSS_PAYOUT_SECURITY_KEYS_STANDARD: key,
    PEAKET_PG_TOSS_PAYOUT_SECRET_KEY_ESCROW: 'sim_sk_x',
    PEAKET_PG_TOSS_PAYOUT_SECURITY_KEYS_ESCROW: key,
  });
});

test('LCH-150 로컬 결제사 ⑥-1 가상계좌 번호를 잠그는 32바이트 키를 늘 같은 값으로 준다', () => {
  const { PEAKET_PAYMENT_VA_FIELD_KEY: key } = localVirtualAccountEnv(SIM);
  assert.equal(Buffer.from(key, 'base64').length, 32);
  assert.equal(localVirtualAccountEnv(SIM).PEAKET_PAYMENT_VA_FIELD_KEY, key);
  assert.notEqual(localVirtualAccountEnv({ ...SIM, secret: 'other' }).PEAKET_PAYMENT_VA_FIELD_KEY, key);
});

test('LCH-150 로컬 결제사 ⑦ 원본(core)과 사본(payment)에 같은 지정을 쓴다: 포트원이 켜지면 한 회차만 PORTONE이다', () => {
  const on = localPgAssignmentSql(true);
  const pick = `case when %ID% = '${LOCAL_PORTONE_EVENT_ID}'::uuid then 'PORTONE' else 'TOSS' end`;
  assert.ok(on.core.includes(`update event set pg_primary = ${pick.replace('%ID%', 'id')}, pg_fallback = null`));
  assert.ok(on.payment.includes(`update event_pg_config set pg_primary = ${pick.replace('%ID%', 'event_id')}, pg_fallback = null`));
  const off = localPgAssignmentSql(false);
  for (const sql of [off.core, off.payment]) {
    assert.match(sql, /pg_primary = 'TOSS', pg_fallback = null/);
    assert.doesNotMatch(sql, /PORTONE/);
  }
});
