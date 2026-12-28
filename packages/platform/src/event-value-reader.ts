// 서비스 소비자의 Avro 값 읽개(docs/streaming.md §2.6, docs/api/avro/README.md §3, ADR-0357 결정 9, ADR-0645).
// Kafka 값(Confluent 형식: 바이트 0 + 스키마 ID 4바이트 + Avro 본문)을 asyncapi 모양의 값으로 풀어, 처리기가 계약 Zod로 그대로 검사하게 한다.
// - 쓴 쪽 스키마: 레지스트리 주소가 있으면 레지스트리, 없으면 local·ci만 고정 번호 표다(ADR-0357 결정 4·5)
// - 실패 나눔: 레지스트리에 닿지 못하면 SchemaUnavailableError(일시 실패, 그 파티션을 멈추고 다시 받는다). 머리가 틀림·모르는 스키마 ID·필수 칸 없음·
//   이 읽개가 받지 않는 레코드는 일반 오류(다시 해도 같으므로 처리기가 보류한다)
// - 옮김: timestamp-millis 칸은 ISO 글, 비어 있는(null) 칸은 뺀다(asyncapi에서는 칸이 없다)
// 플랫폼은 계약 생성물(@peaket/contracts)을 싣지 않으므로 스키마와 고정 번호는 부르는 서비스가 넘긴다.
import { createAvroReader, UnknownSchemaError, type SchemaSource } from './avro-reader.js';
import { PlatformConfigError } from './config.js';
import {
  readSchemaIdsFile,
  SCHEMA_IDS_FILE_ENV,
  SCHEMA_REGISTRY_PASSWORD_ENV,
  SCHEMA_REGISTRY_URL_ENV,
  SCHEMA_REGISTRY_USER_ENV,
} from './producer-schemas.js';
import { schemaRegistrySource } from './schema-registry-source.js';

/** 레지스트리 없이 고정 번호 표로 읽어도 되는 환경(ADR-0357 결정 5, checkProducerSchemas와 같은 목록) */
const FIXED_ID_ENVS: readonly string[] = ['local', 'ci'];
/** JSON 객체 값의 첫 바이트 '{'. Confluent 형식의 첫 바이트는 0이라 둘이 겹치지 않는다 */
const JSON_OBJECT_START = 0x7b;

/** 계약 생성물(@peaket/contracts/avro)에서 읽는 데 쓰는 둘 */
export interface EventContract {
  /** 레코드 전체 이름 → 계약 판 .avsc JSON(avroSchemas) */
  readonly schemas: Readonly<Record<string, unknown>>;
  /** 주제 '<토픽>-<레코드 전체 이름>' → 고정 스키마 ID(localSchemaIds) */
  readonly localSchemaIds: Readonly<Record<string, number>>;
}

/** Kafka 값 하나를 asyncapi 모양의 값으로 푼다 */
export interface EventValueReader {
  /** @throws SchemaUnavailableError 레지스트리에 닿지 못함(다시 시도할 장애) · Error 읽을 수 없는 값(글에 사건의 값은 없다) */
  read(value: Uint8Array): Promise<Record<string, unknown>>;
}

export interface EventValueReaderOptions {
  readonly topic: string;
  /** 이 토픽에서 받는 레코드 전체 이름들 */
  readonly records: readonly string[];
  readonly contract: Pick<EventContract, 'schemas'>;
  readonly schemas: SchemaSource;
  /** 참이면 Avro로 옮기기 전에 JSON으로 낸 값도 읽는다. 토픽 보존 기간과 보류 표에 옛 값이 남아 있는 동안만 켠다(ADR-0645) */
  readonly acceptsLegacyJson?: boolean;
}

/** 계약 판에서 timestamp-millis인 맨 위 칸 이름(단일 형이거나 null과의 유니온 갈래) */
function timestampFieldsOf(schema: unknown): ReadonlySet<string> {
  const isTimestamp = (t: unknown): boolean => typeof t === 'object' && t !== null && (t as { logicalType?: unknown }).logicalType === 'timestamp-millis';
  const fields = ((schema as { fields?: unknown }).fields ?? []) as { name: string; type: unknown }[];
  return new Set(fields.filter((f) => isTimestamp(f.type) || (Array.isArray(f.type) && f.type.some(isTimestamp))).map((f) => f.name));
}

/** avsc 레코드 객체·배열을 평범한 값으로 옮긴다(계약 Zod가 그대로 읽게) */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (v !== null && typeof v === 'object' && !Buffer.isBuffer(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

function isoOf(topic: string, field: string, v: unknown): string {
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Error(`${topic} ${field}가 밀리초 시각이 아니다`);
  const d = new Date(v);
  if (!Number.isFinite(d.getTime())) throw new Error(`${topic} ${field}가 나타낼 수 없는 시각이다`);
  return d.toISOString();
}

function legacyJsonValue(topic: string, value: Uint8Array): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(value).toString('utf8')) as Record<string, unknown>;
  } catch {
    // JSON.parse의 글에는 값 조각이 실릴 수 있어 옮기지 않는다
    throw new Error(`${topic} 값을 JSON으로 읽지 못했다`);
  }
}

/** @throws PlatformConfigError 받는 레코드의 계약 판 스키마가 없음(시작 실패) */
export function eventValueReader(o: EventValueReaderOptions): EventValueReader {
  const timestamps = new Map<string, ReadonlySet<string>>();
  for (const record of o.records) {
    const schema = o.contract.schemas[record];
    if (schema === undefined) throw new PlatformConfigError(`계약 판에 ${record} 스키마가 없다`);
    timestamps.set(record, timestampFieldsOf(schema));
  }
  const reader = createAvroReader({ source: o.schemas, readerSchemas: o.records.map((r) => o.contract.schemas[r]) });
  return {
    async read(value) {
      if (o.acceptsLegacyJson && value[0] === JSON_OBJECT_START) return legacyJsonValue(o.topic, value);
      const out = await reader.decode(o.topic, value);
      if (out.kind === 'rejected') throw new Error(`${o.topic} 값을 Avro로 읽지 못했다(${out.reason}${out.schemaId === null ? '' : `, 스키마 ${out.schemaId}`})`);
      const timestampFields = timestamps.get(out.recordName);
      if (!timestampFields) throw new Error(`${o.topic} 값의 레코드가 ${o.records.join('·')}가 아니다(스키마 ${out.schemaId}, ${out.recordName})`);
      const asyncapi: Record<string, unknown> = {};
      for (const [field, v] of Object.entries(out.value as Record<string, unknown>)) {
        if (v === null || v === undefined) continue;
        asyncapi[field] = timestampFields.has(field) ? isoOf(o.topic, field, v) : plain(v);
      }
      return asyncapi;
    },
  };
}

/** 고정 번호 표를 거꾸로 찾아 계약 판 스키마를 준다(ADR-0357 결정 4). 표에 없는 ID는 레지스트리의 404와 같이 다룬다 */
export function fixedSchemaSource(schemaIds: Readonly<Record<string, number>>, schemas: Readonly<Record<string, unknown>>): SchemaSource {
  const byId = new Map<number, unknown>();
  // 레코드 전체 이름에는 '-'가 없으므로 마지막 '-' 뒤가 레코드다
  for (const [subject, id] of Object.entries(schemaIds)) byId.set(id, schemas[subject.slice(subject.lastIndexOf('-') + 1)]);
  return {
    async byId(id) {
      const schema = byId.get(id);
      if (schema === undefined) throw new UnknownSchemaError(`고정 번호 표에 없는 스키마 ID ${id}`);
      return schema;
    },
  };
}

/**
 * 소비자가 쓴 쪽 스키마를 찾는 곳. PEAKET_SCHEMA_REGISTRY_URL이 있으면 레지스트리, 없으면 PEAKET_ENV가 local·ci일 때만 고정 번호 표다
 * (PEAKET_SCHEMA_IDS_FILE이 있으면 생산자와 같은 그 파일, 없으면 계약의 고정 번호).
 * @throws PlatformConfigError 주소가 없는데 local·ci가 아님(PEAKET_ENV 없음 포함), 자격 하나만 있음, 주소·자격·파일의 모양이 틀림(글에 주소·자격을 넣지 않는다)
 */
export function consumerSchemaSource(env: Record<string, string | undefined>, contract: EventContract): SchemaSource {
  const envName = env.PEAKET_ENV;
  const url = env[SCHEMA_REGISTRY_URL_ENV];
  if (!url) {
    if (envName === undefined || !FIXED_ID_ENVS.includes(envName)) {
      throw new PlatformConfigError(`${SCHEMA_REGISTRY_URL_ENV}가 없다(PEAKET_ENV=${envName || '(없음)'}). 레지스트리 없이 고정 스키마 번호로 사건을 읽는 것은 local·ci만이다(ADR-0357 결정 4·5)`);
    }
    return fixedSchemaSource(env[SCHEMA_IDS_FILE_ENV] ? readSchemaIdsFile(env) : contract.localSchemaIds, contract.schemas);
  }
  const user = env[SCHEMA_REGISTRY_USER_ENV];
  const password = env[SCHEMA_REGISTRY_PASSWORD_ENV];
  if ((user === undefined) !== (password === undefined)) throw new PlatformConfigError(`${SCHEMA_REGISTRY_USER_ENV}와 ${SCHEMA_REGISTRY_PASSWORD_ENV}는 함께 둔다`);
  return schemaRegistrySource({ url, env: envName ?? '', ...(user !== undefined && password !== undefined ? { auth: { user, password } } : {}) });
}
