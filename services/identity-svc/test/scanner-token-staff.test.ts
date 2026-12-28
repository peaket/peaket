// 스캐너 토큰 응답의 staff 칸(O-T54 SW-14, openapi ScannerTokenStaff, ADR-0521 결정 6).
// 메모리 조립(AppModule memory)에서 승인 요청 → 승인(DeviceApprovals) → 토큰 받기를 실제 경로로 지나고 HTTP 응답만 본다.
// 닉네임의 원천은 계정 행이고, 읽는 길은 SessionStore.signupStateOf·profileOf(account.nickname)다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createService, fakeClock, type DpopReplayStore } from '@peaket/platform';
import { exportJWK, generateKeyPair, type JWK, SignJWT } from 'jose';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { MemoryStaffAssignmentStore } from '../src/modules/session/adapters/memory-staff-assignment-store.js';
import { SESSION_STORE, type ScannerDeviceLookupAnswer, type ScannerDeviceRegistry, type SessionStore } from '../src/modules/session/domain/ports.js';
import { DeviceApprovals, JoseTokenSigner, MemoryDeviceApprovalLimits, MemoryDeviceAuthorizations, STAFF_ASSIGNMENT_STORE, TokenKeyRing } from '../src/modules/session/index.js';
import { HmacIdentityHashers } from '../src/modules/verification/index.js';
import { fanKey, ISSUER, recordingSignals, testAgency, testDeviceRefs } from './support.js';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-23T09:00:00.000Z');
const HOST = 'scanner-api.peaket.example';
const PROMOTER = randomUUID();
const clock = fakeClock({ now: NOW });

class OneDevice implements ScannerDeviceRegistry {
  async byThumbprint(): Promise<ScannerDeviceLookupAnswer> {
    return { found: true, deviceId: '0190f3a1-7c2e-7a00-8000-0000000a5411', status: 'ACTIVE', name: '동문-03', promoterId: PROMOTER };
  }
}
class FreshReplay implements DpopReplayStore {
  async claim(): Promise<boolean> {
    return true;
  }
}

let svc: Awaited<ReturnType<typeof createService>>;
let staffStore: MemoryStaffAssignmentStore;
let accounts: SessionStore;
let key: { privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey']; jwk: JWK };

beforeAll(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true });
  key = { privateKey: pair.privateKey, jwk: await exportJWK(pair.publicKey) };
  const fan = await fanKey();
  const staffPair = await generateKeyPair('ES256', { extractable: true });
  const staffJwk = { ...(await exportJWK(staffPair.privateKey)), kid: 'staff-test', alg: 'ES256' };
  const keys = await TokenKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_FAN_TOKEN_KEY: JSON.stringify(fan.privateJwk), PEAKET_STAFF_TOKEN_KEY: JSON.stringify(staffJwk) });
  svc = await createService({
    name: 'identity-svc',
    module: AppModule.register({
      memory: true,
      session: {
        signer: new JoseTokenSigner(keys, ISSUER),
        keys,
        deviceRefs: testDeviceRefs(),
        signals: recordingSignals(),
        scannerDevices: new OneDevice(),
        deviceAuthorizations: new MemoryDeviceAuthorizations(() => clock.now()),
        deviceApprovalLimits: new MemoryDeviceApprovalLimits(),
        scannerDpopReplay: new FreshReplay(),
      },
      verification: { provider: testAgency(clock), hashers: HmacIdentityHashers.single(Buffer.alloc(32, 4), Buffer.alloc(32, 5)) },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: new Writable({ write: (_c, _e, cb) => cb() }),
  });
  staffStore = svc.app.get<MemoryStaffAssignmentStore>(STAFF_ASSIGNMENT_STORE);
  accounts = svc.app.get<SessionStore>(SESSION_STORE);
});
afterAll(async () => {
  await svc?.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function post(path: string, body: unknown) {
  const dpop = await new SignJWT({ jti: randomUUID(), htm: 'POST', htu: `https://${HOST}${path}`, iat: Math.floor(clock.now() / 1000) })
    .setProtectedHeader({ typ: 'dpop+jwt', alg: 'ES256', jwk: key.jwk })
    .sign(key.privateKey);
  return svc.http.inject({
    method: 'POST',
    url: path,
    headers: { origin: 'https://scanner.peaket.example', 'x-forwarded-proto': 'https', 'x-forwarded-host': HOST, 'content-type': 'application/json', dpop },
    payload: JSON.stringify(body),
  });
}

/** 배정 하나를 가진 스태프. 역할 유효 창은 한 시간 전부터 세 시간 뒤까지다 */
async function staff(role: 'gate_staff' | 'gate_lead' | 'box_office', nickname: string | null) {
  const accountId = randomUUID();
  const eventId = randomUUID();
  await accounts.transaction((tx) => tx.createStaffAccount({ id: accountId, email: null, nickname }, NOW));
  const id = randomUUID();
  staffStore.assignments.set(id, { id, accountId, status: 'ASSIGNED', eventId, role, promoterId: PROMOTER, invitedBy: randomUUID(), validFromMs: NOW - HOUR, validUntilMs: NOW + 3 * HOUR });
  return { accountId, eventId };
}

/** 승인 요청 → 승인 → 토큰 받기 */
async function login(accountId: string, o: { proxy?: boolean } = {}) {
  const started = JSON.parse((await post('/v1/scanner/device-authorizations', {})).payload) as { deviceCode: string; userCode: string };
  await svc.app.get(DeviceApprovals).decide({ userCode: started.userCode, accountId, sessionId: randomUUID(), decision: 'APPROVE', ...(o.proxy ? { proxy: true } : {}) });
  const r = await post('/v1/scanner/token', { deviceCode: started.deviceCode });
  return { statusCode: r.statusCode, body: JSON.parse(r.payload) as Record<string, unknown> };
}
const WINDOW = { validFrom: '2026-12-23T08:00:00.000Z', validUntil: '2026-12-23T12:00:00.000Z' };

describe('POST /v1/scanner/token의 staff(O-T54 SW-14)', () => {
  test('O-T54 SW-14 ① 책임자로 승인하면 닉네임·역할·회차·유효 시간이 staff에 오고 계정 ID·연락처는 없다', async () => {
    const s = await staff('gate_lead', '동문지기');
    const r = await login(s.accountId);
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ token_type: 'DPoP', expires_in: 3 * 3600 });
    // toStrictEqual이라 정본에 없는 칸이 더 있으면 떨어진다
    expect(r.body.staff).toStrictEqual({ nickname: '동문지기', role: 'gate_lead', proxy: false, eventId: s.eventId, ...WINDOW });
  });

  test('O-T54 SW-14 ② 책임자가 대리로 승인하면 역할은 gate_staff이고 proxy가 참이다', async () => {
    const s = await staff('gate_lead', '서문책임');
    const r = await login(s.accountId, { proxy: true });
    expect(r.statusCode).toBe(200);
    expect(r.body.staff).toStrictEqual({ nickname: '서문책임', role: 'gate_staff', proxy: true, eventId: s.eventId, ...WINDOW });
  });

  test('BX-T9 ④ 매표 담당으로 승인하면 역할이 box_office로 오고 유효 시간은 검표 담당과 같다', async () => {
    const s = await staff('box_office', '매표지기');
    const r = await login(s.accountId);
    expect(r.statusCode).toBe(200);
    expect(r.body.staff).toStrictEqual({ nickname: '매표지기', role: 'box_office', proxy: false, eventId: s.eventId, ...WINDOW });
  });

  test('O-T54 SW-14 ③ 닉네임이 없는 계정이면 nickname 칸만 빠진다', async () => {
    const s = await staff('gate_staff', null);
    const r = await login(s.accountId);
    expect(r.statusCode).toBe(200);
    expect(r.body.staff).toStrictEqual({ role: 'gate_staff', proxy: false, eventId: s.eventId, ...WINDOW });
  });

  test('O-T54 SW-14 ④ 닉네임 조회가 실패해도 토큰은 나오고 nickname 칸만 빠진다', async () => {
    const s = await staff('gate_staff', '못읽는이름');
    vi.spyOn(accounts, 'signupStateOf').mockRejectedValue(new Error('connection terminated'));
    vi.spyOn(accounts, 'profileOf').mockRejectedValue(new Error('connection terminated'));
    const r = await login(s.accountId);
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ access_token: expect.stringMatching(/^[\w-]+\.[\w-]+\.[\w-]+$/), token_type: 'DPoP' });
    expect(r.body.staff).toStrictEqual({ role: 'gate_staff', proxy: false, eventId: s.eventId, ...WINDOW });
  });
});
