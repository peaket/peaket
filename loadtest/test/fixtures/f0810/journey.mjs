// F0810T 시험의 재료: 답을 손으로 아는 결제 여정과 그것이 남길 기록·카운터(계획 docs/review/plans/F-08-10-tools-2026-12-14.md §2 T1).
// 구현(loadtest/lib/journey.mjs)을 가져오지 않고 계획의 규칙을 따로 적는다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '..', '..', '..', '..');
export const text = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
/** kubelet cAdvisor 글 꼴의 고정 글(손으로 정한 값). 앞뒤 60초 차이다 */
export const fixture = (name) => readFileSync(join(HERE, name), 'utf8');
export const [POD_A, POD_B, POD_C, POD_D, POD_PG] = ['bundle-6d9c7b5f4-aaaaa', 'bundle-6d9c7b5f4-bbbbb', 'bundle-6d9c7b5f4-ccccc', 'bundle-6d9c7b5f4-ddddd', 'postgres-0'];

/** loadtest/ 아래 새 모듈의 함수. 없으면 '함수가 없다'로 실패한다 */
export async function need(file, ...names) {
  let m;
  try {
    m = await import(new URL(`../../../${file}`, import.meta.url));
  } catch (e) {
    assert.fail(`loadtest/${file}을 읽지 못했다: ${e?.message ?? e}`);
  }
  for (const n of names) assert.equal(typeof m[n], 'function', `loadtest/${file}에 ${n} 함수가 없다`);
  return m;
}

/** 여정의 차례 */
export const STEPS = ['preverify', 'entry', 'turn', 'admission', 'session', 'hold', 'order', 'pay_start', 'sim_auth', 'payment', 'confirm'];
/** 성공도 한 줄씩 남기는 단계. 나머지는 실패만 남긴다 */
const KEEP_OK = ['entry', 'payment', 'confirm'];
const OK_STATUS = { preverify: 201, entry: 201, turn: 200, admission: 200, session: 200, hold: 201, order: 201, pay_start: 201, sim_auth: 200, payment: 202, confirm: 200 };
export const T0 = 1_797_000_000_000;

export const rec = (step, o = {}) => ({ kind: 'pay_step', step, phase: 'main', startedMs: T0, ms: 10, status: OK_STATUS[step], type: 'none', ...o });
export const isOk = (r) => r.status === OK_STATUS[r.step];
/** 요약에 남는 카운터 이름(꼬리표 차례 phase, step, ok) */
export const counterKey = (phase, step, ok) => `pay_step_total{phase:${phase},step:${step},ok:${ok}}`;

/** 한 사람의 여정. failAt이면 그 단계에서 멈춘다. 모든 단계의 시도를 돌려준다 */
export function journey({ startedMs = T0, phase = 'main', failAt, status, type = 'none', ms = {} } = {}) {
  const out = [];
  let t = startedMs;
  for (const step of STEPS) {
    const took = ms[step] ?? 10;
    const failed = step === failAt;
    out.push(rec(step, { phase, startedMs: t, ms: took, ...(failed ? { status, type } : {}) }));
    t += took;
    if (failed) break;
  }
  return out;
}
/** 시나리오가 콘솔에 남기는 줄: 실패는 모두, 성공은 세 단계만 */
export const logged = (attempts) => attempts.filter((r) => !isOk(r) || KEEP_OK.includes(r.step));
/** k6 카운터 pay_step_total의 요약(k6 summary.json의 metrics 꼴) */
export function countsOf(attempts) {
  const m = {};
  for (const phase of ['warm', 'main']) for (const step of STEPS) for (const ok of [true, false]) m[counterKey(phase, step, ok)] = { type: 'counter', values: { count: 0, rate: 0 } };
  for (const r of attempts) m[counterKey(r.phase, r.step, isOk(r))].values.count += 1;
  return m;
}
