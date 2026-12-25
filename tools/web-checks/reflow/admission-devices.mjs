// 계정 입장 기기 API의 대역(openapi /v1/admission-devices, ADR-0493). 월렛을 여는 reflow 검사가 함께 쓴다.
// 서버(ticket-svc admission-devices)와 같은 규칙만 흉내 낸다: 같은 clientDeviceId면 같은 기기 행의 키만 바꾸고, 첫 기기는 활성·다음은 예비,
// 3대를 넘으면 409, replaceDeviceId면 그 기기를 지우고 넣는다. keyId는 정본의 식으로 이 자리에서 다시 셈해 화면이 보낸 값을 믿지 않는다.
import { createHash, createPublicKey, randomUUID } from 'node:crypto';
import { FAN_API_ORIGIN } from '../csp/pages.mjs';

const LIMIT = 3;

/** 공개키 SPKI DER의 SHA-256 앞 8바이트(base64url 11자, offline-gate §2·§3) */
export function keyIdOfJwk(jwk) {
  const spki = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' }).export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(spki).digest().subarray(0, 8).toString('base64url');
}

/** 이미 등록된 다른 기기 한 대 */
export const otherDevice = (name, active = false, platform = 'mobile') => ({ deviceId: randomUUID(), keyId: 'AAAAAAAAAAA', name, platform, active, createdAt: '2026-12-01T00:00:00.000Z', lastUsedAt: '2026-12-02T00:00:00.000Z' });

/**
 * 대역을 단다. 다른 팬 API 대역보다 나중에 달아야 이것이 받는다(Playwright는 나중 것부터 본다).
 * 돌려준 값의 posts는 받은 등록 본문, activated는 활성으로 바꾼 기기, down을 true로 두면 연결 끊김이 된다
 */
export async function admissionDevices(context, web, devices = []) {
  const cors = { 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true', vary: 'Origin' };
  const state = { devices: [...devices], posts: [], activated: [], down: false };
  const clientIds = new Map();
  const json = (status, body) => ({ status, headers: { ...cors, 'content-type': status >= 400 ? 'application/problem+json' : 'application/json', 'cache-control': 'private, no-store' }, body: JSON.stringify(body) });
  const api = new URL(FAN_API_ORIGIN).origin;
  await context.route(
    (url) => url.origin === api && url.pathname.startsWith('/v1/admission-devices'),
    (route) => {
      const req = route.request();
      if (state.down) return route.abort('internetdisconnected');
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST, DELETE', 'access-control-allow-headers': req.headers()['access-control-request-headers'] ?? '' } });
      const [, id, action] = /^\/v1\/admission-devices(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(new URL(req.url()).pathname) ?? [];
      if (req.method() === 'GET' && !id) return route.fulfill(json(200, { items: state.devices }));
      if (req.method() === 'POST' && !id) {
        const body = req.postDataJSON();
        state.posts.push(body);
        const keyId = keyIdOfJwk(body.publicKeyJwk);
        const at = new Date().toISOString();
        const mine = state.devices.find((d) => d.deviceId === clientIds.get(body.clientDeviceId));
        if (mine) {
          Object.assign(mine, { keyId, lastUsedAt: at });
          return route.fulfill(json(200, { device: mine, replacedDeviceId: null, reboundTicketCount: 0, frozenTicketCount: 0 }));
        }
        const replaced = state.devices.find((d) => d.deviceId === body.replaceDeviceId);
        if (!replaced && state.devices.length >= LIMIT) return route.fulfill(json(409, { type: 'https://peaket.example/problems/admission-device-limit', title: 'Conflict', status: 409 }));
        state.devices = state.devices.filter((d) => d !== replaced);
        const device = { deviceId: randomUUID(), keyId, name: body.name, platform: body.platform, active: !state.devices.some((d) => d.active), createdAt: at, lastUsedAt: at };
        state.devices.push(device);
        clientIds.set(body.clientDeviceId, device.deviceId);
        return route.fulfill(json(201, { device, replacedDeviceId: replaced?.deviceId ?? null, reboundTicketCount: 0, frozenTicketCount: 0 }));
      }
      const target = state.devices.find((d) => d.deviceId === id);
      if (req.method() === 'POST' && action === 'activation' && target) {
        for (const d of state.devices) d.active = d === target;
        state.activated.push(target.deviceId);
        return route.fulfill(json(200, { device: target, reboundTicketCount: 1, frozenTicketCount: 0 }));
      }
      return route.fulfill(json(404, { type: 'about:blank', title: 'Not Found', status: 404 }));
    },
  );
  return state;
}

/** 이 브라우저의 입장 기기 키(IndexedDB peaket-admission-device). DB를 만들지 않고 읽는다. 없으면 null */
export const storedDeviceKey = (page) =>
  page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'peaket-admission-device')) return null;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('peaket-admission-device');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const get = db.transaction('identity', 'readonly').objectStore('identity').get('browser');
        get.onsuccess = () => {
          db.close();
          const k = get.result;
          resolve(k ? { keyId: k.keyId, extractable: k.privateKey.extractable, active: k.active ?? null } : null);
        };
        get.onerror = () => reject(get.error);
      };
    });
  });
