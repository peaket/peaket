// 계정 입장 기기 HTTP 시험(openapi /v1/admission-devices, 자동 등록, 상한 409, 활성 전환 PUT, 삭제 DELETE).
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { createService, fakeClock, MemoryDpopReplayStore, type AdminAuthzPort, type ScannerSessionCheck } from '@peaket/platform';
import { exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryEnrollmentCodeStore } from '../src/modules/scanner/adapters/memory-enrollment-code-store.js';
import { MemoryScannerDeviceStore } from '../src/modules/scanner/adapters/memory-scanner-device-store.js';
import { MemoryScannerGateStore } from '../src/modules/scanner/adapters/memory-scanner-gate-store.js';
import { MemoryScannerShiftStore } from '../src/modules/scanner/adapters/memory-scanner-shift-store.js';
import { MemoryAdmissionDeviceStore } from '../src/modules/ticket/adapters/memory-admission-device-store.js';
import { MemoryDeviceKeyStore } from '../src/modules/ticket/adapters/memory-device-key-store.js';
import { AdmissionDevices } from '../src/modules/ticket/application/admission-devices.js';
import { DeviceKeys } from '../src/modules/ticket/application/device-keys.js';
import type { PublicKeyJwk } from '../src/modules/ticket/domain/device-key.js';

const NOW = Date.parse('2026-12-19T10:00:00.000Z');
const ACCOUNT = '0190f3a1-7c2e-7a00-8000-000000000003';
const SESSION = '0190f3a1-7c2e-7a00-8000-000000000005';
const quiet = () => new Writable({ write: (_c, _e, cb) => cb() });

class FakeAdmin implements AdminAuthzPort {
  async getAdminAuthz(): Promise<{ valid: boolean; role: string }> {
    return { valid: false, role: '' };
  }
}
class FakeSessions implements ScannerSessionCheck {
  async check(): Promise<{ valid: boolean }> {
    return { valid: false };
  }
}

let svc: Awaited<ReturnType<typeof createService>>;
let store: MemoryAdmissionDeviceStore;
const clock = fakeClock({ now: NOW });

async function jwk(): Promise<PublicKeyJwk> {
  return (await exportJWK((await generateKeyPair('ES256', { extractable: true })).publicKey)) as PublicKeyJwk;
}
const headers = { 'x-user-id': ACCOUNT, 'x-session-id': SESSION, 'x-user-aud': 'fan', 'content-type': 'application/json' };
const problemName = (payload: string): string => String((JSON.parse(payload) as { type?: unknown }).type ?? '').split('/').pop() ?? '';

beforeAll(async () => {
  store = new MemoryAdmissionDeviceStore();
  const deviceKeysStore = new MemoryDeviceKeyStore();
  const replay = new MemoryDpopReplayStore(clock);
  const gate = new MemoryScannerGateStore(deviceKeysStore);
  const shift = new MemoryScannerShiftStore(gate);
  const devices = new MemoryScannerDeviceStore();
  svc = await createService({
    name: 'ticket-svc-admission-devices-http',
    module: AppModule.register({
      scanner: { store: devices, codes: new MemoryEnrollmentCodeStore(clock), replay, gate, shift },
      ticket: {
        deviceKeys: new DeviceKeys({ store: deviceKeysStore, clock }),
        admissionDevices: new AdmissionDevices({ store, clock }),
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeAdmin(),
    scanner: { devices, sessions: new FakeSessions(), replay },
  });
});

afterAll(async () => {
  await svc?.close().catch(() => {});
});

describe('계정 입장 기기 HTTP', () => {
  test('GET은 빈 목록, POST는 첫 기기를 활성으로 등록하고, 같은 키는 새 기기를 만들지 않는다', async () => {
    const empty = await svc.http.inject({ method: 'GET', url: '/v1/admission-devices', headers: { 'x-user-id': ACCOUNT, 'x-session-id': SESSION, 'x-user-aud': 'fan' } });
    expect(empty.statusCode).toBe(200);
    expect(JSON.parse(empty.payload)).toEqual({ items: [] });

    const j = await jwk();
    const body = { publicKeyJwk: j, name: 'Chrome · Windows', platform: 'desktop' };
    const first = await svc.http.inject({ method: 'POST', url: '/v1/admission-devices', headers, payload: JSON.stringify(body) });
    expect(first.statusCode).toBe(201);
    const parsed = JSON.parse(first.payload) as { device: { deviceId: string; active: boolean }; reboundTicketCount: number };
    expect(parsed.device.active).toBe(true);
    expect(parsed.reboundTicketCount).toBe(0);
    const again = await svc.http.inject({ method: 'POST', url: '/v1/admission-devices', headers, payload: JSON.stringify(body) });
    expect(again.statusCode).toBe(201);
    expect((JSON.parse(again.payload) as { device: { deviceId: string } }).device.deviceId).toBe(parsed.device.deviceId);
    expect((await store.list(ACCOUNT)).length).toBe(1);
  });

  test('4번째 기기는 409 admission-device-limit이고, replaceDeviceId로 기존 기기를 지우면 등록된다', async () => {
    // 첫 기기보다 뒤에 등록한다. 시각이 같으면 기기 차례가 무작위 ID로 갈려 아래 '남은 예비 기기' 시험이 흔들린다
    clock.advance(1);
    const keys = [await jwk(), await jwk(), await jwk(), await jwk()];
    await svc.http.inject({ method: 'POST', url: '/v1/admission-devices', headers, payload: JSON.stringify({ publicKeyJwk: keys[1], name: 'Phone', platform: 'mobile' }) });
    await svc.http.inject({ method: 'POST', url: '/v1/admission-devices', headers, payload: JSON.stringify({ publicKeyJwk: keys[2], name: 'Tablet', platform: 'tablet' }) });
    const over = await svc.http.inject({ method: 'POST', url: '/v1/admission-devices', headers, payload: JSON.stringify({ publicKeyJwk: keys[3], name: 'Another', platform: 'mobile' }) });
    expect(over.statusCode).toBe(409);
    expect(problemName(over.payload)).toBe('admission-device-limit');

    const list = (await store.list(ACCOUNT)).filter((d) => !d.active);
    const replace = await svc.http.inject({
      method: 'POST',
      url: '/v1/admission-devices',
      headers,
      payload: JSON.stringify({ publicKeyJwk: keys[3], name: 'Another', platform: 'mobile', replaceDeviceId: list[0]!.deviceId }),
    });
    expect(replace.statusCode).toBe(201);
    expect((JSON.parse(replace.payload) as { replacedDeviceId: string }).replacedDeviceId).toBe(list[0]!.deviceId);
  });

  test('PUT activation으로 활성 기기를 바꾸고 DELETE로 지우면 남은 예비 기기가 활성으로 올라간다', async () => {
    const all = await store.list(ACCOUNT);
    const active = all.find((d) => d.active)!;
    const standby = all.find((d) => !d.active)!;
    const act = await svc.http.inject({ method: 'POST', url: `/v1/admission-devices/${standby.deviceId}/activation`, headers });
    expect(act.statusCode).toBe(200);
    expect((JSON.parse(act.payload) as { device: { active: boolean } }).device.active).toBe(true);

    const del = await svc.http.inject({ method: 'DELETE', url: `/v1/admission-devices/${standby.deviceId}`, headers });
    expect(del.statusCode).toBe(200);
    const body = JSON.parse(del.payload) as { removedDeviceId: string; activeDevice: { deviceId: string } | null };
    expect(body.removedDeviceId).toBe(standby.deviceId);
    expect(body.activeDevice).not.toBeNull();
    expect(body.activeDevice!.deviceId).not.toBe(standby.deviceId);
    expect(body.activeDevice!.deviceId).toBe(active.deviceId);

    expect((await svc.http.inject({ method: 'DELETE', url: '/v1/admission-devices/0190f3a1-7c2e-7a00-8000-000000000099', headers })).statusCode).toBe(404);
  });

  test('잘못된 플랫폼은 400, 공개키가 곡선 위가 아니면 422다', async () => {
    const badPlatform = await svc.http.inject({ method: 'POST', url: '/v1/admission-devices', headers, payload: JSON.stringify({ publicKeyJwk: await jwk(), name: 'X', platform: 'watch' }) });
    expect(badPlatform.statusCode).toBe(400);
    const badKey = { kty: 'EC', crv: 'P-256', x: 'A'.repeat(43), y: 'A'.repeat(43) };
    const r = await svc.http.inject({ method: 'POST', url: '/v1/admission-devices', headers, payload: JSON.stringify({ publicKeyJwk: badKey, name: 'X', platform: 'desktop' }) });
    expect(r.statusCode).toBe(422);
    expect(problemName(r.payload)).toBe('invalid-device-key');
  });
});
