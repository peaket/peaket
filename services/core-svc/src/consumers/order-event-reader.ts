// core 알림 소비자의 trade.orders Avro 읽개(F-06-8 RECLASS T1, 계획 docs/review/plans/F-06-8.md §15.3 ①~③·§15.4, docs/streaming.md §2.6 'core-svc 소비자').
// purchase-svc는 trade.orders를 Confluent 꼴 Avro(머리 바이트 0 + 스키마 ID 4바이트 + Avro 본문)로 낸다(ADR-0357 결정 1). 이 읽개는 머리의 스키마 ID로
// 쓴 쪽 스키마를 찾아 풀고, 처리기 둘(BookingConfirmedHandler·NotifyEventHandler)이 받던 asyncapi OrderEvent 모양으로 옮긴다.
// - 쓴 쪽 스키마: 레지스트리 주소(PEAKET_SCHEMA_REGISTRY_URL)가 있으면 레지스트리, 없으면 local·ci만 계약의 고정 번호 표(ADR-0357 결정 4·5,
//   inv-ingest localSchemaSource와 같은 법). 그 밖의 환경에서 주소가 없으면 읽개를 만들지 않는다(고정 번호로 조용히 읽지 않는다)
// - 실패 나눔(플랫폼 키 단위 소비자 #prepare): 레지스트리에 닿지 못함(SchemaUnavailableError, 다시 시도할 장애)은 그대로 던져 그 파티션을 멈추고
//   다시 받는다. 머리가 틀림·모르는 스키마 ID(404)·필수 칸 없음·OrderEvent가 아닌 레코드는 일반 오류로 던져 보류(held_event)로 간다
// - 옮김: timestamp-millis 칸은 ISO 글, 비어 있는(null) 선택 칸은 뺀다(asyncapi에서는 칸이 없다). 나머지 칸은 값 그대로다
// 읽기는 플랫폼 스트림 작업자의 Avro 읽기(createAvroReader, ADR-0335)를 쓰므로 Kafka 하위 내보내기(@peaket/platform/stream-worker)를 싣는다.
// start.ts와 main.ts의 Kafka 갈래만 이 파일을 가져온다(처리기 파일은 모양만 가져온다).
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { PlatformConfigError } from '@peaket/platform';
import { SCHEMA_REGISTRY_PASSWORD_ENV, SCHEMA_REGISTRY_URL_ENV, SCHEMA_REGISTRY_USER_ENV } from '@peaket/platform/avro';
import { UnknownSchemaError, createAvroReader, schemaRegistrySource, type SchemaSource } from '@peaket/platform/stream-worker';

/** trade.orders 값의 레코드 전체 이름(asyncapi OrderEvent, docs/api/avro/peaket/trade/OrderEvent.avsc) */
export const ORDER_EVENT_RECORD = 'peaket.trade.OrderEvent';
const TRADE_ORDERS = 'trade.orders';
/** 레지스트리 없이 고정 번호 표로 읽어도 되는 환경(ADR-0357 결정 5, 플랫폼 checkProducerSchemas와 같은 목록) */
const FIXED_ID_ENVS: readonly string[] = ['local', 'ci'];

/** trade.orders 값 하나를 asyncapi OrderEvent JSON 모양으로 푼다(occurredAt은 ISO 글, eventKey 글, items 그대로) */
export interface OrderEventReader {
  read(value: Buffer): Promise<Record<string, unknown>>;
}

const ORDER_SCHEMA = avroSchemas[ORDER_EVENT_RECORD];
if (!ORDER_SCHEMA) throw new Error(`계약 판에 ${ORDER_EVENT_RECORD} 스키마가 없다`);

/** 계약 판에서 timestamp-millis인 맨 위 칸 이름(단일 형이거나 null과의 유니온 갈래) */
function timestampFieldsOf(schema: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const isTimestamp = (t: unknown): boolean => typeof t === 'object' && t !== null && (t as { logicalType?: unknown }).logicalType === 'timestamp-millis';
  const out = new Set<string>();
  for (const f of (schema.fields ?? []) as { name: string; type: unknown }[]) {
    if (isTimestamp(f.type) || (Array.isArray(f.type) && f.type.some(isTimestamp))) out.add(f.name);
  }
  return out;
}

const TIMESTAMP_FIELDS = timestampFieldsOf(ORDER_SCHEMA);

/** avsc 레코드 객체·배열을 평범한 값으로 옮긴다(계약 Zod·처리기가 그대로 읽게) */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (v !== null && typeof v === 'object' && !Buffer.isBuffer(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

function isoOf(field: string, v: unknown): string {
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Error(`trade.orders ${field}가 밀리초 시각이 아니다`);
  const d = new Date(v);
  if (!Number.isFinite(d.getTime())) throw new Error(`trade.orders ${field}가 나타낼 수 없는 시각이다`);
  return d.toISOString();
}

/** 쓴 쪽 레코드 값을 asyncapi OrderEvent 모양으로 옮긴다 */
function asyncapiShape(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('trade.orders 값이 레코드가 아니다');
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === null || v === undefined) continue;
    out[k] = TIMESTAMP_FIELDS.has(k) ? isoOf(k, v) : plain(v);
  }
  return out;
}

/**
 * Confluent 머리(0 + 스키마 ID)로 쓴 쪽 스키마를 찾아 푼다.
 * read는 머리가 틀리거나 모르는 스키마 ID·OrderEvent가 아닌 레코드·필수 칸이 빠진 값이면 일반 오류(보류), 레지스트리에 닿지 못하면 SchemaUnavailableError(다시 시도)를 던진다
 */
export function avroOrderEventReader(o: { schemas: SchemaSource }): OrderEventReader {
  // 읽기 스키마는 빌드된 계약 판의 OrderEvent 하나다(모르는 열거 기호는 UNRECOGNIZED로 바꾸고, 기본값 없는 칸이 쓴 쪽에 없으면 거절한다)
  const reader = createAvroReader({ source: o.schemas, readerSchemas: [ORDER_SCHEMA] });
  return {
    async read(value) {
      const out = await reader.decode(TRADE_ORDERS, value);
      if (out.kind === 'rejected') throw new Error(`trade.orders 값을 Avro로 읽지 못했다(${out.reason}${out.schemaId === null ? '' : `, 스키마 ${out.schemaId}`})`);
      if (out.recordName !== ORDER_EVENT_RECORD) throw new Error(`trade.orders 값의 레코드가 ${ORDER_EVENT_RECORD}가 아니다(스키마 ${out.schemaId}, ${out.recordName})`);
      return asyncapiShape(out.value);
    },
  };
}

/** local·ci 무대: @peaket/contracts/avro의 고정 번호 표(localSchemaIds)를 거꾸로 찾아 계약 판 스키마를 준다(ADR-0357 결정 4). 표에 없는 ID는 404와 같이 다룬다 */
export function localOrderSchemaSource(): SchemaSource {
  const byId = new Map<number, unknown>();
  for (const [subject, id] of Object.entries(localSchemaIds)) {
    const full = Object.keys(avroSchemas).find((name) => subject.endsWith(`-${name}`));
    if (full) byId.set(id, avroSchemas[full]);
  }
  return {
    async byId(id: number) {
      const s = byId.get(id);
      if (s === undefined) throw new UnknownSchemaError(`고정 번호 표에 없는 스키마 ID ${id}`);
      return s;
    },
  };
}

/**
 * PEAKET_SCHEMA_REGISTRY_URL이 있으면 레지스트리(자격은 PEAKET_SCHEMA_REGISTRY_USER·PASSWORD), 없으면 PEAKET_ENV가 local·ci일 때만 고정 번호 표로 읽는다.
 * @throws PlatformConfigError 주소가 없는데 local·ci가 아님(PEAKET_ENV 없음 포함), 자격 하나만 있음, 레지스트리 주소·자격 모양이 틀림(시작 실패. 글에 주소·자격을 넣지 않는다)
 */
export function orderEventReaderFromEnv(env: Record<string, string | undefined>): OrderEventReader {
  const envName = env.PEAKET_ENV;
  const url = env[SCHEMA_REGISTRY_URL_ENV];
  if (!url) {
    if (envName === undefined || !FIXED_ID_ENVS.includes(envName)) {
      throw new PlatformConfigError(`${SCHEMA_REGISTRY_URL_ENV}가 없다(PEAKET_ENV=${envName || '(없음)'}). 레지스트리 없이 고정 스키마 번호로 trade.orders를 읽는 것은 local·ci만이다(ADR-0357 결정 4·5)`);
    }
    return avroOrderEventReader({ schemas: localOrderSchemaSource() });
  }
  const user = env[SCHEMA_REGISTRY_USER_ENV];
  const password = env[SCHEMA_REGISTRY_PASSWORD_ENV];
  if ((user === undefined) !== (password === undefined)) throw new PlatformConfigError(`${SCHEMA_REGISTRY_USER_ENV}와 ${SCHEMA_REGISTRY_PASSWORD_ENV}는 함께 둔다`);
  return avroOrderEventReader({
    schemas: schemaRegistrySource({ url, env: envName ?? '', ...(user !== undefined && password !== undefined ? { auth: { user, password } } : {}) }),
  });
}
