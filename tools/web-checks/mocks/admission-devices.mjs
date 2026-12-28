// 계정 입장 기기 API의 대역(openapi /v1/admission-devices, ADR-0493). 월렛을 여는 검사가 함께 쓴다.
// 서버(ticket-svc admission-devices)와 같은 규칙만 흉내 낸다: 같은 clientDeviceId면 같은 기기 행의 키만 바꾸고, 첫 기기는 활성·다음은 예비,
// 3대를 넘으면 409, replaceDeviceId면 그 기기를 지우고 넣는다. keyId는 정본의 식으로 이 자리에서 다시 셈해 화면이 보낸 값을 믿지 않는다.
import { createHash, createPublicKey, randomUUID } from 'node:crypto';
import { http, HttpResponse } from 'msw';

const LIMIT = 3;

/** 공개키 SPKI DER의 SHA-256 앞 8바이트(base64url 11자, offline-gate §2·§3) */
export function keyIdOfJwk(jwk) {
  const spki = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' }).export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(spki).digest().subarray(0, 8).toString('base64url');
}

/** 이미 등록된 다른 기기 한 대 */
export const otherDevice = (name, active = false, platform = 'mobile') => ({ deviceId: randomUUID(), keyId: 'AAAAAAAAAAA', name, platform, active, createdAt: '2026-12-01T00:00:00.000Z', lastUsedAt: '2026-12-02T00:00:00.000Z' });

const problem = (status, title, type = 'about:blank') => HttpResponse.json({ type, title, status }, { status, headers: { 'content-type': 'application/problem+json' } });

/**
 * 처리기와 그 상태. posts는 받은 등록 본문, activated는 활성으로 바꾼 기기이고, down을 true로 두면 연결 끊김이 된다
 * @param {ReturnType<typeof otherDevice>[]} [registered] 이미 등록된 기기
 */
export function admissionDevices(registered = []) {
  const state = { devices: [...registered], posts: [], activated: [], down: false };
  const clientIds = new Map();

  function register(body) {
    const keyId = keyIdOfJwk(body.publicKeyJwk);
    const at = new Date().toISOString();
    const mine = state.devices.find((d) => d.deviceId === clientIds.get(body.clientDeviceId));
    if (mine) {
      Object.assign(mine, { keyId, lastUsedAt: at });
      return HttpResponse.json({ device: mine, replacedDeviceId: null, reboundTicketCount: 0, frozenTicketCount: 0 });
    }
    const replaced = state.devices.find((d) => d.deviceId === body.replaceDeviceId);
    if (!replaced && state.devices.length >= LIMIT) return problem(409, 'Conflict', 'https://peaket.example/problems/admission-device-limit');
    state.devices = state.devices.filter((d) => d !== replaced);
    const device = { deviceId: randomUUID(), keyId, name: body.name, platform: body.platform, active: !state.devices.some((d) => d.active), createdAt: at, lastUsedAt: at };
    state.devices.push(device);
    clientIds.set(body.clientDeviceId, device.deviceId);
    return HttpResponse.json({ device, replacedDeviceId: replaced?.deviceId ?? null, reboundTicketCount: 0, frozenTicketCount: 0 }, { status: 201 });
  }

  function activate(deviceId) {
    const target = state.devices.find((d) => d.deviceId === deviceId);
    if (!target) return problem(404, 'Not Found');
    for (const d of state.devices) d.active = d === target;
    state.activated.push(target.deviceId);
    return HttpResponse.json({ device: target, reboundTicketCount: 1, frozenTicketCount: 0 });
  }

  const handlers = [
    http.all('*/v1/admission-devices*', () => (state.down ? HttpResponse.error() : undefined)),
    http.get('*/v1/admission-devices', () => HttpResponse.json({ items: state.devices })),
    http.post('*/v1/admission-devices', async ({ request }) => {
      const body = await request.json();
      state.posts.push(body);
      return register(body);
    }),
    http.post('*/v1/admission-devices/:deviceId/activation', ({ params }) => activate(params.deviceId)),
    http.all('*/v1/admission-devices/*', () => problem(404, 'Not Found')),
  ];
  return { state, handlers };
}
