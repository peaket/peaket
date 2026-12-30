// 공연예술통합전산망(KOPIS) 대역 서버(시험 지원 파일, ADR-0433 결정 8, 계획 docs/review/plans/F-07-16.md §1의 2·§3.3, R-T16).
// - 운영 빌드(src)에 들지 않는다(ASVS v5.0.0-15.2.3). node:http만 쓰고 새 외부 패키지는 없다. 127.0.0.1 임시 포트만 연다.
// - 본문 모양은 계획 §3.3의 [가정]이다: POST /v1/daily-reports, 머리 Idempotency-Key `<reportDate>:<eventId>:<ledgerHash>`, JSON 본문.
//   성공 200 { receiptId }(같은 키는 같은 receiptId), 멈춤 503, 모양 틀림 400.
// - 받은 본문의 원장 숫자(ledger)로 해시를 다시 센다(ADR-0433 결정 3을 src와 따로 옮긴 independentLedgerHash). 맞지 않으면 400이다.
// - 시험이 mode로 장애를 넣는다: down(503)·error(500)·reject(400)·redirect(307)·malformed(200인데 모양이 다름)·hang(답하지 않음).
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** 원장 숫자 여섯(ADR-0433 결정 3의 차례) */
export interface LedgerNumbers {
  approvedCount: number;
  ticketCount: number;
  approvedAmount: number;
  refundedCount: number;
  refundedTicketCount: number;
  refundedAmount: number;
}

/**
 * ADR-0433 결정 3을 src와 따로 옮긴 원장 대조 해시. 줄 `kopis-ledger-v1`·보고 날짜·회차 ID·`승인건수|표수|승인금액|환급건수|환급표수|환급금액`을
 * 이 차례로 \n으로 잇고 끝에도 \n을 붙여 UTF-8 SHA-256 소문자 16진 64자
 */
export function independentLedgerHash(reportDate: string, eventId: string, n: LedgerNumbers): string {
  const numbers = [n.approvedCount, n.ticketCount, n.approvedAmount, n.refundedCount, n.refundedTicketCount, n.refundedAmount].map((v) => String(v)).join('|');
  const text = ['kopis-ledger-v1', reportDate, eventId, numbers].join('\n') + '\n';
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export type KopisSimulatorMode = 'ok' | 'down' | 'error' | 'reject' | 'redirect' | 'malformed' | 'hang';

/** 대역 서버가 받은 요청 하나 */
export interface KopisReceived {
  method: string;
  path: string;
  idempotencyKey: string | undefined;
  contentType: string | undefined;
  /** JSON으로 읽은 본문(읽지 못하면 원문 문자열) */
  body: unknown;
  /** 대역 서버가 준 상태(hang이면 0) */
  status: number;
}

/** 200으로 받아들인 하루치 보고 */
export interface KopisAccepted {
  idempotencyKey: string;
  receiptId: string;
  reportDate: string;
  eventId: string;
  ledgerHash: string;
  ledger: LedgerNumbers;
  /** 대역 서버가 body.ledger로 다시 센 해시 */
  recountedHash: string;
  body: Record<string, unknown>;
}

export interface KopisSimulator {
  readonly url: string;
  readonly received: KopisReceived[];
  readonly accepted: KopisAccepted[];
  mode: KopisSimulatorMode;
  /** mode가 redirect일 때 Location */
  redirectTo: string;
  /** 멈춤(503) */
  stop(): void;
  /** 다시 켜기(200) */
  resume(): void;
  close(): Promise<void>;
}

const HEX64 = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LEDGER_KEYS = ['approvedCount', 'ticketCount', 'approvedAmount', 'refundedCount', 'refundedTicketCount', 'refundedAmount'] as const;
const ITEM_KEYS = ['title', 'genre', 'periodStart', 'periodEnd', 'placeName', 'startsAt', 'approvedAmount', 'refundedAmount', 'audienceCount', 'freeAudienceCount', 'ageRating', 'cast', 'producer', 'promoterName', 'tiers', 'ticketSeller', 'notice'] as const;

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => (text += c));
    req.on('end', () => resolve(text));
    req.on('error', reject);
  });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 본문이 §3.3 모양이고 키·해시가 맞으면 받아들인 보고, 아니면 undefined */
function acceptable(body: unknown, key: string | undefined): Omit<KopisAccepted, 'receiptId' | 'idempotencyKey'> | undefined {
  if (!isRecord(body)) return undefined;
  const { reportDate, eventId, ledgerHash, ledger, items } = body;
  if (typeof reportDate !== 'string' || !DATE.test(reportDate)) return undefined;
  if (typeof eventId !== 'string' || eventId.length === 0) return undefined;
  if (typeof ledgerHash !== 'string' || !HEX64.test(ledgerHash)) return undefined;
  if (!isRecord(ledger) || !LEDGER_KEYS.every((k) => Number.isSafeInteger(ledger[k]) && (ledger[k] as number) >= 0)) return undefined;
  if (!isRecord(items) || !ITEM_KEYS.every((k) => k in items)) return undefined;
  if (key !== `${reportDate}:${eventId}:${ledgerHash}`) return undefined;
  const n = (k: (typeof LEDGER_KEYS)[number]): number => ledger[k] as number;
  const numbers: LedgerNumbers = {
    approvedCount: n('approvedCount'),
    ticketCount: n('ticketCount'),
    approvedAmount: n('approvedAmount'),
    refundedCount: n('refundedCount'),
    refundedTicketCount: n('refundedTicketCount'),
    refundedAmount: n('refundedAmount'),
  };
  const recountedHash = independentLedgerHash(reportDate, eventId, numbers);
  if (recountedHash !== ledgerHash) return undefined;
  return { reportDate, eventId, ledgerHash, ledger: numbers, recountedHash, body };
}

export async function startKopisSimulator(): Promise<KopisSimulator> {
  const received: KopisReceived[] = [];
  const accepted: KopisAccepted[] = [];
  const hanging: ServerResponse[] = [];
  const state = { mode: 'ok' as KopisSimulatorMode, redirectTo: 'http://127.0.0.1:9/' };

  const answer = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };

  const server: Server = createServer(async (req, res) => {
    const raw = await readBody(req);
    let body: unknown = raw;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      // 원문 그대로 남긴다
    }
    const key = req.headers['idempotency-key'];
    const entry: KopisReceived = {
      method: req.method ?? '',
      path: req.url ?? '',
      idempotencyKey: typeof key === 'string' ? key : undefined,
      contentType: req.headers['content-type'],
      body,
      status: 0,
    };
    received.push(entry);
    const reply = (status: number, b: unknown, headers?: Record<string, string>) => {
      entry.status = status;
      answer(res, status, b, headers);
    };
    if (state.mode === 'hang') {
      hanging.push(res);
      return;
    }
    if (state.mode === 'down') return reply(503, { error: 'unavailable' });
    if (state.mode === 'error') return reply(500, { error: 'internal' });
    if (state.mode === 'redirect') return reply(307, { error: 'moved' }, { location: state.redirectTo });
    if (entry.method !== 'POST' || entry.path !== '/v1/daily-reports') return reply(404, { error: 'not-found' });
    if (state.mode === 'reject') return reply(400, { error: 'invalid' });
    const ok = acceptable(body, entry.idempotencyKey);
    if (!ok) return reply(400, { error: 'invalid' });
    const idempotencyKey = entry.idempotencyKey!;
    const receiptId = `kopis-${createHash('sha256').update(idempotencyKey, 'utf8').digest('hex').slice(0, 16)}`;
    if (state.mode === 'malformed') return reply(200, { receipt: 42 });
    if (!accepted.some((a) => a.idempotencyKey === idempotencyKey)) accepted.push({ ...ok, idempotencyKey, receiptId });
    return reply(200, { receiptId });
  });

  // real-time: HTTP 어댑터의 경계(주소·머리·상태·리디렉션·시간 초과)를 실제 소켓으로 본다. 127.0.0.1 임시 포트만 연다 R-T16
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    received,
    accepted,
    get mode() {
      return state.mode;
    },
    set mode(m: KopisSimulatorMode) {
      state.mode = m;
    },
    get redirectTo() {
      return state.redirectTo;
    },
    set redirectTo(u: string) {
      state.redirectTo = u;
    },
    stop() {
      state.mode = 'down';
    },
    resume() {
      state.mode = 'ok';
    },
    async close() {
      for (const res of hanging.splice(0)) res.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
