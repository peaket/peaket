// 스캐너·파트너 HTTP 경로 시험의 대역과 요청 만들기. 기기 증명(RFC 9449)과 역할 가드는 진짜를 지난다. 매표소와 초대권 시험이 함께 쓴다.
import { createHash, generateKeyPairSync, type KeyObject, randomUUID, sign } from 'node:crypto';
import { type AdminAuthz, type AdminAuthzPort, athOf, type Clock, type createService, type ScannerDeviceLookup, type ScannerDeviceRecord, type ScannerSessionAnswer, type ScannerSessionCheck } from '@peaket/platform';
import { EVENT, PROMOTER } from './box-office-world.js';

const HOST = 'scanner-api.peaket.example';
const TOKEN = 'staff-token';
export const SESSION = '0194f065-0000-7000-8000-0000000000a9';

export type Role = 'gate_lead' | 'gate_staff' | 'box_office';
export interface Staff {
  accountId: string;
  role: Role;
}
/** 스태프 세션 확인의 대역: 지금 로그인한 사람의 역할과 회차를 준다 */
export class Sessions implements ScannerSessionCheck {
  staff: Staff = { accountId: SESSION, role: 'gate_lead' };
  eventId = EVENT;
  valid = true;
  async check(): Promise<ScannerSessionAnswer> {
    return { valid: this.valid, role: this.staff.role, eventId: this.eventId, assignmentId: SESSION, accountId: this.staff.accountId, validFromMs: 1, validUntilMs: Number.MAX_SAFE_INTEGER, proxy: false };
  }
}
export class Devices implements ScannerDeviceLookup {
  record: ScannerDeviceRecord = { deviceId: 'device-1', status: 'ACTIVE', promoterId: PROMOTER, credentialType: 'DEVICE_KEY' };
  async byThumbprint(): Promise<ScannerDeviceRecord | null> {
    return this.record;
  }
}
export class Admins implements AdminAuthzPort {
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

/** 기기 증명과 게이트웨이가 붙이는 머리를 단 스캐너 요청을 보낸다 */
export function scannerCaller(q: { svc: Awaited<ReturnType<typeof createService>>; sessions: Sessions; clock: Clock }) {
  const device = deviceKey();
  return async (staff: Staff, method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, body?: object, headers: Record<string, string> = {}) => {
    // 세션 판정은 5초 캐시라 사람마다 세션을 나눈다
    q.sessions.staff = staff;
    const path = url.split('?')[0] ?? url;
    const proof = dpopProof(device, { jti: randomUUID(), htm: method, htu: `https://${HOST}${path}`, iat: Math.floor(q.clock.now() / 1000), ath: athOf(TOKEN) });
    const r = await q.svc.http.inject({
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
  };
}
