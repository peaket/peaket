// Q-T59 ⑦ 부하의 준비와 상태 읽기(합본 파드 안에서 돈다). 실행 도구가 이 파일과 ../lib/*.mjs를 파드가 붙인 폴더에 옮기고 stageScript(restricted-admission.mjs)로 부른다.
// Redis 연결·대기표 서명·제한 사본 쓰기는 서비스의 진짜 부품을 받아 쓴다. 서명 키는 파드 밖으로 나오지 않는다.
// 대기열은 진입 없이 만든다: 모든 번호의 차례가 막 온 상태로 두고(serving·serving_log), 모두 들어갈 만큼 동시 입장 목표(ctl targetNow)를 둔다.
import { v1AccountId, v1Pid, v1SessionId } from '../lib/v1.mjs';
import { isRestricted } from '../lib/restricted-admission.mjs';

const CHUNK = 5000;
const PARALLEL = 50;
const eventKey = (e, name) => `q:{event:${e}}:${name}`;
/** 이 부하가 만드는 회차 키(docs/data.md §3). 끝나면 모두 지운다 */
export const EVENT_KEYS = Object.freeze(['serving', 'serving_log', 'ctl', 'slots', 'slot_of', 'admitted', 'admits', 'req', 'soon', 'soon_at', 'soon_first', 'calls', 'call_req', 'adm_link', 'epoch']);

/** 번호 i의 대기표 내용. 상태를 읽을 때 같은 대기표를 다시 만들 수 있게 난수를 쓰지 않는다 */
export const claimsOf = (p, i) => ({ e: p.eventId, a: v1AccountId(p.runTag, i), d: 'load', s: i + 1, g: 1, seg: Math.floor(i / 1000), rq: `load-${i}`, jny: v1SessionId(p.runTag, i) });

const restrictedOf = (p) => Array.from({ length: p.need }, (_, i) => i).filter(isRestricted);
async function inBatches(list, size, fn) {
  const out = [];
  for (let k = 0; k < list.length; k += size) out.push(...(await Promise.all(list.slice(k, k + size).map(fn))));
  return out;
}
const run = (redis, key, name, ...args) => redis.command([name, key, ...args.map(String)], { key, deadlineMs: 5000 });

/** 회차를 '모두 차례가 온' 상태로 두고, 제한 사본과 대기표 파일을 만든다. append는 글을 대기표 파일 끝에 붙인다 */
export async function seedStage({ redis, tokens, restrictions, nowMs, append }, p) {
  const key = (name) => eventKey(p.eventId, name);
  await run(redis, key('serving'), 'SET', p.need);
  await run(redis, key('serving_log'), 'ZADD', p.need, Math.floor(nowMs / 1000));
  await run(redis, key('ctl'), 'HSET', 'targetNow', p.need + 1000);
  for (const name of ['serving', 'serving_log', 'ctl']) await run(redis, key(name), 'PEXPIREAT', p.untilMs);
  const applied = await inBatches(restrictedOf(p), PARALLEL, (i) => restrictions.apply({ accountId: v1AccountId(p.runTag, i), restrictionId: `load-${i}`, state: 'ACTIVE', version: 1, untilMs: p.untilMs }));
  if (!applied.every((r) => r.changed)) throw new Error('제한 사본을 쓰지 못한 계정이 있다(앞 실행의 사본이 남았다)');
  for (let from = 0; from < p.need; from += CHUNK) {
    let text = '';
    for (let i = from; i < Math.min(p.need, from + CHUNK); i += 1) text += `${JSON.stringify({ i, ticket: tokens.ticket(claimsOf(p, i)) })}\n`;
    await append(text);
  }
  return { tickets: p.need, restricted: applied.length };
}

const num = (v) => (v === null || v === undefined ? null : Number(String(v)));

/** 회차의 자리 상태와, 제한 계정이 자리·곧 입장 대기열·1인 1순번 키를 하나라도 썼는지 */
export async function readStage({ redis, tokens, restrictions }, p) {
  const key = (name) => eventKey(p.eventId, name);
  const list = await inBatches(restrictedOf(p), PARALLEL, async (i) => {
    const hash = tokens.hash(tokens.ticket(claimsOf(p, i)));
    const [slot, soon, claim, copy] = await Promise.all([
      run(redis, key('slot_of'), 'HGET', hash),
      run(redis, key('soon'), 'ZSCORE', hash),
      run(redis, `q:adm:{${v1Pid(p.runTag, i)}}:${p.eventId}`, 'GET'),
      restrictions.read(v1AccountId(p.runTag, i)),
    ]);
    return { slot: slot !== null, soon: soon !== null, claim: claim !== null, active: copy?.st === 'ACTIVE' };
  });
  const count = (k) => list.filter((x) => x[k]).length;
  return {
    serving: num(await run(redis, key('serving'), 'GET')),
    targetNow: num(await run(redis, key('ctl'), 'HGET', 'targetNow')),
    admitted: num(await run(redis, key('admitted'), 'GET')) ?? 0,
    soon: num(await run(redis, key('soon'), 'ZCARD')),
    calls: num(await run(redis, key('calls'), 'ZCARD')),
    restricted: { total: list.length, active: count('active'), slots: count('slot'), soon: count('soon'), claims: count('claim') },
  };
}

/** 이 실행이 만든 회차 키와 제한 사본을 지운다. 사람별 q:adm은 판매 종료에 스스로 사라진다 */
export async function cleanStage({ redis }, p) {
  for (const name of EVENT_KEYS) await run(redis, eventKey(p.eventId, name), 'UNLINK');
  await inBatches(restrictedOf(p), PARALLEL, (i) => run(redis, `q:rst:${v1AccountId(p.runTag, i)}`, 'UNLINK'));
  return { ok: true };
}
