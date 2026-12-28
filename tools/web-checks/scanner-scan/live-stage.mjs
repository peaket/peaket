// O-T54 스캐너 실제 연결 화면 시험의 무대(시험 파일이 아니다). live-wiring.spec.mjs가 쓴다.
// - 스캐너 API는 MSW 처리기로 openapi 모양 응답을 주는 상태 있는 대역이다(배치·이상 표시·목록이 요청에 따라 바뀐다). 서버 판정의 실제 연결은 services/ticket-svc/test-int가 본다.
// - 카메라는 Chromium의 가짜 장치이고, getUserMedia를 감싸 부른 횟수와 트랙을 센다.
// - 판정 Worker는 운영 빌드의 진짜다. 디코딩 요청만 가로채 시험이 보인 QR 글자를 돌려준다(가짜 카메라 영상에는 QR이 없다). 판정(judgeScan)은 진짜가 한다.
import { expect } from '@playwright/test';
import { http, HttpResponse } from 'msw';
import { routeToMsw } from '../mocks/msw-route.mjs';
import { changesBody, noContent, packageBody, packagedTicket, pathNotMocked, SCANNER_API, SCANNER_LEAD_CORS, scannerProblem, shiftBody, staffToken, uploadedBody } from '../mocks/scanner-api.mjs';
import { qrOf } from '../mocks/scanner-qr.mjs';

export const EVENT = '0190f3a1-7c2e-7a00-8000-000000054001';
export const OTHER_EVENT = '0190f3a1-7c2e-7a00-8000-000000054002';
export const DEVICE = '0190f3a1-7c2e-7a00-8000-000000054003';
export const DEVICE_2 = '0190f3a1-7c2e-7a00-8000-000000054004';
export const DEVICE_3 = '0190f3a1-7c2e-7a00-8000-000000054005';
export const SESSION = '0190f3a1-7c2e-7a00-8000-000000054006';
export const T1 = '0190f3a1-7c2e-7a00-8b2a-000000054011';
export const T2 = '0190f3a1-7c2e-7a00-8b2a-000000054012';
export const T3 = '0190f3a1-7c2e-7a00-8b2a-000000054013';
export const CANCELLED = '0190f3a1-7c2e-7a00-8b2a-000000054014';
export const ENTERED = '0190f3a1-7c2e-7a00-8b2a-000000054015';
export const SEAT = { [T1]: 'K구역 3열 5번', [T2]: 'K구역 3열 6번', [T3]: 'K구역 3열 7번', [CANCELLED]: 'K구역 4열 1번', [ENTERED]: 'K구역 4열 2번' };
export const HOUR = 3_600_000;

// ---- 스태프 세션 ----
export const tokenFor = (eventId, sid = SESSION) => staffToken({ session: sid, event: eventId });
/** openapi ScannerTokenStaff. 닉네임·유효 끝은 퍼블리싱 값(하늘·도윤·22:00)과 겹치지 않는다 */
export function staffOf(over = {}) {
  const now = Date.now();
  return { nickname: '바람', role: 'gate_staff', proxy: false, eventId: EVENT, validFrom: new Date(now - HOUR).toISOString(), validUntil: new Date(now + HOUR).toISOString(), ...over };
}
export const LEAD = { role: 'gate_lead' };
export const kst = (iso) => new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });

export const flagOf = (n, over = {}) => ({ flagId: `flag-${n}`, ticketId: T1, seatLabel: `K구역 9열 ${n}번`, gateZone: '북문', kind: 'AFTER_CANCEL', awareness: 'KNOWN', status: 'OPEN', createdAt: new Date(Date.now() - 60_000).toISOString(), ...over });

/**
 * 스캐너 API 대역. 돌려준 s의 칸을 시험 도중에 바꾸면 다음 요청부터 그 값으로 답한다.
 * - s.fail[이름](shift·package·changes·scans·placement): { status, type, headers? }를 두면 그 경로가 그 Problem으로 답한다. 함수면 요청(본문·토큰)을 보고 정한다(약속을 주면 답을 늦춘다)
 * - s.log: 받은 요청 모두 { name, method, path, query, authorization, ifMatch, body }
 */
export async function scannerServer(page, wallet, o = {}) {
  const s = {
    offline: false,
    /** 시험이 화면 시계를 민 만큼 서버 시계도 민다(advance) */
    skewMs: 0,
    eventId: EVENT,
    /** 승인하면 주는 토큰의 스캐너 세션 ID */
    sid: SESSION,
    staff: staffOf(o.staff),
    reentryAllowed: false,
    placement: { gateZone: '북문', mode: 'IN', version: 3 },
    endsAt: undefined,
    gateZones: ['북문', '남문'],
    tickets: [
      { ticketId: T1 },
      { ticketId: T2 },
      { ticketId: T3 },
      { ticketId: CANCELLED, status: 'CANCEL_REQUESTED' },
      { ticketId: ENTERED, scanState: { lastDirection: 'IN', lastAt: new Date(Date.now() - 600_000).toISOString(), lastDeviceName: '북문-08', lastGateZone: '북문' } },
    ],
    devices: [
      { deviceId: DEVICE, name: '북문-07', placement: { gateZone: '북문', mode: 'IN', version: 3 }, ready: true, lastSyncAt: new Date().toISOString(), pendingUploads: 0 },
      { deviceId: DEVICE_2, name: '북문-08', placement: { gateZone: '북문', mode: 'IN', version: 4 }, ready: true, lastSyncAt: new Date().toISOString(), pendingUploads: 0 },
      { deviceId: DEVICE_3, name: '예비-09', ready: false, pendingUploads: 0 },
    ],
    flags: [],
    overrides: [],
    /** 변경분: seq 차례로 둔다. pageSize마다 끊어 hasMore로 준다 */
    changes: [],
    changesPageSize: 5_000,
    lastSeq: 10,
    packageGate: undefined,
    /** 업로드 답의 전체 다시 받기 표시 */
    resyncRequired: false,
    login: { deny: true, approve: false },
    booth: { status: 200 },
    fail: {},
    log: [],
    /** 시험이 일부러 답을 미루고 있는 요청. advance가 이것은 기다리지 않는다 */
    held: new Set(),
    ...o.state,
  };
  // 앱이 시간 제한으로 끊었거나 화면을 떠나 끊긴 요청은 더는 미루는 것이 아니다
  page.on('requestfailed', (r) => void s.held.delete([...s.held].find((h) => h.method === r.method() && h.url === r.url())));
  const count = (name) => s.log.filter((r) => r.name === name).length;
  const now = () => new Date(Date.now() + s.skewMs).toISOString();
  const root = `${SCANNER_API}/v1/scanner`;

  /** 답을 미루는 동안 그 요청을 s.held에 둔다 */
  async function holding(request, answer) {
    const held = { method: request.method, url: request.url };
    s.held.add(held);
    try {
      return await answer;
    } finally {
      s.held.delete(held);
    }
  }

  /** 요청을 s.log에 적고, s.fail[name]이 있으면 그 Problem으로, 없으면 answer로 답한다 */
  const named = (name, answer) => async ({ request, params }) => {
    if (params.eventId !== undefined && params.eventId !== s.eventId) return undefined;
    const url = new URL(request.url);
    const text = await request.clone().text();
    const entry = { name, method: request.method, path: url.pathname, query: Object.fromEntries(url.searchParams), authorization: request.headers.get('authorization'), ifMatch: request.headers.get('if-match'), body: text ? JSON.parse(text) : undefined };
    s.log.push(entry);
    // 늦춘 답은 요청을 받은 때의 이상 표시를 싣는다
    const flagsThen = s.flags;
    const failure = typeof s.fail[name] === 'function' ? await holding(request, s.fail[name](entry)) : s.fail[name];
    return failure ? scannerProblem(failure) : answer({ request, params, entry, flagsThen });
  };
  const ok = (body) => HttpResponse.json(body);
  const event = `${root}/events/:eventId`;

  const handlers = [
    http.all(`${root}/shift`, named('shift', () =>
      ok(shiftBody({ eventId: s.eventId, device: { deviceId: DEVICE, name: '북문-07' }, placement: s.placement, role: s.staff.role, proxy: s.staff.proxy, reentryAllowed: s.reentryAllowed, serverTime: now(), seq: s.lastSeq, validFrom: s.staff.validFrom, validUntil: s.staff.validUntil, endsAt: s.endsAt })))),
    http.all(`${root}/shift/readiness`, named('readiness', noContent)),
    http.all(`${root}/queue-reports/:reported`, named('queueReport', noContent)),
    http.all(`${root}/sessions/:session`, named('signOut', noContent)),

    http.all(`${event}/package`, named('package', async ({ request }) => {
      if (s.packageGate) await holding(request, s.packageGate);
      const tickets = s.tickets.map((t) => ({ ...packagedTicket(t.ticketId, wallet, { gateZone: '북문', seatLabel: SEAT[t.ticketId] }), ...t }));
      return ok(packageBody({ eventId: s.eventId, tickets, gateZones: s.gateZones, reentryAllowed: s.reentryAllowed, serverTime: now(), seq: s.lastSeq }));
    })),
    http.all(`${event}/changes`, named('changes', ({ entry }) => {
      const after = Number(entry.query.after);
      const left = s.changes.filter((c) => c.seq > after);
      const changes = left.slice(0, s.changesPageSize);
      return ok(changesBody({ eventId: s.eventId, changes, lastSeq: changes.at(-1)?.seq ?? after, hasMore: left.length > changes.length }));
    })),

    http.all(`${event}/flags`, named('flags', ({ entry, flagsThen }) => {
      const from = Number((entry.query.cursor ?? 'c0').slice(1));
      const next = from + Number(entry.query.limit ?? '20');
      return ok({ items: flagsThen.slice(from, next), nextCursor: next < flagsThen.length ? `c${next}` : null });
    })),
    http.all(`${root}/flags/:flagId/resolution`, named('resolution', ({ params, entry }) => {
      s.flags = s.flags.map((flag) => (flag.flagId === params.flagId ? { ...flag, status: entry.body.status } : flag));
      return ok(s.flags.find((flag) => flag.flagId === params.flagId));
    })),

    http.all(`${event}/devices`, named('devices', () =>
      ok({ devices: s.devices, entriesByZone: {}, rejectsByReason: {}, openFlags: s.flags.filter((flag) => flag.status === 'OPEN').length, boothCount: 0, overrideCount: s.overrides.length }))),
    http.all(`${event}/device-placements/:deviceId`, named('placement', ({ params, entry }) => {
      const placement = { ...entry.body, version: Number((entry.ifMatch ?? '"0"').replaceAll('"', '')) + 1 };
      s.devices = s.devices.map((d) => (d.deviceId === params.deviceId ? { ...d, placement } : d));
      return ok(placement);
    })),
    http.all(`${event}/override-passes`, named('overrides', () => ok({ items: s.overrides }))),
    http.all(`${root}/booth-authorizations`, named('booth', () => ok({ ticketId: T1, seatLabel: SEAT[T1], allowUntil: new Date(Date.now() + 600_000).toISOString() }))),

    http.all(`${root}/scans`, named('scans', ({ entry }) => ok(uploadedBody(entry.body, s.resyncRequired)))),

    http.all(`${root}/device-authorizations`, named('authorize', () =>
      ok({ deviceCode: `dc-${count('authorize')}`, userCode: `BCDF-GHJ${count('authorize')}`, verificationUriComplete: 'https://peaket.example/staff/approve#code=x', expiresIn: 300, interval: 5 }))),
    http.all(`${root}/token`, named('token', () => {
      if (!s.login.approve) return HttpResponse.json({ error: 'authorization_pending' }, { status: 400 });
      return ok({ access_token: tokenFor(s.eventId, s.sid), token_type: 'DPoP', expires_in: 3600, staff: s.staff });
    })),

    http.all(`${SCANNER_API}/*`, named('unknown', pathNotMocked)),
  ];
  await routeToMsw(page, `${SCANNER_API}/**`, handlers, { cors: SCANNER_LEAD_CORS, isOffline: () => s.offline });
  return Object.assign(s, { count, sent: (name) => s.log.filter((r) => r.name === name) });
}

/**
 * 카메라 감시와 디코딩 대역을 심는다. camera: ok | denied | broken | pending(권한을 기다림, window.__camera.allow()로 허용)
 * realDecode면 보인 QR이 없을 때 진짜 Worker가 가짜 카메라 영상을 디코딩하게 두고, 그 답을 window.__decodeReplies에 모은다.
 */
export async function deviceStage(page, { camera = 'ok', realDecode = false } = {}) {
  await page.addInitScript(({ camera, realDecode }) => {
    const cam = { mode: camera, calls: 0, tracks: [], allow: () => undefined };
    window.__camera = cam;
    const md = navigator.mediaDevices;
    const real = md.getUserMedia.bind(md);
    md.getUserMedia = async (constraints) => {
      cam.calls += 1;
      if (cam.mode === 'denied') throw new DOMException('권한 거부', 'NotAllowedError');
      if (cam.mode === 'broken') throw new DOMException('장치 없음', 'NotFoundError');
      if (cam.mode === 'pending') await new Promise((r) => (cam.allow = r));
      const stream = await real(constraints);
      cam.tracks.push(...stream.getTracks());
      return stream;
    };

    // 답(본문까지)을 받는 중인 요청 수와 지금까지 낸 요청 수. settled()가 본다
    window.__net = { pending: 0, started: 0 };
    const realFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const net = window.__net;
      net.pending += 1;
      net.started += 1;
      const done = () => void (net.pending -= 1);
      try {
        const res = await realFetch(...args);
        res.clone().arrayBuffer().then(done, done);
        return res;
      } catch (error) {
        done();
        throw error;
      }
    };

    window.__decodes = 0;
    // __qr은 한 번 읽히면 사라지고, __heldQr은 치울 때까지 읽을 때마다 읽힌다(카메라 앞에 계속 대고 있는 QR)
    window.__qr = undefined;
    window.__heldQr = undefined;
    window.__decodeReplies = [];
    window.__workers = [];
    // __holdDecode면 QR을 읽은 답을 __releaseDecode()까지 붙든다(디코딩이 오래 걸리는 기기)
    window.__holdDecode = false;
    window.__releaseDecode = undefined;
    const Native = window.Worker;
    window.Worker = class extends Native {
      constructor(...args) {
        super(...args);
        window.__workers.push(this);
        if (realDecode) this.addEventListener('message', (e) => void (/^decode/.test(e.data?.type) && window.__decodeReplies.push(e.data.reason ?? e.data.type)));
      }
      postMessage(message, transfer) {
        if (message?.type !== 'decode') return super.postMessage(message, transfer ?? []);
        window.__decodes += 1;
        const raw = window.__qr ?? window.__heldQr;
        window.__qr = undefined;
        if (!raw && realDecode) return super.postMessage(message, transfer ?? []);
        const data = raw ? { type: 'decoded', id: message.id, raw } : { type: 'decode-failed', id: message.id, reason: 'EMPTY' };
        const answer = () => void this.dispatchEvent(new MessageEvent('message', { data }));
        if (raw && window.__holdDecode) window.__releaseDecode = answer;
        else queueMicrotask(answer);
        return undefined;
      }
    };

    // 소리(Web Audio)를 낸 횟수
    window.__tones = 0;
    window.AudioContext = class {
      destination = {};
      currentTime = 0;
      createOscillator() {
        return { type: '', frequency: { value: 0 }, connect() {}, start: () => void (window.__tones += 1), stop() {} };
      }
      createGain() {
        return { gain: { value: 0 }, connect() {} };
      }
      close() {
        return Promise.resolve();
      }
    };
  }, { camera, realDecode });
}

/** 화면 꺼짐 방지 대역(W3C Screen Wake Lock의 모양). supported가 거짓이면 API가 없는 브라우저다 */
export async function wakeLockStage(page, { supported = true } = {}) {
  await page.addInitScript(({ supported }) => {
    window.__wake = { requests: [], sentinels: [] };
    const api = {
      async request(type) {
        window.__wake.requests.push(type);
        const sentinel = new EventTarget();
        sentinel.released = false;
        sentinel.release = async () => {
          if (sentinel.released) return;
          sentinel.released = true;
          sentinel.dispatchEvent(new Event('release'));
        };
        window.__wake.sentinels.push(sentinel);
        return sentinel;
      },
    };
    if (supported) Object.defineProperty(Navigator.prototype, 'wakeLock', { get: () => api, configurable: true });
    else delete Navigator.prototype.wakeLock;
  }, { supported });
}

const openDb = `(name, version) => new Promise((res, rej) => {
  const r = indexedDB.open(name, version);
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
})`;

/** 로그인을 마친 기기: 기기 키(꺼낼 수 없는 CryptoKey)와 스태프 세션을 key-store.ts와 같은 자리에 둔다. withStaff가 거짓이면 staff 칸이 없던 옛 판이 남긴 세션이다 */
export async function signIn(page, s, eventId = s.eventId, { withStaff = true } = {}) {
  await page.goto('/scan?state=통과');
  await page.evaluate(
    async ({ session }) => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('peaket-scanner-auth', 1);
        r.onupgradeneeded = () => {
          for (const n of ['keys', 'session']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n);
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
        tx.objectStore('session').put(session, 'staff-token');
        tx.oncomplete = () => res(undefined);
        tx.onerror = () => rej(tx.error);
      });
      db.close();
    },
    { session: { token: tokenFor(eventId), expiresAtMs: Date.now() + s.skewMs + HOUR, ...(withStaff ? { staff: { ...s.staff, eventId } } : {}) } },
  );
}

/** 스캔 큐의 기록 본문들(ScanEvent) */
export const queued = (page) =>
  page.evaluate(`(async () => {
    const db = await (${openDb})('peaket-scanner-queue');
    if (!db.objectStoreNames.contains('scanQueue')) { db.close(); return []; }
    const rows = await new Promise((res, rej) => {
      const r = db.transaction('scanQueue', 'readonly').objectStore('scanQueue').getAll();
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    db.close();
    return rows.map((r) => JSON.parse(r.payload));
  })()`);
/** 지난 회차에서 올리지 못한 기록 하나를 큐에 넣는다(앱이 큐 DB를 한 번 연 뒤에 부른다) */
export const putOldRecord = (page, body) =>
  page.evaluate(
    async (b) => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('peaket-scanner-queue');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      await new Promise((res, rej) => {
        const tx = db.transaction('scanQueue', 'readwrite');
        tx.objectStore('scanQueue').put({ id: b.id, eventId: b.eventId, ticketId: b.ticketId, keyId: '', scannedAtMs: 1, payload: JSON.stringify(b), attempts: 0, nextAttemptAtMs: 0 });
        tx.oncomplete = () => res(undefined);
        tx.onerror = () => rej(tx.error);
      });
      db.close();
    },
    body,
  );
/** 저장한 스태프 세션 수(로그아웃하면 0) */
export const storedSessions = (page) =>
  page.evaluate(`(async () => {
    const db = await (${openDb})('peaket-scanner-auth');
    const n = await new Promise((res, rej) => {
      const r = db.transaction('session', 'readonly').objectStore('session').count();
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    db.close();
    return n;
  })()`);

export const startButton = (page) => page.getByRole('button', { name: '스캔 시작' });
export const verdict = (page) => page.getByRole('alert', { name: '판정 결과' });
export const viewfinderText = (page) => page.getByText('QR을 네모 안에 맞춰 주세요');

/** 근무 준비를 마치고 판정 화면으로 간다 */
export async function startShift(page) {
  await page.goto('/setup?live=1');
  await expect(startButton(page)).toBeEnabled({ timeout: 15_000 });
  await startButton(page).click();
  await expect(page).toHaveURL(/\/scan(\?|$)/);
  await expect(page.getByText('입장 모드')).toBeVisible();
}
/** 앱 안 이동(새로고침 없이) */
export async function goInApp(page, href) {
  await page.evaluate((h) => {
    history.pushState(null, '', h);
    dispatchEvent(new PopStateEvent('popstate'));
  }, href);
}
/** 카메라 앞에 글자 QR을 보인다 */
export const showText = (page, raw) => page.evaluate((r) => void (window.__qr = r), raw);
/** 카메라 앞에 글자 QR을 계속 대고 있는다. 빈 값이면 치운다 */
export const holdText = (page, raw) => page.evaluate((r) => void (window.__heldQr = r ?? undefined), raw ?? null);
/** 그 티켓의 지금 QR 글자(시각은 화면의 시계) */
export const ticketQr = async (page, wallet, ticketId) => qrOf(wallet, ticketId, await page.evaluate(() => Date.now()));
/** 카메라 앞에 그 티켓의 지금 QR을 보인다 */
export const showTicket = async (page, wallet, ticketId) => showText(page, await ticketQr(page, wallet, ticketId));
/**
 * 앱이 낸 요청의 답이 모두 끝날 때까지 기다린다(시험이 일부러 미루는 것은 빼고). 답에 이어 바로 내는 요청도 기다리도록,
 * 증명 서명(WebCrypto)과 저장소(IndexedDB)를 몇 번 오가는 동안 새 요청이 없어야 끝난 것으로 본다.
 */
async function settled(page, s) {
  await expect
    .poll(
      () =>
        page.evaluate(async (held) => {
          const net = window.__net;
          const before = net.started;
          for (let i = 0; i < 5; i++) {
            if (net.pending > held) return false;
            await crypto.subtle.digest('SHA-256', new Uint8Array(1));
            await indexedDB.databases();
          }
          return net.pending <= held && net.started === before;
        }, s.held.size),
      { message: '앱이 낸 요청의 답이 끝나지 않는다', intervals: [10], timeout: 10_000 },
    )
    .toBe(true);
}
/**
 * 화면과 서버의 시계를 함께 민다. 가짜 시계(page.clock.install)가 켜져 있어야 한다.
 * Playwright의 가짜 시계는 AbortSignal.timeout도 바꾼다. 답이 오기 전에 밀면 앱이 시간 제한으로 끊고 다시 보내므로, 밀기 전과 뒤에 답을 기다린다.
 */
export async function advance(page, s, ms) {
  await settled(page, s);
  s.skewMs += ms;
  await page.clock.fastForward(ms);
  await settled(page, s);
}
/** 앞 판정 화면(2초)과 같은 QR 창(3초)을 지나게 한다 */
export const nextScan = (page, s) => advance(page, s, 3_100);
/** 연결을 끊거나 잇는다: 요청과 브라우저의 online/offline 사건을 함께 */
export async function setOffline(page, s, offline) {
  s.offline = offline;
  await page.context().setOffline(offline);
}

/** 목록 저장소(peaket-scanner)의 표 하나를 통째로 읽는다 */
export const storeRows = (page, store) =>
  page.evaluate(
    async (name) => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('peaket-scanner');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const rows = await new Promise((res, rej) => {
        const r = db.transaction(name, 'readonly').objectStore(name).getAll();
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      db.close();
      return rows;
    },
    store,
  );

/**
 * 목록 저장소를 지켜본다. window.__idb.writes에 쓰기('put tickets' 꼴)를, window.__idb.scopes에 쓰기 트랜잭션이 잡은 표를 모은다.
 * window.__idb.hold()는 tickets 표를 잡아 '큰 목록을 저장하는 중'을 만들고, release()가 놓는다(그동안 tickets를 쓰려는 트랜잭션은 기다린다).
 */
export async function packageStoreStage(page) {
  await page.addInitScript(() => {
    const idb = { writes: [], scopes: [], cutAt: undefined, cut: false, released: false, release: () => void (idb.released = true) };
    window.__idb = idb;
    for (const op of ['put', 'add', 'delete', 'clear']) {
      const real = IDBObjectStore.prototype[op];
      IDBObjectStore.prototype[op] = function (...args) {
        if (this.transaction.db.name === 'peaket-scanner') {
          idb.writes.push(`${op} ${this.name}`);
          // cutAt에 적은 표에 처음 쓸 때부터 새로고침까지 모든 쓰기가 되지 않는다(저장 도중에 앱이 닫힌 것)
          if (this.name === idb.cutAt) idb.cut = true;
          if (idb.cut) {
            this.transaction.abort();
            throw new DOMException('시험이 끊은 쓰기', 'AbortError');
          }
        }
        return real.apply(this, args);
      };
    }
    const begin = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (names, mode, options) {
      const tx = begin.call(this, names, mode, options);
      if (this.name === 'peaket-scanner' && mode === 'readwrite') idb.scopes.push([...tx.objectStoreNames]);
      return tx;
    };
    idb.hold = () =>
      new Promise((res, rej) => {
        const open = indexedDB.open('peaket-scanner');
        open.onerror = () => rej(open.error);
        open.onsuccess = () => {
          const store = begin.call(open.result, 'tickets', 'readwrite').objectStore('tickets');
          // 요청이 이어지는 동안 트랜잭션이 끝나지 않는다
          const spin = () => {
            store.count().onsuccess = () => {
              res();
              if (!idb.released) spin();
              else open.result.close();
            };
          };
          spin();
        };
      });
  });
}
