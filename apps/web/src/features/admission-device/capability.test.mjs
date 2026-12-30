import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ADMISSION_DEVICE_DB_NAME, deleteAdmissionDeviceKey, generateAdmissionDeviceKey, loadAdmissionDeviceKey, probeAdmissionDeviceKeyStorage, saveAdmissionDeviceKey } from '../../entities/admission-device/index.ts';
import { checkAdmissionDeviceCapability, probeAdmissionDeviceCrypto } from './capability.ts';
import { ensureAdmissionDevice, activateCurrentDevice } from './client.ts';
import { browserSupportOf } from './support.ts';

const UA_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const UA_KAKAO = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1 KAKAOTALK 10.5.0';
const subtle = globalThis.crypto.subtle;

test('capability: 브라우저 판정·보안 컨텍스트·암호·저장소 자가 점검을 순서대로 거른다', async () => {
  const okDeps = {
    isBrowser: true,
    userAgent: UA_CHROME,
    secureContext: true,
    subtle,
    indexedDB: globalThis.indexedDB,
    cryptoProbe: async () => true,
    storageProbe: async () => ({ ok: true }),
  };
  assert.deepEqual(await checkAdmissionDeviceCapability(okDeps), { ok: true });
  assert.deepEqual(await checkAdmissionDeviceCapability({ ...okDeps, userAgent: UA_KAKAO }), { ok: false, reason: 'in-app' });
  assert.deepEqual(await checkAdmissionDeviceCapability({ ...okDeps, userAgent: 'curl/8.7.1' }), { ok: false, reason: 'unsupported-browser' });
  assert.deepEqual(await checkAdmissionDeviceCapability({ ...okDeps, secureContext: false }), { ok: false, reason: 'insecure-context' });
  assert.deepEqual(await checkAdmissionDeviceCapability({ ...okDeps, subtle: null }), { ok: false, reason: 'no-webcrypto' });
  assert.deepEqual(await checkAdmissionDeviceCapability({ ...okDeps, indexedDB: null }), { ok: false, reason: 'no-indexeddb' });
  assert.deepEqual(await checkAdmissionDeviceCapability({ ...okDeps, cryptoProbe: async () => false }), { ok: false, reason: 'no-webcrypto' });
  assert.deepEqual(await checkAdmissionDeviceCapability({ ...okDeps, storageProbe: async () => ({ ok: false, reason: 'storage-unavailable' }) }), { ok: false, reason: 'storage-unavailable' });
  assert.deepEqual(await checkAdmissionDeviceCapability({ ...okDeps, storageProbe: async () => ({ ok: false, reason: 'key-not-persisted' }) }), { ok: false, reason: 'key-not-persisted' });
  assert.equal(await probeAdmissionDeviceCrypto(subtle), true);
});

test('probeAdmissionDeviceKeyStorage: 실제 키를 건드리지 않고 추출 불가 키를 저장·재조회·서명한 뒤 지운다', async () => {
  await new Promise((resolve) => {
    const r = indexedDB.deleteDatabase(ADMISSION_DEVICE_DB_NAME);
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
  const real = await generateAdmissionDeviceKey(subtle);
  await saveAdmissionDeviceKey(real);
  try {
    assert.deepEqual(await probeAdmissionDeviceKeyStorage(subtle, indexedDB), { ok: true });
    const after = await loadAdmissionDeviceKey();
    assert.equal(after?.keyId, real.keyId);
    assert.equal(after?.privateKey.extractable, false);
    assert.deepEqual(await probeAdmissionDeviceKeyStorage(subtle, null), { ok: false, reason: 'no-indexeddb' });
  } finally {
    await deleteAdmissionDeviceKey();
  }
});

test('지원 게이트: ensureAdmissionDevice·activateCurrentDevice는 점검 실패 시 키 생성과 서버 호출 없이 unsupported 상태를 돌려준다', async () => {
  let calls = 0;
  const failFetch = async () => {
    calls += 1;
    return new Response('{}', { status: 500 });
  };
  const capability = async () => ({ ok: false, reason: 'in-app' });
  const state = await ensureAdmissionDevice({ origin: 'https://api.test', fetch: failFetch, capability });
  assert.equal(state.phase, 'unsupported');
  assert.deepEqual(state.unsupported, { reason: 'in-app', canOpenInApp: true });
  assert.equal(calls, 0);
  assert.equal(await loadAdmissionDeviceKey(), undefined);
  const activated = await activateCurrentDevice({ keyId: 'k', privateKey: realPrivateKey(), publicKeyJwk: {}, createdAt: 0, deviceId: 'd' }, { origin: 'https://api.test', fetch: failFetch, capability });
  assert.equal(activated.phase, 'unsupported');
  assert.equal(calls, 0);
});

function realPrivateKey() {
  return { type: 'private', extractable: false, algorithm: { name: 'ECDSA', namedCurve: 'P-256' }, usages: ['sign'] };
}

test('등록 성공 뒤 navigator.storage.persist()를 best-effort로 부르고 거부해도 등록은 계속된다', async () => {
  await deleteAdmissionDeviceKey();
  let persisted = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: UA_CHROME,
      onLine: true,
      storage: {
        persist: async () => {
          persisted += 1;
          return false;
        },
      },
    },
  });
  try {
    const fetchImpl = async (url, init = {}) => {
      assert.equal(String(url), 'https://api.test/v1/admission-devices');
      assert.equal(init.method, 'POST');
      const body = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          device: { deviceId: 'dev-persist', keyId: 'key-1', name: body.name, platform: body.platform, active: true, createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString() },
          replacedDeviceId: null,
          reboundTicketCount: 0,
          frozenTicketCount: 0,
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    };
    const state = await ensureAdmissionDevice({
      origin: 'https://api.test',
      fetch: fetchImpl,
      capability: async () => ({ ok: true }),
      name: 'Chrome',
      platform: 'desktop',
      clientDeviceId: 'client-device-id-persist',
    });
    assert.equal(state.phase, 'ready');
    assert.equal(persisted, 1);
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    await deleteAdmissionDeviceKey();
  }
});

test('화면 배선: 미티켓 자동등록 unsupported는 모달을 열고 QR 서명을 막으며, 마이페이지 등록·활성화도 같은 모달을 쓴다', () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const wallet = read('../../widgets/ticket-wallet/ui/WalletLive.tsx');
  const panel = read('./ui/AdmissionDevicesPanel.tsx');
  const device = read('../wallet-device-key/ui/AccountDeviceQr.tsx');
  const dialog = read('./ui/AdmissionDeviceUnsupportedDialog.tsx');
  const client = read('./client.ts');
  assert.match(wallet, /<AdmissionDeviceUnsupportedDialog/);
  assert.match(wallet, /admission\.phase === 'unsupported' && !unsupportedClosed/);
  assert.match(panel, /<AdmissionDeviceUnsupportedDialog/);
  assert.match(panel, /state\.phase === 'unsupported'/);
  assert.match(device, /admission\.phase === 'unsupported'/);
  assert.match(dialog, /openInBrowserHref/);
  assert.match(dialog, /주소 복사/);
  assert.match(client, /supportGate/);
  assert.match(client, /requestPersist\(\)/);
  assert.match(client, /\.storage/);
  assert.equal(browserSupportOf(UA_CHROME).ok, true);
});
