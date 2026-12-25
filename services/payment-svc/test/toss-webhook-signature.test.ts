// 토스 웹훅 서명(공식 문서 https://docs.tosspayments.com/reference/using-api/webhook-events 2026-12-24 확인).
// 서명 = HMAC-SHA256(보안 키 64자 글의 UTF-8 바이트, `{본문}:{전송 시각}`)의 base64, 머리는 `v1:` 뒤 값을 쉼표로 잇는다. 키는 시험용으로 만든 값이다.
import { fakeClock } from '@peaket/platform';
import { createHmac } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { loadTossGatewayConfig } from '../src/config.js';
import { TossPaymentGateway } from '../src/modules/payment/adapters/pg/toss-gateway.js';
import { ReceivePaymentWebhook } from '../src/modules/payment/application/receive-payment-webhook.js';
import { ReceiveSettlementWebhook } from '../src/modules/settlement/application/receive-settlement-webhook.js';
import { tossPayoutConfigured } from '../src/modules/settlement/domain/payout-adapters.js';

const NOW = Date.parse('2026-12-24T01:00:00.000Z');
const TIME = '2026-12-24T10:00:00+09:00';
/** 대문자가 섞인 64자 키 */
const KEY = 'AbCdEf0123456789'.repeat(4);
const OLD = '0f'.repeat(32);
const signed = (body: string, key: string, time = TIME) => createHmac('sha256', key).update(`${body}:${time}`).digest('base64');
const headers = (signature?: string, time: string | undefined = TIME) => ({
  'tosspayments-webhook-transmission-id': 'tx-1',
  ...(time === undefined ? {} : { 'tosspayments-webhook-transmission-time': time }),
  ...(signature === undefined ? {} : { 'tosspayments-webhook-signature': signature }),
});

describe('지급대행 웹훅의 보안 키', () => {
  test('J-T6 대문자가 섞인 보안 키도 받은 글 그대로 서명을 확인한다 [ASVS v5.0.0-11.4.1]', async () => {
    const config = tossPayoutConfigured({ PEAKET_PG_TOSS_PAYOUT_SECRET_KEY_STANDARD: 'test_sk_payout', PEAKET_PG_TOSS_PAYOUT_SECURITY_KEYS_STANDARD: `${KEY},${OLD}` })!;
    const invalid: unknown[] = [];
    const receiver = new ReceiveSettlementWebhook({ config, transport: {}, settlements: {}, store: {}, now: () => new Date(NOW), log: { webhookSignatureInvalid: (o: unknown) => void invalid.push(o) } } as never);
    // 받지 않는 사건이라 서명만 맞으면 IGNORED다
    const body = JSON.stringify({ eventType: 'escrow.changed', eventId: 'e-1' });
    expect(await receiver.receive(headers(`v1:${signed(body, KEY)}`), Buffer.from(body))).toBe('IGNORED');
    expect(await receiver.receive(headers(`v1:${signed(body, KEY.toLowerCase())}`), Buffer.from(body))).toBe('REJECTED');
    expect(invalid).toHaveLength(1);
  });
});

const ORDER = '0194f000-0000-7000-8000-000000000001';
const payment = JSON.stringify({ eventType: 'PAYMENT_STATUS_CHANGED', createdAt: '2026-12-24T10:00:00.000000', data: { paymentKey: 'tgen_1', orderId: ORDER } });
const deposit = JSON.stringify({ createdAt: '2026-12-24T10:00:00.000000', secret: 'ps_secret', status: 'DONE', transactionKey: 'tx_1', orderId: ORDER });

const world = (webhookSecurityKeys?: readonly string[], requireWebhookSignature = false) => {
  const signatures: string[] = [];
  const stored: unknown[] = [];
  const invalid: { reason: string }[] = [];
  const gateway = new TossPaymentGateway({ baseUrl: 'https://api.tosspayments.com', secretKey: 'test_sk_x', clientKey: 'test_ck_x', ...(webhookSecurityKeys ? { webhookSecurityKeys } : {}), requireWebhookSignature });
  const webhooks = new ReceivePaymentWebhook({
    gateways: { of: (pg: string) => (pg === 'TOSS' ? gateway : undefined) },
    store: { receive: async (r: unknown) => (stored.push(r), { kind: 'QUERY_SIGNAL' }) },
    log: { invalid: (o: { reason: string }) => void invalid.push(o) },
    signals: { outcome: () => undefined, signature: (r: string) => void signatures.push(r) },
    clock: fakeClock({ now: NOW }),
    allowSimulator: false,
  } as never);
  return { signatures, stored, invalid, receive: (body: string, h: Record<string, string>) => webhooks.receive('toss', h, Buffer.from(body)) };
};

describe('결제 웹훅의 서명', () => {
  test.each([['PAYMENT_STATUS_CHANGED', payment], ['DEPOSIT_CALLBACK', deposit]])('P-T17 %s에 서명이 있으면 지금·옛 보안 키로 확인하고, 맞을 때만 조회 신호를 남긴다 [ASVS v5.0.0-11.4.1]', async (_name, body) => {
    for (const signature of [`v1:${signed(body, KEY)}`, `v1:${signed(body, 'ff'.repeat(32))},v1:${signed(body, OLD)}`]) {
      const w = world([KEY, OLD]);
      expect(await w.receive(body, headers(signature))).toBe('ACCEPTED');
      expect(w.stored).toHaveLength(1);
    }
    for (const h of [headers(`v1:${signed(body, KEY.toLowerCase())}`), headers(`v1:${signed(`${body} `, KEY)}`), headers(`v1:${signed(body, KEY)}`, '2026-12-24T10:00:01+09:00'), headers('v1:'), headers('')]) {
      const w = world([KEY, OLD]);
      // 400이면 토스가 다시 보낸다. 키를 잘못 넣은 때에 입금 통보를 잃지 않는다
      expect(await w.receive(body, h)).toBe('REJECTED');
      expect(w.stored).toEqual([]);
      expect(w.invalid).toEqual([expect.objectContaining({ reason: 'SIGNATURE' })]);
    }
  });

  test('P-T17 서명이 없는 웹훅과 보안 키를 넣지 않은 환경은 전처럼 받고 결제사 조회로 확정한다', async () => {
    const without = world([KEY]);
    expect(await without.receive(payment, headers())).toBe('ACCEPTED');
    expect(without.stored).toHaveLength(1);
    const unconfigured = world();
    expect(await unconfigured.receive(payment, headers('v1:anything'))).toBe('ACCEPTED');
    expect(unconfigured.stored).toHaveLength(1);
  });

  test('P-T17 서명을 꼭 요구하게 켜면 서명 없는 웹훅도 400이고, 맞는 서명은 받으며, 붙는지는 지표로 센다', async () => {
    const strict = world([KEY], true);
    expect(await strict.receive(payment, headers())).toBe('REJECTED');
    expect([strict.stored, strict.invalid]).toEqual([[], [expect.objectContaining({ reason: 'SIGNATURE' })]]);
    expect(await strict.receive(payment, headers(`v1:${signed(payment, KEY)}`))).toBe('ACCEPTED');
    expect(strict.signatures).toEqual(['verified']);
    const loose = world([KEY]);
    await loose.receive(payment, headers());
    expect(loose.signatures).toEqual(['missing']);
    const noKey = world();
    await noKey.receive(payment, headers('v1:anything'));
    expect(noKey.signatures).toEqual(['unchecked']);
    const env = { PEAKET_ENV: 'ci', PEAKET_PG_TOSS_SECRET_KEY: 'test_sk_x', PEAKET_PG_TOSS_CLIENT_KEY: 'test_ck_x' };
    expect(loadTossGatewayConfig({ ...env, PEAKET_PG_TOSS_SECURITY_KEYS: KEY, PEAKET_PG_TOSS_WEBHOOK_SIGNATURE: 'required' })?.requireWebhookSignature).toBe(true);
    expect(loadTossGatewayConfig(env)).not.toHaveProperty('requireWebhookSignature');
    expect(() => loadTossGatewayConfig({ ...env, PEAKET_PG_TOSS_WEBHOOK_SIGNATURE: 'required' })).toThrow(/SECURITY_KEYS/);
    expect(() => loadTossGatewayConfig({ ...env, PEAKET_PG_TOSS_WEBHOOK_SIGNATURE: 'on' })).toThrow(/optional/);
  });

  test('P-T17 보안 키는 쉼표로 이은 64자 hex만 받고, 틀리면 값을 싣지 않은 글로 시작하지 않는다', () => {
    const env = { PEAKET_ENV: 'ci', PEAKET_PG_TOSS_SECRET_KEY: 'test_sk_x', PEAKET_PG_TOSS_CLIENT_KEY: 'test_ck_x' };
    expect(loadTossGatewayConfig({ ...env, PEAKET_PG_TOSS_SECURITY_KEYS: `${KEY}, ${OLD}` })?.webhookSecurityKeys).toEqual([KEY, OLD]);
    expect(loadTossGatewayConfig(env)).not.toHaveProperty('webhookSecurityKeys');
    for (const bad of [KEY.slice(1), `${KEY},`, `${'g'.repeat(64)}`]) {
      expect(() => loadTossGatewayConfig({ ...env, PEAKET_PG_TOSS_SECURITY_KEYS: bad })).toThrow(/^PEAKET_PG_TOSS_SECURITY_KEYS(?!.*[0-9a-f]{8})/i);
    }
  });
});
