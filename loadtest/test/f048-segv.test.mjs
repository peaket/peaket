// F-04-8-segv: 시작 세그폴트(종료 139)를 재시도로 덮지 않고 '도구 결함'으로 가르는 시험(F-04-8, ST-T17).
// 계획: docs/review/plans/F-08-t1-2026-12-11.md §3.1 ③, F-04-8-hot 계획 §7.
// 근거: docs/review/measurements/F-04-8.md §10·§11 — 2026-12-08에 세 번(07:48·07:53·09:58)
//   하네스 본체가 작업자를 띄운 직후 출력 없이 종료 코드 139로 끝났고 원인을 찾지 못했다.
//
// 이 시험은 Docker·Kafka·ClickHouse를 쓰지 않는다. 새 모듈(analytics/crash.mjs)의 순수 함수와
// run.mjs 원문만 본다. 10회 재현 드릴 자체는 Docker가 필요하므로 구현·측정 창 몫이다(계획 §10).
// 구현 전 트리에서는 crash.mjs가 없어 시험마다 따로 실패한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const RUN_FILE = join(HERE, '..', 'analytics', 'run.mjs');
const crashModule = () => import('../analytics/crash.mjs');

/** POSIX 139·Windows 0xC0000005(부호 없음 3221225477, 부호 있음 -1073741819)를 모두 세그폴트로 본다 */
test('F08T1 ③-1 종료 코드·시그널을 세그폴트로 가르고, 재시도로 통과시키지 않는다', async () => {
  const m = await crashModule();
  assert.equal(typeof m.classifyStartupExit, 'function', 'analytics/crash.mjs에 classifyStartupExit가 없다');
  assert.equal(typeof m.isSegv, 'function', 'analytics/crash.mjs에 isSegv가 없다');

  for (const code of [139, 3221225477, -1073741819, 0xc0000005]) {
    assert.equal(m.isSegv({ code }), true, `종료 코드 ${code}`);
    assert.equal(m.classifyStartupExit({ code, signal: null }).kind, 'segv', `종료 코드 ${code}`);
  }
  assert.equal(m.isSegv({ signal: 'SIGSEGV' }), true);
  assert.equal(m.classifyStartupExit({ code: null, signal: 'SIGSEGV' }).kind, 'segv');
  assert.equal(m.isSegv({ code: 0 }), false);
  assert.equal(m.classifyStartupExit({ code: 0, signal: null }).kind, 'ok');
  assert.equal(m.classifyStartupExit({ code: 1, signal: null }).kind, 'failed');
  assert.equal(m.classifyStartupExit({ code: null, signal: null, timedOut: true }).kind, 'timeout');
  // 문자열 종료 코드(래퍼 스크립트가 '139'를 보내는 경우)도 같은 뜻이다
  assert.equal(m.isSegv({ code: '139' }), true);
  assert.equal(m.isSegv({ code: '0xc0000005' }), true);
});

test('F08T1 ③-2 시작 드릴은 실패한 순서(스모크 → hot)를 10회 반복하고, 회차마다 다른 산출물 폴더를 쓴다', async () => {
  const m = await crashModule();
  assert.equal(typeof m.startupDrillPlan, 'function', 'analytics/crash.mjs에 startupDrillPlan이 없다');
  const plan = m.startupDrillPlan({ reps: 10, outRoot: '.cache/f048/segv-drill' });
  assert.equal(plan.length, 20, '10회 × (스모크 → hot) = 20 실행이어야 한다');
  assert.deepEqual(plan.slice(0, 2).map((r) => r.mode), ['smoke', 'hot']);
  assert.deepEqual(plan.slice(2, 4).map((r) => r.mode), ['smoke', 'hot']);
  const outs = plan.map((r) => r.out);
  assert.equal(new Set(outs).size, outs.length, '회차마다 산출물 폴더가 달라야 한다');
  for (const r of plan) {
    assert.match(r.runId, /^segv-drill-r\d{2}-(smoke|hot)$/, `실행 ID ${r.runId}`);
    assert.ok(r.out.startsWith('.cache/f048/segv-drill/'), r.out);
  }
});

test('F08T1 ③-3 드릴 요약은 세그폴트가 1회라도 나면 도구 결함으로 공식 S4를 막고, 재시도 횟수를 0으로 남긴다', async () => {
  const m = await crashModule();
  assert.equal(typeof m.summarizeStartupDrill, 'function', 'analytics/crash.mjs에 summarizeStartupDrill이 없다');
  const plan = m.startupDrillPlan({ reps: 10, outRoot: '.cache/f048/segv-drill' });
  const clean = plan.map((r) => ({ ...r, exit: { kind: 'ok', code: 0, signal: null } }));
  const ok = m.summarizeStartupDrill(clean);
  assert.equal(ok.verdict, 'clean');
  assert.equal(ok.officialAllowed, true);
  assert.equal(ok.segv, 0);
  assert.equal(ok.runs, 20);
  assert.equal(ok.retries, 0);

  const bad = structuredClone(clean);
  bad[3].exit = { kind: 'segv', code: 139, signal: null };
  const s = m.summarizeStartupDrill(bad);
  assert.equal(s.verdict, 'tool-defect');
  assert.equal(s.officialAllowed, false, '세그폴트가 재현되면 공식 S4를 하지 않는다');
  assert.equal(s.segv, 1);
  assert.equal(s.reproduced, '1/10', '재현률은 회차(10회) 기준으로 남긴다');
  assert.equal(s.retries, 0, '재시도로 덮지 않는다');

  // 시작은 됐지만 다른 실패(종료 1)는 세그폴트와 구분한다. 그래도 공식 실행은 막는다
  const failed = structuredClone(clean);
  failed[0].exit = { kind: 'failed', code: 1, signal: null };
  const f = m.summarizeStartupDrill(failed);
  assert.equal(f.verdict, 'failed');
  assert.equal(f.officialAllowed, false);
  assert.equal(f.segv, 0);
});

test('F08T1 ③-4 호스트 CPU p95가 80% 이상이면 공식 S4를 시작하지 않는다', async () => {
  const m = await crashModule();
  assert.equal(typeof m.hostGate, 'function', 'analytics/crash.mjs에 hostGate가 없다');
  const low = m.hostGate([10, 20, 30, 40, 50]);
  assert.equal(low.ok, true);
  assert.equal(low.p95, 50);
  const high = m.hostGate([10, 20, 79.9, 80, 80.1]);
  assert.equal(high.ok, false);
  assert.equal(high.p95, 80.1);
  const empty = m.hostGate([]);
  assert.equal(empty.ok, false);
  assert.match(empty.reason ?? '', /표본|CPU/);
});

test('F08T1 ③-5 하네스는 죽은 프로세스의 Node 치명 오류 보고서를 남기고, 시작 경로가 그 깃발을 쓴다', async () => {
  const m = await crashModule();
  assert.equal(typeof m.fatalNodeFlags, 'function', 'analytics/crash.mjs에 fatalNodeFlags가 없다');
  const flags = m.fatalNodeFlags('C:/work/.cache/f048/crash');
  assert.ok(flags.includes('--report-on-fatalerror'), '치명 오류 보고서 깃발이 없다');
  assert.ok(flags.includes('--report-compact'), '보고서를 압축해 남기는 깃발이 없다');
  assert.ok(flags.some((f) => f.startsWith('--report-dir=') && f.includes('crash')), '보고서 폴더 깃발이 없다');

  const src = readFileSync(RUN_FILE, 'utf8');
  assert.match(src, /--report-on-fatalerror/, 'run.mjs가 Node 치명 오류 보고서를 켜지 않는다');
  assert.match(src, /\bfatalNodeFlags\s*\(/, 'run.mjs가 fatalNodeFlags를 부르지 않는다');
  assert.match(src, /admin-calls\.ndjson|admin-call/, 'run.mjs가 Kafka 관리 클라이언트 호출 시각을 남기지 않는다');
});
