// 가짜 API의 대기열 경로(openapi /v1/queues/{eventId}/*, ADR-0207·0208·0211·0259): 사전 검증, 로비, 진입, 추가 검증, 입장 확정과 결과·상태 파일.
// 본문은 손으로 확인한다: 계약보다 느슨한 옛 화면 요청(text/plain, 선택 칸)도 queue-svc처럼 받는다
import { randomUUID } from 'node:crypto';
import { http, HttpResponse, type HttpResponseResolver, type PathParams } from 'msw';
import { mockAdmissionToken } from '../fixtures/seatmap.mjs';
import type { Feature } from '../shared/feature.ts';
import { answeringRejections, badRequest, plainProblem, problemsFrom, unauthorized } from '../shared/problem.ts';
import { readJson } from '../shared/request.ts';
import { numberOf, type QueueOptions } from './options.ts';
import { createEventQueue, type EventQueue, type Schedule, SEGMENT_SIZE, sha256Hex } from './rules.ts';
import { provenShuffleResults, shuffleProof } from './shuffle-proof.ts';

const EVENT_ID = /^[A-Za-z0-9-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEVICE_ID = /^[A-Za-z0-9_-]{22}$/;
const PREFIX = /^[0-9a-f]{3}$/;
const SEGMENT = /^\d{1,6}$/;
const MINUTE = 60_000;
const APPEAL_MAX = 1000;
/** 이의 글에 두지 않는 글자: NUL·양방향 제어(U+202A~U+202E, U+2066~U+2069)·0폭(U+200B~U+200D, U+FEFF)(ASVS 2.2.1, bot-defense §12 '접수') */
const APPEAL_FORBIDDEN = /[\u0000\u202A-\u202E\u2066-\u2069\u200B-\u200D\uFEFF]/;
const SERVER_ECDH_PUBLIC_KEY = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0', kid: 'mock-ecdh-1' };

const problem = problemsFrom({
  'already-admitted': [409, '이미 입장했습니다'],
  'already-waiting': [409, '이미 다른 곳에서 대기 중입니다'],
  'booking-restricted': [403, '예매가 제한되어 있습니다'],
  'dependency-unavailable': [503, '잠시 후 다시 시도해 주세요', 1],
  'duplicate-admission': [409, '다른 곳에서 이미 입장했습니다'],
  'human-check-required': [428, '사람 확인을 마친 뒤 다시 시도해 주세요'],
  'identity-verification-expired': [403, '휴대폰 본인확인을 다시 해 주세요'],
  'identity-verification-required': [403, '휴대폰 본인확인을 먼저 해 주세요'],
  'not-found': [404, '찾을 수 없습니다'],
  'not-verifying': [409, '추가 검증 중인 대기표가 아닙니다'],
  'preverify-invalid': [403, '사전 확인이 만료됐습니다'],
  'queue-entry-not-found': [404, '이 회차에 대기 참여가 없습니다'],
  'queue-not-found': [404, '대기열을 찾을 수 없습니다'],
  'queue-not-open': [409, '아직 대기열이 열리지 않았습니다'],
  'queue-ticket-expired': [410, '대기표가 만료됐습니다'],
  'queue-ticket-invalid': [403, '대기표가 맞지 않습니다'],
  'queue-ticket-removed': [410, '이 대기표는 더 쓸 수 없습니다'],
  'sale-eligibility-required': [403, '이 판매 단계의 예매 대상이 아닙니다'],
  'sale-ended': [410, '판매가 끝났습니다'],
  'server-busy': [429, '요청이 많아 잠시 기다려야 합니다', 2],
  'sold-out': [410, '매진입니다'],
  'verification-submit-limited': [429, '확인을 너무 많이 시도했습니다. 잠시 뒤 다시 시도해 주세요', 5],
});
/** 로비가 닫힌 뒤(오픈 지남)의 로비 요청: 계약의 409에 type이 없다 */
const lobbyClosed = () => plainProblem(409, '로비가 닫혔습니다');

/** 화면 상태를 보려고 일부러 내는 실패(옵션 값 → 답) */
type Failures = Record<string, (() => Response) | undefined>;
const PREVERIFY_FAILURES: Failures = {
  unauthorized,
  identity: () => problem('identity-verification-required'),
  'identity-expired': () => problem('identity-verification-expired'),
  'not-found': () => problem('queue-not-found'),
};
const LOBBY_FAILURES: Failures = {
  unauthorized,
  identity: () => problem('identity-verification-required'),
  'identity-expired': () => problem('identity-verification-expired'),
  'sale-eligibility': () => problem('sale-eligibility-required'),
  'human-fail': () => problem('human-check-required'),
};
const ENTRY_FAILURES: Failures = {
  'other-device': () => problem('already-waiting'),
  'already-admitted': () => problem('already-admitted'),
  'not-open': () => problem('queue-not-open'),
  'preverify-invalid': () => problem('preverify-invalid'),
  'sale-eligibility': () => problem('sale-eligibility-required'),
  'sold-out': () => problem('sold-out'),
  ended: () => problem('sale-ended'),
};
const ADMISSION_FAILURES: Failures = {
  unauthorized,
  restricted: () => problem('booking-restricted'),
  duplicate: () => problem('duplicate-admission'),
  expired: () => problem('queue-ticket-expired', { rejoinAllowed: true }),
  'expired-final': () => problem('queue-ticket-expired', { rejoinAllowed: false }),
  removed: () => problem('queue-ticket-removed'),
  'sold-out': () => problem('sold-out'),
  ended: () => problem('sale-ended'),
  down: () => problem('dependency-unavailable'),
};
const VERIFICATION_FAILURES: Failures = {
  none: () => problem('queue-entry-not-found'),
  identity: () => problem('identity-verification-required'),
  'not-verifying': () => problem('not-verifying'),
};
const SUBMIT_FAILURES: Failures = {
  'not-verifying': () => problem('not-verifying'),
  blocked: () => problem('queue-ticket-removed', { removeReason: 'BLOCKED' }),
  ended: () => problem('sale-ended'),
};
/** 한 번만 나는 혼잡·장애(옵션 값 → 오류 이름). 다시 보내면 지나간다 */
const PASSING_FAILURES: Record<string, string | undefined> = { busy: 'server-busy', down: 'dependency-unavailable', limited: 'verification-submit-limited' };

type Deps = { now: () => number; optionsOf: (eventId: string) => QueueOptions; schedule: (eventId: string) => Schedule | null };
type EventContext = { eventId: string; queue: EventQueue; options: QueueOptions; schedule: Schedule | null };

export function createQueueMock({ now, optionsOf, schedule }: Deps): Feature {
  const queues = new Map<string, EventQueue>();
  const queueOf = (eventId: string) => {
    const queue = queues.get(eventId) ?? createEventQueue({ now, options: optionsOf(eventId), schedule: () => schedule(eventId) });
    queues.set(eventId, queue);
    return queue;
  };

  /** 회차의 대기열을 찾아 넘기고, 규칙의 거절을 문제로 답한다 */
  function forEvent<Params extends PathParams & { eventId: string }>(run: (info: Parameters<HttpResponseResolver<Params>>[0], event: EventContext) => Response | Promise<Response>) {
    return answeringRejections<Params>(problem, (info) => {
      const eventId = String(info.params.eventId);
      if (!EVENT_ID.test(eventId)) return plainProblem(404, 'Not Found');
      return run(info, { eventId, queue: queueOf(eventId), options: optionsOf(eventId), schedule: schedule(eventId) });
    });
  }
  const serverTimeMs = () => now();

  /** 혼잡·장애 옵션이면 그 답을 처음 한 번만 낸다 */
  const passingFailure = (queue: EventQueue, mode: string, key: string, retryAfter?: number) => {
    const name = PASSING_FAILURES[mode];
    return name && queue.firstTime(key) ? problem(name, undefined, retryAfter) : undefined;
  };

  const preverify = http.post('/v1/queues/:eventId/pre-verifications', forEvent(async ({ request }, { queue, options, schedule }) => {
    const body = await readJson(request);
    if (!isPreverifyBody(body)) return badRequest();
    const failure = PREVERIFY_FAILURES[options.queuePreverify]?.();
    if (failure) return failure;
    if (!schedule) return problem('queue-not-found');
    // 장애는 회차마다 한 번만(화면은 다시 보낼 때 새 사람 확인 토큰을 받으므로 토큰마다가 아니다)
    const passing = passingFailure(queue, options.queuePreverify, 'preverify', 3);
    if (passing) return passing;

    // 갱신이면 최초 발급 시각을 잇는다(토큰 원문에 담은 것처럼 흉내 낸다)
    const issuedAt = /^pv\.(\d+)\./.exec(String(body.preverifyToken))?.[1] ?? now();
    return HttpResponse.json({ preverifyToken: `pv.${issuedAt}.${randomUUID()}`, expiresAt: new Date(now() + 15 * MINUTE).toISOString(), serverTimeMs: serverTimeMs() }, { status: 201 });
  }));

  const lobby = [
    http.post('/v1/queues/:eventId/lobby-participants', forEvent(async ({ request }, { eventId, queue, options, schedule }) => {
      const body = await readJson(request);
      if (!hasOnly(body, ['humanCheckToken', 'deviceId']) || !isOptionalText(body.humanCheckToken)) return badRequest();
      if (!schedule || schedule.lobbyOpensAtMs === null || now() < schedule.lobbyOpensAtMs) return problem('queue-not-open');
      if (now() >= schedule.openAtMs) return lobbyClosed();

      const mode = options.queueLobby;
      const failure = LOBBY_FAILURES[mode]?.() ?? passingFailure(queue, mode, `lobby:${body.humanCheckToken ?? body.deviceId}`);
      if (failure) return failure;

      const verify = mode === 'verify';
      const lobbyToken = queue.joinLobby({ onOtherDevice: mode === 'other-device', verify });
      return HttpResponse.json(
        {
          lobbyToken,
          seedHash: sha256Hex(`PEAKET-shuffle-v1${eventId}mock-seed`),
          drandChain: 'quicknet',
          drandRound: 1234567,
          algorithmVersion: 'v1',
          lobbyOpenedAt: new Date(schedule.lobbyOpensAtMs).toISOString(),
          shuffleResultAt: new Date(schedule.openAtMs + 3000).toISOString(),
          shuffleSpreadSec: 2,
          ...(verify ? { verification: 'REQUIRED', verificationReason: 'NETWORK' } : { verificationReason: null }),
          serverTimeMs: serverTimeMs(),
        },
        { status: 201 },
      );
    })),

    http.delete('/v1/queues/:eventId/lobby-participants/me', forEvent((_info, { queue, options, schedule }) => {
      if (schedule && now() >= schedule.openAtMs) return lobbyClosed();
      queue.leaveLobby({ onOtherDevice: options.queueLobby === 'other-device' });
      return new HttpResponse(null, { status: 204 });
    })),

    http.get('/v1/queues/:eventId/shuffle-proof', forEvent(async (_info, { eventId, options, schedule }) => {
      if (!schedule) return problem('queue-not-found');
      return HttpResponse.json(await shuffleProof({ eventId, opensAt: schedule.openAtMs, now: now(), mode: options.queueProof }), { headers: { 'cache-control': 'public, max-age=5' } });
    })),

    http.get('/v1/queues/:eventId/shuffle-results/:prefix.json', forEvent<{ eventId: string; prefix: string }>(async ({ params: { prefix } }, { eventId, queue, options }) => {
      if (!PREFIX.test(prefix)) return plainProblem(404, 'Not Found');
      const results = queue.shuffleResults(prefix);
      if (!results) return plainProblem(404, 'Not Found', { 'cache-control': 'public, max-age=1' });
      // 공시 상태를 보는 값이면 ⑥이 끝까지 가도록 규격대로 맞춘 파일을 낸다
      const body = options.queueProof === 'normal' ? results : await provenShuffleResults(eventId, options.queueProof, prefix);
      return HttpResponse.json(body, { headers: { 'cache-control': 'public, max-age=60' } });
    })),
  ];

  const entry = [
    http.post('/v1/queues/:eventId/entries', forEvent(async ({ request }, { eventId, queue, options }) => {
      const body = await readJson(request);
      if (!isEntryBody(body)) return badRequest();
      const requestId = body.entryRequestId ?? randomUUID();
      const mode = options.queueEntry;
      // 화면의 5초 시간 초과·화면 떠남을 보려고 답하지 않는다(FE-T15, ADR-0217)
      if (mode === 'hang') return untilDisconnected(request.signal);
      const failure = ENTRY_FAILURES[mode]?.() ?? passingFailure(queue, mode, `entry:${requestId}`);
      if (failure) return failure;

      const entered = queue.enter({ requestId, preverifyToken: body.preverifyToken, batching: mode === 'batching', verify: mode === 'verify' });
      if ('publishAt' in entered) {
        return HttpResponse.json(
          { entryRequestId: requestId, resultPath: `/v1/queues/${eventId}/batch-results/${entered.resultPrefix}.json`, resultAt: new Date(entered.publishAt).toISOString(), spreadSec: 2, serverTimeMs: serverTimeMs() },
          { status: 202 },
        );
      }
      return HttpResponse.json(
        {
          queueTicket: entered.queueTicket,
          seq: entered.seq,
          generation: 1,
          segment: Math.floor((entered.seq - 1) / SEGMENT_SIZE),
          ...(entered.verifying ? { verification: 'REQUIRED', verificationReason: 'RAPID_REQUESTS' } : { verificationReason: null }),
          serverTimeMs: serverTimeMs(),
        },
        { status: 201 },
      );
    })),

    http.delete('/v1/queues/:eventId/entries/me', forEvent((_info, { queue }) => {
      queue.leave();
      return new HttpResponse(null, { status: 204 });
    })),

    http.get('/v1/queues/:eventId/batch-results/:prefix.json', forEvent<{ eventId: string; prefix: string }>(({ params: { prefix } }, { queue }) => {
      const results = PREFIX.test(prefix) ? queue.batchResults(prefix) : {};
      if (Object.keys(results).length === 0) {
        const notYet = problem('not-found');
        notYet.headers.set('cache-control', 'public, max-age=1');
        return notYet;
      }
      return HttpResponse.json(results, { headers: { 'cache-control': 'public, max-age=60' } });
    })),

    http.get('/v1/queues/:eventId/segment-states/:segment.json', forEvent<{ eventId: string; segment: string }>(({ params: { segment } }, { eventId, queue, options }) => {
      if (!SEGMENT.test(segment)) return plainProblem(404, 'Not Found');
      const { serving, removedBitmap } = queue.segment(Number(segment));
      const saleStatus = queue.saleStatus();
      return HttpResponse.json(
        {
          serving,
          servingRate: saleStatus === 'ON_SALE' ? Math.round(numberOf(options, 'queueRate') * 1000) / 1000 : 0,
          saleStatus,
          soldOutTiers: options.queueSoldOutTiers.split(',').filter(Boolean),
          removedUpToServing: 0,
          removedBeforeSegment: 0,
          removedBitmap,
          ...(options.queueBanner ? { banner: options.queueBanner } : {}),
          generatedAtMs: Math.floor(now() / 1000) * 1000,
          pollHintMs: 0,
          ...(options.queueSeats === '' ? {} : { remainingSeats: numberOf(options, 'queueSeats'), avgTicketsPerOrder: 2 }),
          seatmapLayoutPath: seatmapLayoutPath(eventId),
        },
        { headers: { 'cache-control': 'public, max-age=1, stale-while-revalidate=2', ...(options.queueStateRetryAfter ? { 'retry-after': options.queueStateRetryAfter } : {}) } },
      );
    })),
  ];

  const verification = [
    http.get('/v1/queues/:eventId/verification', forEvent((_info, { queue, options }) => VERIFICATION_FAILURES[options.queueVerify]?.() ?? HttpResponse.json(queue.verification.view()))),

    http.post('/v1/queues/:eventId/verification', forEvent(async ({ request }, { queue, options }) => {
      const body = await readJson(request);
      if (!isVerificationBody(body)) return badRequest();
      const failure = VERIFICATION_FAILURES[options.queueVerify]?.();
      if (failure) return failure;

      const passedBody = (graceUntil: string | null) => HttpResponse.json({ result: 'PASSED', queueNumber: queue.lastSeq(), graceUntil });
      // 이미 통과한 대기 참여는 제출·이의 모두 같은 200 PASSED(openapi 200 설명)
      const passed = queue.verification.passed();
      if (passed) return passedBody(passed.graceUntil);

      if (body.appeal !== undefined) return passingFailure(queue, options.queueVerifyAppeal, 'appeal', 3) ?? HttpResponse.json(queue.verification.appeal(body.appeal), { status: 202 });

      const mode = options.queueVerifySubmit;
      const submitFailure = SUBMIT_FAILURES[mode]?.() ?? passingFailure(queue, mode, `verification:${mode}`, mode === 'down' ? 2 : undefined);
      if (submitFailure) return submitFailure;
      if (mode === 'challenge-failed' && body.challengeToken) return HttpResponse.json({ result: 'CHALLENGE_FAILED' });
      if (mode === 'reverify') return HttpResponse.json({ result: 'REVERIFY_REQUIRED' });
      if (mode === 'mismatch') return HttpResponse.json({ result: 'PERSON_MISMATCH' });

      const result = queue.verification.submit({ afterTurn: mode === 'after' });
      return result === 'PASSED' ? passedBody(queue.verification.passed()!.graceUntil) : HttpResponse.json({ result });
    })),
  ];

  const admission = http.post('/v1/queues/:eventId/admission', forEvent(async ({ request }, { eventId, queue, options }) => {
    const body = await readJson(request);
    const token = admissionTokenOf(body);
    if (token === undefined) return badRequest();
    const place = queue.placeOf(token);
    const verification = queue.verification.ifStarted();
    // 기각된 추가 검증이면 여기서 410으로 끝난다(ADR-0259 결정 4, queue-admission §7)
    if (verification) queue.verification.passed();
    const failure = ADMISSION_FAILURES[options.queueAdmit]?.();
    if (failure) return failure;
    if (options.queueAdmit === 'verifying' && verification?.state === 'VERIFYING') return HttpResponse.json({ status: 'VERIFYING', verificationReason: verification.reason, serverTimeMs: serverTimeMs() });

    const skipsTurn = verification?.state === 'PASSED' && verification.afterTurn;
    const retryAfterMs = queue.waitMs(place);
    if (retryAfterMs > 0 && !skipsTurn) return HttpResponse.json({ status: 'NOT_YET', retryAfterMs, serverTimeMs: serverTimeMs() });
    if (options.queueAdmit === 'soon' && !place.soonShown) {
      place.soonShown = true;
      return HttpResponse.json({ status: 'SOON', retryAfterSeconds: 2, serverTimeMs: serverTimeMs() });
    }
    // 같은 대기표로 다시 오면(응답을 잃고 다시 보냄) queue-svc처럼 ADMITTED를 다시 준다
    return HttpResponse.json({
      status: 'ADMITTED',
      admissionToken: mockAdmissionToken(randomUUID(), eventId, now()),
      purchaseSessionExpiresAt: new Date(now() + 45 * MINUTE).toISOString(),
      serverEcdhPublicKey: SERVER_ECDH_PUBLIC_KEY,
      seatmapLayoutPath: seatmapLayoutPath(eventId),
      serverTimeMs: serverTimeMs(),
    });
  }));

  return {
    handlers: [preverify, ...lobby, ...entry, ...verification, admission],
    onStateChange: (query) => {
      if (query.get('queueReset')) queues.clear();
    },
  };
}

const seatmapLayoutPath = (eventId: string) => `/v1/events/${eventId}/seatmap-layouts/2.json`;

/** 손님이 연결을 끊을 때까지 기다린다 */
const untilDisconnected = (signal: AbortSignal) => new Promise<never>((_, stop) => signal.addEventListener('abort', () => stop(signal.reason), { once: true }));

const hasOnly = (body: any, keys: string[]) => Boolean(body) && typeof body === 'object' && Object.keys(body).every((key) => keys.includes(key));
const isOptionalText = (value: unknown) => value === undefined || typeof value === 'string';

/** humanCheckToken은 계약에서 선택이다(지금 화면은 싣지 않는다, ADR-0590) */
function isPreverifyBody(body: any) {
  if (!hasOnly(body, ['humanCheckToken', 'deviceId', 'preverifyToken', 'behaviorSummary']) || !isOptionalText(body.humanCheckToken)) return false;
  const summary = body.behaviorSummary;
  return summary === undefined || (summary?.v === 1 && Number.isInteger(summary.windowMs) && summary.windowMs >= 0 && summary.windowMs <= 60 * MINUTE);
}

const isEntryBody = (body: any): body is { preverifyToken: string; entryRequestId?: string } =>
  hasOnly(body, ['preverifyToken', 'deviceId', 'entryRequestId']) && typeof body.preverifyToken === 'string' && body.preverifyToken !== '' && (body.entryRequestId === undefined || UUID.test(body.entryRequestId));

/** 확인 토큰·사람 확인 거절·이의 가운데 정확히 하나만 싣는다(openapi QueueVerificationSubmitRequest) */
function isVerificationBody(body: any): body is { challengeToken?: string; humanCheckDeclined?: true; appeal?: string } {
  if (!hasOnly(body, ['challengeToken', 'humanCheckDeclined', 'appeal', 'deviceId'])) return false;
  const { challengeToken, humanCheckDeclined, appeal, deviceId } = body;
  if ([challengeToken, humanCheckDeclined, appeal].filter((value) => value !== undefined).length !== 1) return false;
  if (challengeToken !== undefined && (typeof challengeToken !== 'string' || challengeToken === '')) return false;
  if (humanCheckDeclined !== undefined && humanCheckDeclined !== true) return false;
  if (appeal !== undefined && !isAppealText(appeal)) return false;
  return deviceId === undefined || (typeof deviceId === 'string' && DEVICE_ID.test(deviceId));
}

/** 1,000자까지(NFC 정규화 뒤 grapheme 수, 화면·queue-svc와 같은 규칙) */
const isAppealText = (text: unknown) =>
  typeof text === 'string' && !APPEAL_FORBIDDEN.test(text) && [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(text.normalize('NFC'))].length <= APPEAL_MAX;

/** 대기표나 로비 참가 토큰. 둘 다 있거나 꼴이 틀리면 undefined */
function admissionTokenOf(body: any): string | undefined {
  if (!hasOnly(body, ['queueTicket', 'lobbyToken', 'priorityGrantId', 'firstEtaSec', 'firstEtaAtMs'])) return undefined;
  if (body.queueTicket !== undefined && body.lobbyToken !== undefined) return undefined;
  const token = body.queueTicket ?? body.lobbyToken;
  return typeof token === 'string' ? token : undefined;
}
