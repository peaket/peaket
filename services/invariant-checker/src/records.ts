// 시험 기록(NDJSON) 읽기(docs/verification.md §2.5 '기록'). 한 줄에 사건 하나, 종류는 넷이다.
// - queue_entry(대기표 발급)·queue_admit(입장 확정): 요청 하나의 시작·끝 시각과 결과(ok·fail·unknown), 받은·가진 순번과 세대
// - queue_serving: serving 값과 그 값을 본 시각(admission-ctrl의 전진 기록이나 서버가 낸 대기 상태 파일에서 온다)
// - pg_charge: PG 시뮬레이터 원장 한 건(`GET /sim/ledger`가 이 형식으로 낸다)
// 모르는 종류·칸·값은 그 줄 번호와 함께 거절한다(ASVS v5.0.0-2.2.1).
export type OpResult = 'ok' | 'fail' | 'unknown';

export interface QueueOpRecord {
  event_id: string;
  account_ref: string;
  request_id: string;
  result: OpResult;
  seq: number | null;
  generation: number | null;
  started_at: string;
  ended_at: string;
}

export interface QueueServingRecord {
  event_id: string;
  serving: number;
  observed_at: string;
}

export interface PgChargeRecord {
  pg: 'TOSS' | 'PORTONE' | 'SIMULATOR';
  payment_ref: string;
  order_ref: string;
  amount: number;
  status: string;
  approved_at: string | null;
  canceled_amount: number;
}

export interface TestRecords {
  queue_entry: QueueOpRecord[];
  queue_admit: QueueOpRecord[];
  queue_serving: QueueServingRecord[];
  pg_charge: PgChargeRecord[];
}

export class RecordFormatError extends Error {
  override name = 'RecordFormatError';
  constructor(
    readonly line: number,
    message: string,
  ) {
    super(`시험 기록 ${line}번째 줄: ${message}`);
  }
}

/** 종류 넷이 모두 빈 기록 */
export const emptyRecords = (): TestRecords => ({ queue_entry: [], queue_admit: [], queue_serving: [], pg_charge: [] });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const REF = /^[\x21-\x7e]{1,200}$/;
const PGS = new Set(['TOSS', 'PORTONE', 'SIMULATOR']);
const RESULTS = new Set(['ok', 'fail', 'unknown']);

const FIELDS: Record<keyof TestRecords, readonly string[]> = {
  queue_entry: ['event_id', 'account_ref', 'request_id', 'result', 'seq', 'generation', 'started_at', 'ended_at'],
  queue_admit: ['event_id', 'account_ref', 'request_id', 'result', 'seq', 'generation', 'started_at', 'ended_at'],
  queue_serving: ['event_id', 'serving', 'observed_at'],
  pg_charge: ['pg', 'payment_ref', 'order_ref', 'amount', 'status', 'approved_at', 'canceled_amount'],
};

type Fail = (message: string) => never;

/** 한 줄의 칸을 꼴에 맞게 읽는다. 꼴이 틀리면 fail로 던진다 */
function fieldReader(o: Readonly<Record<string, unknown>>, fail: Fail) {
  const text = (k: string, matches: (v: string) => boolean, rule: string): string => {
    const v = o[k];
    return typeof v === 'string' && matches(v) ? v : fail(`${k}가 ${rule}`);
  };
  const int = (k: string, min: number): number => (Number.isSafeInteger(o[k]) && (o[k] as number) >= min ? (o[k] as number) : fail(`${k}가 ${min} 이상 정수가 아니다`));
  return {
    uuid: (k: string) => text(k, (v) => UUID.test(v), 'UUID가 아니다').toLowerCase(),
    ref: (k: string) => text(k, (v) => REF.test(v), '1~200자 출력 가능 ASCII가 아니다'),
    iso: (k: string) => text(k, (v) => ISO.test(v) && !Number.isNaN(Date.parse(v)), '오프셋 있는 ISO 8601 시각이 아니다'),
    int,
    optInt: (k: string) => (o[k] === undefined || o[k] === null ? null : int(k, 0)),
  };
}
type FieldReader = ReturnType<typeof fieldReader>;

function parseObject(raw: string, fail: Fail): Record<string, unknown> {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return fail('JSON으로 읽을 수 없다');
  }
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : fail('JSON 객체가 아니다');
}

/** 사건 종류. 모르는 종류이거나 그 종류에 없는 칸이 있으면 던진다 */
function kindOf(o: Readonly<Record<string, unknown>>, fail: Fail): keyof TestRecords {
  const kind = o.kind as keyof TestRecords;
  // in은 객체가 원래 가진 이름(toString·__proto__)도 통과시킨다. 자기 칸인지로 본다
  if (typeof kind !== 'string' || !Object.hasOwn(FIELDS, kind)) fail(`모르는 종류: ${String(o.kind)}`);
  for (const k of Object.keys(o)) if (k !== 'kind' && !FIELDS[kind].includes(k)) fail(`${kind}에 없는 칸: ${k}`);
  return kind;
}

function queueOpOf(o: Readonly<Record<string, unknown>>, read: FieldReader, fail: Fail): QueueOpRecord {
  const result = RESULTS.has(o.result as string) ? (o.result as OpResult) : fail(`result는 ok·fail·unknown 가운데 하나다: ${String(o.result)}`);
  const seq = read.optInt('seq');
  const generation = read.optInt('generation');
  if (result === 'ok' && (seq === null || generation === null)) fail('result가 ok면 seq와 generation이 있어야 한다');
  const started_at = read.iso('started_at');
  const ended_at = read.iso('ended_at');
  if (Date.parse(ended_at) < Date.parse(started_at)) fail('ended_at이 started_at보다 앞이다');
  return { event_id: read.uuid('event_id'), account_ref: read.ref('account_ref'), request_id: read.ref('request_id'), result, seq, generation, started_at, ended_at };
}

function pgChargeOf(o: Readonly<Record<string, unknown>>, read: FieldReader, fail: Fail): PgChargeRecord {
  const pg = PGS.has(o.pg as string) ? (o.pg as PgChargeRecord['pg']) : fail(`pg는 TOSS·PORTONE·SIMULATOR 가운데 하나다: ${String(o.pg)}`);
  const amount = read.int('amount', 1);
  const canceled = read.int('canceled_amount', 0);
  if (canceled > amount) fail('canceled_amount가 amount보다 크다');
  return {
    pg,
    payment_ref: read.ref('payment_ref'),
    order_ref: read.ref('order_ref'),
    amount,
    status: read.ref('status'),
    approved_at: o.approved_at === null ? null : read.iso('approved_at'),
    canceled_amount: canceled,
  };
}

/** 한 줄을 읽어 그 종류의 목록에 더한다 */
function addRecord(out: TestRecords, raw: string, fail: Fail): void {
  const o = parseObject(raw, fail);
  const kind = kindOf(o, fail);
  const read = fieldReader(o, fail);
  switch (kind) {
    case 'queue_entry':
    case 'queue_admit':
      out[kind].push(queueOpOf(o, read, fail));
      return;
    case 'queue_serving':
      out.queue_serving.push({ event_id: read.uuid('event_id'), serving: read.int('serving', 0), observed_at: read.iso('observed_at') });
      return;
    case 'pg_charge':
      out.pg_charge.push(pgChargeOf(o, read, fail));
  }
}

/**
 * NDJSON 글을 종류별 목록으로 나눈다. 빈 줄은 건너뛴다.
 * 모르는 종류·칸·값이나 꼴이 틀린 값은 그 줄 번호와 함께 RecordFormatError로 던진다(한 줄이 틀리면 파일 전체를 읽지 않는다).
 */
export function parseRecords(text: string): TestRecords {
  const out = emptyRecords();
  text.split(/\r?\n/).forEach((line, i) => {
    const raw = line.trim();
    if (!raw) return;
    addRecord(out, raw, (message) => {
      throw new RecordFormatError(i + 1, message);
    });
  });
  return out;
}
