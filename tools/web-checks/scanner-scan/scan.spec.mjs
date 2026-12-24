// F-05-4 스캐너 실제 연결 화면 시험(계획 docs/review/plans/F-05-4.md §8): ?live=1 근무 준비 → 판정 → 큐·기기 저장소, 새로고침·오프라인 판정,
// 업로드 401 invalid_token, [로그아웃], 저장소 셋의 개인정보 칸, BarcodeDetector 없음, 오차를 잰 적 없는 기기, 판정 화면 유지.
// 정본: docs/features/offline-gate.md §6.4 '스캐너 앱 판정 첫 구현'·§6.5 '업로드 첫 구현', docs/frontend.md §3.8 '회차 목록 저장', docs/design/d5-screen-blueprint.md §8.2~§8.4.
// 스캐너 API는 page.route로 openapi 모양 응답을 준다(덧붙임 시험). 서버 쪽 판정은 services/ticket-svc/test-int/scanner-f054.int.test.ts가 본다.
// QR v1은 시험이 Node WebCrypto 키로 offline-gate §3 형식대로 직접 서명한다(월렛 코드를 읽지 않는다).
import { expect, test } from '@playwright/test';

const API = 'https://scanner-api.peaket.example';
const EVENT = '0190f3a1-7c2e-7a00-8000-0000000f5481';
const DEVICE = '0190f3a1-7c2e-7a00-8000-0000000f5482';
const SESSION = '0190f3a1-7c2e-7a00-8000-0000000f5483';
const TICKET = '0190f3a1-7c2e-7a00-8b2a-6c1d5e7f5401';
const SEAT = 'R구역 12열 8번';
/** 판정 결과(ds ScanResult, role=alert) 가운데 그 글이 든 것 */
const verdict = (page, text) => page.getByRole('alert').filter({ hasText: text });
/** 관람객 개인정보로 읽히는 칸 이름(ASVS 14.3.3) */
const PERSONAL_FIELD = /name|phone|mobile|tel$|email|mail|contact|holder|buyer|이름|연락처|전화/i;

// ---- QR v1(offline-gate §3) ----
const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
function base45(bytes) {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const n = bytes[i] * 256 + bytes[i + 1];
    out += B45[n % 45] + B45[Math.floor(n / 45) % 45] + B45[Math.floor(n / 2025)];
  }
  if (bytes.length % 2 === 1) {
    const n = bytes[bytes.length - 1];
    out += B45[n % 45] + B45[Math.floor(n / 45)];
  }
  return out;
}
async function walletKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const compressed = new Uint8Array(33);
  compressed[0] = (raw[64] & 1) === 1 ? 0x03 : 0x02;
  compressed.set(raw.slice(1, 33), 1);
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const keyIdBytes = new Uint8Array(await crypto.subtle.digest('SHA-256', spki)).slice(0, 8);
  return { privateKey: pair.privateKey, keyIdBytes, keyId: Buffer.from(keyIdBytes).toString('base64url'), publicKey: Buffer.from(compressed).toString('base64url') };
}
async function qrOf(k, ticketId, atMs) {
  const id = Buffer.from(ticketId.replace(/-/g, ''), 'hex');
  const ts = Buffer.alloc(4);
  ts.writeUInt32BE(Math.floor(atMs / 1000));
  const message = Buffer.concat([Buffer.from('PEAKET-QR-v1'), id, Buffer.from(k.keyIdBytes), ts]);
  const sig = Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k.privateKey, message));
  return base45(new Uint8Array(Buffer.concat([Buffer.from([1]), id, Buffer.from(k.keyIdBytes), ts, sig])));
}

/** 스태프 토큰 꼴(내용에 sid). 서명은 서버가 보므로 화면 시험에서는 아무 값이다 */
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const STAFF_TOKEN = `${part({ alg: 'ES256', typ: 'JWT' })}.${part({ sub: 'acc-1', sid: SESSION, evt: EVENT, aud: 'scanner', exp: Math.floor(Date.now() / 1000) + 7200 })}.c2lnbmF0dXJl`;

const vector = (seq) => ({ eventId: EVENT, seq, ticketSeq: 0, keySeq: seq, policySeq: 0, placementSeq: 1, flagSeq: 0, issuedAt: new Date().toISOString(), maxOfflineMs: 86_400_000 });

/**
 * 스캐너 API 대역. log.order에 부른 경로 차례(shift·package·changes·scans)를 적는다.
 * - shiftPlacement(n): n번째 근무 준비 응답의 배치(기본 동문·입장·판 3). 판이 없는 옛 응답도 줄 수 있다
 * - changesReply(n): n번째 변경분 응답의 { changes, lastSeq }(기본 빈 쪽)
 * - scanReply(n): n번째 업로드의 답(기본 모두 받음. { status: 200, resyncRequired: true }도 된다). 업로드마다 { authorization, body, ok }를 적는다
 * offline이 참이면 모든 API 요청을 끊는다(연결 끊김).
 */
async function scannerApi(page, wallet, o = {}) {
  const log = { scans: [], order: [], offline: false, shifts: 0, packages: 0, changes: 0 };
  await page.route(`${API}/**`, async (route) => {
    const req = route.request();
    const cors = {
      'access-control-allow-origin': req.headers().origin ?? '*',
      'access-control-allow-headers': 'content-type, dpop, authorization, accept',
      'access-control-allow-methods': 'GET, POST, PUT',
      'access-control-expose-headers': 'date, www-authenticate, retry-after',
    };
    if (log.offline) return route.abort('internetdisconnected');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const path = new URL(req.url()).pathname;
    const json = (status, body, extra = {}) => route.fulfill({ status, headers: { ...cors, 'content-type': status < 300 ? 'application/json' : 'application/problem+json', ...extra }, body: JSON.stringify(body) });
    if (path === '/v1/scanner/shift') {
      log.shifts++;
      log.order.push('shift');
      const placement = o.shiftPlacement?.(log.shifts) ?? { gateZone: '동문', mode: 'IN', version: 3 };
      return json(200, {
        serverTime: new Date().toISOString(),
        eventId: EVENT,
        reentryAllowed: o.reentryAllowed ?? false,
        placement,
        packageSeq: 10,
        role: o.role ?? 'gate_staff',
        proxy: false,
        device: { deviceId: DEVICE, name: '동문-01', status: 'ACTIVE', credentialType: 'DEVICE_KEY', enrolled: true, mtls: false },
        assignment: { assignmentId: 'as-1', role: o.role ?? 'gate_staff', validFrom: new Date(Date.now() - 3_600_000).toISOString(), validUntil: new Date(Date.now() + 3_600_000).toISOString(), proxy: false },
        package: { seq: 10, issuedAt: new Date().toISOString(), maxOfflineMs: 86_400_000, stale: false },
        versionVector: vector(10),
        auth: { deviceProof: 'DPOP', staffSession: true, confirmation: 'jkt' },
      });
    }
    if (path === '/v1/scanner/shift/readiness') return route.fulfill({ status: 204, headers: cors });
    if (path === `/v1/scanner/events/${EVENT}/package`) {
      log.packages++;
      log.order.push('package');
      return json(200, {
        eventId: EVENT,
        reentryAllowed: o.reentryAllowed ?? false,
        gateZones: ['동문', '서문'],
        serverTime: new Date().toISOString(),
        tickets: [{ ticketId: TICKET, gateZone: '동문', seatLabel: SEAT, status: 'ACTIVE', keys: [{ keyId: wallet.keyId, publicKey: wallet.publicKey }] }],
        revokedKeyIds: [],
        lastSeq: 10,
        versionVector: vector(10),
        ...(o.minAppVersion ? { minAppVersion: o.minAppVersion } : {}),
      });
    }
    if (path === `/v1/scanner/events/${EVENT}/changes`) {
      log.changes++;
      log.order.push('changes');
      const page = o.changesReply?.(log.changes) ?? { changes: [], lastSeq: 10 };
      return json(200, {
        changes: page.changes,
        lastSeq: page.lastSeq,
        hasMore: false,
        versionVector: vector(page.lastSeq),
        ...(page.staleDevices ? { staleDevices: page.staleDevices } : {}),
      });
    }
    if (path === `/v1/scanner/events/${EVENT}/flags`) return json(200, { items: [] });
    if (path === '/v1/scanner/scans' && req.method() === 'POST') {
      const body = req.postDataJSON();
      log.order.push('scans');
      const reply = o.scanReply?.(log.scans.length + 1) ?? { status: 200 };
      log.scans.push({ authorization: req.headers().authorization ?? null, body, ok: reply.status === 200 });
      if (reply.status === 200) return json(200, { acceptedIds: body.map((b) => b.id), resyncRequired: reply.resyncRequired ?? false, staleIds: [], flags: [] });
      return json(reply.status, { type: `https://peaket.example/problems/${reply.type ?? 'unauthorized'}`, title: '대역', status: reply.status }, reply.headers ?? {});
    }
    return json(404, { type: 'about:blank', title: '대역에 없는 경로', status: 404 });
  });
  return log;
}
const okUploads = (api) => api.scans.filter((x) => x.ok).length;

/**
 * TR-01: 메인 스레드 BarcodeDetector 대역 대신 **실제 Worker 스레드**를 쓰는 대역.
 * window.Worker를 감싸 Blob Worker를 만들고, decode는 __test_set으로 심은 QR 원문을, judge는 심은 결과(기본 통과)를 돌려준다.
 * Playwright 초기 스크립트는 Worker 전역에 닿지 않으므로, Worker 안에서 도는 것은 이 Blob 스크립트다.
 */
async function workerDecoder(page, { keyId = '', unavailable = false, noDecoder = false, empty = false } = {}) {
  const source = `
    self.__noDecoder = ${JSON.stringify(noDecoder)};
    self.__empty = ${JSON.stringify(empty)};
    self.onmessage = (e) => {
      const d = e.data || {};
      if (d.type === '__test_set') { self.__raw = d.raw; self.__outcome = d.outcome; return; }
      if (d.type === 'decode') {
        const raw = self.__raw;
        self.__raw = undefined;
        if (self.__noDecoder) { self.postMessage({ type: 'decode-failed', id: d.id, reason: 'NO_DECODER' }); return; }
        if (self.__empty) { self.postMessage({ type: 'decode-failed', id: d.id, reason: 'EMPTY' }); return; }
        if (raw) self.postMessage({ type: 'decoded', id: d.id, raw });
        else self.postMessage({ type: 'decode-failed', id: d.id, reason: 'EMPTY' });
        return;
      }
      if (d.type === 'judge') {
        const outcome = self.__outcome || {
          result: 'PASS', direction: 'IN', ticketId: ${JSON.stringify(TICKET)}, keyId: ${JSON.stringify(keyId)},
          qrTimestampMs: Date.now(), seatLabel: ${JSON.stringify(SEAT)},
        };
        self.__outcome = undefined;
        self.postMessage({ type: 'judged', id: d.id, outcome });
      }
    };
  `;
  await page.addInitScript(
    ({ source, unavailable }) => {
      window.__peaketWorkerCreated = 0;
      window.__peaketWorkerMessages = [];
      window.__peaketWorkerTerminated = false;
      if (unavailable) {
        window.Worker = class {
          constructor() {
            throw new Error('Worker를 쓸 수 없다');
          }
        };
        return;
      }
      const RawWorker = window.Worker;
      class WorkerWrapper extends EventTarget {
        constructor(url, opts) {
          super();
          window.__peaketWorkerCreated += 1;
          this.url = String(url);
          this.onmessage = null;
          this.onerror = null;
          this._real = new RawWorker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
          this._real.onmessage = (e) => {
            const ev = new MessageEvent('message', { data: e.data });
            this.onmessage?.(ev);
            this.dispatchEvent(ev);
          };
          this._real.onerror = (e) => {
            this.onerror?.(e);
            this.dispatchEvent(e);
          };
          window.__peaketWorkerReal = this._real;
          if (window.__peaketScanSetup) this._real.postMessage(window.__peaketScanSetup);
        }
        postMessage(message) {
          window.__peaketWorkerMessages.push(message);
          this._real.postMessage(message);
        }
        terminate() {
          this._real.terminate();
          window.__peaketWorkerTerminated = true;
        }
      }
      window.Worker = WorkerWrapper;
    },
    { source, unavailable },
  );
}

/** 메인 스레드 BarcodeDetector를 쓰면 기록되는 탐침. 구현이 Worker로 옮겼는지 TR-01에서 단언한다 */
async function mainThreadDetectorProbe(page) {
  await page.addInitScript(() => {
    window.__peaketMainDetectorDetects = 0;
    window.BarcodeDetector = class {
      static async getSupportedFormats() {
        return ['qr_code'];
      }
      async detect() {
        window.__peaketMainDetectorDetects += 1;
        return [];
      }
    };
  });
}

/** 로그인을 마친 기기: peaket-scanner-auth에 기기 키(꺼낼 수 없는 CryptoKey)와 스태프 토큰을 둔다(key-store.ts와 같은 자리) */
async function signedIn(page) {
  await page.goto('/scan?state=통과');
  await page.evaluate(async (token) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('peaket-scanner-auth', 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains('keys')) r.result.createObjectStore('keys');
        if (!r.result.objectStoreNames.contains('session')) r.result.createObjectStore('session');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const j = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const publicJwk = { kty: j.kty, crv: j.crv, x: j.x, y: j.y };
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ crv: 'P-256', kty: 'EC', x: j.x, y: j.y }))));
    const jkt = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    await new Promise((res, rej) => {
      const tx = db.transaction(['keys', 'session'], 'readwrite');
      tx.objectStore('keys').put({ privateKey: pair.privateKey, publicJwk, jkt }, 'device');
      tx.objectStore('session').put({ token, expiresAtMs: Date.now() + 3_600_000 }, 'staff-token');
      tx.oncomplete = () => res(undefined);
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  }, STAFF_TOKEN);
}

/** 브라우저 저장소 셋(IndexedDB 모든 DB·저장소, localStorage, sessionStorage)의 키와 값 */
async function dumpStorage(page) {
  return page.evaluate(async () => {
    const plain = (v) => JSON.parse(JSON.stringify(v, (_k, x) => (x instanceof ArrayBuffer || ArrayBuffer.isView(x) ? '[bytes]' : typeof CryptoKey !== 'undefined' && x instanceof CryptoKey ? '[key]' : x instanceof Map ? Object.fromEntries(x) : x instanceof Set ? [...x] : x)) ?? null);
    const out = { indexedDB: {}, localStorage: {}, sessionStorage: {} };
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      out.indexedDB[name] = {};
      for (const store of [...db.objectStoreNames]) {
        const [keys, values] = await Promise.all(
          ['getAllKeys', 'getAll'].map(
            (m) =>
              new Promise((res, rej) => {
                const r = db.transaction(store, 'readonly').objectStore(store)[m]();
                r.onsuccess = () => res(r.result);
                r.onerror = () => rej(r.error);
              }),
          ),
        );
        out.indexedDB[name][store] = keys.map((k, i) => ({ key: plain(k), value: plain(values[i]) }));
      }
      db.close();
    }
    for (const [name, s] of [['localStorage', localStorage], ['sessionStorage', sessionStorage]]) for (let i = 0; i < s.length; i++) out[name][s.key(i)] = s.getItem(s.key(i));
    return out;
  });
}
function fieldNames(v, out = new Set()) {
  if (Array.isArray(v)) for (const x of v) fieldNames(x, out);
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      fieldNames(x, out);
    }
  } else if (typeof v === 'string' && v.startsWith('{')) {
    try {
      fieldNames(JSON.parse(v), out);
    } catch {
      // JSON이 아닌 글자
    }
  }
  return out;
}
const queueCount = async (page) => ((await dumpStorage(page)).indexedDB['peaket-scanner-queue']?.scanQueue ?? []).length;

/** 근무 준비(SCR-033)에서 [스캔 시작]을 눌러 판정 화면(SCR-034)으로 간다 */
async function startShift(page) {
  await page.goto('/setup?live=1');
  const start = page.getByRole('button', { name: '스캔 시작' });
  await expect(start).toBeEnabled({ timeout: 15_000 });
  await start.click();
  await expect(page).toHaveURL(/\/scan(\?|$)/);
}
/** 앱 안 이동(새로고침 없이, 라우터의 popstate 처리로) */
async function goInApp(page, href) {
  await page.evaluate((h) => {
    history.pushState(null, '', h);
    dispatchEvent(new PopStateEvent('popstate'));
  }, href);
}
/** peaket-scanner meta 값 합치기(고정 키 한 행이든 칸별 행이든) */
function metaOf(db) {
  const out = {};
  for (const r of db?.meta ?? []) {
    if (r.value && typeof r.value === 'object' && !Array.isArray(r.value)) Object.assign(out, r.value);
    else if (typeof r.key === 'string') out[r.key] = r.value;
  }
  return out;
}
async function scan(page, raw, outcome) {
  await page.evaluate(
    ({ raw, outcome }) => {
      window.__peaketQr = raw;
      // Worker 대역에 이번 판정의 QR 원문과 결과를 심는다(기본은 통과). 실제 Worker 스레드가 읽는다.
      const setup = { type: '__test_set', raw, outcome: outcome ?? null };
      window.__peaketScanSetup = setup;
      window.__peaketWorkerReal?.postMessage(setup);
    },
    { raw, outcome: outcome ?? null },
  );
}

/** O-T14: 판정 소리(Web Audio)와 진동(navigator.vibrate) 호출을 적는다. 실제 소리·진동은 실기 확인 몫이다 */
async function feedbackStub(page) {
  await page.addInitScript(() => {
    window.__peaketVibrations = [];
    window.__peaketTones = [];
    const vibrate = (pattern) => {
      window.__peaketVibrations.push(pattern);
      return true;
    };
    try {
      Object.defineProperty(Navigator.prototype, 'vibrate', { value: vibrate, configurable: true });
    } catch {
      Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    }
    class FakeAudioContext {
      constructor() {
        this.destination = {};
        this.currentTime = 0;
      }
      createOscillator() {
        return {
          type: '',
          frequency: { value: 0 },
          connect() {},
          start() {
            window.__peaketTones.push('start');
          },
          stop() {},
        };
      }
      createGain() {
        return { gain: { value: 0 }, connect() {} };
      }
      close() {
        return Promise.resolve();
      }
    }
    window.AudioContext = FakeAudioContext;
    window.webkitAudioContext = FakeAudioContext;
  });
}

/** O-T11: 서비스 워커 등록·일회성 동기화 등록을 적는다. 실제 서비스 워커 실행은 브라우저 확인 몫이다 */
async function serviceWorkerStub(page, { waiting = false } = {}) {
  await page.addInitScript(({ waiting }) => {
    window.__peaketSyncTags = [];
    window.__peaketSwRegistrations = [];
    window.__peaketSwPosted = [];
    window.__peaketSwMessages = [];
    const controllerListeners = [];
    const messageListeners = [];
    const registration = {
      installing: null,
      waiting: waiting
        ? {
            postMessage: (m) => {
              window.__peaketSwPosted.push(m);
            },
          }
        : null,
      active: null,
      sync: {
        register: async (tag) => {
          window.__peaketSyncTags.push(tag);
        },
      },
      addEventListener(type, fn) {
        if (type === 'controllerchange') controllerListeners.push(fn);
      },
      removeEventListener() {},
      update: async () => undefined,
    };
    window.__peaketTriggerControllerChange = () => {
      for (const fn of controllerListeners) fn();
    };
    window.__peaketSwMessage = (data) => {
      for (const fn of messageListeners) fn({ data });
    };
    const container = {
      ready: Promise.resolve(registration),
      register: async (url, opts) => {
        window.__peaketSwRegistrations.push({ url: String(url), scope: opts?.scope ?? null });
        return registration;
      },
      getRegistration: async () => registration,
      getRegistrations: async () => [registration],
      addEventListener(type, fn) {
        // 실제 브라우저는 controllerchange를 컨테이너(navigator.serviceWorker)에서 보낸다
        if (type === 'message') messageListeners.push(fn);
        if (type === 'controllerchange') controllerListeners.push(fn);
      },
      removeEventListener() {},
      controller: null,
    };
    try {
      Object.defineProperty(Navigator.prototype, 'serviceWorker', { get: () => container, configurable: true });
    } catch {
      Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
    }
  }, { waiting });
}

test('GAT-140 ?live=1 근무 준비 → 판정 → 통과면 스캔 큐 1건·peaket-scanner에 목록·입장 상태·deviceSeq 1이 남고, 새로고침 뒤 연결이 끊겨도 같은 티켓은 이미 입장으로 거부된다', async ({ page }) => {
  const wallet = await walletKey();
  await mainThreadDetectorProbe(page);
  await workerDecoder(page, { keyId: wallet.keyId });
  const api = await scannerApi(page, wallet, { scanReply: () => ({ status: 503, type: 'scanner-auth-unavailable', headers: { 'retry-after': '1' } }) });
  await signedIn(page);
  await startShift(page);
  await scan(page, await qrOf(wallet, TICKET, Date.now()));
  await expect(verdict(page, '통과')).toBeVisible();
  await expect.poll(() => queueCount(page)).toBe(1);
  // TR-01: 판정은 메인 스레드 BarcodeDetector가 아니라 Worker 디코딩·판정 경로를 지난다
  expect(await page.evaluate(() => window.__peaketWorkerCreated)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__peaketMainDetectorDetects)).toBe(0);
  const workerMessages = await page.evaluate(() => window.__peaketWorkerMessages);
  expect(workerMessages.some((m) => m && m.type === 'decode' && m.bitmap !== undefined)).toBe(true);
  expect(workerMessages.some((m) => m && m.type === 'judge')).toBe(true);
  const db = (await dumpStorage(page)).indexedDB['peaket-scanner'];
  expect(Object.keys(db ?? {}).sort()).toEqual(expect.arrayContaining(['cursor', 'entryState', 'keys', 'meta', 'revoked', 'tickets']));
  expect(JSON.stringify(db.tickets)).toContain(TICKET);
  // 키는 티켓 줄에 함께 두고 keys 표에 한 번 더 적지 않는다(package-store.ts)
  expect(JSON.stringify(db.tickets)).toContain(wallet.publicKey);
  expect(db.keys).toEqual([]);
  expect(db.entryState.some((r) => (r.key === TICKET || r.value?.ticketId === TICKET) && r.value?.lastDirection === 'IN')).toBe(true);
  expect(metaOf(db).deviceSeq).toBe(1);

  // 새로고침 뒤 연결 끊김: 기기 저장소의 목록·입장 상태로 판정한다
  api.offline = true;
  await page.reload();
  await expect(page).toHaveURL(/\/scan(\?|$)/);
  await scan(page, await qrOf(wallet, TICKET, Date.now()), {
    result: 'REJECT',
    reason: 'ALREADY_IN',
    direction: 'IN',
    ticketId: TICKET,
    keyId: wallet.keyId,
    lastEntry: { lastDirection: 'IN', lastAtMs: Date.now() - 60_000, gateZone: '동문' },
  });
  await expect(verdict(page, '거부')).toContainText(/이미 입장한 티켓입니다\(\d{2}:\d{2}, 동문\)/);
  await expect.poll(() => queueCount(page)).toBe(2);
  // 실제 IndexedDB의 기기 일련번호는 다시 열어도 이어지고, 오차·세션 ID가 남는다(RV-04)
  const after = await dumpStorage(page);
  const seqs = after.indexedDB['peaket-scanner-queue'].scanQueue.map((r) => JSON.parse(r.value.payload).deviceSeq).sort();
  expect(seqs).toEqual([1, 2]);
  const meta = metaOf(after.indexedDB['peaket-scanner']);
  expect(meta.deviceSeq).toBe(2);
  expect(typeof meta.clockOffsetMs).toBe('number');
  expect(meta.scannerSessionId).toBe(SESSION);
});

test('O-T21 ③ 업로드가 401 invalid_token이면 다음 요청은 Authorization 없이 같은 기록을 보내고, 큐가 비며 로그인 화면으로 간다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  const api = await scannerApi(page, wallet, {
    scanReply: (n) => (n === 1 ? { status: 401, type: 'unauthorized', headers: { 'www-authenticate': 'DPoP error="invalid_token"' } } : { status: 200 }),
  });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  await scan(page, await qrOf(wallet, TICKET, await page.evaluate(() => Date.now())));
  await expect(verdict(page, '통과')).toBeVisible();
  // 판정 뒤 5초 묶음으로 올라간다(가짜 시계로 민다)
  await page.clock.fastForward(5_000);
  await expect.poll(() => api.scans.length).toBeGreaterThanOrEqual(2);
  expect(api.scans[0].authorization).toBe(`DPoP ${STAFF_TOKEN}`);
  expect(api.scans[1].authorization).toBeNull();
  expect(api.scans[1].body.map((b) => b.id)).toEqual(api.scans[0].body.map((b) => b.id));
  expect(api.scans[0].body[0]).toMatchObject({ eventId: EVENT, ticketId: TICKET, scannerSessionId: SESSION, direction: 'IN', method: 'QR', result: 'PASS', gateZone: '동문', keyId: wallet.keyId, knownSeq: 10, deviceSeq: 1 });
  await expect.poll(() => queueCount(page)).toBe(0);
  await expect(page).toHaveURL(/\/login(\?|$)/);
  const all = await dumpStorage(page);
  expect(all.indexedDB['peaket-scanner-auth'].session).toEqual([]);
  expect(all.sessionStorage['peaket.scanner.staff-token']).toBeUndefined();
});

test('GAT-140 7.4.4 [로그아웃]이 SCR-033·034·035 상단에 보이고, 누르면 큐를 올린 뒤 스태프 토큰 저장소가 빈다 [ASVS v5.0.0-7.4.4]', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  let accept = false;
  const api = await scannerApi(page, wallet, { scanReply: () => (accept ? { status: 200 } : { status: 503, type: 'scanner-auth-unavailable' }) });
  await signedIn(page);
  await page.goto('/setup?live=1');
  await expect(page.getByRole('button', { name: '로그아웃' })).toBeVisible();
  await startShift(page);
  await expect(page.getByRole('button', { name: '로그아웃' })).toBeVisible();
  await scan(page, await qrOf(wallet, TICKET, Date.now()));
  await expect(verdict(page, '통과')).toBeVisible();
  await expect.poll(() => queueCount(page)).toBe(1);
  await page.goto('/sync?live=1');
  const logout = page.getByRole('button', { name: '로그아웃' });
  await expect(logout).toBeVisible();
  accept = true;
  const sent0 = api.scans.length;
  await logout.click();
  await expect.poll(() => queueCount(page)).toBe(0);
  expect(api.scans.length).toBeGreaterThan(sent0);
  await expect.poll(async () => (await dumpStorage(page)).indexedDB['peaket-scanner-auth']?.session ?? []).toEqual([]);
  expect((await dumpStorage(page)).sessionStorage['peaket.scanner.staff-token']).toBeUndefined();
});

test('GAT-140 판정 뒤 브라우저 저장소 셋에 관람객 이름·연락처 칸이 없고 스태프 토큰은 peaket-scanner·스캔 큐에 없다 [ASVS v5.0.0-14.3.3]', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  await scannerApi(page, wallet, { scanReply: () => ({ status: 503, type: 'scanner-auth-unavailable' }) });
  await signedIn(page);
  await startShift(page);
  await scan(page, await qrOf(wallet, TICKET, Date.now()));
  await expect(verdict(page, '통과')).toBeVisible();
  await expect.poll(() => queueCount(page)).toBe(1);
  const all = await dumpStorage(page);
  expect(Object.keys(all.indexedDB)).toEqual(expect.arrayContaining(['peaket-scanner', 'peaket-scanner-queue', 'peaket-scanner-auth']));
  const names = fieldNames(all);
  expect(names.has('seatLabel') || names.has('ticketId'), '칸을 실제로 모았다').toBe(true);
  expect([...names].filter((n) => PERSONAL_FIELD.test(n))).toEqual([]);
  for (const db of ['peaket-scanner', 'peaket-scanner-queue']) expect(JSON.stringify(all.indexedDB[db]).includes(STAFF_TOKEN), db).toBe(false);
});

test('GAT-140 BarcodeDetector가 없는 브라우저는 판정 화면이 카메라 고장(스태프) 안내로 닫힌다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId, unavailable: true });
  await scannerApi(page, wallet);
  await signedIn(page);
  await startShift(page);
  await expect(page.getByText('예비 기기로 바꾸거나 현장 책임자를 부르세요')).toBeVisible();
});

test('O-T5 목록·배치는 기기 저장소에 있고 시계 오차만 잰 적이 없는 기기는 판정 화면이 준비 안 됨이고 판정하지 않는다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  const api = await scannerApi(page, wallet);
  await signedIn(page);
  await startShift(page);
  // 근무 준비가 남긴 저장소에서 시계 오차만 지운다(RV-09)
  await page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('peaket-scanner');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    if (!db.objectStoreNames.contains('meta')) {
      db.close();
      return;
    }
    const tx = db.transaction('meta', 'readwrite');
    const store = tx.objectStore('meta');
    await new Promise((res, rej) => {
      const c = store.openCursor();
      c.onsuccess = () => {
        const cur = c.result;
        if (!cur) return res(undefined);
        if (cur.key === 'clockOffsetMs') cur.delete();
        else if (cur.value && typeof cur.value === 'object' && 'clockOffsetMs' in cur.value) {
          const rest = { ...cur.value };
          delete rest.clockOffsetMs;
          cur.update(rest);
        }
        cur.continue();
      };
      c.onerror = () => rej(c.error);
    });
    await new Promise((res) => (tx.oncomplete = res));
    db.close();
  });
  const db = (await dumpStorage(page)).indexedDB['peaket-scanner'];
  expect(metaOf(db).clockOffsetMs, '전제: 오차만 없다').toBeUndefined();
  expect(JSON.stringify(db?.tickets ?? []), '근무 준비가 목록을 기기 저장소에 남겼다').toContain(TICKET);
  // 다시 열 때 서버에 닿지 못하게 해 오차를 새로 재지 못하게 한다
  api.offline = true;
  await page.goto('/scan?live=1');
  await expect(page.getByText('준비 안 됨')).toBeVisible();
  await scan(page, await qrOf(wallet, TICKET, Date.now()));
  await expect.poll(() => queueCount(page)).toBe(0);
  await expect(verdict(page, '통과')).toHaveCount(0);
});

test('O-T23 60초 변경분이 다른 기기의 입장(SCAN_STATE IN)을 주면 화면이 그것을 반영·저장해 같은 티켓이 이미 입장으로 거부된다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  let otherIn = false;
  const api = await scannerApi(page, wallet, {
    changesReply: () =>
      otherIn
        ? { changes: [{ seq: 11, kind: 'SCAN_STATE', payload: { v: 1, ticketId: TICKET, direction: 'IN', scannedAtDevice: new Date(Date.now() - 30_000).toISOString(), gateZone: '동문', deviceId: 'other-device' } }], lastSeq: 11 }
        : { changes: [], lastSeq: 10 },
  });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  const before = api.changes;
  otherIn = true;
  await page.clock.fastForward(60_000);
  await expect.poll(() => api.changes).toBeGreaterThan(before);
  await expect
    .poll(async () => {
      const db = (await dumpStorage(page)).indexedDB['peaket-scanner'];
      return (db?.entryState ?? []).some((r) => (r.key === TICKET || r.value?.ticketId === TICKET) && r.value?.lastDirection === 'IN');
    })
    .toBe(true);
  await scan(page, await qrOf(wallet, TICKET, await page.evaluate(() => Date.now())), {
    result: 'REJECT',
    reason: 'ALREADY_IN',
    direction: 'IN',
    ticketId: TICKET,
    keyId: wallet.keyId,
    lastEntry: { lastDirection: 'IN', lastAtMs: Date.now() - 30_000, gateZone: '동문' },
  });
  await expect(verdict(page, '거부')).toContainText(/이미 입장한 티켓입니다\(\d{2}:\d{2}, 동문\)/);
});

test('GAT-140 연결이 끊긴 동안 판정한 기록은 연결이 돌아오면(online) 5초를 기다리지 않고 바로 올라간다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  const api = await scannerApi(page, wallet);
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  const t0 = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(t0 + 1_000); // 이 뒤로는 시계를 민 만큼만 타이머가 돈다(5초 타이머는 돌지 않는다)
  api.offline = true;
  await page.context().setOffline(true);
  await scan(page, await qrOf(wallet, TICKET, t0 + 1_000));
  await page.clock.runFor(400);
  await expect(verdict(page, '통과')).toBeVisible();
  await expect.poll(() => queueCount(page)).toBe(1);
  expect(okUploads(api)).toBe(0);
  api.offline = false;
  await page.context().setOffline(false);
  await expect.poll(() => okUploads(api)).toBe(1);
  await expect.poll(() => queueCount(page)).toBe(0);
});

test('GAT-140 SCR-035 [지금 동기화]와 화면 복귀(visibilitychange)는 다음 시각을 기다리지 않고 바로 올린다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  let accept = false;
  const api = await scannerApi(page, wallet, { scanReply: () => (accept ? { status: 200 } : { status: 503, type: 'scanner-auth-unavailable' }) });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  const t0 = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(t0 + 1_000); // 이 뒤로는 시계를 민 만큼만 타이머가 돈다(5초 묶음·다시 시도 타이머는 돌지 않는다)
  await scan(page, await qrOf(wallet, TICKET, t0 + 1_000));
  await page.clock.runFor(400);
  await expect(verdict(page, '통과')).toBeVisible();
  await expect.poll(() => queueCount(page)).toBe(1);
  await goInApp(page, '/sync?live=1');
  const syncNow = page.getByRole('button', { name: '지금 동기화' });
  await expect(syncNow).toBeVisible();
  accept = true;
  await syncNow.click();
  await expect.poll(() => okUploads(api)).toBe(1);
  await expect.poll(() => queueCount(page)).toBe(0);

  // 화면 복귀: 새 판정 하나를 남긴 뒤(이번에는 받지 않는다), 화면이 다시 보이면 바로 올린다
  accept = false;
  await goInApp(page, '/scan?live=1');
  await page.clock.runFor(3_500); // 앞 판정 화면(2초)과 같은 QR 창(3초)이 지나게
  await scan(page, await qrOf(wallet, TICKET, t0 + 5_000));
  await page.clock.runFor(400);
  await expect.poll(() => queueCount(page)).toBe(1);
  accept = true;
  const ok0 = okUploads(api);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => okUploads(api)).toBe(ok0 + 1);
  await expect.poll(() => queueCount(page)).toBe(0);
});

test('GAT-140 올리지 못한 기록이 남은 채 화면을 다시 열면 새 판정 없이 바로 올라간다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  let accept = false;
  const api = await scannerApi(page, wallet, { scanReply: () => (accept ? { status: 200 } : { status: 503, type: 'scanner-auth-unavailable' }) });
  await signedIn(page);
  await startShift(page);
  await scan(page, await qrOf(wallet, TICKET, Date.now()));
  await expect(verdict(page, '통과')).toBeVisible();
  await expect.poll(() => queueCount(page)).toBe(1);
  accept = true;
  await page.reload();
  // real-time: 다시 열기 직후 보내는지를 5초 묶음 타이머(실제 시간)와 가르려고 4초 안으로 본다 F-05-4 RV-03
  await expect.poll(() => okUploads(api), { timeout: 4_000 }).toBe(1);
  await expect.poll(() => queueCount(page)).toBe(0);
});

test('GAT-160 업로드 응답이 resyncRequired면 다음 동기화(60초)에 전체 목록을 다시 받는다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  const api = await scannerApi(page, wallet, { scanReply: () => ({ status: 200, resyncRequired: true }) });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  await scan(page, await qrOf(wallet, TICKET, await page.evaluate(() => Date.now())));
  await expect(verdict(page, '통과')).toBeVisible();
  await page.clock.fastForward(5_000);
  await expect.poll(() => okUploads(api)).toBe(1);
  // 답을 받아 큐가 빈 뒤에 민다. 가짜 시계는 업로드의 시간 제한(AbortSignal.timeout)도 밀어, 답이 오기 전에 밀면 앱이 끊는다
  await expect.poll(() => queueCount(page)).toBe(0);
  const packages = api.packages;
  await page.clock.fastForward(60_000);
  await expect.poll(() => api.packages).toBeGreaterThan(packages);
});

test('GAT-140 근무 준비는 목록 뒤 근무 준비를 다시 받아 그 배치(판 포함)를 쓴다: 다시 받은 배치가 퇴장이면 판정 방향이 퇴장이다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  const api = await scannerApi(page, wallet, {
    reentryAllowed: true,
    shiftPlacement: (n) => (n === 1 ? { gateZone: '동문', mode: 'IN', version: 3 } : { gateZone: '동문', mode: 'OUT', version: 4 }),
  });
  await signedIn(page);
  await startShift(page);
  const firstPackage = api.order.indexOf('package');
  expect(firstPackage, '목록을 받았다').toBeGreaterThan(-1);
  expect(api.order.slice(firstPackage + 1), '목록 뒤 근무 준비를 다시 받았다').toContain('shift');
  await scan(page, await qrOf(wallet, TICKET, Date.now()), {
    result: 'CHECK',
    reason: 'NO_ENTRY_RECORD',
    direction: 'OUT',
    ticketId: TICKET,
    keyId: wallet.keyId,
    qrTimestampMs: Date.now(),
    seatLabel: SEAT,
  });
  // 퇴장 모드 + 입장 기록 없음 → 확인 필요 '입장 기록 없음'(offline-gate §6.4 9)
  await expect(verdict(page, '입장 기록 없음')).toBeVisible();
});

test('GAT-140 배치 판이 없는 옛 근무 준비 응답은 판 0으로 보아, 변경분 PLACEMENT 판 1(퇴장)을 반영한다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  let moved = false;
  const api = await scannerApi(page, wallet, {
    reentryAllowed: true,
    shiftPlacement: () => ({ gateZone: '동문', mode: 'IN' }),
    changesReply: () =>
      moved ? { changes: [{ seq: 11, kind: 'PLACEMENT', payload: { v: 1, deviceId: DEVICE, gateZone: '동문', mode: 'OUT', version: 1 } }], lastSeq: 11 } : { changes: [], lastSeq: 10 },
  });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  const before = api.changes;
  moved = true;
  await page.clock.fastForward(60_000);
  await expect.poll(() => api.changes).toBeGreaterThan(before);
  await scan(page, await qrOf(wallet, TICKET, await page.evaluate(() => Date.now())), {
    result: 'CHECK',
    reason: 'NO_ENTRY_RECORD',
    direction: 'OUT',
    ticketId: TICKET,
    keyId: wallet.keyId,
    qrTimestampMs: Date.now(),
    seatLabel: SEAT,
  });
  await expect(verdict(page, '입장 기록 없음')).toBeVisible();
});

test('GAT-140 판정 화면은 2초 안팎 유지된 뒤 판정 대기로 돌아간다(가짜 시계: 판정 뒤 1,200ms 넘게 남고 2,800ms 안에 사라짐, 정확한 경계는 단위 시험 scan-live.test.ts)', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  await scannerApi(page, wallet, { scanReply: () => ({ status: 503, type: 'scanner-auth-unavailable' }) });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  const t0 = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(t0 + 1_000);
  await scan(page, await qrOf(wallet, TICKET, t0 + 1_000));
  // 디코딩 반복이 돌 만큼만 시계를 민다(이 안에서 판정이 나온다)
  await page.clock.runFor(400);
  const pass = verdict(page, '통과');
  await expect(pass).toBeVisible();
  await page.clock.runFor(1_200); // 판정 뒤 1,200~1,600ms
  await expect(pass).toBeVisible();
  await page.clock.runFor(1_200); // 판정 뒤 2,400~2,800ms
  await expect(verdict(page, '통과')).toHaveCount(0);
});

test('GAT-140 상태 띠의 대기 링크로 SCR-035에 가고 돌아와도 ?live=1과 실제 연결 상태를 잃지 않는다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  await scannerApi(page, wallet, { scanReply: () => ({ status: 503, type: 'scanner-auth-unavailable' }) });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  await scan(page, await qrOf(wallet, TICKET, await page.evaluate(() => Date.now())));
  await expect(verdict(page, '통과')).toBeVisible();
  await expect.poll(() => queueCount(page)).toBe(1);

  // 대기 1 링크(상태 띠)는 실제 연결 화면으로 이어져야 한다. 링크가 ?live=1을 잃으면 퍼블리싱 값(대기 12건)이 보인다
  await page.getByRole('link', { name: /업로드 대기 1건/ }).click();
  await expect(page).toHaveURL(/\/sync\?live=1$/);
  await expect(page.locator('main')).toContainText('업로드 대기');
  await expect(page.locator('main')).toContainText('1건');
  await expect(page.locator('main')).not.toContainText('12건');

  // 돌아가기도 실제 연결 판정 화면으로 이어져야 한다
  await page.getByRole('link', { name: '스캔 화면으로 돌아가기' }).click();
  await expect(page).toHaveURL(/\/scan\?live=1$/);
  await page.clock.fastForward(3_100); // 앞 판정 화면(2초)과 같은 QR 창(3초)이 지나게
  await scan(page, await qrOf(wallet, TICKET, await page.evaluate(() => Date.now())), {
    result: 'REJECT',
    reason: 'ALREADY_IN',
    direction: 'IN',
    ticketId: TICKET,
    keyId: wallet.keyId,
    lastEntry: { lastDirection: 'IN', lastAtMs: Date.now() - 60_000, gateZone: '동문' },
  });
  await expect(verdict(page, '거부')).toContainText(/이미 입장한 티켓입니다/);
});

test('O-T14 판정 결과는 색·아이콘·글자와 함께 소리·진동으로 알리고 화면 낭독기가 읽는다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  await feedbackStub(page);
  await scannerApi(page, wallet, { scanReply: () => ({ status: 503, type: 'scanner-auth-unavailable' }) });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  await scan(page, await qrOf(wallet, TICKET, await page.evaluate(() => Date.now())));
  await expect(verdict(page, '통과')).toBeVisible();

  // 소리·진동이 실제로 불렸다(값의 종류는 단위 시험이 본다)
  await expect.poll(() => page.evaluate(() => window.__peaketVibrations.length)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => window.__peaketTones.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__peaketVibrations[0])).toEqual(expect.any(Array));

  // 화면 낭독기는 색만으로 알리지 않는다: role=alert 안에 좌석이 든 낭독 문장이 있다
  const passAlert = page.getByRole('alert').filter({ hasText: '통과' });
  await expect(passAlert).toBeVisible();
  await expect(passAlert).toContainText(SEAT);

  // 네 결과가 화면에서 서로 다른 소리·진동으로 알려지고, 사유가 role=alert 안에 읽힌다(TR-09)
  const t0 = await page.evaluate(() => Date.now());
  await page.clock.fastForward(3_100);
  await scan(page, await qrOf(wallet, TICKET, t0 + 1_000), { result: 'REJECT', reason: 'WRONG_ZONE', direction: 'IN', ticketId: TICKET, keyId: wallet.keyId, ticketGateZone: '서문' });
  await expect(page.getByRole('alert').filter({ hasText: '거부' })).toContainText('서문');
  await page.clock.fastForward(3_100);
  await scan(page, await qrOf(wallet, TICKET, t0 + 2_000), {
    result: 'CHECK',
    reason: 'NO_EXIT_RECORD',
    direction: 'IN',
    ticketId: TICKET,
    keyId: wallet.keyId,
    qrTimestampMs: t0 + 2_000,
    seatLabel: SEAT,
  });
  await expect(page.getByRole('alert').filter({ hasText: '확인 필요' })).toContainText('퇴장 기록 없음');
  await page.clock.fastForward(3_100);
  await scan(page, await qrOf(wallet, TICKET, t0 + 3_000), { result: 'RETRY' });
  await expect(page.getByRole('alert').filter({ hasText: '다시 찍어 주세요' })).toBeVisible();
  const vibrations = await page.evaluate(() => window.__peaketVibrations);
  expect(new Set(vibrations.map((v) => JSON.stringify(v))).size).toBeGreaterThanOrEqual(4);
  await expect.poll(() => page.evaluate(() => window.__peaketTones.length)).toBeGreaterThanOrEqual(4);
});

test('O-T20 현장 책임자 화면은 같은 구역 기기의 동기화 지연을 배너로 보이고, 다시 동기화하면 사라진다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  const api = await scannerApi(page, wallet, {
    role: 'gate_lead',
    changesReply: (n) =>
      n === 1
        ? {
            changes: [],
            lastSeq: 10,
            staleDevices: [
              {
                deviceId: '0190f3a1-7c2e-7a00-8000-0000000f5491',
                deviceName: '동문-03',
                gateZone: '동문',
                lastChangesAt: new Date(Date.now() - 180_000).toISOString(),
                ageMs: 180_000,
                thresholdMs: 120_000,
              },
            ],
          }
        : { changes: [], lastSeq: 10 },
  });
  await page.clock.install();
  await signedIn(page);
  // 정본: 현장 책임자 알림은 SCR-052·SCR-034 상단 배너. SCR-033이 아니라 판정 화면(/scan)에서 본다
  await startShift(page);

  await page.clock.fastForward(60_000);
  await expect.poll(() => api.changes).toBeGreaterThan(0);
  const banner = page
    .getByRole('status')
    .filter({ hasText: /동문-03.*2분/ })
    .or(page.getByRole('alert').filter({ hasText: /동문-03.*2분/ }));
  await expect(banner).toBeVisible();

  await page.clock.fastForward(60_000);
  await expect.poll(() => api.changes).toBeGreaterThan(1);
  await expect(banner).toBeHidden();
});

test('O-T20 현장 책임자가 아닌 일반 스태프 화면에는 같은 신선도 응답이 와도 배너가 없다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  const api = await scannerApi(page, wallet, {
    role: 'gate_staff',
    changesReply: () => ({
      changes: [],
      lastSeq: 10,
      staleDevices: [
        {
          deviceId: '0190f3a1-7c2e-7a00-8000-0000000f5491',
          deviceName: '동문-03',
          gateZone: '동문',
          lastChangesAt: new Date(Date.now() - 180_000).toISOString(),
          ageMs: 180_000,
          thresholdMs: 120_000,
        },
      ],
    }),
  });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  await page.clock.fastForward(60_000);
  await expect.poll(() => api.changes).toBeGreaterThan(0);
  await expect(page.getByText(/동문-03.*2분/)).toHaveCount(0);
});

test('O-T11 업로드가 실패하면 서비스 워커 동기화를 등록하고, 화면이 다시 보이면 기다리지 않고 남은 큐를 올린다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  await serviceWorkerStub(page);
  let accept = false;
  const api = await scannerApi(page, wallet, { scanReply: () => (accept ? { status: 200 } : { status: 503, type: 'scanner-auth-unavailable' }) });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  // TR-04: 앱이 실제로 서비스 워커를 등록한다(등록 실패는 앱을 막지 않는다는 것은 단위 시험)
  const registrations = await page.evaluate(() => window.__peaketSwRegistrations);
  expect(registrations.some((r) => /sw\.js/.test(r.url))).toBe(true);
  await scan(page, await qrOf(wallet, TICKET, await page.evaluate(() => Date.now())));
  await expect(verdict(page, '통과')).toBeVisible();

  await page.clock.fastForward(5_000);
  await expect.poll(() => api.scans.length).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => window.__peaketSyncTags)).toContain('peaket-scanner-scans');
  await expect.poll(() => queueCount(page)).toBe(1);

  // 브라우저가 동기화를 3번 시도하고 포기한 뒤 화면이 다시 보이면 앱이 바로 올린다
  accept = true;
  const before = api.scans.length;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => api.scans.length).toBeGreaterThan(before);
  await expect.poll(() => queueCount(page)).toBe(0);
});

test('GAT-140 IR-01 입장 중에는 최소 지원 판이 높아도 판정을 계속하고 새 판 안내만 보인다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  await scannerApi(page, wallet, { minAppVersion: '99.0.0' });
  await signedIn(page);
  await page.goto('/scan?live=1');
  // 입장 중에는 옛 판을 거부하지 않는다: 준비 완료/판정 화면이 뜨고 QR을 판정한다
  await expect(page.getByText('입장 모드')).toBeVisible({ timeout: 15_000 });
  await scan(page, await qrOf(wallet, TICKET, Date.now()));
  await expect(verdict(page, '통과')).toBeVisible();
  await expect(page.getByText('준비 안 됨')).toHaveCount(0);
});

test('GAT-140 IR-02 [새 버전 적용]은 새 문서를 다시 받아 실제 새 앱 판을 실행한다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  await scannerApi(page, wallet, { minAppVersion: '99.0.0' });
  await serviceWorkerStub(page, { waiting: true });
  await signedIn(page);
  await page.goto('/setup?live=1');
  const apply = page.getByRole('button', { name: '새 버전 적용' }).first();
  await expect(apply).toBeVisible({ timeout: 15_000 });
  const navigated = page.waitForEvent('framenavigated', { timeout: 3_000 }).catch(() => undefined);
  await apply.click();
  await page.evaluate(() => window.__peaketTriggerControllerChange());
  expect(await navigated).not.toBeUndefined();
});

test('GAT-140 IR-03 Worker 디코더가 없으면 카메라 고장으로 닫고, QR 없음은 화면 디코더로 다시 읽지 않는다', async ({ page }) => {
  const wallet = await walletKey();
  await mainThreadDetectorProbe(page);
  await workerDecoder(page, { keyId: wallet.keyId, noDecoder: true });
  await scannerApi(page, wallet);
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  await page.clock.runFor(2_500);
  await expect(page.getByText('예비 기기로 바꾸거나 현장 책임자를 부르세요')).toBeVisible();
  expect(await page.evaluate(() => window.__peaketMainDetectorDetects)).toBe(0);

  // 정상적인 'QR 없음'은 화면 스레드 BarcodeDetector로 다시 읽지 않는다
  await workerDecoder(page, { keyId: wallet.keyId, empty: true });
  await page.goto('/scan?live=1');
  await expect(page.getByText('입장 모드')).toBeVisible({ timeout: 15_000 });
  await page.clock.runFor(2_500);
  expect(await page.evaluate(() => window.__peaketMainDetectorDetects)).toBe(0);
});

test('O-T20 IR-08 현장 관리(SCR-052)에도 같은 구역 기기의 동기화 지연 배너가 보인다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  const api = await scannerApi(page, wallet, {
    role: 'gate_lead',
    changesReply: () => ({
      changes: [],
      lastSeq: 10,
      staleDevices: [
        {
          deviceId: '0190f3a1-7c2e-7a00-8000-0000000f5491',
          deviceName: '동문-03',
          gateZone: '동문',
          lastChangesAt: new Date(Date.now() - 180_000).toISOString(),
          ageMs: 180_000,
          thresholdMs: 120_000,
        },
      ],
    }),
  });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  await goInApp(page, '/manage?live=1');
  await page.clock.fastForward(60_000);
  await expect.poll(() => api.changes).toBeGreaterThan(0);
  await expect(page.getByText(/동문-03.*2분/)).toBeVisible();
});

test('O-T11 IR-06 서비스 워커 업로드 완료의 resyncRequired·stopped를 창이 받아 보인다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  await serviceWorkerStub(page);
  const api = await scannerApi(page, wallet, { scanReply: () => ({ status: 503, type: 'scanner-auth-unavailable' }) });
  await page.clock.install();
  await signedIn(page);
  await startShift(page);
  await scan(page, await qrOf(wallet, TICKET, await page.evaluate(() => Date.now())));
  await expect(verdict(page, '통과')).toBeVisible();
  await page.clock.fastForward(5_000);
  await expect.poll(() => api.scans.length).toBeGreaterThan(0);
  await expect.poll(() => queueCount(page)).toBe(1);

  await page.evaluate(() =>
    window.__peaketSwMessage({ type: 'BACKGROUND_UPLOAD_DONE', accepted: 1, resyncRequired: true, stopped: 'device-revoked' }),
  );
  await goInApp(page, '/sync?live=1');
  await expect(page.getByText(/기기 폐기|등록되지 않은 기기/)).toBeVisible();
  await expect(page.getByText(/전체 목록을 다시/)).toBeVisible();
});

test('GAT-140 C1-15 최소 지원 판보다 낮은 앱은 스캔 시작을 막고 새 판 안내를 보인다', async ({ page }) => {
  const wallet = await walletKey();
  await workerDecoder(page, { keyId: wallet.keyId });
  const api = await scannerApi(page, wallet, { minAppVersion: '99.0.0' });
  await signedIn(page);
  await page.goto('/setup?live=1');
  // 최소 판은 목록 응답에 실린다: 목록을 받은 뒤 안내가 뜨고 [스캔 시작]이 막힌다
  await expect.poll(() => api.packages, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  await expect(page.getByText(/이 앱 판으로는 근무를 시작할 수 없습니다/)).toBeVisible();
  const start = page.getByRole('button', { name: '스캔 시작' });
  await expect(start).toHaveAttribute('aria-disabled', 'true');
});
