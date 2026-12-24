// 결제사 지급 웹훅·응답 본문의 믿지 못할 값(docs/security/asvs/settlement.md v5.0.0-15.3.5·15.3.6).
// 진짜 전송 어댑터를 정한 글만 돌려주는 로컬 HTTP 서버에 붙인다. 결제사는 부르지 않는다.
import { fakeClock } from '@peaket/platform';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { HttpPortonePlatformTransport, PortoneTransportError } from '../src/modules/settlement/adapters/http-portone-platform-transport.js';
import { HttpTossPayoutTransport, TossTransportError } from '../src/modules/settlement/adapters/http-toss-payout-transport.js';
import { parseTossSettlementWebhook } from '../src/modules/settlement/domain/payout-adapters.js';
import { configOf, newKeys } from './support/toss-harness.js';

const clock = fakeClock({ now: Date.parse('2026-12-04T01:00:00.000Z') });
const day = new Date(clock.now());

let answer = '{}';
let server: Server;
let toss: HttpTossPayoutTransport;
let portone: HttpPortonePlatformTransport;

beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(answer);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  toss = new HttpTossPayoutTransport(configOf({ STANDARD: newKeys('STANDARD'), ESCROW: newKeys('ESCROW') }), { baseUrl, clock });
  portone = new HttpPortonePlatformTransport({ baseUrl, secret: 'test', contractId: 'contract' }, { clock });
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const balance = (value: string) => `{"entityBody":{"availableAmount":{"currency":"KRW","value":${value}},"pendingAmount":{"currency":"KRW","value":0}}}`;
const fees = (fee: string) => `[{"fees":[{"type":"BASE","fee":${fee}}]}]`;
const transfer = (amount: string) => `{"id":"t-1","settlementAmount":${amount},"settlementDate":"2026-12-07","status":"SCHEDULED"}`;

describe('지급 결제사가 보낸 금액', () => {
  test('원 단위 정수만 받는다. 5000.0은 5000과 같은 값이다 [ASVS v5.0.0-15.3.5]', async () => {
    answer = balance('5000.0');
    expect(await toss.balance('STANDARD')).toEqual({ availableAmount: 5_000, pendingAmount: 0 });
    answer = fees('330');
    expect(await toss.listSettlementFees('STANDARD', day, day)).toBe(330);
    answer = transfer('5000');
    expect(await portone.getManualTransfer('t-1')).toMatchObject({ amount: 5_000 });
  });

  test.each(['5000.5', '9007199254740993', '"5000"'])('%s은(는) 쓰지 않고 모양 오류로 끝난다 [ASVS v5.0.0-15.3.5]', async (value) => {
    answer = balance(value);
    await expect(toss.balance('STANDARD')).rejects.toBeInstanceOf(TossTransportError);
    answer = fees(value);
    await expect(toss.listSettlementFees('STANDARD', day, day)).rejects.toBeInstanceOf(TossTransportError);
    answer = transfer(value);
    await expect(portone.getManualTransfer('t-1')).rejects.toBeInstanceOf(PortoneTransportError);
  });
});

describe('객체의 원형을 바꾸는 키', () => {
  test.each(['__proto__', 'constructor'])('%s 키가 어느 깊이에 있어도 웹훅은 400이 되고 응답은 쓰지 않는다 [ASVS v5.0.0-15.3.6]', async (key) => {
    const event = (extra: string) => `{"eventType":"payout.changed","eventId":"e-1","entityBody":{"id":"p-1","status":"COMPLETED"${extra}}}`;
    expect(parseTossSettlementWebhook(event(''))).toMatchObject({ kind: 'PAYOUT', pgPayoutId: 'p-1' });
    expect(parseTossSettlementWebhook(event(`,"metadata":{"${key}":{"admin":true}}`))).toBeNull();

    answer = balance('5000').replace('{"entityBody"', `{"${key}":{"admin":true},"entityBody"`);
    await expect(toss.balance('STANDARD')).rejects.toBeInstanceOf(TossTransportError);
    answer = transfer('5000').replace('{', `{"${key}":{"admin":true},`);
    await expect(portone.getManualTransfer('t-1')).rejects.toBeInstanceOf(PortoneTransportError);
    expect(({} as { admin?: boolean }).admin).toBeUndefined();
  });
});
