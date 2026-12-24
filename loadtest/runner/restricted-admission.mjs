#!/usr/bin/env node
// Q-T59 ⑦ 제한된 계정 1%가 섞인 입장 확정 부하의 인자·합본 파드 스크립트·판정(docs/features/queue-admission.md Q-T59, 쓰는 법 loadtest/README.md '예매 제한이 섞인 입장 부하(Q-T59 ⑦)').
// 실행은 run.mjs v1 restricted-admission이 하고 폴더마다 arm.json을 남긴다. 두 판의 비교는 여기서 한다:
//   node loadtest/runner/restricted-admission.mjs judge --read <폴더>[,<폴더>…] --no-read <폴더>[,<폴더>…] [--out <파일>]   통과 0, 실패·판정 못 함 1, 인자 오류 2
// 정본의 기준은 둘이다: 제한된 계정의 번호가 입장 자리를 쓰지 않는다, 입장 확정 p99가 사본 읽기 전보다 나빠진 값을 적는다. 나빠진 값의 한도는 정본에 없어 판정하지 않고 적기만 한다.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OUTCOMES, RESTRICTED_EVERY, SPEC_RATE, ticketNeed } from '../lib/restricted-admission.mjs';
import { UsageError } from './args.mjs';
import { POD_CPUS, TAG_NO_HOST, TAG_SATURATED } from './entry-scale.mjs';

/** read는 사본을 읽는 지금 판, no-read는 loadtest/gat310/no-restriction-read.patch를 적용한 기준선 판 */
export const VARIANTS = Object.freeze(['read', 'no-read']);
/** 계획한 요청 수의 99.9% [가정] 아래면 도착률 미달이다. 구간 끝에서 하나둘 덜 시작하는 것만 봐준다 */
export const MIN_SENT_RATIO = 0.999;

const INTS = {
  '--rate': ['rate', RESTRICTED_EVERY, 5000, SPEC_RATE],
  '--warm': ['warmS', 1, 120, 30],
  // 대기표 파일을 발생기 메모리에 통째로 올리므로 길이를 묶는다
  '--main': ['mainS', 5, 150, 60],
  '--replicas': ['replicas', 1, 8, 4],
  '--cpus': ['cpus', 1, 16, 4],
  '--memory-mi': ['memoryMi', 1024, 32768, 4096],
};

export function parseRestrictedArgs(argv) {
  const fail = (m) => { throw new UsageError(m); };
  const o = Object.fromEntries(Object.values(INTS).map(([k, , , def]) => [k, def]));
  let podCpus = '1';
  const seen = new Set();
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, v] = [argv[i], argv[i + 1]];
    if (!Object.hasOwn(INTS, flag) && !['--variant', '--pod-cpus', '--out'].includes(flag)) fail(`restricted-admission의 모르는 인자: ${flag}`);
    if (seen.has(flag)) fail(`${flag}를 두 번 줬다`);
    if (v === undefined || v === '' || v.startsWith('--')) fail(`${flag}에 값이 없다`);
    seen.add(flag);
    if (Object.hasOwn(INTS, flag)) {
      const [k, lo, hi] = INTS[flag];
      if (!/^\d+$/.test(v) || Number(v) < lo || Number(v) > hi) fail(`${flag}는 ${lo}~${hi}의 정수다: ${v}`);
      o[k] = Number(v);
    } else if (flag === '--variant') o.variant = v;
    else if (flag === '--pod-cpus') podCpus = v;
    else o.out = v;
  }
  if (!VARIANTS.includes(o.variant)) fail(`--variant는 ${VARIANTS.join('·')} 가운데 하나다(사본을 읽는 판인지 읽지 않는 기준선 판인지)`);
  if (!POD_CPUS.test(podCpus)) fail(`--pod-cpus는 0.25·0.5 또는 1~16이다: ${podCpus}`);
  return { command: 'v1', scenario: 'restricted-admission', ...o, podCpus: Number(podCpus) };
}

/** 합본 파드에서 돌 스크립트. 연결·서명·제한 사본은 합본에 든 queue-svc의 빌드 결과를 그대로 쓴다 */
export function stageScript(mode, plan, dir) {
  const call = { seed: 'seedStage', read: 'readStage', clean: 'cleanStage' }[mode];
  if (!call) throw new Error(`모르는 준비 명령이다: ${mode}`);
  return `import { createHotRedis } from '@peaket/platform'; import { appendFileSync, readFileSync } from 'node:fs'; import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const env = Object.fromEntries(readFileSync(process.env.PEAKET_BUNDLE_ENV_DIR + '/queue-svc.env', 'utf8').split('\\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const start = pathToFileURL(createRequire(process.cwd() + '/').resolve('@peaket/queue-svc/start'));
const { HmacQueueTokens } = await import(new URL('./modules/entry/adapters/hmac-tokens.js', start));
const { RedisBookingRestrictions } = await import(new URL('./modules/admission/adapters/redis-booking-restrictions.js', start));
const { ${call} } = await import(pathToFileURL(${JSON.stringify(`${dir}/runner/restricted-stage.mjs`)}));
const redis = await createHotRedis({ url: env.PEAKET_QUEUE_REDIS_URL, startupTimeoutMs: 30000 });
try {
  const deps = { redis, tokens: HmacQueueTokens.fromEnv(env), restrictions: new RedisBookingRestrictions(redis), nowMs: Date.now(), append: (t) => appendFileSync(${JSON.stringify(`${dir}/tickets.ndjson`)}, t) };
  console.log('@@RESULT ' + JSON.stringify(await ${call}(deps, ${JSON.stringify(plan)})));
} finally { await redis.close(); }`;
}

/** 발생기 콘솔에서 이 시나리오의 줄을 떼어 낸다. 남은 글은 공용 splitConsole이 읽는다 */
export function splitRestricted(text) {
  const records = [];
  const rest = [];
  for (const line of String(text ?? '').split('\n')) {
    if (line.startsWith('{"kind":"restricted_admission"')) records.push(JSON.parse(line));
    else rest.push(line);
  }
  return { records, rest: rest.join('\n') };
}

// ─────────── 판정 ───────────

const counter = (metrics, name) => metrics[name]?.values?.count ?? 0;

/**
 * 실행 하나의 판정. failures는 정본 기준을 어긴 것, problems는 이 실행으로 기준을 말할 수 없게 하는 것이다.
 * 5xx·시간 넘김·연결 실패는 기준을 어긴 것이 아니라 잰 것이 아니므로 problems다. 정상 거절(제한 계정의 403)은 둘 다 아니다.
 */
export function judgeArm(arm) {
  const { variant, rate, warmS, mainS, before, after, metrics, records } = arm;
  const reads = variant === 'read';
  const answers = Object.fromEntries(['open', 'restricted'].map((acct) => [acct, Object.fromEntries(OUTCOMES.map((o) => [o, counter(metrics, `admission_${acct}_${o}`)]))]));
  const { open, restricted } = answers;
  const total = (x) => OUTCOMES.reduce((s, o) => s + x[o], 0);
  const sent = { open: counter(metrics, 'http_reqs{phase:main,acct:open}'), restricted: counter(metrics, 'http_reqs{phase:main,acct:restricted}') };
  const p99Ms = metrics['http_req_duration{phase:main,acct:open}']?.values?.['p(99)'] ?? null;
  const failures = [];
  const problems = [];

  if (reads) {
    const passed = restricted.admitted + restricted.waiting;
    if (passed > 0) failures.push(`제한 계정 ${passed}명이 403 booking-restricted가 아니라 200을 받았다`);
    const used = { '입장 자리': after.restricted.slots, '곧 입장 대기열': after.restricted.soon, '1인 1순번 키': after.restricted.claims };
    for (const [what, n] of Object.entries(used)) if (n > 0) failures.push(`제한 계정 ${n}명이 ${what}를 썼다`);
    if (open.restricted > 0) failures.push(`제한 없는 계정 ${open.restricted}명이 403 booking-restricted를 받았다`);
  } else if (restricted.restricted + open.restricted > 0) problems.push('기준선 판이 제한 사본을 읽는다(패치하지 않은 이미지다)');

  const errors = open.error + restricted.error;
  if (errors > 0) problems.push(`뜻밖 응답 ${errors}건`);
  if (open.waiting > 0) problems.push(`제한 없는 계정 ${open.waiting}명이 자리를 받지 못했다(준비한 동시 입장 목표가 모자라다)`);
  const answered = open.admitted + restricted.admitted;
  if (errors === 0 && after.admitted !== answered) {
    (reads && after.admitted > answered ? failures : problems).push(`Redis의 입장 수 ${after.admitted}가 ADMITTED 응답 ${answered}건과 다르다`);
  }

  if (rate !== SPEC_RATE) problems.push(`정본의 도착률은 초당 ${SPEC_RATE}건이다(이 실행 ${rate}, 리허설)`);
  const planned = rate * mainS;
  const sentAll = sent.open + sent.restricted;
  if (sentAll < planned * MIN_SENT_RATIO) problems.push(`본구간 도착률 미달: ${sentAll}/${planned}건`);
  if (sent.restricted < (planned / RESTRICTED_EVERY) * MIN_SENT_RATIO) problems.push(`본구간의 제한 계정이 1%에 못 미친다: ${sent.restricted}/${planned / RESTRICTED_EVERY}명`);
  const noTicket = counter(metrics, 'admission_no_ticket');
  if (noTicket > 0) problems.push(`대기표가 모자라 보내지 못한 반복 ${noTicket}번`);
  if (arm.tickets !== ticketNeed({ rate, warmS, mainS })) problems.push(`준비한 대기표 수가 계획과 다르다: ${arm.tickets}`);
  if (!arm.generator?.valid) problems.push(`발생기 무효: ${arm.generator?.reasons?.join('; ') || '지표 없음'}`);
  for (const tag of arm.host?.tags ?? [TAG_NO_HOST]) if (tag === TAG_SATURATED || tag === TAG_NO_HOST) problems.push(tag);
  if (!(typeof p99Ms === 'number' && Number.isFinite(p99Ms))) problems.push('입장 확정 p99가 없다');
  if (records.filter((r) => r.acct === 'restricted').length !== total(restricted)) problems.push('제한 계정의 응답 기록 수가 셈과 다르다(콘솔이 잘렸다)');

  const expected = Math.floor(ticketNeed({ rate, warmS, mainS }) / RESTRICTED_EVERY);
  for (const [when, s] of [['앞', before], ['뒤', after]]) if (s.restricted.active < expected) problems.push(`부하 ${when}에 제한 사본이 모자란다: ${s.restricted.active}/${expected}`);
  if (before.serving !== after.serving || before.targetNow !== after.targetNow || before.calls !== after.calls) problems.push('부하 중에 serving·동시 입장 목표·전진 기록이 바뀌었다(입장 제어가 끼어들었다)');
  if (before.admitted !== 0) problems.push('시작할 때 이미 입장한 번호가 있다');

  return { variant, failures, problems, p99Ms, sent, answers, slots: after.restricted, examples: records.filter((r) => r.outcome !== (reads && r.acct === 'restricted' ? 'restricted' : 'admitted')).slice(0, 5) };
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = (x) => Math.round(x * 100) / 100;
/** 두 판이 같아야 하는 조건 */
const conditionOf = (a) => JSON.stringify([a.rate, a.warmS, a.mainS, a.stage?.replicas, a.stage?.podCpus, a.stage?.redisTls, a.stage?.services, a.generatorCpus]);

/**
 * 전체 판정. 사본을 읽는 판의 실행 하나라도 기준을 어기면 실패다. 어기지 않았어도 자료가 빠졌거나 기준선이 없으면 '판정 못 함'이다.
 * 나빠진 값은 판마다 p99의 중앙값을 빼서 적는다.
 */
export function judgeRestricted({ read, noRead }) {
  const reasons = [];
  const all = [...read, ...noRead];
  const wrong = [...read.filter((a) => a.variant !== 'read'), ...noRead.filter((a) => a.variant !== 'no-read')];
  if (wrong.length > 0) throw new Error('실행의 판(variant)이 준 자리와 다르다(--read와 --no-read를 바꿔 줬다)');
  if (new Set(all.map((a) => a.runTag)).size !== all.length) throw new Error('같은 실행을 두 번 줬다');
  const arms = all.map((a) => ({ runTag: a.runTag, ...judgeArm(a) }));
  const failures = arms.flatMap((a) => a.failures.map((f) => `${a.runTag}: ${f}`));
  reasons.push(...failures, ...arms.flatMap((a) => a.problems.map((p) => `${a.runTag}: ${p}`)));
  if (read.length === 0) reasons.push('사본을 읽는 판의 실행이 없다');
  if (noRead.length === 0) reasons.push('기준선 판의 실행이 없어 나빠진 값을 적지 못한다');
  if (new Set(all.map(conditionOf)).size > 1) reasons.push('실행마다 도착률·길이·무대가 달라 p99를 견줄 수 없다');
  const verdict = failures.length > 0 ? '실패' : reasons.length > 0 ? '판정 못 함' : '통과';
  const p99 = (v) => arms.filter((a) => a.variant === v && a.p99Ms !== null).map((a) => a.p99Ms);
  const comparable = read.length > 0 && noRead.length > 0 && arms.every((a) => a.problems.length === 0) && new Set(all.map(conditionOf)).size === 1;
  const p99Ms = { read: p99('read').map(round), noRead: p99('no-read').map(round), worseByMs: comparable ? round(median(p99('read')) - median(p99('no-read'))) : null };
  const warnings = verdict === '통과' && Math.min(read.length, noRead.length) < 3 ? ['판마다 3번보다 적게 쟀다. p99 차이가 실행마다의 흔들림보다 큰지 알 수 없다'] : [];
  return { requirement: 'Q-T59 ⑦', verdict, reasons, warnings, p99Ms, arms };
}

// ─────────── 명령 ───────────

function main(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!['--read', '--no-read', '--out'].includes(rest[i]) || !rest[i + 1]) throw new UsageError(`모르는 인자이거나 값이 없다: ${rest[i]}`);
    flags[rest[i]] = rest[i + 1];
  }
  if (command !== 'judge' || !flags['--read']) throw new UsageError('쓰는 법: node loadtest/runner/restricted-admission.mjs judge --read <폴더>[,…] --no-read <폴더>[,…] [--out <파일>]');
  const load = (list) => (list ?? '').split(',').filter(Boolean).map((d) => JSON.parse(readFileSync(join(resolve(d), 'arm.json'), 'utf8')));
  const out = judgeRestricted({ read: load(flags['--read']), noRead: load(flags['--no-read']) });
  const text = JSON.stringify(out, null, 2);
  if (flags['--out']) writeFileSync(resolve(flags['--out']), text);
  console.log(text);
  return out.verdict === '통과' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
