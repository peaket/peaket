// F-04-9 리플레이 파일 쓰기(Arrow IPC 파일 형식, 앞뒤 매직 ARROW1, 몸통 압축 없음).
// 정본: docs/features/forensic-replay.md §4.2 '메타데이터 키'·§4.3·§5.3·§5.4, §8 FX-T1·FX-T2. 계획 docs/review/plans/F-04-9.md §17.3.
// 시험·시연 빌드의 [이 시나리오 내려받기]와 부하 시험 기록 변환 스크립트가 같은 함수로 바이트를 만든다.
// 브라우저와 Node에서 그대로 돌게 node: 모듈을 가져오지 않고, 시계·난수를 쓰지 않는다(같은 입력이면 같은 바이트, FX-T1).
// 운영 진입점(operating.html)은 이 파일을 가져오지 않는다(FX-T17 ①). SHA-256은 부르는 쪽이 낸다.
import {
  Field,
  Float32,
  Int32,
  RecordBatch,
  Schema,
  Struct,
  Table,
  Uint16,
  Uint32,
  Uint8,
  makeData,
  tableToIPC,
  type Data,
} from 'apache-arrow';
import { COLUMN_SPECS, type ColumnType, type EventColumns, type ForensicMeta, validateEventCount, validateMeta } from '../../../entities/replay/index.ts';
import type { Scenario } from './scenario.ts';

/** 정본 §4.2 '메타데이터 키'의 차례. 이 차례로 쓰므로 같은 메타면 같은 바이트다. */
const META_KEYS = [
  'schema',
  'source',
  'seatCount',
  'sectionCount',
  'saleStart',
  'seed',
  'generatorVersion',
  'loaderRunId',
  'eventId',
  'caseId',
  'windowFromMs',
  'windowToMs',
  'snapshotVersion',
] as const satisfies readonly (keyof ForensicMeta)[];

type TypedColumn = EventColumns[keyof EventColumns];

const ARRAY_OF: Record<ColumnType, new (length: number) => TypedColumn> = {
  int32: Int32Array,
  uint8: Uint8Array,
  uint16: Uint16Array,
  uint32: Uint32Array,
  float32: Float32Array,
};

/**
 * 스키마 메타데이터를 정본 키 차례로 만든다. 값이 없는 키는 쓰지 않고, 수는 십진 정수 문자열로 쓴다.
 */
function metadataOf(meta: ForensicMeta): Map<string, string> {
  const metadata = new Map<string, string>();
  for (const key of META_KEYS) {
    const value = meta[key];
    if (value === undefined) continue;
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value)) throw new RangeError(`메타데이터 ${key}가 정수가 아닙니다`);
      metadata.set(key, String(value));
    } else {
      metadata.set(key, value);
    }
  }
  return metadata;
}

/** 열 하나를 Arrow 데이터로 만든다. 값은 형식 배열 그대로 싣고 null은 없다(정본 §4.2의 '없음'은 값으로 적는다). */
function columnData(type: ColumnType, values: TypedColumn): Data {
  const base = { length: values.length, nullCount: 0 };
  switch (type) {
    case 'int32':
      return makeData({ ...base, type: new Int32(), data: values as Int32Array });
    case 'uint8':
      return makeData({ ...base, type: new Uint8(), data: values as Uint8Array });
    case 'uint16':
      return makeData({ ...base, type: new Uint16(), data: values as Uint16Array });
    case 'uint32':
      return makeData({ ...base, type: new Uint32(), data: values as Uint32Array });
    case 'float32':
      return makeData({ ...base, type: new Float32(), data: values as Float32Array });
  }
}

/** 열 16개가 정본 형의 형식 배열이고 행 수가 모두 같은지 본다. 행 수를 돌려준다. */
function checkedRowCount(columns: EventColumns): number {
  const rowCount = columns.t_ms?.length;
  if (rowCount === undefined) throw new RangeError('t_ms 열이 없습니다');
  for (const spec of COLUMN_SPECS) {
    const values: unknown = columns[spec.name];
    if (!(values instanceof ARRAY_OF[spec.type])) throw new RangeError(`${spec.name} 열이 ${spec.type} 형식 배열이 아닙니다`);
    if ((values as TypedColumn).length !== rowCount) throw new RangeError('열마다 행 수가 다릅니다');
  }
  const count = validateEventCount(rowCount);
  if (!count.ok) throw new RangeError(count.message);
  return rowCount;
}

/**
 * 메타와 열 16개로 Arrow IPC 파일 바이트를 만든다(정본 §4.2의 열 이름·형·차례, 몸통 압축 없음).
 * 파일 검증(validateMeta)이 거절할 메타나 길이가 다른 열이면 파일을 만들지 않고 RangeError를 던진다.
 * 열 값의 일관성(시각 차례·좌석 범위 등)은 여는 쪽의 validateFile이 본다.
 */
export function encodeReplayFile(meta: ForensicMeta, columns: EventColumns): Uint8Array {
  const metaResult = validateMeta(meta);
  if (!metaResult.ok) throw new RangeError(metaResult.message);
  const metadata = metadataOf(meta);
  const rowCount = checkedRowCount(columns);

  const fields: Field[] = [];
  const children: Data[] = [];
  for (const spec of COLUMN_SPECS) {
    const data = columnData(spec.type, columns[spec.name]);
    fields.push(new Field(spec.name, data.type, false));
    children.push(data);
  }
  const schema = new Schema(fields, metadata);
  const struct = makeData({ type: new Struct(fields), length: rowCount, nullCount: 0, children });
  return tableToIPC(new Table([new RecordBatch(schema, struct)]), 'file');
}

/**
 * 생성기 시나리오를 [이 시나리오 내려받기] 파일로 만든다(정본 §5.3, FX-T1의 SHA-256 대상).
 * 생성기 메타(원천·좌석 수·구역 수·판매 시작·시드·생성기 판)와 창 끝을 싣는다. 창 끝이 없으면 짧은 시나리오가 30분 창으로 열린다.
 */
export function encodeScenarioFile(scenario: Scenario): Uint8Array {
  const { meta } = scenario;
  const scenarioMeta: ForensicMeta = {
    schema: meta.schema,
    source: meta.source,
    seatCount: meta.seatCount,
    sectionCount: meta.sectionCount,
    saleStart: meta.saleStart,
    seed: meta.seed,
    generatorVersion: meta.generatorVersion,
    windowToMs: meta.windowToMs,
  };
  return encodeReplayFile(scenarioMeta, scenario.columns);
}
