// 스캐너 API 대역(openapi scanner). 화면 검사가 함께 쓴다. 서버 판정의 실제 연결은 services/ticket-svc/test-int가 본다
import { http, HttpResponse } from 'msw';
import { routeToMsw } from './msw-route.mjs';

export const SCANNER_API = 'https://scanner-api.peaket.example';
const HOUR = 3_600_000;
const MAX_OFFLINE_MS = 24 * HOUR;
/** 처음 받는 회차 목록의 일련번호 */
const FIRST_SEQ = 10;

const at = (path) => `${SCANNER_API}${path}`;
const iso = (ms = Date.now()) => new Date(ms).toISOString();

/** 스캐너 앱이 쓰는 머리만 허용한다. 앱이 새 머리를 실으면 사전 요청에서 드러난다 */
const scannerCors = (allowHeaders, exposeHeaders) => (headers) => ({
  'access-control-allow-origin': headers.origin ?? '*',
  'access-control-allow-headers': allowHeaders,
  'access-control-allow-methods': 'GET, POST, PUT, DELETE',
  'access-control-expose-headers': exposeHeaders,
});
export const SCANNER_CORS = scannerCors('content-type, dpop, authorization, accept', 'date, www-authenticate, retry-after');
export const SCANNER_LEAD_CORS = scannerCors('content-type, dpop, authorization, accept, if-match', 'date, www-authenticate, retry-after, x-trace-id, etag');

export const scannerProblem = ({ status, type, title = '대역 거절', headers }) =>
  HttpResponse.json({ type: `https://peaket.example/problems/${type}`, title, status }, { status, headers: { ...headers, 'content-type': 'application/problem+json' } });
export const pathNotMocked = () => HttpResponse.json({ type: 'about:blank', title: '대역에 없는 경로', status: 404 }, { status: 404, headers: { 'content-type': 'application/problem+json' } });
export const noContent = () => new HttpResponse(null, { status: 204 });

/** 스태프 토큰 꼴. 서명은 서버가 보므로 화면 검사에서는 아무 값이다 */
export function staffToken({ session, event }) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'ES256', typ: 'JWT' })}.${part({ sub: 'acc-1', sid: session, evt: event, aud: 'scanner', exp: Math.floor(Date.now() / 1000) + 7_200 })}.c2lnbmF0dXJl`;
}

export const versionVector = (eventId, seq) => ({ eventId, seq, ticketSeq: 0, keySeq: seq, policySeq: 0, placementSeq: 1, flagSeq: 0, issuedAt: iso(), maxOfflineMs: MAX_OFFLINE_MS });

/** 근무 준비(ScannerShift) */
export function shiftBody({ eventId, device, placement, role = 'gate_staff', proxy = false, reentryAllowed = false, serverTime = iso(), seq = FIRST_SEQ, validFrom = iso(Date.now() - HOUR), validUntil = iso(Date.now() + HOUR), endsAt }) {
  return {
    serverTime,
    eventId,
    reentryAllowed,
    placement,
    packageSeq: seq,
    role,
    proxy,
    device: { ...device, status: 'ACTIVE', credentialType: 'DEVICE_KEY', enrolled: true, mtls: false },
    assignment: { assignmentId: 'as-1', role, validFrom, validUntil, proxy },
    ...(endsAt ? { eventWindows: { endsAt } } : {}),
    package: { seq, issuedAt: serverTime, maxOfflineMs: MAX_OFFLINE_MS, stale: false },
    versionVector: versionVector(eventId, seq),
    auth: { deviceProof: 'DPOP', staffSession: true, confirmation: 'jkt' },
  };
}

/** 회차 목록(ScannerPackage) */
export function packageBody({ eventId, tickets, gateZones = ['동문', '서문'], reentryAllowed = false, serverTime = iso(), seq = FIRST_SEQ, minAppVersion }) {
  return { eventId, reentryAllowed, gateZones, serverTime, tickets, revokedKeyIds: [], lastSeq: seq, versionVector: versionVector(eventId, seq), ...(minAppVersion ? { minAppVersion } : {}) };
}

/** 변경분 한 쪽(ScannerChanges) */
export const changesBody = ({ eventId, changes, lastSeq, hasMore = false, staleDevices }) => ({ changes, lastSeq, hasMore, versionVector: versionVector(eventId, lastSeq), ...(staleDevices ? { staleDevices } : {}) });

/** 모두 받은 업로드의 답 */
export const uploadedBody = (scans, resyncRequired = false) => ({ acceptedIds: scans.map((scan) => scan.id), resyncRequired, staleIds: [], flags: [] });

/** 회차 목록의 티켓 한 장. 키는 목록에 실린 공개키다 */
export const packagedTicket = (ticketId, key, { status = 'ACTIVE', gateZone = '동문', seatLabel }) => ({ ticketId, gateZone, seatLabel, status, keys: [{ keyId: key.keyId, publicKey: key.publicKey }] });

/**
 * 기기 하나가 근무를 준비하고 판정을 올리는 대역. 돌려준 log의 칸을 시험 도중에 바꾸면 다음 요청부터 그 값으로 답한다.
 * log.order에 부른 경로 차례를 적는다. log.offline이 참이면 모든 요청을 끊는다
 * @param {object} o
 * @param {string} o.event
 * @param {string} o.device 기기 ID
 * @param {object[]} o.tickets
 * @param {(n: number) => object} [o.shiftPlacement] n번째 근무 준비의 배치. 판이 없는 옛 응답도 줄 수 있다
 * @param {(n: number) => string} [o.shiftServerTime]
 * @param {() => string} [o.packageServerTime]
 * @param {(n: number) => ({ changes: object[], lastSeq: number, staleDevices?: object[] } | Promise<object>)} [o.changesReply]
 * @param {(n: number) => { status: number, type?: string, headers?: object, resyncRequired?: boolean }} [o.scanReply] n번째 업로드의 답(기본 모두 받음)
 * @param {number} [o.scanDelayMs] 업로드를 늦게 답한다('진행 중에 끊기'를 만들 때 쓴다)
 * @param {number} [o.changesDelayMs]
 */
export async function mockScannerApi(page, { event, device, tickets, role, reentryAllowed, minAppVersion, shiftPlacement, shiftServerTime, packageServerTime, changesReply, scanReply, offline = false, scanDelayMs = 0, changesDelayMs = 0 }) {
  const log = {
    offline,
    order: [],
    shifts: 0,
    packages: 0,
    changes: 0,
    scans: [],
    /** 끊긴 것까지 모든 업로드·변경분 요청 */
    scanCalls: [],
    changeCalls: [],
    queueReports: [],
    unknownPaths: [],
    /** 지금 늦게 답하는 중인 경로 */
    inFlight: undefined,
    /** 서버가 받고 응답만 잃는 업로드를 한 번 만든다 */
    loseScanResponseOnce: false,
    scanDelayMs,
    changesDelayMs,
    scanReply,
    changesReply,
  };

  /** 정한 만큼 늦춘다. 그사이 연결이 끊겼으면 call에 적는다 */
  async function hold(name, ms, call) {
    if (ms <= 0) return;
    log.inFlight = name;
    await new Promise((resolve) => setTimeout(resolve, ms));
    log.inFlight = undefined;
    call.aborted = log.offline;
  }

  const handlers = [
    http.get(at('/v1/scanner/shift'), () => {
      log.shifts++;
      log.order.push('shift');
      const placement = shiftPlacement?.(log.shifts) ?? { gateZone: '동문', mode: 'IN', version: 3 };
      return HttpResponse.json(shiftBody({ eventId: event, device: { deviceId: device, name: '동문-01' }, placement, role, reentryAllowed, serverTime: shiftServerTime?.(log.shifts) }));
    }),
    http.all(at('/v1/scanner/shift/readiness'), noContent),
    http.get(at(`/v1/scanner/events/${event}/package`), () => {
      log.packages++;
      log.order.push('package');
      return HttpResponse.json(packageBody({ eventId: event, tickets, reentryAllowed, minAppVersion, serverTime: packageServerTime?.() }));
    }),
    http.get(at(`/v1/scanner/events/${event}/changes`), async ({ request }) => {
      log.changes++;
      log.order.push('changes');
      const call = { at: Date.now(), after: new URL(request.url).searchParams.get('after'), aborted: false };
      log.changeCalls.push(call);
      await hold('changes', log.changesDelayMs, call);
      const { changes, lastSeq, staleDevices } = (await log.changesReply?.(log.changes)) ?? { changes: [], lastSeq: FIRST_SEQ };
      return HttpResponse.json(changesBody({ eventId: event, changes, lastSeq, staleDevices }));
    }),
    http.get(at(`/v1/scanner/events/${event}/flags`), () => HttpResponse.json({ items: [] })),

    // 큐 비움 보고(F-05-12): 본문 { pendingUploads: 0 이상의 정수 }만 204로 받고 적는다
    http.put(at('/v1/scanner/queue-reports/:eventId'), async ({ request, params }) => {
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return scannerProblem({ status: 415, type: 'unsupported-media-type' });
      const pendingUploads = (await request.json().catch(() => undefined))?.pendingUploads;
      if (!Number.isInteger(pendingUploads) || pendingUploads < 0) return scannerProblem({ status: 400, type: 'bad-queue-report' });
      log.order.push('queue-report');
      log.queueReports.push({ eventId: params.eventId, pendingUploads, at: Date.now() });
      return noContent();
    }),
    http.all(at('/v1/scanner/queue-reports/:eventId'), () => scannerProblem({ status: 405, type: 'method-not-allowed' })),

    http.post(at('/v1/scanner/scans'), async ({ request }) => {
      const body = await request.json();
      const ids = body.map((scan) => scan.id);
      const authorization = request.headers.get('authorization');
      log.order.push('scans');
      const call = { at: Date.now(), ids, aborted: false, responseLost: log.loseScanResponseOnce };
      log.scanCalls.push(call);
      if (call.responseLost) {
        log.loseScanResponseOnce = false;
        log.scans.push({ ids, authorization, body, ok: true, responseLost: true, at: Date.now() });
        return HttpResponse.error();
      }
      await hold('scans', log.scanDelayMs, call);
      if (call.aborted) return HttpResponse.error();
      const reply = log.scanReply?.(log.scans.length + 1) ?? { status: 200 };
      log.scans.push({ ids, authorization, body, ok: reply.status === 200, at: Date.now() });
      return reply.status === 200 ? HttpResponse.json(uploadedBody(body, reply.resyncRequired)) : scannerProblem({ type: 'unauthorized', ...reply });
    }),
  ];

  await routeToMsw(page, `${SCANNER_API}/**`, handlers, {
    cors: SCANNER_CORS,
    isOffline: () => log.offline,
    unhandled: (request) => {
      log.unknownPaths.push(new URL(request.url).pathname);
      return pathNotMocked();
    },
  });
  return log;
}
