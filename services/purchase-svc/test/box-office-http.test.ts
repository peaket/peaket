// 매표소 HTTP 경로의 권한과 응답(ADR-0648, docs/security/asvs/box-office.md V2·V8·V14·V15, docs/security/authz-matrix.md §3.4). 기기 증명과 역할 가드는 진짜를 지난다.
import 'reflect-metadata';
import { createHash, generateKeyPairSync, type KeyObject, randomUUID, sign } from 'node:crypto';
import { Writable } from 'node:stream';
import { type AdminAuthz, type AdminAuthzPort, athOf, createService, MemoryDpopReplayStore, type ScannerDeviceLookup, type ScannerDeviceRecord, type ScannerSessionAnswer, type ScannerSessionCheck } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryPurchaseSessions } from '../src/modules/inventory/index.js';
import { boxOfficeWorld, EVENT, LEAD, OTHER_SELLER, PROMOTER, seatId, SELLER } from './box-office-world.js';

const HOST = 'scanner-api.peaket.example';
const TOKEN = 'staff-token';
const SESSION = '0194f065-0000-7000-8000-0000000000a9';
const OFFICE = `/v1/scanner/box-offices/${EVENT}`;
const SALES = '/v1/scanner/walkup-sales';
const PARTNER = `/v1/partner/events/${EVENT}/box-office`;

type Role = 'gate_lead' | 'gate_staff' | 'box_office';
interface Staff {
  accountId: string;
  role: Role;
}
const lead: Staff = { accountId: LEAD.accountId, role: 'gate_lead' };
const seller: Staff = { accountId: SELLER.accountId, role: 'box_office' };
const otherSeller: Staff = { accountId: OTHER_SELLER.accountId, role: 'box_office' };
const scanner: Staff = { accountId: '0194f065-0000-7000-8000-00000000e001', role: 'gate_staff' };

/** 스태프 세션 확인의 대역: 지금 로그인한 사람의 역할과 회차를 준다 */
class Sessions implements ScannerSessionCheck {
  staff: Staff = lead;
  eventId = EVENT;
  valid = true;
  async check(): Promise<ScannerSessionAnswer> {
    return { valid: this.valid, role: this.staff.role, eventId: this.eventId, assignmentId: SESSION, accountId: this.staff.accountId, validFromMs: 1, validUntilMs: Number.MAX_SAFE_INTEGER, proxy: false };
  }
}
class Devices implements ScannerDeviceLookup {
  record: ScannerDeviceRecord = { deviceId: 'device-1', status: 'ACTIVE', promoterId: PROMOTER, credentialType: 'DEVICE_KEY' };
  async byThumbprint(): Promise<ScannerDeviceRecord | null> {
    return this.record;
  }
}
class Admins implements AdminAuthzPort {
  answer: AdminAuthz = { valid: true, role: 'partner_admin', tenantId: PROMOTER };
  async getAdminAuthz(): Promise<AdminAuthz> {
    return this.answer;
  }
}

interface DeviceKey {
  readonly privateKey: KeyObject;
  readonly jwk: object;
  readonly jkt: string;
}
/** 기기 키 한 쌍과 그 지문(RFC 7638) */
function deviceKey(): DeviceKey {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { crv, kty, x, y } = publicKey.export({ format: 'jwk' });
  return { privateKey, jwk: { crv, kty, x, y }, jkt: createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url') };
}
/** 요청 하나의 기기 증명(RFC 9449) */
function dpopProof(key: DeviceKey, claims: object): string {
  const part = (v: object): string => Buffer.from(JSON.stringify(v)).toString('base64url');
  const signed = `${part({ typ: 'dpop+jwt', alg: 'ES256', jwk: key.jwk })}.${part(claims)}`;
  return `${signed}.${sign('sha256', Buffer.from(signed), { key: key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

async function stage() {
  const world = boxOfficeWorld();
  const sessions = new Sessions();
  const devices = new Devices();
  const admins = new Admins();
  const purchaseSessions = new MemoryPurchaseSessions();
  const svc = await createService({
    name: 'purchase-svc',
    module: AppModule.register({ memory: true, sessions: purchaseSessions, boxOffice: world }),
    purchaseSessions,
    env: { PEAKET_ENV: 'ci' },
    clock: world.clock,
    logDestination: new Writable({ write: (_c, _e, cb) => cb() }),
    adminAuthz: admins,
    scanner: { devices, sessions, replay: new MemoryDpopReplayStore(world.clock) },
  });
  const device = deviceKey();

  async function call(staff: Staff, method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, body?: object, headers: Record<string, string> = {}) {
    // 세션 판정은 5초 캐시라 사람마다 세션을 나눈다
    sessions.staff = staff;
    const path = url.split('?')[0] ?? url;
    const proof = dpopProof(device, { jti: randomUUID(), htm: method, htu: `https://${HOST}${path}`, iat: Math.floor(world.clock.now() / 1000), ath: athOf(TOKEN) });
    const r = await svc.http.inject({
      method,
      url,
      headers: {
        dpop: proof,
        authorization: `DPoP ${TOKEN}`,
        'x-user-id': staff.accountId,
        'x-session-id': `${SESSION.slice(0, -4)}${staff.accountId.slice(-4)}`,
        'x-user-aud': 'scanner',
        'x-user-jkt': device.jkt,
        'x-user-ath': athOf(TOKEN),
        'x-forwarded-proto': 'https',
        'x-forwarded-host': HOST,
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      ...(body ? { payload: JSON.stringify(body) } : {}),
    });
    return { status: r.statusCode, body: r.payload ? (JSON.parse(r.payload) as Record<string, unknown>) : {}, headers: r.headers };
  }
  const partner = async (method: 'GET' | 'PUT', body?: object, session = 'p1') => {
    const r = await svc.http.inject({
      method,
      url: PARTNER,
      headers: { 'x-user-id': LEAD.accountId, 'x-session-id': session, 'x-user-aud': 'partner', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { payload: JSON.stringify(body) } : {}),
    });
    return { status: r.statusCode, body: JSON.parse(r.payload) as Record<string, unknown> };
  };
  const hold = (staff: Staff, numbers: readonly number[], extra: object = {}) => call(staff, 'POST', SALES, { seatIds: numbers.map(seatId), ...extra }, { 'idempotency-key': randomUUID() });
  return { world, sessions, devices, admins, call, partner, hold, close: () => svc.close() };
}

let s: Awaited<ReturnType<typeof stage>>;
// 첫 조립은 계약 스키마를 모두 읽어 느리다. 기본 10초는 바쁜 기계에서 모자랐다
beforeEach(async () => {
  s = await stage();
}, 30_000);
afterEach(async () => {
  await s.close();
});

const typeOf = (r: { body: Record<string, unknown> }): string => String(r.body.type).replace('https://peaket.example/problems/', '');

describe('매표소 경로', () => {
  test('BX-T9 ⑤ [ASVS v5.0.0-8.2.1] 팔기는 매표 담당만, 열기는 책임자만 한다. 검표 담당은 매표 경로를 하나도 쓰지 못한다', async () => {
    await s.world.openOffice();
    expect((await s.hold(lead, [1])).status).toBe(403);
    expect((await s.hold(scanner, [1])).status).toBe(403);
    expect((await s.call(scanner, 'GET', OFFICE)).status).toBe(403);
    expect((await s.call(scanner, 'GET', SALES)).status).toBe(403);
    expect((await s.call(seller, 'PUT', OFFICE, { status: 'CLOSED' })).status).toBe(403);
    expect((await s.hold(seller, [1])).status).toBe(201);
    expect((await s.call(lead, 'GET', OFFICE)).body).toMatchObject({ status: 'OPEN', unsettledCount: 1, maxSeatsPerSale: 4 });
  });

  test('BX-T9 ⑥ [ASVS v5.0.0-8.2.2] 다른 회차의 매표소는 403이고, 남의 판매는 없는 판매와 같은 404다', async () => {
    await s.world.openOffice();
    const sale = await s.hold(seller, [1]);
    const url = `${SALES}/${String(sale.body.saleId)}`;
    const others = await s.call(otherSeller, 'GET', url);
    const missing = await s.call(otherSeller, 'GET', `${SALES}/0194f065-0000-7000-8000-00000000dead`);
    expect([others.status, typeOf(others)]).toEqual([404, 'not-found']);
    expect({ ...others.body, instance: null, traceId: null }).toEqual({ ...missing.body, instance: null, traceId: null });
    expect((await s.call(lead, 'GET', '/v1/scanner/box-offices/0194f065-0000-7000-8000-0000000000e2')).status).toBe(403);
  });

  test('BX-T10 ① [ASVS v5.0.0-7.4.1] 기기를 폐기하면 다음 요청부터, 세션을 끝내면 5초 뒤부터 거절한다', async () => {
    await s.world.openOffice();
    expect((await s.call(seller, 'GET', OFFICE)).status).toBe(200);
    s.sessions.valid = false;
    s.world.clock.advance(5_000);
    expect((await s.call(seller, 'GET', OFFICE)).status).toBe(401);
    s.sessions.valid = true;
    s.world.clock.advance(5_000);
    s.devices.record = { ...s.devices.record, status: 'REVOKED' };
    expect((await s.call(seller, 'GET', OFFICE)).status).toBe(403);
  });

  test('BX-T6 ⑤ [ASVS v5.0.0-2.2.2] 금액·상태를 본문에 실으면 거절하고, 잡기에서 취소까지 서버가 정한 값으로 답한다', async () => {
    await s.world.openOffice();
    expect((await s.hold(seller, [1], { amount: 1 })).status).toBe(400);
    const held = await s.hold(seller, [1, 2]);
    expect([held.status, held.body.amount, held.body.status, held.headers['cache-control']]).toEqual([201, 100_000, 'HELD', 'no-store']);
    const url = `${SALES}/${String(held.body.saleId)}`;
    const paying = await s.call(seller, 'PUT', `${url}/payment`);
    expect([paying.status, paying.body.status]).toEqual([202, 'COLLECTING']);
    const early = await s.call(seller, 'GET', `${url}/tickets`);
    expect([early.status, typeOf(early)]).toEqual([409, 'walkup-sale-state-conflict']);
    s.world.payments.ledger.set(String(held.body.saleId), 'APPROVED');
    await s.world.advance(1_000);
    expect((await s.call(seller, 'GET', url)).body).toMatchObject({ status: 'SOLD', ticketsReady: true, mine: true, cancellable: true });
    const tickets = await s.call(seller, 'GET', `${url}/tickets`);
    expect((tickets.body.items as { seatLabel: string; gateZone: string }[]).map((t) => [t.seatLabel, t.gateZone])).toEqual([['R구역 1열 1번', '서문'], ['R구역 1열 2번', '서문']]);
    expect((await s.call(seller, 'PUT', `${url}/print-confirmation`)).status).toBe(200);
    expect((await s.call(seller, 'PUT', `${url}/cancellation`, { reason: 'MISTAKE', paperReturned: false })).status).toBe(400);
    expect((await s.call(seller, 'PUT', `${url}/cancellation`, { reason: 'MISTAKE', paperReturned: true })).body).toMatchObject({ status: 'CANCELED', refundAmount: 100_000, refundStatus: 'DONE' });
  });

  test('BX-T1 ⑤ 열지 못하면 409와 까닭을 준다', async () => {
    await s.partner('PUT', { enabled: true });
    s.world.seats.holds.set(EVENT, 2);
    const r = await s.call(lead, 'PUT', OFFICE, { status: 'OPEN' });
    expect([r.status, typeOf(r), r.body.detail]).toEqual([409, 'box-office-not-ready', 'FAN_HOLDS_LEFT']);
  });

  test('BX-T9 ⑦ [ASVS v5.0.0-8.4.1] 파트너 관리자만 켜고, 다른 파트너의 회차는 404다', async () => {
    expect((await s.partner('PUT', { enabled: true })).body).toEqual({ eventId: EVENT, enabled: true, status: 'READY', soldCount: 0, soldAmount: 0, canceledCount: 0 });
    s.admins.answer = { valid: true, role: 'partner_member', tenantId: PROMOTER };
    expect((await s.partner('PUT', { enabled: false }, 'p2')).status).toBe(403);
    expect((await s.partner('GET', undefined, 'p2')).status).toBe(200);
    s.admins.answer = { valid: true, role: 'partner_admin', tenantId: 'other-promoter' };
    expect((await s.partner('GET', undefined, 'p3')).status).toBe(404);
  });

  test('BX-T1 ⑥ 단말기 결제가 준비되지 않은 환경에서는 켤 수 없다', async () => {
    s.world.payments.usable = false;
    const r = await s.partner('PUT', { enabled: true });
    expect([r.status, typeOf(r)]).toEqual([503, 'onsite-payment-unavailable']);
  });
});
