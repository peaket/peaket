// 토스 지급대행 흉내(@peaket/pg-simulator toss-payout.ts)가 진짜 전송 어댑터와 맞는지 본다(ADR-0369 결정 1·7, settlement §3·§8).
// 로컬 서버는 이 흉내로 토스 셀러를 등록해 판매 승인까지 간다. 결제사는 부르지 않는다.
import { buildSimulatorApp, type SimulatorApp } from '@peaket/pg-simulator';
import { fakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { HttpTossPayoutTransport, TossTransportError } from '../src/modules/settlement/adapters/http-toss-payout-transport.js';
import { tossPayoutConfigured } from '../src/modules/settlement/domain/payout-adapters.js';
import type { TossSellerRegistration } from '../src/modules/settlement/domain/ports.js';
import { simulatorFetch } from './support/simulator-fetch.js';

const SECRET = 'sim_sk_test_0123456789abcdef';
const SECURITY = 'ab'.repeat(32);
const NOW = Date.parse('2026-12-30T10:00:00.000+09:00');
const BASIC = { authorization: `Basic ${Buffer.from(`${SECRET}:`).toString('base64')}` };

let app: SimulatorApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

function rig(simulatorKey = SECURITY) {
  const clock = fakeClock({ now: NOW });
  app = buildSimulatorApp({ secretKey: SECRET, clock, tossPayoutSecurityKey: Buffer.from(simulatorKey, 'hex') });
  const config = tossPayoutConfigured({
    PEAKET_PG_TOSS_PAYOUT_SECRET_KEY_STANDARD: SECRET,
    PEAKET_PG_TOSS_PAYOUT_SECURITY_KEYS_STANDARD: SECURITY,
    PEAKET_PG_TOSS_PAYOUT_SECRET_KEY_ESCROW: SECRET,
    PEAKET_PG_TOSS_PAYOUT_SECURITY_KEYS_ESCROW: SECURITY,
  })!;
  return { app, clock, transport: new HttpTossPayoutTransport(config, { baseUrl: 'http://sim.local', clock, fetch: simulatorFetch(app) }) };
}

const seller = (refSellerId: string): TossSellerRegistration => ({
  refSellerId,
  businessType: 'INDIVIDUAL_BUSINESS',
  company: { name: '(주)피켓공연', representativeName: '예시 대표', businessRegistrationNumber: '0000000000', email: 'seller@example.test', phone: '0200000000' },
  account: { bankCode: '88', accountNumber: '000000000000', holderName: '(주)피켓공연' },
});

describe('J-T37 ⑧ 토스 지급대행 흉내와 진짜 전송', () => {
  test('J-T37 ⑧ 상점마다 셀러를 등록하면 판매를 열 수 있는 상태를 주고, 같은 셀러를 고치고 읽을 수 있다', async () => {
    const { transport } = rig();
    const standard = await transport.registerSeller('STANDARD', seller('promoter-1-STANDARD'));
    const escrow = await transport.registerSeller('ESCROW', seller('promoter-1-ESCROW'));
    expect(standard.status).toBe('PARTIALLY_APPROVED');
    expect(escrow.tossSellerId).not.toBe(standard.tossSellerId);
    await expect(transport.updateSeller('STANDARD', standard.tossSellerId, seller('promoter-1-STANDARD'))).resolves.toEqual(standard);
    await expect(transport.getSeller('STANDARD', standard.tossSellerId)).resolves.toEqual(standard);
  });

  test('J-T37 ⑧ 다시 켜 셀러를 잊었으면 고치기가 실패하고, 등록을 다시 넣으면 이어 쓴다', async () => {
    const { app: sim, transport } = rig();
    const id = 'seller_promoter-1-STANDARD';
    await expect(transport.updateSeller('STANDARD', id, seller('promoter-1-STANDARD'))).rejects.toThrow(TossTransportError);
    const put = await sim.inject({ method: 'PUT', url: '/sim/toss/sellers', headers: BASIC, payload: { id, refSellerId: 'promoter-1-STANDARD', status: 'KYC_REQUIRED' } });
    expect(put.statusCode).toBe(204);
    await expect(transport.updateSeller('STANDARD', id, seller('promoter-1-STANDARD'))).resolves.toEqual({ tossSellerId: id, status: 'KYC_REQUIRED' });
  });

  test('J-T37 ⑧ 예약지급은 지급일이 되면 끝나고, 같은 멱등 키는 지급을 더 만들지 않는다', async () => {
    const { clock, transport } = rig();
    const { tossSellerId } = await transport.registerSeller('STANDARD', seller('promoter-1-STANDARD'));
    const input = { payoutDate: '2026-12-31', idempotencyKey: 'key-1', items: [{ refPayoutId: 'stmt-1', amount: 1_000, tossSellerId }, { refPayoutId: 'stmt-2', amount: 2_000, tossSellerId }] };
    const first = await transport.requestPayouts('STANDARD', input);
    expect(first).toMatchObject({ kind: 'ACCEPTED', payouts: [{ refPayoutId: 'stmt-1', status: 'REQUESTED' }, { refPayoutId: 'stmt-2', status: 'REQUESTED' }] });
    await expect(transport.requestPayouts('STANDARD', input)).resolves.toEqual(first);
    const [one, two] = first.kind === 'ACCEPTED' ? first.payouts : [];
    await expect(transport.cancelPayout('STANDARD', two!.pgPayoutId)).resolves.toMatchObject({ status: 'CANCELED' });
    clock.advance(24 * 60 * 60 * 1_000);
    await expect(transport.getPayout('STANDARD', one!.pgPayoutId)).resolves.toMatchObject({ status: 'COMPLETED' });
    await expect(transport.getPayout('STANDARD', two!.pgPayoutId)).resolves.toMatchObject({ status: 'CANCELED' });
  });

  test('J-T37 ⑧ 보안 키가 다르면 등록하지 않고, 잔액은 지어내지 않는다', async () => {
    const { transport } = rig('cd'.repeat(32));
    await expect(transport.registerSeller('STANDARD', seller('promoter-1-STANDARD'))).rejects.toThrow(TossTransportError);
    await expect(transport.balance('STANDARD')).rejects.toThrow('status-404');
  });
});
