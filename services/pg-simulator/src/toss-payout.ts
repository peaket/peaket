// 토스페이먼츠 지급대행(셀러 등록·예약지급) 모양 흉내(ADR-0369 결정 1·7, settlement §3·§5.2·§8). 시험·로컬 전용이다.
// 경로·본문·응답 모양은 payment-svc 시험 대역(test/support/toss-payout-fake.ts)과 같다(공개 안내를 읽고 정한 [가정], 계약 때 원문으로 맞춘다).
//   POST /v2/sellers · POST /v2/sellers/{id} · GET /v2/sellers/{id}
//   POST /v2/payouts · GET /v2/payouts/{id} · POST /v2/payouts/{id}/cancel
// 셀러 등록·수정과 지급 요청의 본문과 답은 보안 키로 만든 JWE(dir + A256GCM)다. 읽기와 지급 취소는 평문이다.
// 잔액(/v2/balances)과 정산 조회(/v1/settlements)는 흉내 내지 않는다(404). 여기에는 팔린 금액이 없어, 지어낸 잔액을 주면 잔액 대사가 거짓 불일치를 만든다.
// 상태는 메모리뿐이고 계좌번호는 담지도 기록하지도 않는다(ASVS v5.0.0-16.2.5).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { kstIso, type SimClock } from './time.js';

export const TOSS_SELLER_STATUSES = ['PENDING', 'APPROVAL_REQUIRED', 'PARTIALLY_APPROVED', 'APPROVED', 'KYC_REQUIRED', 'REJECTED'] as const;
export type TossSellerStatus = (typeof TOSS_SELLER_STATUSES)[number];

export interface TossSeller {
  id: string;
  refSellerId: string;
  status: TossSellerStatus;
}

interface TossPayout {
  id: string;
  refPayoutId: string;
  destination: string;
  payoutDate: string;
  amount: number;
  canceled: boolean;
}

/** 처리 결과. sealed면 답을 JWE로 봉인해 보낸다 */
export interface TossPayoutResponse {
  readonly status: number;
  readonly body: unknown;
  readonly sealed: boolean;
}

const VERSION = '2022-11-16';
const IV_BYTES = 12;
const b64u = (b: Buffer | string): string => Buffer.from(b).toString('base64url');

export function sealTossBody(payload: unknown, key: Buffer): string {
  const header = b64u(JSON.stringify({ alg: 'dir', enc: 'A256GCM', iat: new Date().toISOString(), nonce: b64u(randomBytes(16)) }));
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(header, 'ascii'));
  const text = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return `${header}..${b64u(iv)}.${b64u(text)}.${b64u(cipher.getAuthTag())}`;
}

/** JWE를 푼다. dir·A256GCM이 아니거나 키가 다르면 undefined */
export function openTossBody(jwe: string, key: Buffer): unknown {
  const parts = jwe.trim().split('.');
  if (parts.length !== 5) return undefined;
  const [header, encryptedKey, iv, text, tag] = parts as [string, string, string, string, string];
  try {
    const { alg, enc } = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as { alg?: unknown; enc?: unknown };
    if (alg !== 'dir' || enc !== 'A256GCM' || encryptedKey !== '') return undefined;
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(header, 'ascii'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(text, 'base64url')), decipher.final()]).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const envelope = (entityType: string, entityBody: unknown) => ({ version: VERSION, traceId: randomBytes(8).toString('hex'), entityType, entityBody });

/** 셀러 등록·수정 본문을 읽는다. 빠진 칸이 있거나 10자리 사업자번호가 아니면 undefined */
function refSellerIdOf(body: unknown): string | undefined {
  const b = body as { refSellerId?: unknown; businessType?: unknown; company?: Record<string, unknown>; account?: Record<string, unknown> } | null | undefined;
  if (!isText(b?.refSellerId) || (b.businessType !== 'CORPORATE' && b.businessType !== 'INDIVIDUAL_BUSINESS')) return undefined;
  const { company, account } = b;
  if (![company?.name, company?.representativeName, company?.email, company?.phone].every(isText)) return undefined;
  if (!/^\d{10}$/.test(String(company?.businessRegistrationNumber ?? ''))) return undefined;
  return [account?.bankCode, account?.accountNumber, account?.holderName].every(isText) ? b.refSellerId : undefined;
}

type PayoutRequest = Omit<TossPayout, 'id' | 'canceled'>;

/** 지급 요청 배열을 읽는다. 한 건이라도 틀리면 undefined */
function payoutRequestsOf(body: unknown): PayoutRequest[] | undefined {
  if (!Array.isArray(body) || body.length === 0) return undefined;
  const requests: PayoutRequest[] = [];
  for (const item of body as { refPayoutId?: unknown; destination?: unknown; payoutDate?: unknown; amount?: { currency?: unknown; value?: unknown } }[]) {
    const value = item?.amount?.value;
    if (!isText(item?.refPayoutId) || !isText(item.destination) || !/^\d{4}-\d{2}-\d{2}$/.test(String(item.payoutDate ?? ''))) return undefined;
    if (item.amount?.currency !== 'KRW' || typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return undefined;
    requests.push({ refPayoutId: item.refPayoutId, destination: item.destination, payoutDate: String(item.payoutDate), amount: value });
  }
  return requests;
}

const SELLER_PATH = /^\/v2\/sellers\/([^/]+)$/;
const PAYOUT_PATH = /^\/v2\/payouts\/([^/]+)$/;
const PAYOUT_CANCEL_PATH = /^\/v2\/payouts\/([^/]+)\/cancel$/;

export class TossPayoutSim {
  readonly #key: Buffer;
  readonly #clock: SimClock;
  readonly #sellers = new Map<string, TossSeller>();
  readonly #payouts = new Map<string, TossPayout>();
  /** 멱등 키 → 처음 답. 같은 키를 다시 보내면 새 지급을 만들지 않는다 */
  readonly #answers = new Map<string, TossPayoutResponse>();
  #seq = 0;

  constructor(o: { securityKey: Buffer; clock: SimClock }) {
    this.#key = o.securityKey;
    this.#clock = o.clock;
  }

  seal(body: unknown): string {
    return sealTossBody(body, this.#key);
  }

  /** 셀러를 그대로 넣거나 바꾼다. 흉내 서버는 다시 켜면 셀러를 잊으므로 로컬 스택이 결제 DB의 등록을 다시 넣는다 */
  putSeller(seller: TossSeller): void {
    this.#sellers.set(seller.id, { ...seller });
  }

  reset(): void {
    this.#sellers.clear();
    this.#payouts.clear();
    this.#answers.clear();
    this.#seq = 0;
  }

  handle(method: string, pathname: string, rawBody: string, idempotencyKey: string | undefined): TossPayoutResponse {
    if (method === 'POST' && pathname === '/v2/sellers') return this.#registerSeller(rawBody);
    if (method === 'POST' && pathname === '/v2/payouts') return this.#requestPayouts(rawBody, idempotencyKey);
    const sellerId = SELLER_PATH.exec(pathname)?.[1];
    if (sellerId !== undefined && method === 'POST') return this.#updateSeller(sellerId, rawBody);
    if (sellerId !== undefined && method === 'GET') return this.#sellerAnswer(this.#sellers.get(sellerId), false);
    const canceledId = PAYOUT_CANCEL_PATH.exec(pathname)?.[1];
    if (canceledId !== undefined && method === 'POST') return this.#cancelPayout(canceledId);
    const payoutId = PAYOUT_PATH.exec(pathname)?.[1];
    if (payoutId !== undefined && method === 'GET') return this.#payoutAnswer(this.#payouts.get(payoutId));
    return this.#refuse(404, 'NOT_FOUND', false);
  }

  #refuse(status: number, code: string, sealed: boolean): TossPayoutResponse {
    return { status, body: { version: VERSION, traceId: randomBytes(8).toString('hex'), error: { code, message: '시뮬레이터가 거절했습니다' } }, sealed };
  }

  /** 결제사는 개인사업자의 본인 확인을 기다리지만, 여기서는 그 확인까지 마친 셀러로 답한다(판매를 열 수 있는 상태) */
  #registerSeller(rawBody: string): TossPayoutResponse {
    const refSellerId = refSellerIdOf(openTossBody(rawBody, this.#key));
    if (refSellerId === undefined) return this.#refuse(400, 'INVALID_REQUEST', true);
    if ([...this.#sellers.values()].some((s) => s.refSellerId === refSellerId)) return this.#refuse(409, 'DUPLICATED_REF_SELLER_ID', true);
    const seller: TossSeller = { id: `seller_${refSellerId}`, refSellerId, status: 'PARTIALLY_APPROVED' };
    this.#sellers.set(seller.id, seller);
    return this.#sellerAnswer(seller, true);
  }

  #updateSeller(id: string, rawBody: string): TossPayoutResponse {
    if (refSellerIdOf(openTossBody(rawBody, this.#key)) === undefined) return this.#refuse(400, 'INVALID_REQUEST', true);
    return this.#sellerAnswer(this.#sellers.get(id), true);
  }

  #sellerAnswer(seller: TossSeller | undefined, sealed: boolean): TossPayoutResponse {
    return seller ? { status: 200, body: envelope('seller', { ...seller }), sealed } : this.#refuse(404, 'NOT_FOUND_SELLER', sealed);
  }

  #requestPayouts(rawBody: string, idempotencyKey: string | undefined): TossPayoutResponse {
    if (idempotencyKey === undefined) return this.#refuse(400, 'INVALID_IDEMPOTENCY_KEY', true);
    const first = this.#answers.get(idempotencyKey);
    if (first) return first;
    const requests = payoutRequestsOf(openTossBody(rawBody, this.#key));
    if (!requests) return this.#refuse(400, 'INVALID_REQUEST', true);
    if (requests.some((r) => !this.#sellers.has(r.destination))) return this.#refuse(404, 'NOT_FOUND_SELLER', true);
    const items = requests.map((r) => {
      this.#seq += 1;
      const payout: TossPayout = { ...r, id: `payout_${String(this.#seq).padStart(6, '0')}_${b64u(randomBytes(6))}`, canceled: false };
      this.#payouts.set(payout.id, payout);
      return { ...this.#payoutView(payout), status: 'REQUESTED' };
    });
    const answer: TossPayoutResponse = { status: 200, body: envelope('payout', { items }), sealed: true };
    this.#answers.set(idempotencyKey, answer);
    return answer;
  }

  #cancelPayout(id: string): TossPayoutResponse {
    const payout = this.#payouts.get(id);
    if (payout && this.#payoutView(payout).status === 'COMPLETED') return this.#refuse(400, 'NOT_CANCELABLE_PAYOUT', false);
    if (payout) payout.canceled = true;
    return this.#payoutAnswer(payout);
  }

  #payoutAnswer(payout: TossPayout | undefined): TossPayoutResponse {
    return payout ? { status: 200, body: envelope('payout', this.#payoutView(payout)), sealed: false } : this.#refuse(404, 'NOT_FOUND_PAYOUT', false);
  }

  /** 예약한 지급은 지급일(한국 날짜)이 되면 끝난 것으로 본다 */
  #payoutView(p: TossPayout) {
    const isPaid = kstIso(this.#clock.now()).slice(0, 10) >= p.payoutDate;
    const status = p.canceled ? 'CANCELED' : isPaid ? 'COMPLETED' : 'REQUESTED';
    return { id: p.id, refPayoutId: p.refPayoutId, destination: p.destination, scheduleType: 'SCHEDULED', payoutDate: p.payoutDate, amount: { currency: 'KRW', value: p.amount }, status, error: null };
  }
}
