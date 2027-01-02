// 팬 한 명의 예매: 줄 서기 → 입장 → 좌석 홀드 → 주문 → 결제 → 발권 → 취소. 요청마다 브라우저와 같은 서명을 붙인다.
import { createHash, createHmac, createPublicKey, diffieHellman, generateKeyPairSync, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { PurchaseSigner } from '../../../../loadtest/lib/purchase-auth.mjs';
import { V1_CONSENT_VERSION } from '../../v1-stage.mjs';
import { reauthFan } from './fan.mjs';
import { waitFor } from './wait.mjs';

const TURN_TIMEOUT_MS = 90_000;
const PAYMENT_TIMEOUT_MS = 90_000;
/** 주문이 끝난 상태. 이 밖의 상태면 아직 처리 중이다 */
const SETTLED_PAYMENTS = ['CONFIRMED', 'FAILED', 'UNKNOWN', 'COMPENSATED', 'AWAITING_DEPOSIT'];

const nodeCrypto = {
  hmacSha256: (key, data) => new Uint8Array(createHmac('sha256', key).update(data).digest()),
  sha256: (data) => new Uint8Array(createHash('sha256').update(data).digest()),
};

/** 줄을 선다. 진입이 잠깐 미뤄지면(503) 서버가 알린 만큼 쉬었다가 같은 요청으로 다시 선다 */
export async function enterQueue(fan, eventId) {
  const { deviceId } = fan.person;
  const { body: checked } = await fan.client.call('사전 검증', `POST /v1/queues/${eventId}/pre-verifications`, { body: { deviceId }, expected: [201] });
  const entryRequestId = randomUUID();
  return waitFor(
    '대기열 진입',
    async () => {
      const answer = await fan.client.call('대기열 진입', `POST /v1/queues/${eventId}/entries`, { body: { preverifyToken: checked.preverifyToken, deviceId, entryRequestId }, expected: [200, 201, 503] });
      if (answer.status !== 503) return answer.body;
      await sleep(Number(answer.headers.get('retry-after') ?? 1) * 1_000);
      return undefined;
    },
    { timeoutMs: TURN_TIMEOUT_MS },
  );
}

/** 대기 화면처럼 상태 파일을 보며 차례를 기다린다. 차례 전에 입장을 물으면 서버가 1분쯤 쉬라고 답해 그만큼 늦어진다 */
export async function waitForTurn(fan, eventId, { seq, segment }) {
  let serving;
  await waitFor(
    '차례',
    async () => {
      const { body } = await fan.client.call('대기 상태', `GET /v1/queues/${eventId}/segment-states/${segment ?? Math.floor((seq - 1) / 1_000)}.json`);
      serving = body.serving;
      return serving >= seq;
    },
    { timeoutMs: TURN_TIMEOUT_MS, detail: () => ({ serving, seq }) },
  );
}

/** 입장 자리가 날 때까지 묻는다. 추가 검증으로 보내지면 던진다 */
export async function waitForAdmission(fan, eventId, queueTicket) {
  let seen;
  return waitFor(
    '입장',
    async () => {
      const { body } = await fan.client.call('입장', `POST /v1/queues/${eventId}/admission`, { body: { queueTicket } });
      seen = body.status;
      if (body.status === 'ADMITTED') return body;
      if (body.status === 'VERIFYING') throw new Error('대기열이 추가 검증으로 보냈습니다');
      await sleep(body.retryAfterMs ?? (body.retryAfterSeconds ?? 1) * 1_000);
      return undefined;
    },
    { timeoutMs: TURN_TIMEOUT_MS, everyMs: 200, detail: () => seen },
  );
}

/** 구매 세션. 입장 토큰으로 열고, 상태를 바꾸는 요청마다 일련번호와 서명을 붙인다 */
export class PurchaseSession {
  #signer;
  #admissionToken;
  #clientKey;

  constructor(fan, eventId, { admissionToken, serverEcdhPublicKey }) {
    this.fan = fan;
    this.eventId = eventId;
    this.#admissionToken = admissionToken;
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const own = pair.publicKey.export({ format: 'jwk' });
    this.#clientKey = Buffer.concat([Buffer.from([4]), Buffer.from(own.x, 'base64url'), Buffer.from(own.y, 'base64url')]).toString('base64url');
    const { kty, crv, x, y } = serverEcdhPublicKey;
    const secret = diffieHellman({ privateKey: pair.privateKey, publicKey: createPublicKey({ key: { kty, crv, x, y }, format: 'jwk' }) });
    this.#signer = new PurchaseSigner(nodeCrypto, new Uint8Array(secret), admissionToken);
  }

  /** 좌석 화면을 연다. 이 요청이 구매 세션을 시작한다 */
  open() {
    return this.fan.client.call('좌석 화면', `GET /v1/events/${this.eventId}/seatmap-snapshot`, { headers: { 'x-admission-token': this.#admissionToken, 'x-client-ephemeral-key': this.#clientKey } });
  }

  /** 서명한 요청 하나. idempotencyKey를 주면 같은 요청을 되풀이할 수 있다 */
  call(step, request, { body, expected, idempotencyKey = randomUUID() } = {}) {
    const [method, path] = request.split(' ');
    const text = body === undefined ? '' : JSON.stringify(body);
    const headers = { 'x-admission-token': this.#admissionToken, ...this.#signer.sign(method, path, text), 'idempotency-key': idempotencyKey };
    return this.fan.client.call(step, request, { body, expected, headers });
  }

  async hold(seatIds) {
    return (await this.call('좌석 홀드', `POST /v1/events/${this.eventId}/holds`, { body: { seatIds }, expected: [201] })).body;
  }

  async order(holdId) {
    const { person } = this.fan;
    const buyer = { name: '흐름 시험', phone: person.phone };
    return (await this.call('주문', 'POST /v1/orders', { body: { holdId, buyer, consents: { provisionToSeller: true, salesTerms: true, consentVersion: V1_CONSENT_VERSION } }, expected: [201] })).body;
  }

  async startPayment(orderId) {
    return (await this.call('결제 시작', `POST /v1/orders/${orderId}/payments`, { body: { payMethod: 'CARD' }, expected: [201] })).body;
  }

  acceptPayment(orderId, { paymentKey, amount, attemptId }) {
    return this.call('결제 접수', `POST /v1/orders/${orderId}/payment-acceptance`, { body: { pg: 'SIMULATOR', paymentKey, amount, attemptId }, expected: [202] });
  }

  /** 자리를 돌려준다. 돌려주지 않으면 최대 체류 시각까지 남의 입장을 막는다. 주문이 확정되면 서버가 먼저 세션을 끝내 401이 온다 */
  leave() {
    return this.call('나가기', `DELETE /v1/events/${this.eventId}/purchase-session`, { expected: [200, 204, 401] });
  }
}

/** 줄 서기부터 좌석 화면까지 */
export async function startPurchase(fan, eventId) {
  const entry = await enterQueue(fan, eventId);
  await waitForTurn(fan, eventId, entry);
  const admission = await waitForAdmission(fan, eventId, entry.queueTicket);
  const session = new PurchaseSession(fan, eventId, admission);
  await session.open();
  return session;
}

/** 결제 결과가 정해질 때까지 기다린다. 결과가 나쁘더라도 던지지 않고 상태를 돌려준다 */
export function waitForPayment(fan, orderId, { until = SETTLED_PAYMENTS } = {}) {
  let seen;
  return waitFor(
    '결제 결과',
    async () => {
      const { body } = await fan.client.call('결제 결과', `GET /v1/orders/${orderId}/payment-status`);
      seen = body.status;
      return until.includes(seen) ? body : undefined;
    },
    { timeoutMs: PAYMENT_TIMEOUT_MS, everyMs: 500, detail: () => seen },
  );
}

/** 홀드한 좌석의 결제를 보낸다. 결과는 기다리지 않는다 */
export async function submitPayment({ session, simulator, holdId }) {
  const order = await session.order(holdId);
  const attempt = await session.startPayment(order.orderId);
  if (attempt.pg !== 'SIMULATOR') throw new Error(`이 회차의 결제사가 흉내가 아닙니다(${attempt.pg}). useSimulator를 먼저 부릅니다`);
  const { amount } = attempt.checkout;
  const { paymentKey } = await simulator.authenticate(order.orderId, amount);
  await session.acceptPayment(order.orderId, { paymentKey, amount, attemptId: attempt.attemptId });
  return { orderId: order.orderId, bookingNumber: order.bookingNumber, amount, paymentKey };
}

/**
 * 홀드한 좌석을 결제까지 끝낸다. 회차의 결제사는 먼저 흉내로 바꿔 둔다(payment.mjs의 useSimulator)
 * @param {{ session: PurchaseSession, simulator: ReturnType<typeof import('./payment.mjs').simulatorOf>, holdId: string }} o
 */
export async function payForHold({ session, simulator, holdId }) {
  const sent = await submitPayment({ session, simulator, holdId });
  const payment = await waitForPayment(session.fan, sent.orderId);
  return { ...sent, status: payment.status };
}

/** 그 회차의 월렛 표가 count장이 될 때까지 기다린다 */
export function waitForTickets(fan, eventId, count) {
  let seen = 0;
  return waitFor(
    `월렛의 표 ${count}장`,
    async () => {
      const { body } = await fan.client.call('월렛', 'GET /v1/tickets?limit=100');
      const tickets = body.items.filter((t) => t.eventId === eventId);
      seen = tickets.length;
      return seen >= count ? tickets : undefined;
    },
    { detail: () => seen },
  );
}

export const quoteCancellation = async (fan, ticketId) => (await fan.client.call('취소 견적', `GET /v1/tickets/${ticketId}/cancellation-quote`)).body;

/** 표 한 장 취소. 같은 idempotencyKey로 다시 부르면 되풀이한 요청이 된다 */
export async function cancelTicket(stage, fan, ticketId, { expectedRefundAmount, idempotencyKey = randomUUID(), expected = [202] } = {}) {
  const reauthToken = await reauthFan(stage, fan, 'TICKET_CANCEL');
  return fan.client.call('예매 취소', `POST /v1/tickets/${ticketId}/cancellation`, {
    headers: { 'x-reauth-token': reauthToken, 'idempotency-key': idempotencyKey },
    body: expectedRefundAmount === undefined ? {} : { expectedRefundAmount },
    expected,
  });
}

export function waitForRefund(fan, cancellationId) {
  let seen;
  return waitFor(
    '환급 완료',
    async () => {
      const { body } = await fan.client.call('취소 상세', `GET /v1/cancellations/${cancellationId}`);
      seen = body.status;
      return seen === 'REFUNDED' ? body : undefined;
    },
    { timeoutMs: PAYMENT_TIMEOUT_MS, detail: () => seen },
  );
}
