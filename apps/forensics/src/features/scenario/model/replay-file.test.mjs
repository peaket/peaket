// F-04-9 2차 시나리오 파일(실물 Arrow IPC) 시험. 정본: docs/features/forensic-replay.md §4.2·§4.3·§5.3·§8 FX-T1·FX-T2,
// docs/security/asvs/forensic-replay.md v5.0.0-1.5.2·5.2.2. 계획 docs/review/plans/F-04-9.md §17.4.
// 단언 값(매직·스키마 이름·열 16개의 이름·형·차례·메타 키·창·좌석 범위)은 정본에서 옮겨 적고 구현 상수를 가져오지 않는다.
// FX-T2 ⑪의 거절 파일은 쓰기 함수와 따로 apache-arrow로 직접 만든다(쓰기 함수가 틀려도 거절 시험이 서게).
// FX-T2 ⑫의 압축 몸통 파일은 쓰기 함수와 따로 pyarrow 26.0.1로 만든 실물 시험 파일(src/lib/replay/fixtures/)이다(ADR-0426, 계획 F-04-17 §19.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  Dictionary,
  Field,
  Float32,
  Float64,
  Int32,
  RecordBatch,
  Schema,
  Struct,
  Table,
  Uint16,
  Uint32,
  Uint8,
  makeData,
  makeVector,
  tableFromIPC,
  tableToIPC,
} from 'apache-arrow';
import { encodeReplayFile, encodeScenarioFile } from './replay-file.ts';
import { defaultParams, generateScenario } from './scenario.ts';
import { NET_TYPE, RESULT, validateFile } from '../../../entities/replay/model/events.ts';
import { decodeArrowIpc } from '../../../entities/replay/model/arrow-ipc.ts';
import { loadScenarioFile } from './scenario-file-io.ts';

// 정본 §4.2 열 표(이름·형·차례)
const CANON_COLUMNS = [
  ['t_ms', 'int32'],
  ['kind', 'uint8'],
  ['seat', 'uint32'],
  ['section', 'uint16'],
  ['session', 'uint32'],
  ['result', 'uint8'],
  ['retry', 'uint8'],
  ['latency_ms', 'uint16'],
  ['first_hold_ms', 'uint32'],
  ['entropy', 'float32'],
  ['net_type', 'uint8'],
  ['asn', 'uint32'],
  ['device_group', 'uint32'],
  ['bot_tier', 'uint8'],
  ['member', 'uint8'],
  ['post_seat', 'uint8'],
];
const ARRAY_OF = { int32: Int32Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, float32: Float32Array };
// 정본 §4.2 '메타데이터 키'
const META_KEYS = ['schema', 'source', 'seatCount', 'sectionCount', 'saleStart', 'seed', 'generatorVersion', 'loaderRunId', 'eventId', 'caseId', 'windowFromMs', 'windowToMs', 'snapshotVersion'];
const NO_SEAT_VALUE = 0xffffffff;
const BYTES_PER_ROW = 39; // 정본 §3.4: 열 16개를 더하면 행당 39바이트

// 좌석 1,000·2분(계획 §17.4). 시험 값은 프리셋 상수와 다르게 고른다.
const SMALL = { seats: 1_000, sectionCount: 3, queueSize: 2_500, windowMs: 120_000, botRatio: 0.3 };
const smallParams = (overrides = {}) => ({ ...defaultParams('concert', 'fx-t1-file'), ...SMALL, ...overrides });

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const ascii = (bytes) => String.fromCharCode(...bytes);
const headOf = (bytes) => ascii(bytes.subarray(0, 6));
const tailOf = (bytes) => ascii(bytes.subarray(bytes.byteLength - 6));

/** 받은 바이트를 화면과 같은 차례로 연다: IPC 해독 → 파일 검증(연 길 포함). 거절이면 Reject, 통과면 Accepted와 해독 결과 */
function openFile(bytes, openedSource, fileName = 'scenario.arrow') {
  const decoded = decodeArrowIpc(bytes, { byteLength: bytes.byteLength, head: headOf(bytes), tail: tailOf(bytes) });
  if (!decoded.ok) return { result: decoded.reject, file: null };
  const result = validateFile({
    meta: decoded.file.meta,
    schema: decoded.file.schema,
    columns: decoded.file.columns,
    envelope: { fileName, byteLength: bytes.byteLength, magicHead: headOf(bytes), magicTail: tailOf(bytes) },
    openedSource,
  });
  return { result, file: decoded.file };
}

function columnsOf(rows) {
  const columns = {};
  for (const [name, type] of CANON_COLUMNS) columns[name] = new ARRAY_OF[type](rows.length);
  rows.forEach((row, i) => {
    for (const [name] of CANON_COLUMNS) {
      const fallback = name === 'seat' ? NO_SEAT_VALUE : name === 'entropy' ? Number.NaN : 0;
      columns[name][i] = row[name] ?? fallback;
    }
  });
  return columns;
}

function assertSameColumns(actual, expected, label) {
  for (const [name] of CANON_COLUMNS) {
    assert.equal(actual[name].length, expected[name].length, `${label}: ${name} 행 수`);
    for (let i = 0; i < expected[name].length; i += 1) {
      const a = actual[name][i];
      const e = expected[name][i];
      if (Number.isNaN(e)) assert.ok(Number.isNaN(a), `${label}: ${name}[${i}]는 NaN이어야 한다(받은 값 ${a})`);
      else assert.equal(a, e, `${label}: ${name}[${i}]`);
    }
  }
}

/** 파일의 스키마 메타데이터를 apache-arrow로 직접 읽는다(해독기와 따로) */
function rawMetadata(bytes) {
  const table = tableFromIPC(bytes);
  return Object.fromEntries(table.schema.metadata);
}

test('FX-T1 ⑨ 같은 시드·매개변수·판의 시나리오 파일은 SHA-256이 같고, 시드·좌석 수·판이 다르면 다르다', () => {
  const scenario = generateScenario(smallParams());
  const first = encodeScenarioFile(scenario);
  const second = encodeScenarioFile(generateScenario(smallParams()));
  assert.ok(first instanceof Uint8Array, '바이트 배열이어야 한다');
  assert.ok(scenario.columns.t_ms.length > 0, '사건이 있는 시나리오여야 한다');
  assert.ok(first.byteLength >= scenario.columns.t_ms.length * BYTES_PER_ROW, '몸통이 행 수 × 39바이트보다 작다(압축했거나 빠졌다)');
  assert.equal(headOf(first), 'ARROW1', '앞 매직');
  assert.equal(tailOf(first), 'ARROW1', '뒤 매직');
  assert.equal(sha256(second), sha256(first), '같은 시드·매개변수·판이면 같은 SHA-256');
  assert.deepEqual(second, first);

  const base = sha256(first);
  const otherSeed = encodeScenarioFile(generateScenario(smallParams({ seed: 'fx-t1-file-b' })));
  const otherSeats = encodeScenarioFile(generateScenario(smallParams({ seats: 1_001 })));
  // 생성기는 판 2만 받으므로 같은 열에 판만 두 자리(10)로 바꾼 메타로 본다(판 번호를 글로 견주는 결함도 잡는다)
  const otherVersion = encodeScenarioFile({ ...scenario, meta: { ...scenario.meta, generatorVersion: 10 } });
  assert.notEqual(sha256(otherSeed), base, '시드가 다르면 다르다');
  assert.notEqual(sha256(otherSeats), base, '좌석 수가 다르면 다르다');
  assert.notEqual(sha256(otherVersion), base, '생성기 판이 다르면 다르다');

  // 해시를 잰 바이트가 실제 시나리오 파일인가: 시험·시연 빌드의 연 길에서 열려 열·메타가 원본과 같다
  const opened = openFile(first, 'SYNTHETIC');
  assert.equal(opened.result.ok, true, opened.result.ok ? '' : `${opened.result.code}: ${opened.result.message}`);
  assert.equal(opened.result.dropped, 0);
  assert.equal(opened.result.kept, scenario.columns.t_ms.length);
  assertSameColumns(opened.file.columns, scenario.columns, '시나리오');
  for (const key of ['schema', 'source', 'seatCount', 'sectionCount', 'saleStart', 'seed', 'generatorVersion', 'windowToMs']) {
    assert.equal(opened.file.meta[key], scenario.meta[key], `메타 ${key}`);
  }
  assert.equal(opened.file.meta.schema, 'peaket-forensics-v2');
  assert.equal(opened.file.meta.source, 'SYNTHETIC');
  assert.equal(opened.file.meta.seed, 'fx-t1-file');
  assert.equal(opened.file.meta.seatCount, 1_000);
  assert.equal(opened.file.meta.sectionCount, 3);
  assert.equal(rawMetadata(otherVersion).generatorVersion, '10', '판은 십진 정수 문자열');
  // 2분 시나리오의 창 끝이 파일에 실려야 30분 창으로 열리지 않는다(TR2-02)
  assert.equal(opened.file.meta.windowToMs, 120_000);
  assert.equal(rawMetadata(first).windowToMs, '120000');
});

// 정본 §4.2·§4.3 경계를 담은 열: 엔트로피 NaN, 좌석 없음(0xFFFFFFFF), 세션 2^31·0xFFFFFFFF, 로비 10분 앞(−600,000)과 창 끝(30분), 좌석·구역 상한 − 1
const SEATS = 2_400;
const SECTIONS = 3;
const EDGE_ROWS = [
  { t_ms: -600_000, kind: 7, session: 0xffffffff },
  { t_ms: -1, kind: 1, session: 0xffffffff, entropy: 1.25 },
  { t_ms: 0, kind: 2, seat: SEATS - 1, section: SECTIONS - 1, session: 7, result: RESULT.HELD, retry: 2, latency_ms: 65_535, first_hold_ms: 0xffffffff, entropy: 0.5, net_type: NET_TYPE.HOSTING, asn: 64_512, device_group: 0xfffffffe, bot_tier: 3 },
  { t_ms: 0, kind: 3, seat: SEATS - 1, section: SECTIONS - 1, session: 7 },
  { t_ms: 1_799_999, kind: 2, seat: 0, section: 0, session: 2_147_483_648, result: RESULT.HELD, bot_tier: 1 },
  { t_ms: 1_800_000, kind: 4, seat: 0, section: 0, session: 2_147_483_648, bot_tier: 1 },
];
const SEED_META = {
  schema: 'peaket-forensics-v2',
  source: 'SYNTHETIC',
  seatCount: SEATS,
  sectionCount: SECTIONS,
  saleStart: '2026-12-04T10:00:00.000Z',
  seed: 'edge-seed',
  generatorVersion: 10,
};
// 창·사건·고정 판 키를 쓰는 길(정본 §4.2 '메타데이터 키', TR2-02). 조사 원천 칸 규칙: 봇 등급 0, 묶음 밖 행은 기기·망·행동 칸이 빈다
const INV_ROWS = [
  { t_ms: -600_000, kind: 7, session: 0xffffffff },
  { t_ms: 0, kind: 1, session: 0xffffffff },
  { t_ms: 60_000, kind: 2, seat: SEATS - 1, section: SECTIONS - 1, session: 5, result: RESULT.HELD, member: 1, post_seat: 1, entropy: 0.75, net_type: NET_TYPE.HOSTING, asn: 64_512, device_group: 9 },
  { t_ms: 120_000, kind: 3, seat: SEATS - 1, section: SECTIONS - 1, session: 5, member: 1 },
];
const INV_META = {
  schema: 'peaket-forensics-v2',
  source: 'INVESTIGATION',
  seatCount: SEATS,
  sectionCount: SECTIONS,
  saleStart: '2026-12-04T10:00:00.000Z',
  eventId: '0193a7f0-0000-7000-8000-000000000002',
  caseId: '11111111-1111-7111-8111-111111111111',
  windowFromMs: -600_000,
  windowToMs: 120_000,
  snapshotVersion: 'v10',
};
const LOADER_META = {
  schema: 'peaket-forensics-v2',
  source: 'SYNTHETIC',
  seatCount: SEATS,
  sectionCount: SECTIONS,
  saleStart: '2026-12-04T10:00:00.000Z',
  loaderRunId: 'run-2026.12.04_a',
  eventId: '0193a7f0-0000-7000-8000-000000000001',
};

test('FX-T2 ⑩ [ASVS v5.0.0-1.5.2] 실물 시나리오 파일은 decodeArrowIpc와 validateFile(SYNTHETIC 연 길)을 통과하고 열 16·메타 값이 원본과 같다', () => {
  const SOURCES = ['SYNTHETIC', 'RESEARCH', 'INVESTIGATION'];
  for (const [label, meta, rows, rawExpected] of [
    ['시드·판', SEED_META, EDGE_ROWS, { schema: 'peaket-forensics-v2', source: 'SYNTHETIC', seatCount: '2400', sectionCount: '3', saleStart: '2026-12-04T10:00:00.000Z', seed: 'edge-seed', generatorVersion: '10' }],
    ['부하 시험 실행 ID', LOADER_META, EDGE_ROWS, { schema: 'peaket-forensics-v2', source: 'SYNTHETIC', seatCount: '2400', sectionCount: '3', saleStart: '2026-12-04T10:00:00.000Z', loaderRunId: 'run-2026.12.04_a', eventId: '0193a7f0-0000-7000-8000-000000000001' }],
    [
      '창·사건·고정 판(조사)',
      INV_META,
      INV_ROWS,
      { schema: 'peaket-forensics-v2', source: 'INVESTIGATION', seatCount: '2400', sectionCount: '3', saleStart: '2026-12-04T10:00:00.000Z', eventId: '0193a7f0-0000-7000-8000-000000000002', caseId: '11111111-1111-7111-8111-111111111111', windowFromMs: '-600000', windowToMs: '120000', snapshotVersion: 'v10' },
    ],
  ]) {
    const columns = columnsOf(rows);
    const bytes = encodeReplayFile(meta, columns);
    assert.equal(headOf(bytes), 'ARROW1', `${label}: 앞 매직`);
    assert.equal(tailOf(bytes), 'ARROW1', `${label}: 뒤 매직`);

    // 메타데이터 키는 정본 이름, 수는 십진 정수 문자열, 없는 값의 키는 쓰지 않는다
    assert.deepEqual(rawMetadata(bytes), rawExpected, `${label}: 스키마 메타데이터`);
    // 스키마는 정본 열 16개의 이름·형·차례, 사전 열 없음
    const table = tableFromIPC(bytes);
    assert.deepEqual(
      table.schema.fields.map((f) => `${f.name}:${String(f.type)}:${f.type instanceof Dictionary}`),
      CANON_COLUMNS.map(([name, type]) => `${name}:${type[0].toUpperCase()}${type.slice(1)}:false`),
      `${label}: 열 이름·형·차례`,
    );
    assert.equal(table.numRows, rows.length, `${label}: 행 수`);

    const opened = openFile(bytes, meta.source);
    assert.equal(opened.result.ok, true, opened.result.ok ? '' : `${label}: ${opened.result.code} ${opened.result.message}`);
    assert.equal(opened.result.rowCount, rows.length, label);
    assert.equal(opened.result.dropped, 0, label);
    assertSameColumns(opened.file.columns, columns, label);
    for (const key of META_KEYS) assert.equal(opened.file.meta[key], meta[key], `${label}: 메타 ${key}`);

    // 연 길과 원천이 다르면 거절(정본 §4.2 마지막 줄, §6.6)
    for (const other of SOURCES.filter((source) => source !== meta.source)) {
      const mismatch = openFile(bytes, other).result;
      assert.equal(mismatch.ok, false, `${label}: ${other} 연 길`);
      assert.equal(mismatch.code, 'source-mismatch', `${label}: ${other} 연 길`);
    }
  }

  // 생성기가 만든 실물 파일도 같은 길로 열리고, 몸통은 압축하지 않았다(행당 39바이트 하한)
  const scenario = generateScenario(smallParams({ seed: 'fx-t2-real' }));
  const bytes = encodeScenarioFile(scenario);
  assert.ok(bytes.byteLength >= scenario.columns.t_ms.length * BYTES_PER_ROW, '무압축 하한보다 작다');
  const opened = openFile(bytes, 'SYNTHETIC');
  assert.equal(opened.result.ok, true, opened.result.ok ? '' : `${opened.result.code} ${opened.result.message}`);
  assert.equal(opened.result.dropped, 0);
  assertSameColumns(opened.file.columns, scenario.columns, '생성기 파일');
  const research = openFile(bytes, 'RESEARCH').result;
  assert.equal(research.ok, false);
  assert.equal(research.code, 'source-mismatch');

  // 쓰기 함수는 검증이 거절할 메타나 길이가 다른 열로 파일을 만들지 않는다(계획 §17.3, TR2-05)
  const edge = columnsOf(EDGE_ROWS);
  for (const [label, badMeta] of [
    ['좌석 수 999(정본 §4.3 아래 경계 밖)', { ...SEED_META, seatCount: 999 }],
    ['좌석 수 100,001(위 경계 밖)', { ...SEED_META, seatCount: 100_001 }],
    ['스키마 이름 v1', { ...SEED_META, schema: 'peaket-forensics-v1' }],
    ['합성 원천에 시드·실행 ID 둘 다 없음', { ...SEED_META, seed: undefined, generatorVersion: undefined }],
  ]) {
    assert.throws(() => encodeReplayFile(badMeta, edge), RangeError, `${label}: 거절해야 한다`);
  }
  // 경계 안쪽(1,000·100,000석)은 만든다: 위 거절이 다른 까닭(예: 열)으로 난 것이 아님을 대조한다
  const fewSeats = columnsOf(EDGE_ROWS.map((row) => (row.seat === undefined ? row : { ...row, seat: row.seat === SEATS - 1 ? 999 : row.seat })));
  assert.equal(headOf(encodeReplayFile({ ...SEED_META, seatCount: 1_000 }, fewSeats)), 'ARROW1');
  assert.equal(headOf(encodeReplayFile({ ...SEED_META, seatCount: 100_000 }, edge)), 'ARROW1');
  const ragged = { ...edge, kind: edge.kind.subarray(0, EDGE_ROWS.length - 1) };
  assert.throws(() => encodeReplayFile(SEED_META, ragged), RangeError, '길이가 다른 열을 받았다');
});

// ── FX-T2 ⑪: 쓰기 함수와 따로 만든 실물 .arrow ──

const ARROW_TYPE = { int32: () => new Int32(), uint8: () => new Uint8(), uint16: () => new Uint16(), uint32: () => new Uint32(), float32: () => new Float32() };
const VALID_META = { schema: 'peaket-forensics-v2', source: 'SYNTHETIC', seatCount: '1500', sectionCount: '2', saleStart: '2026-12-04T10:00:00.000Z', seed: 'raw-seed', generatorVersion: '2' };
const RAW_ROWS = [
  { t_ms: -600_000, kind: 7, session: 1 },
  { t_ms: 0, kind: 1, session: 1 },
  { t_ms: 1_000, kind: 2, seat: 1_499, section: 1, session: 1, result: RESULT.HELD },
];

/**
 * 열 정의 목록으로 Arrow IPC 파일 바이트를 만든다. 열 정의: { name, type, values?, dictionary? }
 * values가 없으면 RAW_ROWS에서 그 이름의 값을 쓴다.
 */
function buildArrow(columnDefs, metadata = VALID_META) {
  const n = RAW_ROWS.length;
  const fields = [];
  const children = [];
  for (const def of columnDefs) {
    const values =
      def.values ??
      RAW_ROWS.map((row) => row[def.name] ?? (def.name === 'seat' ? NO_SEAT_VALUE : def.name === 'entropy' ? Number.NaN : 0));
    if (def.dictionary) {
      // 사전 열: 값 표(kind 값들)와 그 칸 번호
      const dictValues = [...new Set(values)];
      const dictType = new Dictionary(def.type(), new Int32());
      fields.push(new Field(def.name, dictType, false));
      children.push(
        makeData({
          type: dictType,
          length: n,
          nullCount: 0,
          data: Int32Array.from(values.map((v) => dictValues.indexOf(v))),
          dictionary: makeVector(makeData({ type: def.type(), length: dictValues.length, nullCount: 0, data: def.array.from(dictValues) })),
        }),
      );
      continue;
    }
    const type = def.type();
    fields.push(new Field(def.name, type, false));
    children.push(makeData({ type, length: n, nullCount: 0, data: def.array.from(values) }));
  }
  const schema = new Schema(fields, new Map(Object.entries(metadata)));
  const struct = makeData({ type: new Struct(fields), length: n, nullCount: 0, children });
  return tableToIPC(new Table([new RecordBatch(schema, struct)]), 'file');
}

const canonDefs = () => CANON_COLUMNS.map(([name, type]) => ({ name, type: ARROW_TYPE[type], array: ARRAY_OF[type] }));
const replaceDef = (name, def) => canonDefs().map((d) => (d.name === name ? { ...d, ...def } : d));

test('FX-T2 ⑪ [ASVS v5.0.0-1.5.2·5.2.2] 실물 .arrow의 사전 열·모르는 열·열 순서·열 형·스키마 이름이 다르거나 꼬리 매직이 잘리면 거절한다', () => {
  // 대조군: 같은 만들기 함수로 정본대로 만든 파일은 열린다(만들기 함수가 깨져 모두 거절되는 거짓 통과를 막는다)
  const valid = buildArrow(canonDefs());
  const control = openFile(valid, 'SYNTHETIC');
  assert.equal(control.result.ok, true, control.result.ok ? '' : `대조군: ${control.result.code} ${control.result.message}`);
  assert.equal(control.result.rowCount, RAW_ROWS.length);
  assert.equal(control.result.dropped, 0);

  const swapped = canonDefs();
  [swapped[0], swapped[1]] = [swapped[1], swapped[0]];

  const truncated = valid.slice(0, valid.byteLength - 6);
  const wrongTail = valid.slice();
  wrongTail.set([65, 82, 82, 79, 87, 48], wrongTail.byteLength - 6); // 'ARROW0'

  const cases = [
    // 사전 열은 정본 열 형과 다르게 읽혀 열 검사나 사전 검사에서 거절된다(어느 쪽이든 그리지 않는다)
    ['사전 열(kind)', buildArrow(replaceDef('kind', { dictionary: true })), ['schema-dictionary', 'schema-columns']],
    ['모르는 열(끝에 하나 더)', buildArrow([...canonDefs(), { name: 'account_id', type: () => new Uint32(), array: Uint32Array, values: [1, 2, 3] }]), ['schema-columns']],
    ['모르는 열 이름(seat 대신 seat_no)', buildArrow(replaceDef('seat', { name: 'seat_no' })), ['schema-columns']],
    ['열 순서(t_ms·kind 바뀜)', buildArrow(swapped), ['schema-columns']],
    ['열 형(seat가 int32)', buildArrow(replaceDef('seat', { type: () => new Int32(), array: Int32Array, values: [-1, -1, 1_499] })), ['schema-columns']],
    ['열 형(entropy가 float64)', buildArrow(replaceDef('entropy', { type: () => new Float64(), array: Float64Array })), ['schema-columns']],
    ['스키마 이름(v1)', buildArrow(canonDefs(), { ...VALID_META, schema: 'peaket-forensics-v1' }), ['meta']],
    ['스키마 이름 없음', buildArrow(canonDefs(), Object.fromEntries(Object.entries(VALID_META).filter(([k]) => k !== 'schema'))), ['meta']],
    ['꼬리 매직 잘림', truncated, ['arrow-ipc']],
    ['꼬리 매직 바뀜(ARROW0)', wrongTail, ['magic']],
  ];
  for (const [label, bytes, codes] of cases) {
    const { result } = openFile(bytes, 'SYNTHETIC');
    assert.equal(result.ok, false, `${label}: 거절해야 한다`);
    assert.ok(codes.includes(result.code), `${label}: 거절 코드 ${result.code}가 ${codes.join('·')}가 아니다`);
  }
});

// ── FX-T2 ⑫: 몸통을 압축한 실물 .arrow ──

const REPLAY_FIXTURES = new URL('../../../entities/replay/model/fixtures/', import.meta.url);

/** 시험 파일 바이트를 브라우저 File 모양으로 감싼다. 이름은 .arrow로 붙여 확장자 검사를 지나게 한다 */
function pickedFixture(name) {
  const bytes = readFileSync(new URL(name, REPLAY_FIXTURES));
  return {
    name: name.replace(/\.ipc$/, '.arrow'),
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

test('FX-T2 ⑫ [ASVS v5.0.0-5.2.3] 몸통을 압축한 실물 .arrow 파일은 파일 거절이고 아무것도 그리지 않는다', async () => {
  // 대조군: 같은 행을 무압축으로 담은 실물 파일은 같은 길로 열린다(거절이 압축 밖의 까닭에서 오는 거짓 통과를 막는다)
  const control = await loadScenarioFile(pickedFixture('replay-synthetic.ipc'));
  assert.equal(control.ok, true, control.ok ? '' : `대조군: ${control.code} ${control.reason}`);
  assert.equal(control.session.rowCount, 6);

  // LZ4_FRAME·ZSTD 몸통. 조사 원천 파일은 원천 대조(⑤)보다 해독(④)에서 먼저 닫혀야 한다(정본 §4.2 차례)
  for (const name of ['replay-synthetic-lz4.ipc', 'replay-synthetic-zstd.ipc', 'replay-investigation-zstd.ipc']) {
    const loaded = await loadScenarioFile(pickedFixture(name));
    assert.equal(loaded.ok, false, `${name}: 압축 몸통 파일이 열렸다`);
    assert.equal(loaded.code, 'arrow-ipc', `${name}: 거절 코드 ${loaded.code}`);
    assert.match(loaded.reason, /압축/, `${name}: 거절 이유가 압축 때문임을 알리지 않는다(${loaded.reason})`);
    assert.match(loaded.reason, /아무것도 그리지 않았습니다$/, name);
    assert.equal('session' in loaded, false, `${name}: 거절인데 재생 세션을 냈다`);
  }
});
