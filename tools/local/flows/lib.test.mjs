// 로컬 흐름 도구의 순수 부분 시험. 서버에는 보내지 않는다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { nextTotpAt } from './lib/admin.mjs';
import { parseFlowArgs } from './lib/args.mjs';
import { DEFAULT_TIERS, scheduleOf, seatmapOf, solidPng } from './lib/event.mjs';
import { readSetCookie } from './lib/http.mjs';
import { ownViolations } from './lib/invariants.mjs';
import { Results, tableOf, widthOf } from './lib/results.mjs';
import { lit } from './lib/stage.mjs';
import { waitFor } from './lib/wait.mjs';

const HOUR = 3_600_000;

test('LCH-150 흐름 인자: 서버 폴더와 흐름이 정한 인자만 받고, 모르는 인자와 빠진 값은 거절한다', () => {
  const args = parseFlowArgs(['--server-root', 'D:/server', '--skip-warehouse'], { 'skip-warehouse': 'flag' });
  assert.equal(args.ok, true);
  assert.match(args.serverRoot, /server$/);
  assert.deepEqual(args.values, { 'skip-warehouse': true });
  for (const argv of [['--server-root'], ['--server-root', '--skip-warehouse'], ['--skip-warehouse'], ['server'], ['--toString', 'x']]) assert.equal(parseFlowArgs(argv).ok, false, argv.join(' '));
});

test('LCH-150 흐름 결과: 실패가 있거나 확인한 것이 없으면 끝 코드가 1이고, 못 본 것은 통과로 세지 않는다', () => {
  const quiet = () => new Results(() => {});
  assert.equal(quiet().exitCode, 1);
  const onlySkipped = quiet();
  onlySkipped.skip('마감', 'dbt 없음');
  assert.equal(onlySkipped.exitCode, 1);
  const passed = quiet();
  passed.same('금액', [1, 2], [1, 2]);
  passed.skip('마감', 'dbt 없음');
  assert.equal(passed.exitCode, 0);
  passed.same('금액', 1, 2);
  assert.equal(passed.exitCode, 1);
  assert.match(passed.rows.at(-1).evidence, /받은 값 1, 바란 값 2/);
});

test('LCH-150 흐름 결과표: 한글 너비를 세어 칸을 맞춘다', () => {
  assert.equal(widthOf('QR 입장'), 7);
  const [, , first, second] = tableOf([{ name: '입장', state: 'pass', evidence: 'A' }, { name: '한 장 취소', state: 'fail', evidence: 'B' }]).split('\n');
  assert.equal(widthOf(first.slice(0, first.indexOf('통과'))), widthOf(second.slice(0, second.indexOf('실패'))));
});

test('LCH-150 시험 회차 일정: 오픈 < 판매 종료(시작 24시간 전) = 입장 시작이라 등록 규칙을 지키고, 스태프가 바로 로그인할 수 있다', () => {
  const openAt = Date.parse('2027-01-01T00:00:00Z');
  const at = Object.fromEntries(Object.entries(scheduleOf(openAt)).map(([k, v]) => [k, Date.parse(v)]));
  assert.ok(at.openAt < at.entryOpensAt);
  assert.equal(at.startsAt - 24 * HOUR, at.entryOpensAt);
  assert.ok(at.endsAt >= at.startsAt + 2 * HOUR);
  assert.ok(at.entryOpensAt - 3 * HOUR < openAt);
});

test('LCH-080 시험 좌석맵: 좌석 번호가 빈틈없이 이어지고, 구역마다 등급과 입장 게이트가 있으며, 좌석이 구역 안에 있다', () => {
  const map = seatmapOf(DEFAULT_TIERS);
  const seats = map.sections.flatMap((s) => s.seats);
  assert.deepEqual(seats.map((s) => s.index), seats.map((_, i) => i));
  assert.equal(new Set(seats.map((s) => s.seatId)).size, seats.length);
  for (const section of map.sections) {
    const [[left, top], , [right, bottom]] = section.shape.points;
    assert.ok(section.gateZone && section.tierId);
    assert.ok(section.seats.every((s) => s.x > left && s.x < right && s.y > top && s.y < bottom));
    assert.ok(right < map.canvas.width && bottom < map.canvas.height);
  }
});

test('LCH-150 시험 이미지: 크기가 적힌 올바른 PNG다', () => {
  const png = solidPng(800, 1_120, [1, 2, 3]);
  assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [800, 1_120]);
  const idat = png.indexOf('IDAT');
  const pixels = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
  assert.equal(pixels.length, (800 * 3 + 1) * 1_120);
  assert.deepEqual([...pixels.subarray(0, 4)], [0, 1, 2, 3]);
});

test('LCH-150 쿠키: 새 값은 담고, 지우라는 줄은 값 없이 돌려준다', () => {
  assert.deepEqual(readSetCookie('a=b=c; Path=/; Max-Age=60'), { name: 'a', value: 'b=c' });
  assert.deepEqual(readSetCookie('a=; Max-Age=0'), { name: 'a', value: undefined });
  assert.deepEqual(readSetCookie('a=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT'), { name: 'a', value: undefined });
});

test('LCH-150 SQL 값: 따옴표를 막고 글이 아닌 값은 그대로 쓴다', () => {
  assert.equal(lit("o'clock"), "'o''clock'");
  assert.deepEqual([lit(3), lit(true), lit(null)], ['3', 'true', 'null']);
});

test('LCH-150 불변식: 이 회차의 ID가 든 위반만 고르고, 줄이 잘린 불변식은 모른다고 적는다', () => {
  const lines = [
    { id: 'S1', subject: 'event-1:seat-9', detail: '2건' },
    { id: 'S1', subject: 'event-2:seat-1', detail: '2건' },
    { id: 'P1', subject: 'order-7', detail: '2건' },
    { id: 'P7', truncated: 40 },
  ];
  const { own, truncated } = ownViolations(lines.map((l) => JSON.stringify(l)).join('\n'), new Set(['event-1']));
  assert.deepEqual(own, { S1: [lines[0]] });
  assert.deepEqual(truncated, ['P7']);
});

test('LCH-150 기다리기: 값이 나오면 돌려주고, 오류는 바로 던지며, 시간이 다 되면 마지막 값을 알린다', async () => {
  let n = 0;
  assert.equal(await waitFor('셋', async () => ((n += 1) === 3 ? n : undefined), { everyMs: 1 }), 3);
  await assert.rejects(waitFor('오류', async () => { throw new Error('끊김'); }, { everyMs: 1 }), /끊김/);
  await assert.rejects(waitFor('판매 시작', async () => false, { timeoutMs: 5, everyMs: 1, detail: () => 'PAUSED' }), /판매 시작.*PAUSED/);
});

test('LCH-150 인증 앱 코드: 이미 쓴 칸과 곧 끝나는 칸을 건너뛴다(틀린 코드는 계정을 잠근다)', () => {
  const step = 100;
  const start = step * 30_000;
  assert.equal(nextTotpAt(step - 1, start + 10_000), start + 10_000);
  assert.equal(nextTotpAt(step, start + 10_000), start + 30_200);
  assert.equal(nextTotpAt(step - 1, start + 28_500), start + 30_200);
  assert.equal(nextTotpAt(step + 1, start + 10_000), start + 60_200);
});
