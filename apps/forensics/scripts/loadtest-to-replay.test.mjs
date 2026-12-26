// F-04-9 2차 부하 시험 기록 변환 스크립트 시험(LCH-215). 정본: docs/features/forensic-replay.md §4.1·§4.2·§4.3·§5.4 '바꾸는 규칙',
// docs/verification.md §2.5 '기록 형식'. 계획 docs/review/plans/F-04-9.md §17.3·§17.4.
// 단언 값(사건 종류 값 QUEUE_ENTER 7·ADMIT 1, 시간창 −600,000~1,800,000ms, 메타 키)은 정본에서 옮겨 적는다.
// 시험 기록의 칸 이름·종류 키(kind)는 시험 기록을 실제로 읽는 invariant-checker(services/invariant-checker/src/records.ts)와 같은 모양이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LoadtestRecordError, convertLoadtestRecords } from './loadtest-to-replay.mjs';
import { encodeReplayFile } from '../src/features/scenario/model/replay-file.ts';
import { validateFile } from '../src/entities/replay/model/events.ts';
import { decodeArrowIpc } from '../src/entities/replay/model/arrow-ipc.ts';

const EVENT_A = '0193a7f0-0000-7000-8000-00000000000a';
const EVENT_B = '0193a7f0-0000-7000-8000-00000000000b';
const SALE_START = '2026-12-04T10:00:00.000Z';
const SALE_MS = Date.parse(SALE_START);
const QUEUE_ENTER = 7; // 정본 §4.1
const ADMIT = 1; // 정본 §4.1
const NO_SEAT = 0xffffffff; // 정본 §4.2
const BASE_OPTS = { runId: 'k6-run_2026.12.04', saleStart: SALE_START, seatCount: 2_400 };

/** 판매 시작 기준 ms를 KST 오프셋 ISO 8601로 쓴다(입력 시각의 오프셋을 UTC로 옳게 빼는지 본다) */
function kst(offsetMs) {
  const d = new Date(SALE_MS + offsetMs + 9 * 3_600_000);
  return d.toISOString().replace('Z', '+09:00');
}

let requestNo = 0;
/** queue_entry·queue_admit 한 줄(docs/verification.md §2.5) */
function queueLine(kind, { account = 'acct-a', result = 'ok', endMs = 0, latencyMs = 250, event = EVENT_A, extra = {} } = {}) {
  requestNo += 1;
  return JSON.stringify({
    kind,
    event_id: event,
    account_ref: account,
    request_id: `req-${requestNo}`,
    result,
    seq: result === 'ok' ? requestNo : null,
    generation: result === 'ok' ? 1 : null,
    started_at: kst(endMs - latencyMs),
    ended_at: kst(endMs),
    ...extra,
  });
}
const servingLine = (event = EVENT_A) => JSON.stringify({ kind: 'queue_serving', event_id: event, serving: 120, observed_at: kst(5_000) });
const chargeLine = () =>
  JSON.stringify({ kind: 'pg_charge', pg: 'SIMULATOR', payment_ref: 'pay-1', order_ref: 'ord-1', amount: 99_000, status: 'APPROVED', approved_at: kst(60_000), canceled_amount: 0 });

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const ascii = (bytes) => String.fromCharCode(...bytes);

/** 화면과 같은 차례로 연다: IPC 해독 → 파일 검증(시험·시연 빌드의 연 길 SYNTHETIC) */
function openSynthetic(bytes) {
  const head = ascii(bytes.subarray(0, 6));
  const tail = ascii(bytes.subarray(bytes.byteLength - 6));
  const decoded = decodeArrowIpc(bytes, { byteLength: bytes.byteLength, head, tail });
  assert.equal(decoded.ok, true, decoded.ok ? '' : `해독 거절 ${decoded.reject.code}: ${decoded.reject.message}`);
  const result = validateFile({
    meta: decoded.file.meta,
    schema: decoded.file.schema,
    columns: decoded.file.columns,
    envelope: { fileName: 'loadtest.arrow', byteLength: bytes.byteLength, magicHead: head, magicTail: tail },
    openedSource: 'SYNTHETIC',
  });
  return { result, file: decoded.file };
}

test('LCH-215 ① 결과가 ok인 queue_entry·queue_admit를 QUEUE_ENTER·ADMIT로 옮기고 SYNTHETIC·loaderRunId 메타를 단 파일이 FX-T2 검증을 통과한다', () => {
  const lines = [
    queueLine('queue_entry', { account: 'acct-a', endMs: -120_000 }),
    queueLine('queue_entry', { account: 'acct-b', endMs: -30_500 }),
    queueLine('queue_admit', { account: 'acct-a', endMs: 4_321, latencyMs: 70_000 }),
    queueLine('queue_admit', { account: 'acct-b', endMs: 65_000, latencyMs: 65_535 }),
  ];
  const { meta, columns, report } = convertLoadtestRecords(lines, { ...BASE_OPTS, eventId: EVENT_A });

  assert.equal(meta.schema, 'peaket-forensics-v2');
  assert.equal(meta.source, 'SYNTHETIC');
  assert.equal(meta.loaderRunId, 'k6-run_2026.12.04');
  assert.equal(meta.eventId, EVENT_A);
  assert.equal(meta.seatCount, 2_400);
  assert.equal(meta.sectionCount, 1, '구역 수 기본값은 1');
  assert.equal(meta.saleStart, SALE_START);
  assert.equal(meta.seed, undefined, '부하 시험 기록 파일에는 생성기 시드가 없다');
  assert.equal(meta.generatorVersion, undefined);

  // 사건 시각 = 끝 시각 − 판매 시작(KST 오프셋 입력), 시각 차례
  assert.deepEqual([...columns.t_ms], [-120_000, -30_500, 4_321, 65_000]);
  assert.deepEqual([...columns.kind], [QUEUE_ENTER, QUEUE_ENTER, ADMIT, ADMIT]);
  assert.deepEqual([...columns.session], [0, 1, 0, 1]);
  // 지연 = 끝 − 시작, 65,535에서 자른다(uint16)
  assert.deepEqual([...columns.latency_ms], [250, 250, 65_535, 65_535]);
  for (let i = 0; i < 4; i += 1) {
    assert.equal(columns.seat[i], NO_SEAT, `seat[${i}]`);
    for (const name of ['section', 'result', 'retry', 'first_hold_ms', 'net_type', 'asn', 'device_group', 'bot_tier', 'member', 'post_seat']) {
      assert.equal(columns[name][i], 0, `${name}[${i}]`);
    }
    assert.ok(Number.isNaN(columns.entropy[i]), `entropy[${i}]는 NaN`);
  }
  assert.deepEqual(report, {
    events: 4,
    sessions: 2,
    skipped: { fail: 0, unknown: 0 },
    ignored: { queue_serving: 0, pg_charge: 0, otherEvent: 0 },
    outOfWindow: 0,
  });

  // 바꾼 파일은 FX-T2 검증(원천 SYNTHETIC, 시험·시연 빌드의 연 길)을 통과하고 메타가 그대로 실린다
  const bytes = encodeReplayFile(meta, columns);
  const { result, file } = openSynthetic(bytes);
  assert.equal(result.ok, true, result.ok ? '' : `${result.code}: ${result.message}`);
  assert.equal(result.rowCount, 4);
  assert.equal(result.dropped, 0);
  assert.equal(file.meta.loaderRunId, 'k6-run_2026.12.04');
  assert.equal(file.meta.source, 'SYNTHETIC');
  assert.deepEqual([...file.columns.kind], [QUEUE_ENTER, QUEUE_ENTER, ADMIT, ADMIT]);

  // 여러 VU가 쓴 실제 기록은 끝 시각 차례가 아니다(TR2-01). 끝 시각으로 정렬해 t_ms 오름차순 파일이 되어야 FX-T2 검증을 통과한다.
  // 시작 시각 차례(acct-a admit 500 < acct-b entry 1,900)와 끝 시각 차례(acct-b entry 2,000 < acct-a admit 3,000)가 다른 줄을 넣었다.
  // 계정이 처음 나온 차례는 입력 줄로 세도 시각으로 세도 a·b·c로 같게 짰다(계획 §17.10 4).
  const shuffled = [
    queueLine('queue_entry', { account: 'acct-a', endMs: 1_000 }),
    queueLine('queue_admit', { account: 'acct-b', endMs: 5_000 }),
    queueLine('queue_admit', { account: 'acct-a', endMs: 3_000, latencyMs: 2_500 }),
    queueLine('queue_entry', { account: 'acct-c', endMs: 4_000 }),
    queueLine('queue_entry', { account: 'acct-b', endMs: 2_000, latencyMs: 100 }),
  ];
  const mixed = convertLoadtestRecords(shuffled, BASE_OPTS);
  assert.deepEqual([...mixed.columns.t_ms], [1_000, 2_000, 3_000, 4_000, 5_000], '끝 시각 오름차순');
  assert.deepEqual([...mixed.columns.kind], [QUEUE_ENTER, QUEUE_ENTER, ADMIT, QUEUE_ENTER, ADMIT]);
  assert.deepEqual([...mixed.columns.session], [0, 1, 0, 2, 1]);
  assert.deepEqual([...mixed.columns.latency_ms], [250, 100, 2_500, 250, 250]);
  const mixedOpen = openSynthetic(encodeReplayFile(mixed.meta, mixed.columns));
  assert.equal(mixedOpen.result.ok, true, mixedOpen.result.ok ? '' : `${mixedOpen.result.code}: ${mixedOpen.result.message}`);
  assert.equal(mixedOpen.result.rowCount, 5);
  assert.equal(mixedOpen.result.dropped, 0);
});

test('LCH-215 ② fail·unknown은 옮기지 않고 queue_serving·pg_charge·다른 회차는 종류별로 세며 시간창 밖 사건은 버린 수로 센다', () => {
  const lines = [
    queueLine('queue_entry', { endMs: -600_001 }), // 로비 10분 앞보다 1ms 이르다: 버림
    queueLine('queue_entry', { endMs: -600_000 }), // 로비 10분 앞: 남김
    queueLine('queue_entry', { result: 'fail', endMs: 1_000 }),
    queueLine('queue_admit', { result: 'fail', endMs: 2_000 }),
    queueLine('queue_admit', { result: 'unknown', endMs: 3_000 }),
    servingLine(),
    servingLine(),
    chargeLine(),
    queueLine('queue_admit', { endMs: 7_000, event: EVENT_B }), // 고른 회차가 아니다
    queueLine('queue_admit', { endMs: 1_800_000 }), // 30분 끝: 남김
    queueLine('queue_admit', { endMs: 1_800_001 }), // 30분 끝 1ms 뒤: 버림
  ];
  const { columns, report } = convertLoadtestRecords(lines, { ...BASE_OPTS, eventId: EVENT_A });
  assert.deepEqual([...columns.t_ms], [-600_000, 1_800_000]);
  assert.deepEqual([...columns.kind], [QUEUE_ENTER, ADMIT]);
  assert.deepEqual(report, {
    events: 2,
    sessions: 1,
    skipped: { fail: 2, unknown: 1 },
    ignored: { queue_serving: 2, pg_charge: 1, otherEvent: 1 },
    outOfWindow: 2,
  });
  const { result } = openSynthetic(encodeReplayFile(convertLoadtestRecords(lines, { ...BASE_OPTS, eventId: EVENT_A }).meta, columns));
  assert.equal(result.ok, true, result.ok ? '' : `${result.code}: ${result.message}`);
});

test('LCH-215 ③ 같은 기록·인자면 같은 바이트이고 계정 가명은 처음 나온 차례의 세션 번호가 되며 가명 글은 파일에 없다', () => {
  const accounts = ['acct-zulu-7f3a', 'acct-alpha-19bc', 'acct-mike-0042'];
  const lines = [
    queueLine('queue_entry', { account: accounts[0], endMs: 1_000 }),
    queueLine('queue_entry', { account: accounts[1], endMs: 2_000 }),
    queueLine('queue_entry', { account: accounts[2], endMs: 2_000 }), // 같은 시각은 입력 줄 차례
    queueLine('queue_admit', { account: accounts[1], endMs: 9_000 }),
    queueLine('queue_admit', { account: accounts[0], endMs: 9_500 }),
  ];
  const a = convertLoadtestRecords(lines, BASE_OPTS);
  const b = convertLoadtestRecords([...lines], BASE_OPTS);
  const first = encodeReplayFile(a.meta, a.columns);
  const second = encodeReplayFile(b.meta, b.columns);
  assert.ok(first.byteLength > 0);
  assert.equal(sha256(second), sha256(first), '같은 기록·인자인데 바이트가 다르다');

  assert.deepEqual([...a.columns.t_ms], [1_000, 2_000, 2_000, 9_000, 9_500]);
  assert.deepEqual([...a.columns.session], [0, 1, 2, 1, 0], '세션 번호는 처음 나온 차례(0부터)이고 가명의 글 차례가 아니다');
  assert.equal(a.report.sessions, 3);

  // 가명 글은 파일 어디에도 없다
  const text = Buffer.from(first).toString('latin1');
  for (const ref of accounts) assert.ok(!text.includes(ref), `파일에 계정 가명 ${ref}가 있다`);
  assert.ok(!text.includes('acct-'), '파일에 계정 가명 조각이 있다');
});

test('LCH-215 ④ 봇 등급 지도의 계정은 그 등급(1~3)을 싣고 지도 밖 계정은 0이며 0·4·문자열 값은 거절한다', () => {
  const lines = [
    queueLine('queue_entry', { account: 'acct-a', endMs: 1_000 }),
    queueLine('queue_entry', { account: 'acct-b', endMs: 2_000 }),
    queueLine('queue_entry', { account: 'acct-c', endMs: 3_000 }),
    queueLine('queue_admit', { account: 'acct-a', endMs: 4_000 }),
    queueLine('queue_admit', { account: 'acct-c', endMs: 5_000 }),
  ];
  const tiers = new Map([
    ['acct-a', 1],
    ['acct-c', 3],
  ]);
  const { meta, columns } = convertLoadtestRecords(lines, { ...BASE_OPTS, botTiers: tiers });
  assert.deepEqual([...columns.bot_tier], [1, 0, 3, 1, 3]);
  const { result } = openSynthetic(encodeReplayFile(meta, columns));
  assert.equal(result.ok, true, result.ok ? '' : `${result.code}: ${result.message}`);
  assert.equal(result.dropped, 0);

  // 지도가 없으면 모두 0
  assert.deepEqual([...convertLoadtestRecords(lines, BASE_OPTS).columns.bot_tier], [0, 0, 0, 0, 0]);

  // 등급 경계 밖(0·4)·정수 아님·문자열은 거절한다
  for (const bad of [0, 4, 2.5, '2']) {
    assert.throws(
      () => convertLoadtestRecords(lines, { ...BASE_OPTS, botTiers: new Map([['acct-a', bad]]) }),
      (err) => err instanceof LoadtestRecordError || err instanceof RangeError,
      `봇 등급 ${JSON.stringify(bad)}를 받았다`,
    );
  }

  // 인자 경계(계획 §17.3, TR2-05): runId 1~64자 [A-Za-z0-9._-], 좌석 수는 정본 §4.3 1천~10만, saleStart는 ISO 8601
  const optionError = (err) => err instanceof LoadtestRecordError || err instanceof RangeError;
  const runId64 = `r${'x'.repeat(62)}9`;
  assert.equal(runId64.length, 64);
  for (const good of [{ runId: runId64 }, { runId: 'a' }, { seatCount: 1_000 }, { seatCount: 100_000 }]) {
    const converted = convertLoadtestRecords(lines, { ...BASE_OPTS, ...good });
    assert.equal(converted.report.events, 5, `받아야 한다: ${JSON.stringify(good)}`);
    if (good.runId) assert.equal(converted.meta.loaderRunId, good.runId);
    if (good.seatCount) assert.equal(converted.meta.seatCount, good.seatCount);
  }
  for (const bad of [
    { runId: `${runId64}0` },
    { runId: '' },
    { runId: 'run 1' },
    { runId: 'run/1' },
    { seatCount: 999 },
    { seatCount: 100_001 },
    { seatCount: 1_500.5 },
    { saleStart: 'not-a-date' },
    { saleStart: '2026-12-04 10:00:00' },
  ]) {
    assert.throws(() => convertLoadtestRecords(lines, { ...BASE_OPTS, ...bad }), optionError, `받으면 안 된다: ${JSON.stringify(bad)}`);
  }
});

test('LCH-215 ⑤ 모르는 종류·빠진 칸·값 밖 result·시각 형식 오류·JSON 아님·회차가 둘인데 고르지 않음은 줄 번호와 함께 거절한다', () => {
  const ok1 = () => queueLine('queue_entry', { endMs: 1_000 });
  const ok2 = () => queueLine('queue_admit', { endMs: 2_000 });
  const missing = JSON.parse(queueLine('queue_entry', { endMs: 3_000 }));
  delete missing.ended_at;
  const cases = [
    ['모르는 종류', [ok1(), JSON.stringify({ kind: 'hold_try', event_id: EVENT_A })], 2],
    ['모르는 칸', [ok1(), ok2(), queueLine('queue_entry', { endMs: 3_000, extra: { seat: 12 } })], 3],
    ['빠진 칸(ended_at)', [ok1(), ok2(), JSON.stringify(missing)], 3],
    ['값 밖 result', [queueLine('queue_entry', { result: 'timeout', endMs: 1_000 })], 1],
    ['시각 형식 오류', [ok1(), queueLine('queue_admit', { endMs: 2_000, extra: { ended_at: '2026-12-04 19:00:02' } })], 2],
    ['JSON 아님', [ok1(), ok2(), ok1(), '{"kind":"queue_entry",'], 4],
    ['회차가 둘인데 고르지 않음', [ok1(), ok2(), queueLine('queue_entry', { endMs: 3_000, event: EVENT_B })], 3],
  ];
  for (const [label, lines, line] of cases) {
    assert.throws(
      () => convertLoadtestRecords(lines, BASE_OPTS),
      (err) => {
        assert.ok(err instanceof LoadtestRecordError, `${label}: LoadtestRecordError가 아니다(${err})`);
        assert.equal(err.line, line, `${label}: 줄 번호`);
        assert.ok(typeof err.message === 'string' && err.message.length > 0, `${label}: 까닭이 없다`);
        return true;
      },
      `${label}: 거절하지 않았다`,
    );
  }
  // 회차를 고르면 같은 기록이 바뀐다(다른 회차는 센다)
  const both = [ok1(), ok2(), queueLine('queue_entry', { endMs: 3_000, event: EVENT_B })];
  assert.equal(convertLoadtestRecords(both, { ...BASE_OPTS, eventId: EVENT_A }).report.ignored.otherEvent, 1);
});

// 명령줄(끝 코드·파일 쓰기·표준 출력)이 판정 대상이라 자식 프로세스로 돌린다.
const SCRIPT = fileURLToPath(new URL('./loadtest-to-replay.mjs', import.meta.url));
function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } });
}

test('LCH-215 ⑥ 명령줄은 인자가 모자라거나 출력 파일이 있으면 끝 코드 2로 멈추고 파일을 쓰지 않으며, 성공하면 요약 JSON 한 줄의 sha256이 파일 해시와 같다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lch-215-'));
  try {
    const input = join(dir, 'records.ndjson');
    const lines = [
      queueLine('queue_entry', { account: 'acct-a', endMs: -5_000 }),
      queueLine('queue_entry', { account: 'acct-a', endMs: -4_000, result: 'unknown' }),
      servingLine(),
      queueLine('queue_admit', { account: 'acct-a', endMs: 12_000 }),
    ];
    writeFileSync(input, `${lines.join('\n')}\n`);
    const common = ['--in', input, '--run-id', 'k6-run-cli', '--sale-start', SALE_START, '--seats', '2400'];

    // 인자가 모자람(--run-id 없음)
    const missingOut = join(dir, 'missing.arrow');
    const missing = runCli(['--in', input, '--sale-start', SALE_START, '--seats', '2400', '--out', missingOut]);
    assert.equal(missing.status, 2, `인자가 모자란데 끝 코드 ${missing.status}`);
    assert.match(missing.stderr, /오류/);
    assert.equal(existsSync(missingOut), false, '인자 오류인데 파일을 썼다');

    // 입력 오류: 줄 번호를 알리고 파일을 쓰지 않는다
    const badInput = join(dir, 'bad.ndjson');
    writeFileSync(badInput, `${lines[0]}\n${lines[3]}\n${JSON.stringify({ kind: 'hold_try' })}\n`);
    const badOut = join(dir, 'bad.arrow');
    const bad = runCli(['--in', badInput, '--run-id', 'k6-run-cli', '--sale-start', SALE_START, '--seats', '2400', '--out', badOut]);
    assert.equal(bad.status, 2, `입력 오류인데 끝 코드 ${bad.status}`);
    assert.match(bad.stderr, /오류: 줄 3: /);
    assert.equal(existsSync(badOut), false, '입력 오류인데 파일을 썼다');

    // 출력 파일이 이미 있으면 멈추고 그 파일을 덮지 않는다
    const existing = join(dir, 'existing.arrow');
    writeFileSync(existing, 'keep-me');
    const clash = runCli([...common, '--out', existing]);
    assert.equal(clash.status, 2, `출력 파일이 있는데 끝 코드 ${clash.status}`);
    assert.match(clash.stderr, /오류/);
    assert.equal(readFileSync(existing, 'utf8'), 'keep-me', '있던 파일을 덮었다');

    // 성공: 끝 코드 0, 요약 JSON 한 줄, sha256·bytes가 파일과 같고 바이트는 같은 함수로 바꾼 것과 같다
    const out = join(dir, 'out.arrow');
    const ok = runCli([...common, '--out', out]);
    assert.equal(ok.status, 0, `성공해야 한다: ${ok.stderr}`);
    const stdoutLines = ok.stdout.trim().split('\n');
    assert.equal(stdoutLines.length, 1, '표준 출력은 JSON 한 줄');
    const summary = JSON.parse(stdoutLines[0]);
    const written = readFileSync(out);
    assert.equal(summary.sha256, sha256(written));
    assert.equal(summary.bytes, written.byteLength);
    assert.equal(summary.loaderRunId, 'k6-run-cli');
    assert.equal(summary.events, 2);
    assert.equal(summary.sessions, 1);
    assert.deepEqual(summary.skipped, { fail: 0, unknown: 1 });
    assert.deepEqual(summary.ignored, { queue_serving: 1, pg_charge: 0, otherEvent: 0 });
    assert.equal(summary.outOfWindow, 0);
    const inProcess = convertLoadtestRecords(lines, { runId: 'k6-run-cli', saleStart: SALE_START, seatCount: 2_400 });
    assert.equal(sha256(encodeReplayFile(inProcess.meta, inProcess.columns)), summary.sha256, '명령줄과 함수의 바이트가 다르다');
    const { result } = openSynthetic(new Uint8Array(written));
    assert.equal(result.ok, true, result.ok ? '' : `${result.code}: ${result.message}`);
    assert.equal(result.rowCount, 2);

    // 선택 인자(계획 §17.3, TR2-05): --event로 회차를 고르고 --sections·--bot-tiers(계정 가명 → 1~3 JSON 파일)를 싣는다
    const twoEvents = join(dir, 'two-events.ndjson');
    writeFileSync(
      twoEvents,
      `${[
        queueLine('queue_entry', { account: 'acct-a', endMs: 1_000 }),
        queueLine('queue_entry', { account: 'acct-x', endMs: 1_500, event: EVENT_B }),
        queueLine('queue_entry', { account: 'acct-b', endMs: 2_000 }),
        queueLine('queue_admit', { account: 'acct-a', endMs: 3_000 }),
      ].join('\n')}\n`,
    );
    const tiersFile = join(dir, 'bot-tiers.json');
    writeFileSync(tiersFile, JSON.stringify({ 'acct-b': 2 }));
    const optOut = join(dir, 'options.arrow');
    const withOptions = runCli([
      '--in', twoEvents, '--run-id', 'k6-run-opts', '--sale-start', SALE_START, '--seats', '2400',
      '--sections', '7', '--event', EVENT_A, '--bot-tiers', tiersFile, '--out', optOut,
    ]);
    assert.equal(withOptions.status, 0, `선택 인자로 성공해야 한다: ${withOptions.stderr}`);
    const optSummary = JSON.parse(withOptions.stdout.trim());
    assert.equal(optSummary.events, 3);
    assert.deepEqual(optSummary.ignored, { queue_serving: 0, pg_charge: 0, otherEvent: 1 });
    const opened = openSynthetic(new Uint8Array(readFileSync(optOut)));
    assert.equal(opened.result.ok, true, opened.result.ok ? '' : `${opened.result.code}: ${opened.result.message}`);
    assert.equal(opened.file.meta.eventId, EVENT_A);
    assert.equal(opened.file.meta.sectionCount, 7);
    assert.equal(opened.file.meta.loaderRunId, 'k6-run-opts');
    assert.deepEqual([...opened.file.columns.bot_tier], [0, 2, 0]);
    assert.deepEqual([...opened.file.columns.session], [0, 1, 0]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
