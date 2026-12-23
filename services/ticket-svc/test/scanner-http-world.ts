// 스캐너 HTTP 시험의 공용 준비(FIX-scanner-web-2026-12-23, O-T54). 시험 파일이 아니라 시험 파일들이 부르는 모듈이다.
// 메모리 저장소로 AppModule을 세우고 platform ScannerGuard를 실제로 지난다(scanner-gate-http.test.ts와 같은 꼴).
// 기기는 여러 대를 두고, 스태프 토큰을 붙인 요청과 기기 인증만 한 요청을 모두 만든다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { athOf, createService, fakeClock, MemoryDpopReplayStore, type AdminAuthzPort, type ScannerSessionAnswer, type ScannerSessionCheck } from '@peaket/platform';
import { calculateJwkThumbprint, exportJWK, generateKeyPair, type JWK, SignJWT } from 'jose';
import { AppModule } from '../src/app.module.js';
import { MemoryEnrollmentCodeStore } from '../src/modules/scanner/adapters/memory-enrollment-code-store.js';
import { MemoryScannerDeviceStore } from '../src/modules/scanner/adapters/memory-scanner-device-store.js';
import { MemoryScannerGateStore } from '../src/modules/scanner/adapters/memory-scanner-gate-store.js';
import { MemoryScannerShiftStore } from '../src/modules/scanner/adapters/memory-scanner-shift-store.js';

export const SCANNER_ORIGIN = 'https://scanner.peaket.example';
const HOST = 'scanner-api.peaket.example';
const PROMOTER = '0190f3a1-7c2e-7a00-8000-0000000a5401';
const ADMIN = '0190f3a1-7c2e-7a00-8000-0000000a5402';

class OperatorAuthz implements AdminAuthzPort {
  async getAdminAuthz(): Promise<{ valid: boolean; role: string }> {
    return { valid: true, role: 'operator' };
  }
}

/** identity-svc CheckScannerSession 자리. 세션과 기기를 함께 보고, 모르는 짝은 실제처럼 { valid: false }만 준다 */
export class SessionLedger implements ScannerSessionCheck {
  readonly answers = new Map<string, ScannerSessionAnswer>();
  /** 여기 든 세션은 확인 호출이 실패한다(identity-svc가 답하지 않음) */
  readonly down = new Set<string>();
  /** 확인 호출을 받은 차례대로(세션 ID) */
  readonly calls: string[] = [];
  /** 한때 겹친 확인 호출의 최댓값. 시험이 0으로 되돌려 쓴다 */
  peak = 0;
  #inFlight = 0;

  put(sessionId: string, deviceId: string, answer: ScannerSessionAnswer): void {
    this.answers.set(`${sessionId}/${deviceId}`, answer);
  }

  async check(q: { scannerSessionId: string; deviceId: string }): Promise<ScannerSessionAnswer> {
    this.calls.push(q.scannerSessionId);
    this.peak = Math.max(this.peak, ++this.#inFlight);
    try {
      // 답을 다음 차례로 미뤄, 나란히 부른 호출이 겹쳐 보이게 한다
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (this.down.has(q.scannerSessionId)) throw new Error('14 UNAVAILABLE: identity-svc가 답하지 않는다');
      return this.answers.get(`${q.scannerSessionId}/${q.deviceId}`) ?? { valid: false };
    } finally {
      this.#inFlight--;
    }
  }
}

interface DeviceKey {
  privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
  jwk: JWK;
  jkt: string;
}

export interface Staff {
  accountId: string;
  sessionId: string;
}

export async function scannerHttpWorld(o: { nowMs: number; wiring?: Record<string, unknown> }) {
  const clock = fakeClock({ now: o.nowMs });
  const devices = new MemoryScannerDeviceStore();
  const gate = new MemoryScannerGateStore();
  const shift = new MemoryScannerShiftStore(gate);
  const sessions = new SessionLedger();
  const replay = new MemoryDpopReplayStore(clock);
  const keys = new Map<string, DeviceKey>();
  const scanner = { store: devices, codes: new MemoryEnrollmentCodeStore(clock), replay, gate, shift, sessionLookup: sessions, ...o.wiring };
  const svc = await createService({
    name: 'ticket-svc-ot54',
    module: AppModule.register({ scanner }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: new Writable({ write: (_c, _e, cb) => cb() }),
    adminAuthz: new OperatorAuthz(),
    scanner: { devices, sessions, replay },
  });

  /** 등록하고 키를 묶은 기기 하나 */
  async function device(name: string): Promise<string> {
    const deviceId = randomUUID();
    const pair = await generateKeyPair('ES256', { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    const key = { privateKey: pair.privateKey, jwk, jkt: await calculateJwkThumbprint(jwk, 'sha256') };
    keys.set(deviceId, key);
    await devices.register({ deviceId, name, promoterId: PROMOTER, enrolledBy: ADMIN, atMs: clock.now() });
    await devices.bindCredential({ deviceId, jkt: key.jkt, atMs: clock.now() });
    return deviceId;
  }

  const place = (eventId: string, deviceId: string, gateZone = '동문', mode: 'IN' | 'OUT' = 'IN') =>
    shift.putPlacement({ eventId, deviceId, gateZone, mode, setBy: ADMIN, atMs: clock.now(), expectedVersion: 0 });

  /** staff가 없으면 기기 인증만 한 요청이다(스태프 토큰·신원 머리가 없다) */
  async function send(method: 'GET' | 'POST', path: string, deviceId: string, r: { staff?: Staff; body?: unknown } = {}) {
    const key = keys.get(deviceId)!;
    const token = r.staff ? `staff-${r.staff.sessionId}` : undefined;
    const dpop = await new SignJWT({
      jti: randomUUID(),
      htm: method,
      htu: `https://${HOST}${path}`,
      iat: Math.floor(clock.now() / 1000),
      ...(token === undefined ? {} : { ath: athOf(token) }),
    })
      .setProtectedHeader({ typ: 'dpop+jwt', alg: 'ES256', jwk: key.jwk })
      .sign(key.privateKey);
    const headers: Record<string, string> = { dpop, 'x-forwarded-proto': 'https', 'x-forwarded-host': HOST, origin: SCANNER_ORIGIN };
    if (r.staff && token !== undefined) {
      Object.assign(headers, {
        authorization: `DPoP ${token}`,
        'x-user-id': r.staff.accountId,
        'x-session-id': r.staff.sessionId,
        'x-user-aud': 'scanner',
        'x-user-jkt': key.jkt,
        'x-user-ath': athOf(token),
      });
    }
    if (r.body === undefined) return svc.http.inject({ method, url: path, headers });
    return svc.http.inject({ method, url: path, headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(r.body) });
  }

  return { clock, devices, gate, shift, sessions, device, place, send, close: () => svc.close() };
}

export type ScannerHttpWorld = Awaited<ReturnType<typeof scannerHttpWorld>>;
