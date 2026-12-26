// O-T54 SW-21 판정 시간 지표(계획 FIX-scanner-web-2026-12-23 §2 telemetry/judge-rum.ts).
// 정본: docs/features/offline-gate.md §6.4 '운영 신호'(`marks.scan_judge_ms`, `/_t/rum`), docs/api/asyncapi.yaml RumSample 판 2, 묶음 64KiB(docs/frontend.md §5.16), ADR-0521 '결과'(메모리에만).
// 의존의 모양은 계획 §3 '시험이 정한 모양'에 적었다. 60초마다 보내는 것과 실제 요청은 화면 시험(live-wiring.spec.mjs)이 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deferred, settle } from './scanner-fixture.ts';

interface JudgeRumLike {
  add(ms: number): void;
  flush(): Promise<void>;
  readonly pending: number;
}
/** post: 묶음 본문 하나를 보낸다. 받았으면 true, 못 보냈으면 false이거나 던진다 */
interface Deps {
  post(body: string): Promise<boolean>;
  online(): boolean;
}
const MODULE = '../src/shared/telemetry/judge-rum.ts';
async function create(d: Deps): Promise<JudgeRumLike> {
  const m = (await import(MODULE).catch(() => ({}))) as { JudgeRum?: new (d: Deps) => JudgeRumLike };
  assert.equal(typeof m.JudgeRum, 'function', `${MODULE}의 JudgeRum이 없다`);
  return new m.JudgeRum!(d);
}
type Sample = { schemaVersion: number; eventKey: string; app: string; route: string; marks: Record<string, number> } & Record<string, unknown>;
const samplesOf = (bodies: string[]) => bodies.flatMap((b) => JSON.parse(b) as Sample[]);
const judgeMs = (bodies: string[]) => samplesOf(bodies).map((s) => s.marks.scan_judge_ms);
function sink() {
  const bodies: string[] = [];
  return { bodies, post: async (b: string) => (bodies.push(b), true) };
}
/** RumSample 판 2에서 이 지표에 실어도 되는 칸. 티켓·기기·계정·회차 값은 어느 칸에도 없다 */
const ALLOWED = new Set(['schemaVersion', 'eventKey', 'app', 'route', 'marks', 'deviceClass', 'navType', 'dpl', 'sampleRate']);

test('O-T54 SW-21 ① 판정마다 표본 하나를 경로 /scan, 앱 scanner로 싣고 허용한 칸만 있다', async () => {
  const s = sink();
  const rum = await create({ post: s.post, online: () => true });
  rum.add(42);
  rum.add(87.5);
  assert.equal(rum.pending, 2);
  await rum.flush();
  const samples = samplesOf(s.bodies);
  assert.deepEqual(samples.map((x) => [x.schemaVersion, x.app, x.route, x.marks]), [
    [2, 'scanner', '/scan', { scan_judge_ms: 42 }],
    [2, 'scanner', '/scan', { scan_judge_ms: 87.5 }],
  ]);
  assert.equal(new Set(samples.map((x) => x.eventKey)).size, 2);
  assert.deepEqual(samples.flatMap((x) => Object.keys(x)).filter((k) => !ALLOWED.has(k)), []);
  assert.equal(rum.pending, 0);
});

test('O-T54 SW-21 ② 표본이 없으면 보내지 않고, 오프라인이면 보내지 않고 모아 두었다가 연결되면 보낸다', async () => {
  const s = sink();
  let online = false;
  const rum = await create({ post: s.post, online: () => online });
  await rum.flush();
  rum.add(10);
  await rum.flush();
  assert.deepEqual(s.bodies, []);
  assert.equal(rum.pending, 1);
  online = true;
  await rum.flush();
  assert.deepEqual(judgeMs(s.bodies), [10]);
});

test('O-T54 SW-21 ③ 오프라인에서 500건까지 남기고, 501건째에는 가장 오래된 것을 버린다. 보낼 때 묶음은 64KiB를 넘지 않는다', async () => {
  const s = sink();
  let online = false;
  const rum = await create({ post: s.post, online: () => online });
  for (let i = 1; i <= 500; i++) rum.add(i);
  assert.equal(rum.pending, 500);
  rum.add(501);
  assert.equal(rum.pending, 500);
  online = true;
  await rum.flush();
  assert.deepEqual(judgeMs(s.bodies), Array.from({ length: 500 }, (_, i) => i + 2));
  for (const b of s.bodies) assert.ok(Buffer.byteLength(b) <= 64 * 1024, `묶음 ${Buffer.byteLength(b)}바이트`);
});

test('O-T54 SW-21 ④ 보내기가 실패하면(던짐·거절) 던지지 않고 표본을 남겨 다음에 한 번만 보낸다', async () => {
  for (const fail of [async () => { throw new TypeError('Failed to fetch'); }, async () => false]) {
    const s = sink();
    let broken = true;
    const rum = await create({ post: (b) => (broken ? fail() : s.post(b)), online: () => true });
    rum.add(1);
    await rum.flush();
    assert.equal(rum.pending, 1);
    broken = false;
    rum.add(2);
    await rum.flush();
    assert.deepEqual(judgeMs(s.bodies), [1, 2]);
    assert.equal(rum.pending, 0);
  }
});

test('O-T54 SW-21 ⑤ 보내는 동안 새로 잰 표본을 잃지 않고 같은 표본을 두 번 보내지 않는다', async () => {
  const gate = deferred();
  const bodies: string[] = [];
  const rum = await create({
    online: () => true,
    post: async (b) => {
      bodies.push(b);
      if (bodies.length === 1) await gate.promise;
      return true;
    },
  });
  rum.add(1);
  const first = rum.flush();
  await settle();
  rum.add(2);
  const second = rum.flush();
  await settle();
  gate.resolve();
  await Promise.all([first, second]);
  await rum.flush();
  assert.deepEqual(judgeMs(bodies), [1, 2]);
});
