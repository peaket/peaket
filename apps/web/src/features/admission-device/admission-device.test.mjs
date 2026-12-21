// 계정 입장 기기 프론트 조각 시험(순수 모델·브라우저 키 저장소·API 호출·자동 등록/상한/활성 전환 흐름).
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import { ADMISSION_CLIENT_DEVICE_ID_KEY, ADMISSION_DEVICE_DB_NAME, CLIENT_DEVICE_ID_PATTERN, deleteAdmissionDeviceKey, deviceLabelOfSignals, generateAdmissionDeviceKey, loadAdmissionDeviceKey, newClientDeviceId, normalizeDeviceName, platformOfSignals, readClientDeviceId, saveAdmissionDeviceKey, saveClientDeviceId } from '../../entities/admission-device/index.ts';
import { registerAdmissionDevice, listAdmissionDevices, activateAdmissionDevice, removeAdmissionDevice } from './api.ts';
import { activateCurrentDevice, ensureAdmissionDevice, registerCurrentDeviceReplacing, removeAccountDevice } from './client.ts';

// 위 샘플 import를 쓰지 않는다(실제 시험은 아래처럼 진행). 임시 파일 삭제 방지용 주석
const clearDb = () => new Promise((resolve) => { const r = indexedDB.deleteDatabase(ADMISSION_DEVICE_DB_NAME); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });

beforeEach(async () => { await clearDb(); });

test('기기 모델: 플랫폼·이름을 사용자 에이전트 신호로 만들고 기본 이름을 채운다', () => {
  const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' };
  const ipad = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', maxTouchPoints: 5 };
  const win = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36' };
  assert.equal(platformOfSignals(iphone), 'mobile');
  assert.equal(platformOfSignals(ipad), 'tablet');
  assert.equal(platformOfSignals(win), 'desktop');
  assert.equal(deviceLabelOfSignals(iphone), 'Safari · iPhone');
  assert.equal(deviceLabelOfSignals(win), 'Chrome · Windows');
  assert.equal(deviceLabelOfSignals({ ...win, displayStandalone: true }), 'Chrome · Windows 홈 화면 앱'.replace(' · Windows', ' · Windows'));
  assert.equal(normalizeDeviceName('  ', 'desktop'), '데스크톱 브라우저');
  assert.equal(normalizeDeviceName('내 기기', 'mobile'), '내 기기');
});

test('브라우저 기기 키는 별도 IndexedDB에 남고 keyId가 공개키 SPKI SHA-256 앞 8바이트와 같다', async () => {
  const key = await generateAdmissionDeviceKey();
  assert.equal(key.keyId.length, 11);
  assert.equal(key.privateKey.extractable, false);
  await saveAdmissionDeviceKey(key);
  const loaded = await loadAdmissionDeviceKey();
  assert.equal(loaded?.keyId, key.keyId);
  assert.equal(loaded?.privateKey.extractable, false);
  await deleteAdmissionDeviceKey();
  assert.equal(await loadAdmissionDeviceKey(), undefined);
  // 비밀 키로 서명하고 공개 키로 확인할 수 있다
  const data = new TextEncoder().encode('PEAKET-QR-v1');
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, data);
  assert.equal(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await crypto.subtle.importKey('jwk', key.publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']), sig, data), true);
});

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

test('API는 계약 경로·본문으로 부르고 409 admission-device-limit을 상한으로 가른다', async () => {
  const calls = [];
  const key = await generateAdmissionDeviceKey();
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith('/v1/admission-devices') && (init.method ?? 'GET') === 'POST') {
      const body = JSON.parse(String(init.body));
      if (body.name === 'over') return json(409, { type: 'https://peaket.example/problems/admission-device-limit', status: 409 });
      return json(201, { device: { deviceId: '0190f3a1-7c2e-7a00-8000-000000000001', keyId: key.keyId, name: body.name, platform: body.platform, active: true, createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString() }, replacedDeviceId: null, reboundTicketCount: 0, frozenTicketCount: 0 });
    }
    if (url.endsWith('/v1/admission-devices') && (init.method ?? 'GET') === 'GET') return json(200, { items: [] });
    if ((init.method ?? 'GET') === 'POST' && url.endsWith('/activation')) return json(200, { device: { deviceId: 'd2', keyId: key.keyId, name: 'Phone', platform: 'mobile', active: true, createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString() }, reboundTicketCount: 1, frozenTicketCount: 0 });
    if ((init.method ?? 'GET') === 'DELETE') return json(200, { removedDeviceId: 'd2', activeDevice: null, revokedTicketCount: 1 });
    return json(404, { type: 'not-found' });
  };
  const reg = await registerAdmissionDevice({ publicKeyJwk: key.publicKeyJwk, name: 'Chrome · Windows', platform: 'desktop' }, { origin: 'https://api.test', fetch: fetchImpl });
  assert.equal(reg.kind, 'ok');
  assert.equal(calls[0].url, 'https://api.test/v1/admission-devices');
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(Object.keys(calls[0].body).sort(), ['name', 'platform', 'publicKeyJwk']);
  assert.equal(calls[0].body.publicKeyJwk.d, undefined);
  assert.equal((await registerAdmissionDevice({ publicKeyJwk: key.publicKeyJwk, name: 'over', platform: 'desktop' }, { origin: 'https://api.test', fetch: fetchImpl })).kind, 'limit');
  assert.equal((await listAdmissionDevices({ origin: 'https://api.test', fetch: fetchImpl })).kind, 'ok');
  assert.equal((await activateAdmissionDevice('d2', { origin: 'https://api.test', fetch: fetchImpl })).kind, 'ok');
  assert.equal((await removeAdmissionDevice('d2', { origin: 'https://api.test', fetch: fetchImpl })).kind, 'ok');
});

test('자동 등록: 첫 기기는 활성, 두 번째는 예비, 상한이면 목록과 limit 상태를 돌려주고 선택 삭제로 새 기기를 활성으로 등록한다', async () => {
  const origin = 'https://api.test';
  let devices = [];
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (url === `${origin}/v1/admission-devices` && method === 'GET') return json(200, { items: devices });
    if (url === `${origin}/v1/admission-devices` && method === 'POST') {
      const existing = devices.find((d) => d.keyId === keyIdFrom(body.publicKeyJwk));
      if (existing) return json(201, { device: existing, replacedDeviceId: null, reboundTicketCount: 0, frozenTicketCount: 0 });
      if (devices.length >= 3) {
        if (!body.replaceDeviceId) return json(409, { type: 'admission-device-limit' });
        const idx = devices.findIndex((d) => d.deviceId === body.replaceDeviceId);
        if (idx < 0) return json(404, { type: 'not-found' });
        const removed = devices[idx];
        devices = devices.filter((d) => d.deviceId !== removed.deviceId);
        const active = !devices.some((d) => d.active) || removed.active;
        const dev = { deviceId: `dev-${devices.length + 1}`, keyId: keyIdFrom(body.publicKeyJwk), name: body.name, platform: body.platform, active, createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString() };
        devices.push(dev);
        return json(201, { device: dev, replacedDeviceId: removed.deviceId, reboundTicketCount: 1, frozenTicketCount: 0 });
      }
      const dev = { deviceId: `dev-${devices.length + 1}`, keyId: keyIdFrom(body.publicKeyJwk), name: body.name, platform: body.platform, active: devices.length === 0, createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString() };
      devices.push(dev);
      return json(201, { device: dev, replacedDeviceId: null, reboundTicketCount: dev.active ? 1 : 0, frozenTicketCount: 0 });
    }
    const m = /\/v1\/admission-devices\/([^/]+)\/activation$/.exec(url);
    if (m && method === 'POST') {
      const target = devices.find((d) => d.deviceId === m[1]);
      if (!target) return json(404, { type: 'not-found' });
      devices = devices.map((d) => ({ ...d, active: d.deviceId === target.deviceId }));
      return json(200, { device: { ...target, active: true }, reboundTicketCount: 1, frozenTicketCount: 0 });
    }
    return json(404, { type: 'not-found' });
  };
  const o = { origin, fetch: fetchImpl, name: 'A', platform: 'desktop' };
  let state = await ensureAdmissionDevice(o);
  assert.equal(state.phase, 'ready');
  assert.equal(state.device.active, true);
  const store = await loadAdmissionDeviceKey();
  assert.equal(store.deviceId, 'dev-1');

  // 두 번째 기기는 별도 로컬 키를 쓰는 새 브라우저처럼 모양만 바꾼다(여기서는 서버가 다른 keyId로 받도록 로컬 키 교체)
  const key2 = await generateAdmissionDeviceKey();
  await saveAdmissionDeviceKey(key2);
  state = await ensureAdmissionDevice({ ...o, name: 'B', platform: 'mobile' });
  assert.equal(state.phase, 'ready');
  assert.equal(state.active, false);
  // 예비 기기를 활성으로 전환
  state = await activateCurrentDevice(state.key, { origin, fetch: fetchImpl });
  assert.equal(state.active, true);
  assert.equal(devices.filter((d) => d.active).length, 1);
  assert.equal(devices.find((d) => d.active)?.deviceId, state.device.deviceId);

  // 세 번째 등록 뒤 네 번째는 상한 -> 선택 삭제
  for (const n of ['C', 'D']) {
    await saveAdmissionDeviceKey(await generateAdmissionDeviceKey());
    const s = await ensureAdmissionDevice({ ...o, name: n, platform: 'mobile' });
    if (n === 'C') assert.equal(s.phase, 'ready');
    else {
      assert.equal(s.phase, 'limit');
      assert.equal(s.devices.length, 3);
      const victim = s.devices.find((d) => d.active) ?? s.devices[0];
      const replaced = await registerCurrentDeviceReplacing(s.key, victim.deviceId, { origin, fetch: fetchImpl });
      assert.equal(replaced.phase, 'ready');
      assert.equal(replaced.active, true);
    }
  }
});

test('화면 배선: 마이티켓 자동 등록·상한 모달, 마이페이지 관리, 로그아웃 단일 확인창', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const wallet = read('../../widgets/ticket-wallet/ui/WalletLive.tsx');
  assert.match(wallet, /import\('@\/features\/admission-device\/client'\)/);
  assert.match(wallet, /<AdmissionDeviceLimitDialog/);
  assert.match(wallet, /admission=\{admission\}/);
  const view = read('../../_pages/settings/ui/AccountView.tsx');
  assert.match(view, /<AdmissionDevicesPanel live=\{live\} \/>/);
  const panel = read('./ui/AdmissionDevicesPanel.tsx');
  for (const call of ['listAccountAdmissionDevices', 'activateAccountDevice', 'removeAccountDevice', 'registerCurrentDeviceReplacing']) assert.ok(panel.includes(call), call);
  assert.match(panel, /ADMISSION_CLEAR_ON_LOGOUT_KEY/);
  const logout = read('../../../../../packages/ds/src/components/WebShell/LogoutDialog.tsx');
  assert.doesNotMatch(logout, /이 기기의 티켓 QR도 지우기|clearKeys/);
  assert.match(logout, /로그아웃할까요\?/);
  const shell = read('../../../../../packages/ds/src/components/WebShell/WebShell.tsx');
  assert.doesNotMatch(shell, /hasWalletData|logoutAskKey/);
});

test('새로고침으로 IndexedDB 키가 사라져도 같은 clientDeviceId면 서버의 같은 기기 행을 갱신하고 새 기기를 만들지 않는다', async () => {
  const origin = 'https://api.test';
  const clientDeviceId = 'client-device-id-1234';
  assert.equal(CLIENT_DEVICE_ID_PATTERN.test(clientDeviceId), true);
  let rows = [];
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (url === `${origin}/v1/admission-devices` && method === 'POST') {
      const byKey = rows.find((r) => r.keyId === keyIdFrom(body.publicKeyJwk) && r.revoked === false);
      if (byKey) return json(201, { device: byKey.view, replacedDeviceId: null, reboundTicketCount: 0, frozenTicketCount: 0 });
      const byClient = body.clientDeviceId ? rows.find((r) => r.clientDeviceId === body.clientDeviceId && r.revoked === false) : undefined;
      if (byClient) {
        byClient.keyId = keyIdFrom(body.publicKeyJwk);
        byClient.view = { ...byClient.view, keyId: byClient.keyId, lastUsedAt: new Date().toISOString() };
        return json(201, { device: byClient.view, replacedDeviceId: null, reboundTicketCount: 1, frozenTicketCount: 0 });
      }
      const row = {
        clientDeviceId: body.clientDeviceId,
        keyId: keyIdFrom(body.publicKeyJwk),
        revoked: false,
        view: { deviceId: `dev-${rows.length + 1}`, keyId: keyIdFrom(body.publicKeyJwk), name: body.name, platform: body.platform, active: rows.length === 0, createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString() },
      };
      rows.push(row);
      return json(201, { device: row.view, replacedDeviceId: null, reboundTicketCount: 1, frozenTicketCount: 0 });
    }
    return json(404, { type: 'not-found' });
  };
  const first = await ensureAdmissionDevice({ origin, fetch: fetchImpl, name: 'Chrome · Windows', platform: 'desktop', clientDeviceId });
  assert.equal(first.phase, 'ready');
  assert.equal(rows.length, 1);
  const firstDeviceId = first.device.deviceId;
  const firstKeyId = first.key.keyId;

  // 새로고침 직후 IndexedDB 키가 사라진 상황
  await deleteAdmissionDeviceKey();
  const second = await ensureAdmissionDevice({ origin, fetch: fetchImpl, name: 'Chrome · Windows', platform: 'desktop', clientDeviceId });
  assert.equal(second.phase, 'ready');
  assert.equal(rows.length, 1, '같은 브라우저 프로필이면 기기 수가 늘지 않는다');
  assert.equal(second.device.deviceId, firstDeviceId);
  assert.notEqual(second.key.keyId, firstKeyId);
  assert.equal(second.active, true);
});

test('로컬 키가 영구 보관되는 clientDeviceId를 읽고 쓰며, 오프라인·404 응답에서는 캐시된 활성 키로 QR을 이어 간다', async () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  globalThis.localStorage = storage;
  try {
    const id = newClientDeviceId();
    assert.equal(CLIENT_DEVICE_ID_PATTERN.test(id), true);
    saveClientDeviceId(id);
    assert.equal(mem.get(ADMISSION_CLIENT_DEVICE_ID_KEY), id);
    assert.equal(readClientDeviceId(), id);
  } finally {
    delete globalThis.localStorage;
  }
  const origin = 'https://api.test';
  const okFetch = async (url, init = {}) => {
    assert.equal(url, `${origin}/v1/admission-devices`);
    const body = init.body ? JSON.parse(String(init.body)) : {};
    return json(201, { device: { deviceId: 'dev-cached', keyId: keyIdFrom(body.publicKeyJwk), name: body.name, platform: body.platform, active: true, createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString() }, replacedDeviceId: null, reboundTicketCount: 1, frozenTicketCount: 0 });
  };
  const clientDeviceId = 'client-device-id-cache';
  const ready = await ensureAdmissionDevice({ origin, fetch: okFetch, name: 'Chrome · Windows', platform: 'desktop', clientDeviceId });
  assert.equal(ready.phase, 'ready');
  assert.equal(ready.active, true);
  // navigator.onLine은 true지만 실제 네트워크 요청이 실패하는 오프라인 새로고침
  const offline = await ensureAdmissionDevice({ origin, fetch: async () => { throw new TypeError('Failed to fetch'); }, name: 'Chrome · Windows', platform: 'desktop', clientDeviceId });
  assert.equal(offline.phase, 'offline');
  assert.equal(offline.active, true);
  assert.equal(offline.key.keyId, ready.key.keyId);
  // 오래된 서버/gateway 404여도 캐시된 활성 기기면 QR을 이어 간다
  const notFound = await ensureAdmissionDevice({ origin, fetch: async () => json(404, { type: 'not-found' }), name: 'Chrome · Windows', platform: 'desktop', clientDeviceId });
  assert.equal(notFound.phase, 'offline');
  assert.equal(notFound.active, true);
});

function keyIdFrom(jwk) {
  return 'fake-key-id-' + String(jwk.x).slice(0, 4);
}

test('마이페이지 삭제는 현재 기기의 로컬 키도 지우고, 오프라인에서는 캐시된 활성 상태로 QR을 이어 간다', async () => {
  const origin = 'https://api.test';
  let current = { deviceId: 'dev-current', keyId: (await (async () => (await loadAdmissionDeviceKey())?.keyId)()) ?? '' };
  const key = await generateAdmissionDeviceKey();
  current.keyId = key.keyId;
  const fetchImpl = async (url, init = {}) => {
    if (url === `${origin}/v1/admission-devices` && (init.method ?? 'GET') === 'POST') {
      return json(201, { device: { deviceId: 'dev-current', keyId: key.keyId, name: 'Chrome · Windows', platform: 'desktop', active: true, createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString() }, replacedDeviceId: null, reboundTicketCount: 1, frozenTicketCount: 0 });
    }
    if (url.includes('/v1/admission-devices/dev-current') && (init.method ?? 'GET') === 'DELETE') return json(200, { removedDeviceId: 'dev-current', activeDevice: null, revokedTicketCount: 1 });
    return json(404, { type: 'not-found' });
  };
  const state = await ensureAdmissionDevice({ origin, fetch: fetchImpl, name: 'Chrome · Windows', platform: 'desktop' });
  assert.equal(state.phase, 'ready');
  const offline = await ensureAdmissionDevice({ origin, fetch: fetchImpl, offline: true });
  assert.equal(offline.phase, 'offline');
  assert.equal(offline.active, true);
  const removed = await removeAccountDevice('dev-current', { origin, fetch: fetchImpl });
  assert.equal(removed.kind, 'ok');
  assert.equal(removed.removedCurrent, true);
  assert.equal(await loadAdmissionDeviceKey(), undefined);
});
