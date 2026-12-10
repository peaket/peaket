// F-04-17 남은 몫(LCH-220): 시험·시연 빌드의 [이 시나리오 내려받기]·[파일 불러오기] 시험.
// 정본: docs/features/forensic-replay.md §2.1 '시험·시연 빌드의 파일 단추'·§2.2 '파일 거절'·§3.2·§4.2·§4.3·§5.3·§5.4,
// docs/security/asvs/forensic-replay.md(v5.0.0-1.1.1·1.5.2·5.2.1·5.2.2·5.4.2·14.3.3). 계획 docs/review/plans/F-04-17.md §16.4·§16.5.
// 단언 값(크기 상한 200 × 1024 × 1024바이트, 파일 이름 꼴, 이유 문구 = §4.2 규칙 문구 + "아무것도 그리지 않았습니다")은
// 정본·계획에서 옮겨 적고 구현 상수를 가져오지 않는다. 시험 입력 파일은 이미 있는 쓰기 함수(replay-file.ts)로 만든다.
// 새 모듈(scenario-file-io.ts)이 아직 없으면 파일 단위가 아니라 시험마다 단언으로 실패하게 동적 import를 null로 받는다(architecture §8.6 4의 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { encodeReplayFile, encodeScenarioFile } from './replay-file.ts';
import { defaultParams, generateScenario } from './scenario.ts';
import { RESULT } from './events.ts';
import { decodeArrowIpc } from '../replay/arrow-ipc.ts';

async function load() {
  try {
    return await import('./scenario-file-io.ts');
  } catch {
    return null;
  }
}

const io = await load();

function need(name) {
  assert.ok(io, '시험·시연 파일 모듈(src/lib/forensics/scenario-file-io.ts)이 없다');
  assert.equal(typeof io[name], 'function', `${name}이 없다`);
  return io[name];
}

// 정본 §4.3 파일 크기 200MB [가정]. F-04-16 이래 코드·시험이 같이 쓰는 단위(계획 §16.4)
const MAX_BYTES = 200 * 1024 * 1024;
const NOTHING = '아무것도 그리지 않았습니다';
// 이유 한 줄 = §4.2 규칙 문구 + ". 아무것도 그리지 않았습니다"(정본 §2.2 '파일 거절', 계획 §16.4)
const REASON = {
  size: `파일 크기가 200MB를 넘습니다. ${NOTHING}`,
  extension: `확장자가 .arrow가 아닙니다. ${NOTHING}`,
  magic: `앞뒤 매직 ARROW1이 없습니다. ${NOTHING}`,
  arrowIpc: `Arrow 파일을 해독하지 못했습니다. ${NOTHING}`,
  mismatch: `파일 원천이 연 길과 다릅니다. ${NOTHING}`,
};
// 정본 §5.3: peaket-forensics-<프리셋>-<시드>.arrow, 시드의 영문·숫자·하이픈 밖 글자는 하이픈(ASVS 5.4.2)
const FILE_NAME = /^[A-Za-z0-9-]+\.arrow$/;
const SALE_START = '2026-11-28T09:00:00.000Z';
// 정본 §4.1 사건 종류 값
const KIND = { ADMIT: 1, HOLD_TRY: 2, QUEUE_ENTER: 7 };
// 정본 §4.2 열 표(이름·형·차례)
const CANON_COLUMNS = [
  ['t_ms', Int32Array],
  ['kind', Uint8Array],
  ['seat', Uint32Array],
  ['section', Uint16Array],
  ['session', Uint32Array],
  ['result', Uint8Array],
  ['retry', Uint8Array],
  ['latency_ms', Uint16Array],
  ['first_hold_ms', Uint32Array],
  ['entropy', Float32Array],
  ['net_type', Uint8Array],
  ['asn', Uint32Array],
  ['device_group', Uint32Array],
  ['bot_tier', Uint8Array],
  ['member', Uint8Array],
  ['post_seat', Uint8Array],
];
const NO_SEAT = 0xffffffff;
// F-04-9 시험의 작은 매개변수(계획 §16.4 ④). 프리셋 상수와 다른 값이다
const SMALL = { seats: 1_000, sectionCount: 3, queueSize: 2_500, windowMs: 120_000, botRatio: 0.3 };

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const utf8 = (text) => new TextEncoder().encode(text);
const ascii = (bytes) => String.fromCharCode(...bytes);

function columnsOf(rows) {
  const columns = {};
  for (const [name, Type] of CANON_COLUMNS) columns[name] = new Type(rows.length);
  rows.forEach((row, i) => {
    for (const [name] of CANON_COLUMNS) {
      const fallback = name === 'seat' ? NO_SEAT : name === 'entropy' ? Number.NaN : 0;
      columns[name][i] = row[name] ?? fallback;
    }
  });
  return columns;
}

/**
 * 브라우저 File의 바깥 모양(이름·크기·arrayBuffer)만 흉내 낸 고른 파일. 업무 로직이 아니라 브라우저 경계다.
 * arrayBuffer를 부른 수를 센다(정본 §4.2: 확장자·크기는 바이트를 읽기 전에 거절).
 */
function picked(name, bytes, { size = bytes.byteLength } = {}) {
  let reads = 0;
  const buffers = [];
  return {
    name,
    size,
    async arrayBuffer() {
      reads += 1;
      const copy = bytes.slice().buffer;
      buffers.push(copy);
      return copy;
    },
    get reads() {
      return reads;
    },
    get buffers() {
      return buffers;
    },
  };
}

function assertRejected(result, code, label) {
  assert.equal(result.ok, false, `${label}: 거절이어야 한다`);
  assert.equal(result.code, code, `${label}: 코드`);
  assert.equal('session' in result, false, `${label}: 거절이면 재생 세션을 내지 않는다`);
}

const SRC = (...parts) => resolve(process.cwd(), 'src', ...parts);

function source(path) {
  assert.ok(existsSync(path), `${path}이 없다`);
  return readFileSync(path, 'utf8');
}

/** 주석을 지운다(설명 글에 든 단추 이름·낱말을 코드로 읽지 않게). 문자열 안의 '//'(주소)는 남긴다 */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\w])\/\/.*$/gm, '$1');
}

/** 글 text를 담은 <button …> 여는 태그부터 그 글 앞까지. 그 사이에 </button>이 있으면 단추 안의 글이 아니다 */
function buttonsWithText(code, text, file) {
  const out = [];
  let at = code.indexOf(text);
  assert.ok(at >= 0, `${file}에 '${text}'가 없다`);
  while (at >= 0) {
    const open = code.lastIndexOf('<button', at);
    assert.ok(open >= 0, `${file}의 '${text}'가 단추 안에 없다`);
    const part = code.slice(open, at);
    assert.ok(!part.includes('</button>'), `${file}의 '${text}'가 단추 안에 없다`);
    out.push(part);
    at = code.indexOf(text, at + text.length);
  }
  return out;
}

const smallScenario = () => generateScenario({ ...defaultParams('concert', 'fx-220-small'), ...SMALL });

test('LCH-220 ① [ASVS v5.0.0-5.4.2] [이 시나리오 내려받기]는 머리의 프리셋·시드로 정본 §5.3 파일을 내고 이름은 영문·숫자·하이픈과 .arrow뿐이다', () => {
  const boardPreset = need('boardPreset');
  const scenarioFileName = need('scenarioFileName');
  const scenarioDownload = need('scenarioDownload');

  // 머리 칩이 보이는 프리셋(정본 §5.1 차례, 계획 §16.2 2): 스포츠·사람 흉내 상태만 그 프리셋이고 나머지 상태는 인기 콘서트다
  for (const state of ['재생', '시나리오 고르기', '일시정지', '후보 고름', '파일 거절', '']) {
    assert.equal(boardPreset(state), 'concert', `상태 '${state}'의 프리셋`);
  }
  assert.equal(boardPreset('스포츠 플레이오프 오픈'), 'sports');
  assert.equal(boardPreset('사람 흉내 봇 · 후보 고름'), 'mimic');

  // 파일 이름(정본 §5.3)
  assert.equal(scenarioFileName('concert', '20261021'), 'peaket-forensics-concert-20261021.arrow');
  assert.equal(scenarioFileName('mimic', 'a.b_c'), 'peaket-forensics-mimic-a-b-c.arrow');
  assert.equal(scenarioFileName('sports', '../x'), 'peaket-forensics-sports----x.arrow', '경로 글자도 하이픈이 된다');
  for (const name of [scenarioFileName('concert', '20261021'), scenarioFileName('mimic', 'a.b_c'), scenarioFileName('sports', '../x')]) {
    assert.match(name, FILE_NAME);
  }

  // 내려받는 바이트 = 생성기 시나리오 파일(정본 §5.3, FX-T1의 SHA-256 대상)
  const got = scenarioDownload('sports', 'fx-220');
  assert.equal(got.ok, true, got.ok ? '' : `거절됨: ${got.message}`);
  assert.equal(got.name, 'peaket-forensics-sports-fx-220.arrow');
  assert.match(got.name, FILE_NAME);
  assert.ok(got.bytes instanceof Uint8Array, '바이트 배열이어야 한다');
  const expected = encodeScenarioFile(generateScenario(defaultParams('sports', 'fx-220')));
  assert.equal(got.bytes.byteLength, expected.byteLength, '바이트 길이');
  assert.equal(sha256(got.bytes), sha256(expected), '같은 프리셋·시드면 생성기 파일과 SHA-256이 같다');
  const head = ascii(got.bytes.subarray(0, 6));
  const tail = ascii(got.bytes.subarray(got.bytes.byteLength - 6));
  const decoded = decodeArrowIpc(got.bytes, { byteLength: got.bytes.byteLength, head, tail });
  assert.equal(decoded.ok, true, '내려받은 파일이 해독되지 않는다');
  assert.equal(decoded.file.meta.seed, 'fx-220', '파일 메타의 시드');
  assert.equal(decoded.file.meta.source, 'SYNTHETIC');

  // 시드 꼴(정본 §2.1: 영문·숫자·._- 1~64자). 경계 양쪽: 64자는 받고 65자·빈 글·공백·한글은 만들지 않는다
  const seed64 = 'A1._-'.repeat(13).slice(0, 64);
  assert.equal(seed64.length, 64);
  const long = scenarioDownload('mimic', seed64);
  assert.equal(long.ok, true, long.ok ? '' : `64자 시드가 거절됨: ${long.message}`);
  assert.equal(long.name, `peaket-forensics-mimic-${seed64.replace(/[._]/g, '-')}.arrow`);
  assert.match(long.name, FILE_NAME);
  assert.ok(long.bytes.byteLength > 0);
  for (const seed of ['', 'a b', 'a'.repeat(65), '시드']) {
    const bad = scenarioDownload('concert', seed);
    assert.equal(bad.ok, false, `시드 ${JSON.stringify(seed)}는 만들지 않는다`);
    assert.equal('bytes' in bad, false, `시드 ${JSON.stringify(seed)}: 바이트가 없어야 한다`);
    assert.equal('name' in bad, false, `시드 ${JSON.stringify(seed)}: 파일 이름이 없어야 한다`);
    assert.match(bad.message, /시드/, `시드 ${JSON.stringify(seed)}: 생성기의 시드 문구`);
  }
});

test('LCH-220 ② [ASVS v5.0.0-5.2.1·5.2.2] [파일 불러오기]는 확장자와 200MB를 바이트를 읽기 전에 거절한다', async () => {
  const loadScenarioFile = need('loadScenarioFile');
  const notArrow = utf8('this is not an arrow file at all');

  // 크기 경계 양쪽(계획 §16.7 1)
  const over = picked('big.arrow', notArrow, { size: MAX_BYTES + 1 });
  const overResult = await loadScenarioFile(over);
  assertRejected(overResult, 'size', '200MB + 1바이트');
  assert.equal(overResult.reason, REASON.size);
  assert.equal(over.reads, 0, '200MB를 넘는 파일의 바이트를 읽었다');

  const edge = picked('edge.arrow', notArrow, { size: MAX_BYTES });
  const edgeResult = await loadScenarioFile(edge);
  assert.equal(edge.reads, 1, '정확히 200MB인 파일은 읽기 전 검사를 지나 한 번 읽어야 한다');
  assertRejected(edgeResult, 'magic', '200MB(읽은 바이트는 글)');

  // 0 이상 정수가 아닌 크기도 읽지 않는다(계획 §16.5)
  for (const size of [-1, 1.5]) {
    const odd = picked('odd.arrow', notArrow, { size });
    const result = await loadScenarioFile(odd);
    assertRejected(result, 'size', `크기 ${size}`);
    assert.equal(odd.reads, 0, `크기 ${size}인 파일의 바이트를 읽었다`);
  }

  // 확장자(계획 §16.7 2): .arrow만 받고 대소문자는 가리지 않는다. accept는 거름일 뿐이라 막는 것은 코드다
  for (const name of ['x.ipc', 'x.arrow.zip', 'x', 'x.txt']) {
    const file = picked(name, notArrow);
    const result = await loadScenarioFile(file);
    assertRejected(result, 'extension', name);
    assert.equal(result.reason, REASON.extension, `${name}: 이유`);
    assert.equal(file.reads, 0, `${name}: 바이트를 읽었다`);
  }
  const upper = picked('X.ARROW', notArrow);
  const upperResult = await loadScenarioFile(upper);
  assert.equal(upper.reads, 1, 'X.ARROW는 확장자 검사를 지나야 한다');
  assertRejected(upperResult, 'magic', 'X.ARROW(읽은 바이트는 글)');
});

test('LCH-220 ③ [ASVS v5.0.0-1.5.2] 매직 없음·짧은 파일·깨진 IPC·연구 원천·원천별 칸 규칙 위반은 그 까닭 한 줄로 거절하고 세션을 내지 않는다', async () => {
  const loadScenarioFile = need('loadScenarioFile');
  const good = encodeScenarioFile(smallScenario());
  const research = encodeReplayFile(
    { schema: 'peaket-forensics-v2', source: 'RESEARCH', seatCount: 1_000, sectionCount: 3, saleStart: SALE_START, eventId: 'evt-fx-220', windowFromMs: 0, windowToMs: 120_000 },
    columnsOf([]),
  );
  const investigation = encodeReplayFile(
    {
      schema: 'peaket-forensics-v2',
      source: 'INVESTIGATION',
      seatCount: 1_000,
      sectionCount: 3,
      saleStart: SALE_START,
      eventId: 'evt-fx-220',
      caseId: '11111111-1111-7111-8111-111111111111',
      windowFromMs: 0,
      windowToMs: 120_000,
      snapshotVersion: '3',
    },
    columnsOf([]),
  );
  const synthMeta = { schema: 'peaket-forensics-v2', source: 'SYNTHETIC', seatCount: 1_000, sectionCount: 3, saleStart: SALE_START, seed: 'fx-220-rule', generatorVersion: 2 };
  const holdRow = { t_ms: 1_000, kind: KIND.HOLD_TRY, seat: 7, section: 1, session: 0, result: RESULT.HELD };
  const withMember = encodeReplayFile(synthMeta, columnsOf([{ ...holdRow, member: 1 }]));
  const withPostSeat = encodeReplayFile(synthMeta, columnsOf([{ ...holdRow, post_seat: 1 }]));

  const exact = [
    { label: '글 바이트', name: 'broken.arrow', bytes: utf8('hello, this is plain text and not an arrow file'), code: 'magic', reason: REASON.magic },
    { label: '정상 파일 끝 1바이트를 자름', name: 'cut.arrow', bytes: good.slice(0, good.byteLength - 1), code: 'magic', reason: REASON.magic },
    {
      label: 'ARROW1 + 0바이트 20개 + ARROW1',
      name: 'hollow.arrow',
      bytes: new Uint8Array([...utf8('ARROW1'), ...new Uint8Array(20), ...utf8('ARROW1')]),
      code: 'arrow-ipc',
      reason: REASON.arrowIpc,
    },
    { label: '연구 원천 파일', name: 'research.arrow', bytes: research, code: 'source-mismatch', reason: REASON.mismatch },
    { label: '조사 원천 파일', name: 'investigation.arrow', bytes: investigation, code: 'source-mismatch', reason: REASON.mismatch },
  ];
  for (const c of exact) {
    const file = picked(c.name, c.bytes);
    const result = await loadScenarioFile(file);
    assertRejected(result, c.code, c.label);
    assert.equal(result.reason, c.reason, `${c.label}: 이유`);
    assert.equal(file.reads, 1, `${c.label}: 바이트를 한 번 읽는다`);
  }

  // 짧은 파일: 11바이트, 그리고 앞뒤 슬라이스가 모두 ARROW1인 6바이트(매직 검사만으로는 지나는 함정)
  const short = [
    { label: '11바이트', bytes: utf8('ARROW1ARROW') },
    { label: '6바이트 ARROW1', bytes: utf8('ARROW1') },
  ];
  for (const c of short) {
    const result = await loadScenarioFile(picked('short.arrow', c.bytes));
    assertRejected(result, 'magic', c.label);
    assert.ok(result.reason.startsWith('앞뒤 매직 ARROW1이 없습니다'), `${c.label}: 이유 ${result.reason}`);
    assert.ok(result.reason.endsWith(`. ${NOTHING}`), `${c.label}: 이유 끝 ${result.reason}`);
  }

  // 원천별 칸 규칙(정본 §4.2: 합성인데 member·post_seat가 0이 아님) — 목록 안의 두 칸을 모두 본다
  for (const [label, bytes] of [
    ['member 1인 합성 파일', withMember],
    ['post_seat 1인 합성 파일', withPostSeat],
  ]) {
    const result = await loadScenarioFile(picked('rule.arrow', bytes));
    assertRejected(result, 'source-rule', label);
    assert.ok(result.reason.endsWith(`. ${NOTHING}`), `${label}: 이유 끝 ${result.reason}`);
  }
});

test('LCH-220 ④ [ASVS v5.0.0-1.1.1] 통과한 합성 파일(시드·부하 시험 실행 ID·0행)은 바이트를 한 번 읽어 재생 세션을 낸다', async () => {
  // D4(계획 §16.3·§16.5): 재생 세션의 연 길은 OpenTarget 또는 null이다(null은 연 길이 없는 시험·시연 빌드, 정본 §3.2).
  // 형은 Node가 지우므로 선언을 읽고, 파일 모듈이 형 탈출로 null을 끼워 넣지 않는지 본다(형 검사 게이트가 나머지를 본다)
  const nullable = '(?:OpenTarget\\s*\\|\\s*null|null\\s*\\|\\s*OpenTarget)';
  const sessionCode = stripComments(source(SRC('lib', 'replay', 'session.ts')));
  const sessionShape = /interface\s+ReplaySession\s*\{([\s\S]*?)\n\}/.exec(sessionCode);
  assert.ok(sessionShape, 'session.ts에 ReplaySession이 없다');
  assert.match(sessionShape[1], new RegExp(`\\btarget\\s*:\\s*${nullable}`), 'ReplaySession.target이 null(연 길 없음)을 받지 않는다');
  assert.match(sessionCode, new RegExp(`function\\s+prepareReplay\\s*\\([^)]*\\btarget\\s*:\\s*${nullable}`), 'prepareReplay가 연 길 null을 받지 않는다');
  const loadScenarioFile = need('loadScenarioFile');
  const ioCode = stripComments(source(SRC('lib', 'forensics', 'scenario-file-io.ts')));
  assert.doesNotMatch(ioCode, /\bas\s+(?:never|any|unknown)\b|@ts-(?:ignore|expect-error|nocheck)/, 'scenario-file-io.ts가 형 탈출을 쓴다');

  const scenario = smallScenario();
  const seeded = encodeScenarioFile(scenario);
  // 부하 시험 기록 변환 파일(정본 §5.4): 원천 SYNTHETIC, 메타에 실행 ID, 대기열 사건만
  const loader = encodeReplayFile(
    { schema: 'peaket-forensics-v2', source: 'SYNTHETIC', seatCount: 1_000, sectionCount: 3, saleStart: SALE_START, loaderRunId: 'run-fx-220', eventId: 'evt-fx-220' },
    columnsOf([
      { t_ms: -5_000, kind: KIND.QUEUE_ENTER, session: 0 },
      { t_ms: -4_000, kind: KIND.QUEUE_ENTER, session: 1 },
      { t_ms: 1_000, kind: KIND.ADMIT, session: 0 },
      { t_ms: 2_000, kind: KIND.ADMIT, session: 1 },
    ]),
  );
  const empty = encodeReplayFile(
    { schema: 'peaket-forensics-v2', source: 'SYNTHETIC', seatCount: 1_000, sectionCount: 3, saleStart: SALE_START, seed: 'fx-220-empty', generatorVersion: 2 },
    columnsOf([]),
  );

  const cases = [
    { label: '시드 시나리오', name: 'peaket-forensics-concert-fx-220-small.arrow', bytes: seeded, rows: scenario.columns.t_ms.length, bounds: { fromMs: -600_000, toMs: 120_000 }, seed: 'fx-220-small' },
    // 시간창이 없는 합성 파일은 로비 10분 앞부터 판매 시작 뒤 30분까지다(정본 §4.2·§4.3)
    { label: '부하 시험 기록', name: 'loader.ARROW', bytes: loader, rows: 4, bounds: { fromMs: -600_000, toMs: 1_800_000 }, loaderRunId: 'run-fx-220' },
    { label: '0행', name: 'empty.arrow', bytes: empty, rows: 0, bounds: { fromMs: -600_000, toMs: 1_800_000 }, seed: 'fx-220-empty' },
  ];
  assert.ok(cases[0].rows > 0, '시드 시나리오에 사건이 있어야 한다');

  for (const c of cases) {
    const file = picked(c.name, c.bytes);
    const result = await loadScenarioFile(file);
    assert.equal(result.ok, true, result.ok ? '' : `${c.label}: ${result.code} ${result.reason}`);
    assert.equal(file.reads, 1, `${c.label}: 바이트를 한 번 읽는다`);
    const { session } = result;
    assert.equal(session.meta.source, 'SYNTHETIC', `${c.label}: 원천`);
    if (c.seed) assert.equal(session.meta.seed, c.seed, `${c.label}: 시드`);
    if (c.loaderRunId) assert.equal(session.meta.loaderRunId, c.loaderRunId, `${c.label}: 실행 ID`);
    assert.equal(session.target, null, `${c.label}: 시험·시연 빌드에는 연 길이 없다`);
    assert.equal(session.rowCount, c.rows, `${c.label}: 행 수`);
    assert.equal(session.kept + session.dropped, session.rowCount, `${c.label}: 남긴 수 + 버린 수`);
    assert.equal(session.columns.t_ms.length, session.kept, `${c.label}: 재생 열은 남긴 사건만`);
    assert.deepEqual({ fromMs: session.bounds.fromMs, toMs: session.bounds.toMs }, c.bounds, `${c.label}: 시간창`);

    // 받은 바이트는 함수 안에서만 쓰고 세션에 담지 않는다(계획 §16.5, ASVS 14.3)
    const received = file.buffers[0];
    const seen = new Set();
    const visit = (value, depth) => {
      if (value === null || typeof value !== 'object' || seen.has(value) || depth > 3) return;
      seen.add(value);
      assert.notEqual(value, received, `${c.label}: 세션이 받은 ArrayBuffer를 담는다`);
      if (ArrayBuffer.isView(value)) {
        assert.notEqual(value.buffer, received, `${c.label}: 세션이 받은 바이트 위의 보기를 담는다`);
        return;
      }
      for (const child of Object.values(value)) visit(child, depth + 1);
    };
    visit(session, 0);
  }
});

// 계획 §16.5: disabled={ctl.busy !== null}, 바쁜 쪽에만 aria-busy
const BUSY_DISABLED = /disabled=\{\s*ctl\.busy\s*!==?\s*null\s*\}/;
const busyMark = (kind) => new RegExp(`aria-busy=\\{[^}]*\\bctl\\.busy\\s*===?\\s*['"]${kind}['"][^}]*\\}`);
const handler = (name) => new RegExp(`onClick=\\{\\s*(?:ctl\\.${name}|\\(\\)\\s*=>\\s*(?:void\\s+)?ctl\\.${name}\\(\\))\\s*\\}`);

test('LCH-220 ⑤ 보드 d·t의 두 파일 단추가 처리기에 이어지고 숨긴 파일 입력은 .arrow 하나만 고르게 한다', () => {
  for (const board of ['board-d.tsx', 'board-t.tsx']) {
    const code = stripComments(source(SRC('screen', board)));
    // 만들거나 읽는 동안에는 두 파일 단추를 누를 수 없고 바쁜 쪽에 aria-busy를 단다(정본 §2.1, 계획 §16.5, 시험 리뷰 TR3-02)
    for (const part of buttonsWithText(code, '파일 불러오기', board)) {
      assert.match(part, handler('openFile'), `${board}: [파일 불러오기]에 처리기(ctl.openFile)가 없다`);
      assert.match(part, BUSY_DISABLED, `${board}: [파일 불러오기]가 만들거나 읽는 동안 막히지 않는다(disabled)`);
      assert.match(part, busyMark('load'), `${board}: [파일 불러오기]가 읽는 동안 aria-busy를 달지 않는다`);
    }
    for (const part of buttonsWithText(code, '이 시나리오 내려받기', board)) {
      assert.match(part, handler('downloadScenario'), `${board}: [이 시나리오 내려받기]에 처리기(ctl.downloadScenario)가 없다`);
      assert.match(part, BUSY_DISABLED, `${board}: [이 시나리오 내려받기]가 만들거나 읽는 동안 막히지 않는다(disabled)`);
      assert.match(part, busyMark('download'), `${board}: [이 시나리오 내려받기]가 만드는 동안 aria-busy를 달지 않는다`);
    }
    // 시드 칸은 화면 상태(ctl.seed)를 쓴다. 고정 처음 값(defaultValue)으로 그리면 내려받기 입력과 보이는 값이 갈린다
    const inputs = [...code.matchAll(/<input\b[\s\S]*?\/>/g)].map((m) => m[0]);
    const seedInputs = inputs.filter((tag) => /\bctl\.seed\b/.test(tag));
    assert.equal(seedInputs.length, 1, `${board}: ctl.seed를 쓰는 시드 칸이 하나여야 한다`);
    assert.doesNotMatch(seedInputs[0], /defaultValue/, `${board}: 시드 칸에 defaultValue가 남는다`);
    assert.doesNotMatch(code, /defaultValue=["']20261021["']/, `${board}: 고정 시드 처음 값이 남는다`);
  }

  // 휴대폰 보드에는 두 단추가 없다(정본 §2.1 세 크기)
  const phone = stripComments(source(SRC('screen', 'board-m.tsx')));
  assert.ok(!phone.includes('파일 불러오기'), 'board-m.tsx에 [파일 불러오기]가 있다');
  assert.ok(!phone.includes('이 시나리오 내려받기'), 'board-m.tsx에 [이 시나리오 내려받기]가 있다');

  const app = stripComments(source(SRC('App.tsx')));
  assert.match(app, /type=["']file["']/, 'App.tsx에 파일 입력이 없다');
  assert.match(app, /accept=["']\.arrow["']/, '파일 입력이 .arrow만 고르게 하지 않는다');
  assert.doesNotMatch(app, /\bmultiple\b/, '파일 입력이 여러 파일을 고르게 한다');
  // 첫 화면 JS를 늘리지 않게 파일 모듈과 재생 화면은 단추를 누를 때 동적 import로만 받는다(계획 §16.3)
  for (const mod of ['scenario-file-io', 'file-replay']) {
    assert.match(app, new RegExp(`import\\(\\s*['"][^'"]*${mod}(?:\\.tsx?)?['"]\\s*\\)`), `App.tsx가 ${mod}를 동적 import로 가져오지 않는다`);
    assert.doesNotMatch(app, new RegExp(`^\\s*import\\s+(?!type\\b)[^;]*?from\\s+['"][^'"]*${mod}`, 'm'), `App.tsx가 ${mod}를 정적으로 가져온다`);
  }
  assert.match(app, /\bopenFile\b/, 'App.tsx가 openFile 처리기를 만들지 않는다');
  assert.match(app, /\bdownloadScenario\b/, 'App.tsx가 downloadScenario 처리기를 만들지 않는다');

  const controls = stripComments(source(SRC('screen', 'controls.tsx')));
  const shape = /interface\s+ReplayControls\s*\{([\s\S]*?)\n\}/.exec(controls);
  assert.ok(shape, 'controls.tsx에 ReplayControls가 없다');
  assert.match(shape[1], /\bopenFile\b/, 'ReplayControls에 openFile이 없다');
  assert.match(shape[1], /\bdownloadScenario\b/, 'ReplayControls에 downloadScenario가 없다');
  assert.match(shape[1], /\bbusy\b/, 'ReplayControls에 busy(만드는 중·읽는 중)가 없다');
});

test('LCH-220 ⑥ [ASVS v5.0.0-14.3.3] 시험·시연의 파일 코드는 받은 파일을 브라우저 저장소·주소·로그에 쓰지 않는다', () => {
  const files = [
    SRC('lib', 'forensics', 'scenario-file-io.ts'),
    SRC('screen', 'save-file.ts'),
    SRC('screen', 'file-reject.tsx'),
    SRC('screen', 'file-replay.tsx'),
    SRC('App.tsx'),
  ];
  // F-04-16 운영 화면 시험(replay-export.test.mjs ASVS 14.3.3)과 같은 목록
  const forbidden = [
    /localStorage|sessionStorage|indexedDB|document\.cookie/,
    /navigator\.storage|caches\s*\./,
    /console\s*\./,
    /history\.(pushState|replaceState)/,
    /document\.title\s*=/,
    /location\.(href|assign|replace)/,
    /(?:window|document|top|parent)\.location\s*=/,
  ];
  for (const file of files) {
    const code = stripComments(source(file));
    for (const pattern of forbidden) assert.doesNotMatch(code, pattern, `${file}에 저장소·주소·로그 호출이 있다`);
  }
  // 파일 모듈은 Node에서도 도는 순수 모듈이다(계획 §16.5)
  const io = stripComments(source(SRC('lib', 'forensics', 'scenario-file-io.ts')));
  assert.doesNotMatch(io, /\bdocument\b|\bwindow\b/, 'scenario-file-io.ts가 DOM을 쓴다');
  assert.doesNotMatch(io, /from\s+['"]node:/, 'scenario-file-io.ts가 node: 모듈을 가져온다');
});
