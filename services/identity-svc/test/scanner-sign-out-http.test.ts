// 기기에서 로그아웃(DELETE /v1/scanner/sessions/{sessionId})과 저장소·기기 원장이 잠깐 답하지 않을 때의 503(ADR-0524).
// 실제 서버 확인(2026-12-23)에서 난 두 결함의 재현이다: 로그아웃이 서버 세션을 남겼고, Redis가 늦으면 500이 나가 앱이 승인 기다리기를 그만뒀다.
import 'reflect-metadata';
import { createService, type DpopReplayStore, fakeClock, RedisDeadlineError } from '@peaket/platform';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { MemoryStaffAssignmentStore } from '../src/modules/session/adapters/memory-staff-assignment-store.js';
import { DeviceAuthorizationUnavailable, type ScannerDeviceLookupAnswer, ScannerRegistryUnavailable } from '../src/modules/session/domain/ports.js';
import { DeviceApprovalController } from '../src/modules/session/inbound/device-approval.controller.js';
import { JoseTokenSigner, MemoryDeviceApprovalLimits, MemoryDeviceAuthorizations, STAFF_ASSIGNMENT_STORE, TokenKeyRing } from '../src/modules/session/index.js';
import { HmacIdentityHashers } from '../src/modules/verification/index.js';
import { fanKey, ISSUER, recordingSignals, testAgency, testDeviceRefs } from './support.js';

const ORIGIN = 'https://scanner.peaket.example';
const HOST = 'scanner-api.peaket.example';
const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-23T09:00:00.000Z');
const id = (n: number) => `0190f3a1-7c2e-7a00-8000-${String(n).padStart(12, '0')}`;
const DEVICE = id(1);
const clock = fakeClock({ now: NOW });

/** 다음 호출이 던질 오류. 시험이 끝나면 비운다 */
const down: { registry?: Error; authorizations?: Error; replay?: Error } = {};
let device: ScannerDeviceLookupAnswer;
class FlakyAuthorizations extends MemoryDeviceAuthorizations {
  override async get(hash: string) {
    if (down.authorizations) throw down.authorizations;
    return super.get(hash);
  }
}
const replay: DpopReplayStore = {
  claim: async () => {
    if (down.replay) throw down.replay;
    return true;
  },
};

let svc: Awaited<ReturnType<typeof createService>>;
let staff: MemoryStaffAssignmentStore;
let send: (method: 'POST' | 'DELETE', path: string, o?: { body?: object; origin?: string | null; proof?: boolean }) => Promise<{ status: number; type?: string; retryAfter?: string }>;

beforeAll(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true });
  const jwk = await exportJWK(pair.publicKey);
  const keys = await TokenKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_FAN_TOKEN_KEY: JSON.stringify((await fanKey()).privateJwk) });
  svc = await createService({
    name: 'identity-svc',
    module: AppModule.register({
      memory: true,
      session: {
        signer: new JoseTokenSigner(keys, ISSUER),
        keys,
        deviceRefs: testDeviceRefs(),
        signals: recordingSignals(),
        scannerDevices: {
          byThumbprint: async () => {
            if (down.registry) throw down.registry;
            return device;
          },
        },
        deviceAuthorizations: new FlakyAuthorizations(() => clock.now()),
        deviceApprovalLimits: new MemoryDeviceApprovalLimits(),
        scannerDpopReplay: replay,
      },
      verification: { provider: testAgency(clock), hashers: HmacIdentityHashers.single(Buffer.alloc(32, 4), Buffer.alloc(32, 5)) },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
  });
  staff = svc.app.get(STAFF_ASSIGNMENT_STORE);
  let n = 0;
  send = async (method, path, o = {}) => {
    const dpop = await new SignJWT({ jti: `jti-${++n}`, htm: method, htu: `https://${HOST}${path}`, iat: Math.floor(clock.now() / 1000) })
      .setProtectedHeader({ typ: 'dpop+jwt', alg: 'ES256', jwk: jwk as never })
      .sign(pair.privateKey);
    const origin = o.origin === undefined ? ORIGIN : o.origin;
    const r = await svc.http.inject({
      method,
      url: path,
      headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': HOST, ...(origin === null ? {} : { origin }), ...(o.proof === false ? {} : { dpop }), ...(o.body ? { 'content-type': 'application/json' } : {}) },
      ...(o.body ? { payload: JSON.stringify(o.body) } : {}),
    });
    const type = r.payload ? (JSON.parse(r.payload) as { type?: string }).type?.split('/').at(-1) : undefined;
    return { status: r.statusCode, ...(type !== undefined ? { type } : {}), ...(r.headers['retry-after'] !== undefined ? { retryAfter: String(r.headers['retry-after']) } : {}) };
  };
});
afterAll(async () => {
  await svc?.close();
});

const reset = () => {
  device = { found: true, deviceId: DEVICE, status: 'ACTIVE', name: '동문-01', promoterId: id(9) };
  delete down.registry;
  delete down.authorizations;
  delete down.replay;
};
reset();
afterEach(reset);

function seed(scannerSessionId: string, deviceId = DEVICE) {
  staff.sessions.set(scannerSessionId, {
    scannerSessionId,
    assignmentId: id(3),
    accountId: id(4),
    deviceId,
    role: 'gate_staff',
    proxy: false,
    expiresAt: NOW + HOUR,
    terminatedAt: null,
    assignmentStatus: 'ASSIGNED',
    validFrom: NOW - HOUR,
    validUntil: NOW + HOUR,
    eventId: id(5),
  });
}
const endedAt = (sessionId: string) => staff.sessions.get(sessionId)?.terminatedAt;
const path = (sessionId: string) => `/v1/scanner/sessions/${sessionId}`;

describe('기기에서 로그아웃(ADR-0524)', () => {
  test('토큰 없이 기기 증명만으로 이 기기의 세션을 끝내고 LOGOUT 사건을 한 번 남긴다. 다시 보내도 204다 [ASVS v5.0.0-7.4.1]', async () => {
    seed(id(11));
    const before = staff.terminatedEvents.length;
    expect(await send('DELETE', path(id(11)))).toEqual({ status: 204 });
    expect(await send('DELETE', path(id(11)))).toEqual({ status: 204 });
    expect(endedAt(id(11))).toBe(NOW);
    expect(staff.terminatedEvents.slice(before)).toEqual([{ accountId: id(4), sessionId: id(11), reason: 'LOGOUT', terminatedAt: new Date(NOW).toISOString() }]);
  });

  test('다른 기기의 세션은 끝내지 않고, 없는 세션과 같은 204로 답한다', async () => {
    seed(id(12), id(2));
    expect(await send('DELETE', path(id(12)))).toEqual({ status: 204 });
    expect(await send('DELETE', path(id(13)))).toEqual({ status: 204 });
    expect(endedAt(id(12))).toBeNull();
  });

  test('다른 출처·출처 없음·증명 없음·미등록·폐기 기기면 세션을 그대로 둔다', async () => {
    seed(id(14));
    expect(await send('DELETE', path(id(14)), { origin: 'https://evil.example' })).toMatchObject({ status: 403, type: 'scanner-origin-forbidden' });
    expect(await send('DELETE', path(id(14)), { origin: null })).toMatchObject({ status: 403, type: 'scanner-origin-forbidden' });
    expect(await send('DELETE', path(id(14)), { proof: false })).toMatchObject({ status: 400, type: 'invalid-dpop-proof' });
    device = { found: false };
    expect(await send('DELETE', path(id(14)))).toMatchObject({ status: 403, type: 'device-unregistered' });
    device = { found: true, deviceId: DEVICE, status: 'REVOKED' };
    expect(await send('DELETE', path(id(14)))).toMatchObject({ status: 403, type: 'device-revoked' });
    expect(endedAt(id(14))).toBeNull();
  });
});

describe('저장소·기기 원장이 잠깐 답하지 않으면 503이다', () => {
  const busy = { status: 503, type: 'scanner-auth-unavailable', retryAfter: '1' };
  const poll = () => send('POST', '/v1/scanner/token', { body: { deviceCode: 'x'.repeat(43) } });

  test('승인 폴링: 승인 저장소가 늦으면 503이고, 돌아오면 같은 요청이 보통 답을 받는다', async () => {
    down.authorizations = new DeviceAuthorizationUnavailable(new Error('100ms'));
    expect(await poll()).toEqual(busy);
    delete down.authorizations;
    expect((await poll()).status).toBe(400);
  });

  test('DPoP 증명 재사용 검사가 늦어도 503이다', async () => {
    down.replay = new RedisDeadlineError(100);
    expect(await poll()).toEqual(busy);
  });

  test('I-T57 ③ 기기 원장(ticket-svc)이 답하지 않으면 로그인 시작·로그아웃이 503이다', async () => {
    down.registry = new ScannerRegistryUnavailable(new Error('UNAVAILABLE'));
    expect(await send('POST', '/v1/scanner/device-authorizations', { body: {} })).toEqual(busy);
    expect(await send('DELETE', path(id(11)))).toEqual(busy);
  });

  test('저장소 결함(닿지 못한 것이 아님)은 503으로 감추지 않는다', async () => {
    down.authorizations = new Error('기기 승인 저장소 오류(ReplyError)');
    expect((await poll()).status).toBe(500);
  });

  test('휴대폰 승인 화면의 조회·승인도 503이다', async () => {
    const fail = async () => Promise.reject(new DeviceAuthorizationUnavailable());
    const c = new DeviceApprovalController({ lookup: fail, decide: fail } as never);
    const reply = { header: () => undefined } as never;
    const me = { accountId: id(4), sessionId: id(6) } as never;
    await expect(c.lookup({ userCode: 'BCDF-GHJK' }, me, reply)).rejects.toMatchObject({ slug: 'scanner-auth-unavailable' });
    await expect(c.decide({ userCode: 'BCDF-GHJK', decision: 'approve' } as never, me, { id: 'req-1', ip: '203.0.113.9', headers: {} } as never, reply)).rejects.toMatchObject({ slug: 'scanner-auth-unavailable' });
  });
});
