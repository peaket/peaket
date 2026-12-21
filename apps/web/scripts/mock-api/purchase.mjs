// 가짜 API의 구매 세션(ADR-0225, BUILD_ORDER HOT-353, docs/frontend.md §5.3). 스냅샷에서 받은 클라이언트 임시 공개키로 요청 인증 키를 합의해
// 서명(X-Purchase-Seq·X-Purchase-Mac)을 실제로 확인한다: 브라우저의 서명기가 서버와 같은 식을 쓰는지 화면 흐름에서 본다.
// 서버 키는 RFC 7515 부록 A.3의 공개된 시험 키다(운영·CI에서 쓰지 않는다).
import { createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, hkdfSync, randomUUID, timingSafeEqual } from 'node:crypto';

/** hold 상태 → 401 이름(docs/frontend.md §5.3 '401', HOT-361). seq-reused는 다시 보내도 같아 화면이 끝을 본다 */
const AUTH_FAILURES = { 'session-ended': 'purchase-session-ended', 'signature-invalid': 'purchase-signature-invalid', 'admission-invalid': 'admission-token-invalid', 'seq-reused': 'purchase-seq-reused' };
const SERVER_JWK = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0', d: 'jpsQnnGQmL-YBIffH1136cspYG6-0iY7X1fCE9-E9LI' };
const serverKey = createPrivateKey({ key: SERVER_JWK, format: 'jwk' });

const HOLD_MS = 7 * 60_000;
const REHOLD_MS = 30_000;
const MAX_ATTEMPTS = 3;
/** 결제 일시 정지로 멈춘 홀드의 남은 시간(초) */
const FROZEN_LEFT_S = 240;

/** 입장 토큰 본문의 jti(서명은 보지 않는다) */
function jtiOf(token) {
  try {
    return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString()).jti;
  } catch {
    return undefined;
  }
}

/**
 * 화면의 서명기와 같은 식으로 요청 인증 키를 만든다: 서버 개인키와 브라우저 임시 공개키로 ECDH를 하고,
 * 입장 토큰의 jti를 salt, 'PEAKET-purchase-v1'을 info로 HKDF-SHA256을 돌린 32바이트다.
 * 공개키가 P-256 비압축 점(65바이트)이 아니면 undefined(서명 확인 실패로 답한다).
 */
function requestKey(clientKeyB64, jti) {
  const point = Buffer.from(clientKeyB64, 'base64url');
  if (point.length !== 65) return undefined;
  const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') }, format: 'jwk' });
  return Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey: serverKey, publicKey: pub }), Buffer.from(jti, 'utf8'), Buffer.from('PEAKET-purchase-v1', 'utf8'), 32));
}

const readRaw = (req) =>
  new Promise((ok, no) => {
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => ok(Buffer.concat(parts)));
    req.on('error', no);
  });

/**
 * 첫 사용 표시와 일련번호를 입장 토큰마다 둔다.
 * priceOf·orderNameOf·autoSeats는 시연 목록(demo.mjs)만 넘긴다. autoSeats가 있으면 자동 배정 공연의 첫 홀드를 받아 그 함수가 고른 좌석을 잡는다
 */
export function createPurchaseMock({ now, state, priceOf = () => 110_000, orderNameOf = () => '데모 공연', autoSeats }) {
  /** token → { clientKey, seq } */
  const sessions = new Map();
  /** holdId → 홀드 응답(주문·다시 읽기) */
  const holds = new Map();
  /** 멱등 키 → 주문 */
  const orders = new Map();
  /** 접수한 주문 → { at, pg } */
  const accepted = new Map();
  /** holdId → 회차 ID(결제창 복귀 주소) */
  const holdEvents = new Map();
  /** 주문 ID → holdId */
  const orderHolds = new Map();
  /** 주문 ID → 시도 행(실제와 같이 세 번까지, BUILD_ORDER HOT-358 리뷰 V2) */
  const attempts = new Map();
  /** 멱등 키 → { fp, attemptResponse } */
  const attemptKeys = new Map();
  /** 방금 놓은 좌석 → 다시 잡을 수 있는 시각(30초) */
  const released = new Map();

  /** 스냅샷을 연 입장 토큰의 임시 공개키를 둔다. 처음이고 키가 없으면 false */
  function open(token, clientKey) {
    if (sessions.has(token)) return true;
    if (!clientKey) return false;
    sessions.set(token, { clientKey, seq: 0 });
    return true;
  }

  /** 서명을 확인한다. 틀리면 Problem 이름 */
  function verify(req, pathAndQuery, raw) {
    const token = req.headers['x-admission-token'];
    const session = sessions.get(token);
    if (!token || !session) return 'purchase-session-ended';
    const seq = Number(req.headers['x-purchase-seq']);
    const mac = String(req.headers['x-purchase-mac'] ?? '');
    const jti = jtiOf(token);
    if (!Number.isSafeInteger(seq) || seq < 1 || !mac || !jti) return 'purchase-signature-invalid';
    const key = requestKey(session.clientKey, jti);
    if (!key) return 'purchase-signature-invalid';
    const hash = createHash('sha256').update(raw).digest('base64url');
    const want = createHmac('sha256', key).update(`${req.method}\n${pathAndQuery}\n${seq}\n${hash}`, 'utf8').digest();
    const got = Buffer.from(mac, 'base64url');
    if (got.length !== want.length || !timingSafeEqual(got, want)) return 'purchase-signature-invalid';
    if (seq <= session.seq) return 'purchase-seq-reused';
    session.seq = seq;
    return undefined;
  }

  const seatOf = (id, eventId) => {
    const [sec, row, n] = id.split('-');
    const tierId = sec === 'B' ? 'tier-r' : sec === 'D' || sec === 'F' ? 'tier-a' : 'tier-s';
    return { seatId: id, label: `${sec}구역 ${row}열 ${n}번`, tierId, price: priceOf(eventId, tierId) };
  };

  return {
    open,
    /** 접수한 주문들(시연 목록이 내 티켓·주문 내역에 이어 붙인다) */
    acceptedOrders: () =>
      [...orders.values()]
        .filter(({ order }) => accepted.has(order.orderId))
        .map(({ order }) => ({ orderId: order.orderId, eventId: holdEvents.get(orderHolds.get(order.orderId)), at: accepted.get(order.orderId).at, seats: order.items })),
    /** 처리했으면 true */
    handle(req, p, url, io) {
      const readHold = /^\/v1\/holds\/([^/]+)$/.exec(p);
      if (readHold && req.method === 'GET') {
        const found = holds.get(readHold[1]);
        if (!sessions.get(req.headers['x-admission-token'])) return (io.problem(401, 'purchase-session-ended', '예매 시간이 끝났습니다'), true);
        // 멈춘 홀드는 시간이 지나도 살아 있다(ADR-0254): 남은 시간을 그대로 답한다
        if (found && state.payments === 'paused') return (io.send(200, { ...found, expiresAt: new Date(now() + FROZEN_LEFT_S * 1000).toISOString(), frozen: true }), true);
        if (!found || Date.parse(found.expiresAt) <= now()) return (io.problem(404, 'hold-not-found', '홀드를 찾을 수 없습니다'), true);
        return (io.send(200, found), true);
      }
      // 해제·연장·좌석 변경(ADR-0254): 서명을 확인한다. holdAction=normal|gone|in-payment|down|already(연장만)
      const extension = /^\/v1\/holds\/([^/]+)\/extension$/.exec(p);
      const seatsPatch = /^\/v1\/holds\/([^/]+)\/seats$/.exec(p);
      if ((readHold && req.method === 'DELETE') || (extension && req.method === 'POST') || (seatsPatch && req.method === 'PATCH')) {
        const { send, problem } = io;
        const id = (seatsPatch ?? extension ?? readHold)[1];
        void (async () => {
          const raw = await readRaw(req);
          const bad = verify(req, p + url.search, raw);
          if (bad) return problem(401, bad, '요청 서명을 확인하지 못했습니다');
          const found = holds.get(id);
          const mode = state.holdAction;
          if (AUTH_FAILURES[mode]) return problem(401, AUTH_FAILURES[mode], '구매 세션을 확인하지 못했습니다');
          if (mode === 'gone' || !found) return problem(404, 'hold-not-found', '홀드를 찾을 수 없습니다');
          if (mode === 'in-payment') return problem(409, 'hold-in-payment', '결제가 진행 중인 홀드입니다');
          if (mode === 'down') return problem(503, 'seat-store-unavailable', '잠시 후 다시 시도해 주세요', { 'retry-after': '1' });
          if (seatsPatch) {
            let body = {};
            try {
              body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
            } catch {
              return problem(400, 'invalid-request', '요청 본문이 틀렸습니다');
            }
            const add = Array.isArray(body?.add) ? body.add : [];
            const remove = Array.isArray(body?.remove) ? body.remove : [];
            if (add.length === 0 && remove.length === 0) return problem(400, 'invalid-request', '바꿀 좌석이 없습니다');
            if (add.some((s) => remove.includes(s))) return problem(400, 'invalid-request', '같은 좌석을 추가와 제거에 함께 넣었습니다');
            const recent = add.filter((s) => !found.seatIds.includes(s) && (released.get(s) ?? 0) > now());
            if (recent.length > 0) {
              return problem(409, 'seat-recently-released', '방금 놓은 좌석입니다', {}, {
                recentlyReleasedSeats: recent,
                reholdAvailableAt: new Date(Math.max(...recent.map((s) => released.get(s) ?? now()))).toISOString(),
              });
            }
            if (mode === 'already') return problem(409, 'hold-in-payment', '결제가 진행 중인 홀드입니다');
            const next = new Set(found.seatIds);
            for (const s of remove) next.delete(s);
            for (const s of add) next.add(s);
            if (next.size === 0) {
              for (const s of found.seatIds) released.set(s, now() + REHOLD_MS);
              holds.delete(id);
              return send(204, undefined);
            }
            const seatIds = [...next].sort();
            const seats = seatIds.map((seatId) => seatOf(seatId, holdEvents.get(id) ?? ''));
            found.seatIds = seatIds;
            found.seats = seats;
            found.totalAmount = seats.reduce((n, s) => n + s.price, 0);
            found.fencingToken = (found.fencingToken ?? 0) + 1;
            for (const s of remove) if (!next.has(s)) released.set(s, now() + REHOLD_MS);
            return send(200, found);
          }
          if (extension) {
            if (!found.extendable || mode === 'already') return problem(409, 'hold-already-extended', '이미 연장한 홀드입니다');
            found.expiresAt = new Date(Date.parse(found.expiresAt) + 180_000).toISOString();
            found.extendable = false;
            return send(200, found);
          }
          for (const s of found.seatIds) released.set(s, now() + REHOLD_MS);
          holds.delete(id);
          return send(204, undefined);
        })().catch(() => problem(500, 'internal', '오류'));
        return true;
      }
      // 결제 시도(BUILD_ORDER HOT-358): SIMULATOR 결제창 값을 준다. payments=normal|paused|down|exceeded|accepted
      const startPay = /^\/v1\/orders\/([^/]+)\/payments$/.exec(p);
      if (startPay && req.method === 'POST') {
        const { send, problem } = io;
        void (async () => {
          const raw = await readRaw(req);
          const bad = verify(req, p + url.search, raw);
          if (bad) return problem(401, bad, '요청 서명을 확인하지 못했습니다');
          const orderId = startPay[1];
          const entry = [...orders.values()].find((o) => o.order.orderId === orderId);
          if (!entry) return problem(404, 'not-found', '찾을 수 없습니다');
          const mode = state.payments;
          if (mode === 'expired') return problem(409, 'order-expired', '주문이 끝났습니다');
          if (mode === 'paused') return problem(503, 'new-payment-paused', '새 결제를 잠시 멈췄습니다', { 'retry-after': '5' }, { holdRemainingSeconds: FROZEN_LEFT_S });
          if (mode === 'down') return problem(503, 'pg-unavailable', '잠시 후 다시 시도해 주세요', { 'retry-after': '2' });
          if (mode === 'exceeded') return problem(409, 'payment-attempts-exceeded', '결제 시도 횟수를 넘었습니다');
          if (mode === 'accepted') return problem(409, 'payment-already-accepted', '이미 접수했습니다');
          // 실제와 같이 같은 키·같은 본문은 재생이고, 새 시도는 세 번까지다(P-T25)
          const idemKey = String(req.headers['idempotency-key'] ?? '');
          const seen = attemptKeys.get(idemKey);
          if (seen) return seen.fp === raw.toString('utf8') ? send(201, seen.response) : problem(422, 'idempotency-key-reused', '같은 키로 다른 요청을 보냈습니다');
          const rows = attempts.get(orderId) ?? [];
          if (rows.length >= MAX_ATTEMPTS) return problem(409, 'payment-attempts-exceeded', '결제 시도 횟수를 넘었습니다');
          const eventId = holdEvents.get(orderHolds.get(orderId));
          const back = `${url.searchParams.get('webOrigin') ?? process.env.PEAKET_WEB_ORIGIN ?? 'http://localhost:3000'}/booking/${encodeURIComponent(eventId)}/checkout/return?order=${encodeURIComponent(orderId)}&pg=SIMULATOR`;
          const held = holds.get(orderHolds.get(orderId));
          const response = { attemptId: randomUUID(), pg: 'SIMULATOR', switched: false, holdExpiresAt: held?.expiresAt, allowedPayMethods: ['CARD', 'EASY_PAY', 'TRANSFER', 'MOBILE'], checkout: { clientKey: 'sim_ck_mock', customerKey: 'mock-customer', orderId, orderName: orderNameOf(eventId), amount: entry.order.amount, successUrl: back, failUrl: back } };
          rows.push(response.attemptId);
          attempts.set(orderId, rows);
          attemptKeys.set(idemKey, { fp: raw.toString('utf8'), response });
          return send(201, response);
        })().catch(() => problem(500, 'internal', '오류'));
        return true;
      }
      const payStatus = /^\/v1\/orders\/([^/]+)\/payment-status$/.exec(p);
      if (payStatus && req.method === 'GET') {
        const { send, problem } = io;
        const orderId = payStatus[1];
        const mode = state.pay;
        if (mode === 'gone' || ![...orders.values()].some((o) => o.order.orderId === orderId)) return (problem(404, 'not-found', '찾을 수 없습니다'), true);
        if (mode === 'expired') return (problem(409, 'order-expired', '주문이 끝났습니다'), true);
        const rec = accepted.get(orderId);
        if (!rec) return (problem(409, 'payment-not-accepted', '결제를 접수하지 않았습니다'), true);
        if (mode === 'unauthorized') return (io.send(401, { type: 'about:blank', title: 'Unauthorized', status: 401 }, 'application/problem+json'), true);
        const status = { checking: { status: 'RESERVED' }, issuing: { status: 'APPROVED', issueDelayed: true }, unknown: { status: 'UNKNOWN' }, compensated: { status: 'COMPENSATED' }, declined: { status: 'FAILED', reason: 'CARD_DECLINED' }, taken: { status: 'FAILED', reason: 'SEAT_TAKEN' }, deposit: { status: 'AWAITING_DEPOSIT', virtualAccount: { bank: '피켓은행', accountNumber: '123-45-678', dueAt: new Date(now() + 3_600_000).toISOString() } } }[mode];
        rec.polls = (rec.polls ?? 0) + 1;
        return (send(200, status ?? (rec.polls > 1 ? { status: 'CONFIRMED', pg: rec.pg } : { status: 'ACCEPTED', pg: rec.pg })), true);
      }
      if (p === '/v1/tickets' && req.method === 'GET') {
        const eventId = 'e';
        return (io.send(200, { items: [...accepted.keys()].map((id) => ({ ticketId: `t-${id}`, eventId: state.ticketEvent || eventId, seatLabel: 'A구역 1열 1번', gateZone: '동문', status: 'ISSUED' })) }), true);
      }
      const acceptance = /^\/v1\/orders\/([^/]+)\/payment-acceptance$/.exec(p);
      if (acceptance && req.method === 'POST') {
        const { send, problem } = io;
        void (async () => {
          const raw = await readRaw(req);
          const bad = verify(req, p + url.search, raw);
          if (bad) return problem(401, bad, '요청 서명을 확인하지 못했습니다');
          const body = JSON.parse(raw.toString('utf8') || 'null');
          const orderId = acceptance[1];
          const order = [...orders.values()].find((o) => o.order.orderId === orderId)?.order;
          const mode = state.accept;
          if (!order) return problem(404, 'not-found', '찾을 수 없습니다');
          if (accepted.has(orderId)) return problem(409, 'payment-already-accepted', '이미 접수했습니다');
          // 활성 시도 대조: 있으면 지금 시도와 같아야 하고, 없으면 시도가 하나뿐일 때만 받는다(L1)
          const tried = attempts.get(orderId) ?? [];
          if (tried.length > 0 && (body?.attemptId !== undefined ? body.attemptId !== tried.at(-1) : tried.length > 1)) return problem(409, 'payment-attempt-mismatch', '결제 시도가 맞지 않습니다');
          if (mode === 'mismatch' || (body?.pg !== 'PORTONE' && body?.amount !== order.amount)) return problem(400, 'invalid-request', '금액이 맞지 않습니다');
          if (mode === 'already') return problem(409, 'payment-already-accepted', '이미 접수했습니다');
          if (mode === 'attempt') return problem(409, 'payment-attempt-mismatch', '결제 시도가 맞지 않습니다');
          if (mode === 'expired') return problem(409, 'order-expired', '주문이 끝났습니다');
          if (mode === 'down') return problem(503, 'internal', '잠시 후 다시 시도해 주세요', { 'retry-after': '1' });
          accepted.set(orderId, { at: now(), pg: body?.pg ?? 'TOSS' });
          return send(202, { orderId, status: 'ACCEPTED' });
        })().catch(() => io.problem(500, 'internal', '오류'));
        return true;
      }
      if (p === '/v1/orders' && req.method === 'POST') {
        const { send, problem } = io;
        void (async () => {
          const raw = await readRaw(req);
          const bad = verify(req, p + url.search, raw);
          if (bad) return problem(401, bad, '요청 서명을 확인하지 못했습니다');
          const body = JSON.parse(raw.toString('utf8') || 'null');
          const key = String(req.headers['idempotency-key'] ?? '');
          if (!key) return problem(400, 'invalid-request', '멱등 키가 없습니다');
          const seen = orders.get(key);
          if (seen) return seen.body === raw.toString('utf8') ? send(201, seen.order) : problem(422, 'idempotency-key-reused', '같은 키로 다른 요청을 보냈습니다');
          const mode = state.order;
          const held = holds.get(body?.holdId);
          if (mode === 'hold-gone' || !held) return problem(404, 'not-found', '찾을 수 없습니다');
          if (body?.consents?.provisionToSeller !== true || body?.consents?.salesTerms !== true) return problem(422, 'consent-required', '동의가 필요합니다');
          if (mode === 'consent-outdated' || body?.consents?.consentVersion !== '2026-10-30') return problem(422, 'consent-version-outdated', '동의 문안이 바뀌었습니다');
          if (mode === 'no-id') return problem(403, 'identity-verification-required', '본인확인이 필요합니다');
          // 예매자 휴대폰은 계정 등록 번호다(ADR-0503). 없으면 422 contact-required
          if (state.accountPhone === null) return problem(422, 'contact-required', '연락처를 등록해 주세요');
          if (mode === 'restricted') return problem(403, 'booking-restricted', '예매가 제한되어 있습니다');
          if (mode === 'other-tab') return problem(409, 'hold-already-ordered', '이미 주문을 만들었습니다');
          if (mode === 'lost-response') {
            const prior = [...orderHolds].find(([, h]) => h === body?.holdId)?.[0];
            if (prior) return problem(409, 'hold-already-ordered', '이미 주문을 만들었습니다', {}, { orderId: prior });
          }
          if (mode === 'paused') return problem(423, 'sale-paused', '판매가 잠시 멈췄습니다');
          if (mode === 'sale-ended') return problem(410, 'sale-ended', '판매가 끝났습니다');
          if (mode === 'down') return problem(503, 'internal', '잠시 후 다시 시도해 주세요', { 'retry-after': '1' });
          if (AUTH_FAILURES[mode]) return problem(401, AUTH_FAILURES[mode], '구매 세션을 확인하지 못했습니다');
          const order = { orderId: randomUUID(), amount: held.totalAmount, status: 'CREATED', items: held.seats };
          orders.set(key, { order, body: raw.toString('utf8') });
          orderHolds.set(order.orderId, body.holdId);
          return send(201, order);
        })().catch(() => io.problem(500, 'internal', '오류'));
        return true;
      }
      const hold = /^\/v1\/events\/([^/]+)\/holds$/.exec(p);
      const leave = /^\/v1\/events\/([^/]+)\/purchase-session$/.exec(p);
      if (!(hold && req.method === 'POST') && !(leave && req.method === 'DELETE')) return false;
      const { send, problem } = io;
      void (async () => {
        const raw = await readRaw(req);
        const pq = url.pathname + url.search;
        const token = req.headers['x-admission-token'];
        // 자동 배정 공연은 첫 홀드가 입장 토큰의 첫 사용이다(스냅샷을 받지 않는다)
        let body = null;
        try {
          body = raw.length ? JSON.parse(raw.toString('utf8')) : null;
        } catch {
          return problem(400, 'invalid-request', '요청 본문이 틀렸습니다');
        }
        if (hold && body?.auto && body.clientEphemeralPublicKey) open(token, body.clientEphemeralPublicKey);
        const bad = verify(req, pq, raw);
        if (bad) return problem(401, bad, '요청 서명을 확인하지 못했습니다');
        if (leave) return send(204, undefined);
        const mode = state.hold;
        if (body?.auto && (mode === 'auto-unsupported' || (mode === 'normal' && !autoSeats))) return problem(400, 'auto-assign-not-supported', '자동 배정을 아직 쓸 수 없습니다');
        if (body?.auto && mode === 'no-match') return problem(409, 'manual-selection-required', '희망 조건에 맞는 좌석이 없습니다');
        if (AUTH_FAILURES[mode]) return problem(401, AUTH_FAILURES[mode], '구매 세션을 확인하지 못했습니다');
        if (mode === 'race') return problem(409, 'seat-already-held', '이미 선택된 좌석입니다', {}, { suggestedSeats: ['A-5-5', 'A-5-6'] });
        if (mode === 'recent') return problem(409, 'seat-recently-released', '방금 놓은 좌석입니다', {}, { recentlyReleasedSeats: body?.seatIds ?? [], reholdAvailableAt: new Date(now() + 30_000).toISOString() });
        if (mode === 'limit') return problem(422, 'purchase-limit-exceeded', '구매 한도를 넘었습니다');
        if (mode === 'paused') return problem(423, 'sale-paused', '판매가 잠시 멈췄습니다');
        if (mode === 'ended') return problem(410, 'sale-ended', '판매가 끝났습니다');
        if (mode === 'down') return problem(503, 'seat-store-unavailable', '잠시 후 다시 시도해 주세요', { 'retry-after': '1' });
        const seatIds = body?.auto ? (autoSeats?.(body.auto) ?? ['B-1-3', 'B-1-4']) : (body?.seatIds ?? []);
        const recent = seatIds.filter((s) => (released.get(s) ?? 0) > now());
        if (recent.length > 0) return problem(409, 'seat-recently-released', '방금 놓은 좌석입니다', {}, { recentlyReleasedSeats: recent, reholdAvailableAt: new Date(Math.max(...recent.map((s) => released.get(s)))).toISOString() });
        const seats = seatIds.map((id) => seatOf(id, hold[1]));
        const created = { holdId: randomUUID(), seatIds, expiresAt: new Date(now() + HOLD_MS).toISOString(), extendable: true, fencingToken: 1, seats, totalAmount: seats.reduce((n, s) => n + s.price, 0), ...(body?.auto ? { assignResult: 'FIRST' } : {}) };
        holds.set(created.holdId, created);
        holdEvents.set(created.holdId, hold[1]);
        return send(201, created);
      })().catch(() => problem(500, 'internal', '오류'));
      return true;
    },
  };
}
