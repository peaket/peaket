#!/usr/bin/env node
// 좌석 홀드 경로 Lua와 대기열 입장 확정 Lua의 서버 쪽 실행 시간을 옛 코드와 새 코드로 견준다(방법과 결과: docs/review/pilot-purchase-path-perf.md,
// 대기열 Lua는 docs/architecture.md §8.6 4의 7·ADR-0259 결정 8).
// 통합 시험과 같은 Valkey 이미지를 하나 띄우고, SLOWLOG가 명령마다 적은 마이크로초로 p50·p99를 구한다. 네트워크와 대기 시간은 이 값에 들어가지 않는다.
// Lua 원문은 seat-lua.mjs처럼 TS 모듈을 그대로 가져온다(git show로 그 커밋의 글을 임시 폴더에 내려 읽는다. 판 이름이 worktree면 작업 트리의 파일을 읽는다).
// KEYS·ARGV는 판마다 다를 수 있어 그 판의 원문을 보고 맞춘다(shapeOf). 옛 판이 1a85da7a가 아니어도(예: --base develop) 돈다.
// 원문을 고치지 않고, 느려진 판만 첫 줄(shebang이 없으면 맨 앞)에 빈 반복을 끼운다.
//
// 쓰는 법(저장소 뿌리에서, 측정 중에는 시험·빌드를 돌리지 않는다):
//   node loadtest/micro/lua-compare.mjs [--suite seat|queue|all] [--base 1a85da7a] [--head HEAD|worktree] [--blocks 40] [--calls 100] [--big-calls 100]
//                                       [--only 이름,이름] [--slow 이름,이름] [--slow-tiers 10,30,100] [--seed 1] [--reverse] [--slowlog-us 5] [--out 결과.json] [--md 표.md] [--raw] [--keep]
//   node loadtest/micro/lua-compare.mjs --help            (시나리오 이름만 보이고 끝낸다)
//   node loadtest/micro/lua-compare.mjs --suite queue --base HEAD --head worktree --dry   (두 판의 Lua를 읽어 시나리오마다 스크립트가 있는지만 보고 끝낸다. 컨테이너를 띄우지 않는다)
// --suite는 고를 Lua 묶음이다: seat(좌석 홀드, 기본), queue(대기열 입장 확정: 회차 슬롯 확인·입장·1인 1순번 위반 표시), all(둘 다).
// --raw는 호출 하나하나의 µs를 차례대로 JSON에 남긴다(Lua 가비지 수거가 도는 자리처럼 호출 위치별로 볼 때).
// 끝나면 쓴 컨테이너를 docker rm -f -v로 지운다(--keep이면 남긴다).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const INVENTORY = 'services/purchase-svc/src/modules/inventory';
/** 대기열 입장 확정 Lua(queue-svc). 가져오는 것이 없는 글 모듈이다 */
const QUEUE_ADMISSION = 'services/queue-svc/src/modules/admission/adapters';
/** 통합 시험의 valkey/valkey:8.1-alpine을 deploy/local/valkey.yaml과 같은 다이제스트로 고정한다 */
const IMAGE = 'valkey/valkey:8.1-alpine@sha256:2602ace2be6569bc2bbb06f873776516ab9089821525be34f4305c67eb9db02a';
const { createClient } = createRequire(join(ROOT, 'packages', 'platform', 'package.json'))('redis');

const opt = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const flag = (name) => process.argv.includes(`--${name}`);
const SUITE = opt('suite', 'seat');
if (!['seat', 'queue', 'all'].includes(SUITE)) throw new Error('--suite는 seat·queue·all 가운데 하나다');
const BASE = opt('base', '1a85da7a');
const HEAD = opt('head', 'HEAD');
const BLOCKS = Number(opt('blocks', '40'));
const CALLS = Number(opt('calls', '100'));
const BIG_CALLS = Number(opt('big-calls', '100'));
const ONLY = opt('only', '') ? new Set(opt('only', '').split(',')) : null;
const SLOW = new Set(opt('slow', 'sale-count,pin-4,release-failed-4,expire-100,precheck-ok,admit-ok').split(',').filter(Boolean));
const SLOW_TIERS = opt('slow-tiers', '10,30,100').split(',').map(Number); // 일부러 느리게 만드는 정도(%)
const SEED = Number(opt('seed', '1'));
const OUT = opt('out', join(ROOT, '.cache', 'peaket-loadtest', `lua-compare-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
const MD = opt('md', '');
// 값이 0이면 Valkey 8.1은 Lua 안의 redis.call까지 하나하나 기록해 기록 비용이 Lua 시간에 더해지고 기록이 넘친다. 맨 바깥 EVALSHA(재는 것 중 가장 짧아도 15µs대)만 남도록 5µs로 둔다
const SLOWLOG_US = Number(opt('slowlog-us', '5'));
if (!Number.isInteger(BLOCKS) || BLOCKS < 3) throw new Error('--blocks는 3 이상의 정수다(결과를 낼 때는 30 이상)');
// Lua 가비지 수거는 스크립트 50번마다 한 걸음 돈다: 다리 길이를 50의 배수로 해서 두 쪽이 같은 수의 걸음을 맞게 한다
for (const n of [CALLS, BIG_CALLS]) if (!Number.isInteger(n) || n < 50 || n % 50 !== 0) throw new Error('호출 수는 50의 배수다');

function rng(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const DITHER = rng(SEED);

// ── Lua 원문 ─────────────────────────────────────────────────────────────────────────────────────────────────────
// 모듈 이름은 묶음 사이에 겹치지 않는다(시나리오는 파일 이름으로 고른다)
const SOURCES = [
  ...['hold-lua.ts', 'auto-hold-lua.ts', 'expire-lua.ts', 'pin-lua.ts', 'purchase-session-lua.ts', 'sale-count-lua.ts', 'order-hold-lua.ts', 'rebuild-lua.ts', 'hold-lifecycle-lua.ts'].map((file) => ({ suite: 'seat', dir: `${INVENTORY}/adapters`, file })),
  // 추가 검증 통과 Lua(queue-svc modules/verification, BAT-200)가 생기면 여기에 그 파일을 더하고 아래 대기열 시나리오처럼 add한다
  { suite: 'queue', dir: QUEUE_ADMISSION, file: 'admission-lua.ts' },
];
const wanted = (suite) => SUITE === 'all' || SUITE === suite;
const tempDirs = [];

/** 그 판의 Lua 모듈을 임시 폴더에 내려 읽어 {모듈: 이름들}을 돌려준다. 그 판에 없는 모듈(옛 커밋의 hold-lifecycle-lua.ts 같은)은 건너뛴다. 판이 worktree면 작업 트리를 읽는다 */
async function loadLua(rev) {
  const dir = mkdtempSync(join(tmpdir(), 'lua-compare-'));
  tempDirs.push(dir);
  const show = (p) => (rev === 'worktree' ? readFileSync(join(ROOT, p), 'utf8') : execFileSync('git', ['-C', ROOT, 'show', `${rev}:${p}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 }));
  // pin-lua.ts는 domain/pin.ts의 상수 하나만 가져온다(그 모듈은 다른 도메인을 줄줄이 가져오므로 값만 옮겨 적는다)
  const ttl = wanted('seat') ? /export const FAILED_HOLD_MARK_TTL_MS = (.+?);/.exec(show(`${INVENTORY}/domain/pin.ts`))[1] : '0';
  const present = [];
  for (const { suite, dir: from, file: m } of SOURCES) {
    if (!wanted(suite)) continue;
    let text;
    try {
      text = show(`${from}/${m}`);
    } catch {
      continue;
    }
    text = text.replace(/from '\.\/([\w-]+)\.js'/g, "from './$1.ts'").replace(/import \{ FAILED_HOLD_MARK_TTL_MS \} from '\.\.\/domain\/pin\.js';/, `const FAILED_HOLD_MARK_TTL_MS = ${ttl};`);
    writeFileSync(join(dir, m), text);
    present.push(m);
  }
  const out = {};
  for (const m of present) out[m] = await import(pathToFileURL(join(dir, m)).href);
  return out;
}

/** 그 판의 좌석 Lua가 받는 KEYS·ARGV의 갈래. 커밋 이름이 아니라 원문을 보고 정한다 */
function shapeOf(lua) {
  const reads = (file, script, text) => lua[file]?.[script]?.includes(text) === true;
  return {
    /** 주문 뒤·정지 집합 ordered·paused를 받는다(HOT-070) */
    ordered: 'hold-lifecycle-lua.ts' in lua,
    /** 우선 구매 보류 인덱스 prio를 받는다: 묶기와, 판매 상태 셈·홀드 쪽 읽기가 따로 바뀌었다(GAT-135) */
    pinPrio: reads('pin-lua.ts', 'PIN_LUA', '#KEYS - 11'),
    countPrio: reads('sale-count-lua.ts', 'SALE_COUNT_LUA', 'KEYS[5]'),
    /** 구매 세션의 홀드 좌석 목록이 회차 슬롯에 있어 좌석 Lua가 함께 읽고 쓴다(ADR-0512). 앞 판은 세션 상태의 h:·fh 칸이고 좌석 Lua는 목록을 몰랐다 */
    heldList: typeof lua['hold-lifecycle-lua.ts']?.CLOSE_SESSION_HOLDS_LUA === 'string',
    /** 실패 해제도 푼 좌석을 그 목록에서 빼려고 목록 키를 맨 끝에 받는다(FIX-hold-overlap-2026-12-23) */
    failedList: reads('pin-lua.ts', 'RELEASE_FAILED_LUA', '#KEYS ~= 10 + n'),
  };
}

// ── 키와 기본 상태(5만 석 회차, docs/data.md §3의 키 이름) ──────────────────────────────────────────────────────────────
const E = 'perf-event-1';
const P = `s:{event:${E}}`;
const K = {
  bitmap: `${P}:bitmap`, expiry: `${P}:expiry`, stream: `${P}:stream`, epoch: `${P}:epoch`, secver: `${P}:secver`, fence: `${P}:fence`,
  ordered: `${P}:ordered`, paused: `${P}:paused`, prio: `${P}:prio`, rebuild: `${P}:rebuild`, ctl: `${P}:ctl`, autoCur: `${P}:auto_cur`, section: `${P}:sec:`,
  hold: (i) => `${P}:hold:${i}`, holds: (psid) => `${P}:holds:${psid}`, idem: (a) => `${P}:idem:${a}:99999999-0000-4000-8000-000000000001`, quota: (a) => `${P}:quota:${a}`, rel: (a) => `${P}:rel:${a}`, failed: (h) => `${P}:failed:${h}`,
  session: (j) => `s:session:{${j}}`,
};
const HOLD = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';
const PSID = '33333333-3333-4333-8333-333333333333';
const FENCE = '1700000000000001';
/** 홀드 요청 지문(hex 64) */
const FINGERPRINT = 'ab'.repeat(32);
const BITMAP = Buffer.alloc(6250, 0xaa); // 5만 석, 절반이 잡힌 비트맵
const seats = (n, perSection = 20) => Array.from({ length: n }, (_, i) => ({
  index: 1000 + i, sectionIndex: Math.floor(i / perSection), seatOffset: i % perSection, seatId: `seat-${1000 + i}`,
  tierId: '44444444-4444-4444-8444-444444444444', sectionId: `sec-${String(Math.floor(i / perSection)).padStart(4, '0')}`,
}));
const seatArgs = (S) => S.flatMap((s) => [String(s.index), String(s.sectionIndex), String(s.seatOffset), s.seatId, s.tierId, s.sectionId]);
const holdKeys = (S) => S.map((s) => K.hold(s.index));
const members = (S) => S.map((s) => String(s.index));
const pairs = (S, score) => S.flatMap((s) => [String(score), String(s.index)]);
const putBits = (S, bit) => ['BITFIELD', K.bitmap, ...S.flatMap((s) => ['SET', 'u1', String(s.index), bit])];
const setBits = (S) => putBits(S, '1');
const clearBits = (S) => putBits(S, '0');
/** 홀드 좌석 목록의 h:{holdId} 칸 글이자 앱이 읽어 넘기는 글 */
const listText = (S) => S.map((s) => s.seatId).join(',');
/** 이 홀드가 적힌 목록. 앞 판은 이 키를 보지 않으므로 어느 판에서든 함께 만들어 둔다 */
const heldList = (S) => ['HSET', K.holds(PSID), `h:${HOLD}`, listText(S), 'fh', '1'];
/** 홀드 Lua가 쓰는 칸 그대로(hold-lua.ts). exp·extra만 시나리오마다 다르다 */
const hset = (s, exp, owner = OWNER, extra = []) => ['HSET', K.hold(s.index), 'holdId', HOLD, 'owner', owner, 'psid', PSID, 'fence', FENCE, 'heldAt', String(exp - 420000), 'exp', String(exp), 'kind', 'FAN', 'ext', '0', ...extra];
/** 다른 사람의 홀드가 있는 보통 상태: 만료 인덱스 5,000개, 주문 뒤 집합 2,000개, Stream 1,000건, 구역 20개 */
function baseState(ctx) {
  const zs = (from, count, score) => Array.from({ length: count }, (_, i) => [String(score), String(from + i)]).flat();
  const cmds = [
    ['FLUSHALL'],
    ['SET', K.bitmap, BITMAP],
    ['HSET', K.epoch, 'epoch', '1700000000', 'node', 'standalone', 'gen', '1', 'chk', '0'],
    ['HSET', K.secver, ...Array.from({ length: 20 }, (_, i) => [String(i), '7']).flat()],
    ['SET', K.fence, FENCE],
    ['ZADD', K.expiry, ...zs(20000, 5000, ctx.keep)],
    ['ZADD', K.ordered, ...zs(30000, 2000, ctx.now())],
  ];
  for (let i = 0; i < 1000; i++) cmds.push(['XADD', K.stream, '*', 'type', 'HELD', 'seatIdx', String(i)]);
  return cmds;
}

// ── 시나리오: 부를 때마다 상태를 만들고(each), 대상 스크립트만 잰다 ───────────────────────────────────────────────────
// each·call의 둘째 인자 v는 부를 판이다: v.side는 옛 판(old)·새 판(new), v.shape는 그 판의 KEYS·ARGV 갈래(shapeOf).
// old: true는 옛 판과 늘 견준다, false는 절대값만, 'auto'는 옛 판에 그 스크립트가 있을 때만 견준다
const scenarios = [];
const add = (s) => scenarios.push({ big: false, suite: 'seat', ...s });

function expireScenario(name, n, m) {
  const S = seats(n);
  const owners = Array.from({ length: m }, (_, j) => `aaaaaaaa-0000-4000-8000-${String(j).padStart(12, '0')}`);
  const each = n / m;
  add({
    name, title: `만료 Lua ${n}석(계정 ${m})`, seats: n, big: n >= 100, module: 'expire-lua.ts', script: 'EXPIRE_LUA', old: true,
    expect: (r) => r[0] === 'OK' && Number(r[2]) === n,
    each: (ctx) => {
      const exp = ctx.now() - 60000;
      return [
        ['DEL', ...holdKeys(S)],
        ...S.map((s, i) => hset(s, exp, owners[Math.floor(i / each)])),
        setBits(S),
        ['ZADD', K.expiry, ...pairs(S, exp)],
        ...owners.flatMap((a) => [['SET', K.quota(a), String(each)], ['DEL', K.rel(a)]]),
      ];
    },
    call: (ctx, v) => {
      const keys = [K.bitmap, K.expiry, K.stream, K.epoch, K.secver, ...holdKeys(S), ...owners.map(K.quota), ...owners.map(K.rel)];
      const fields = S.flatMap((s, i) => [String(s.index), HOLD, FENCE, String(Math.floor(i / each) + 1), String(s.sectionIndex), String(s.seatOffset), s.seatId, s.tierId, s.sectionId]);
      const head = ['30000', K.section, String(ctx.keep), String(m)];
      return v.shape.ordered ? { keys: [...keys, K.ordered], args: [...head, '', ...owners, ...fields] } : { keys, args: [...head, ...owners, ...fields] };
    },
  });
}
expireScenario('expire-4', 4, 1);
expireScenario('expire-100', 100, 25);

{
  const S = seats(4);
  // 새 홀드가 만드는 것을 모두 지운다(구매 세션의 첫 홀드)
  const noHold = [['DEL', ...holdKeys(S), K.quota(OWNER), K.rel(OWNER), K.idem(OWNER), K.holds(PSID), K.autoCur], clearBits(S), ['ZREM', K.expiry, ...members(S)]];
  const holdCall = (ctx, v) => {
    const keys = [K.bitmap, K.expiry, K.quota(OWNER), K.stream, K.idem(OWNER), K.epoch, K.ctl, K.rel(OWNER), K.secver, K.fence];
    const args = [OWNER, PSID, HOLD, FINGERPRINT, '4', '420000', String(ctx.keep), K.section];
    return v.shape.heldList
      ? { keys: [...keys, K.holds(PSID), ...holdKeys(S)], args: [...args, String(ctx.keep), ...seatArgs(S)] }
      : { keys: [...keys, ...holdKeys(S)], args: [...args, ...seatArgs(S)] };
  };
  // 목록이 세션 상태에 있던 판은 이 뒤에 목록을 적는 Lua(다른 슬롯)를 한 번 더 불렀다. 그 시간은 여기에 들지 않는다
  add({
    name: 'hold-4', title: '홀드 Lua 4석(성공)', seats: 4, module: 'hold-lua.ts', script: 'HOLD_LUA', old: true,
    expect: (r) => r[0] === 'OK',
    each: () => noHold,
    call: holdCall,
  });
  // 온세일의 대부분인 길이다. 목록 검사는 경합을 지난 뒤라 여기서는 새 판이 느려지지 않아야 한다(ADR-0512)
  add({
    name: 'hold-conflict-4', title: '홀드 Lua 4석(마지막 좌석이 이미 잡힘, 경합 409)', seats: 4, module: 'hold-lua.ts', script: 'HOLD_LUA', old: true,
    expect: (r) => r[0] === 'CONFLICT',
    setup: () => [...noHold, setBits(S.slice(3))],
    call: holdCall,
  });
  // 한 쪽(후보 묶음 32개)을 넘기고 첫 묶음을 잡는다
  const page = seats(32 * 4);
  const groups = Array.from({ length: 32 }, (_, g) => page.slice(4 * g, 4 * g + 4));
  add({
    name: 'auto-hold-4', title: '자동 배정 Lua 4석(후보 묶음 32개, 첫 묶음)', seats: 4, module: 'auto-hold-lua.ts', script: 'AUTO_HOLD_LUA', old: 'auto',
    expect: (r) => r[0] === 'OK',
    setup: () => [clearBits(page)],
    each: () => noHold,
    call: (ctx, v) => {
      const keys = [K.bitmap, K.expiry, K.quota(OWNER), K.stream, K.idem(OWNER), K.epoch, K.ctl, K.rel(OWNER), K.secver, K.fence, K.autoCur];
      const args = [OWNER, PSID, HOLD, FINGERPRINT, '4', '420000', String(ctx.keep), K.section, 'cond', '0', String(groups.length), '4'];
      const candidates = groups.flatMap((g) => ['FIRST', '0', String(g.length), ...seatArgs(g)]);
      return v.shape.heldList
        ? { keys: [...keys, K.holds(PSID), ...holdKeys(page)], args: [...args, String(ctx.keep), ...candidates] }
        : { keys: [...keys, ...holdKeys(page)], args: [...args, ...candidates] };
    },
  });
  const holdStateOf = (H) => (ctx) => {
    const exp = ctx.now() + 300000;
    return [['DEL', ...holdKeys(S)], ...H.map((s) => hset(s, exp)), setBits(H), ['ZADD', K.expiry, ...pairs(H, exp)], heldList(H)];
  };
  const holdState = holdStateOf(S);
  add({
    name: 'pin-4', title: '묶기 Lua 4석(내 홀드)', seats: 4, module: 'pin-lua.ts', script: 'PIN_LUA', old: true,
    expect: (r) => r[0] === 'OK' && Number(r[2]) === 0,
    each: (ctx) => [...holdState(ctx), ['ZADD', K.ordered, ...pairs(S, ctx.now() - 30000)]],
    call: (ctx, v) => {
      const keys = [K.bitmap, K.expiry, K.quota(OWNER), K.stream, K.epoch, K.secver, K.fence, ...holdKeys(S), K.failed(HOLD), ...(v.shape.ordered ? [K.ordered, K.paused] : []), ...(v.shape.pinPrio ? [K.prio] : [])];
      return { keys, args: [OWNER, PSID, HOLD, '4', '1', '420000', String(ctx.keep), K.section, ...seatArgs(S)] };
    },
  });
  add({
    name: 'release-failed-4', title: '실패 해제 Lua 4석', seats: 4, module: 'pin-lua.ts', script: 'RELEASE_FAILED_LUA', old: true,
    expect: (r) => r[0] === 'OK' && Number(r[1]) === 4,
    each: (ctx) => [...holdState(ctx), ['ZADD', K.ordered, ...pairs(S, ctx.now() - 30000)], ['SET', K.quota(OWNER), '4']],
    call: (ctx, v) => {
      const keys = [K.bitmap, K.expiry, K.quota(OWNER), K.stream, K.epoch, K.secver, ...holdKeys(S), K.failed(HOLD), ...(v.shape.ordered ? [K.ordered, K.paused] : []), ...(v.shape.failedList ? [K.holds(PSID)] : [])];
      return { keys, args: [OWNER, HOLD, String(ctx.keep), K.section, ...seatArgs(S)] };
    },
  });
  const orderHoldSetup = (ctx) => S.map((s) => hset(s, ctx.keep));
  add({
    name: 'order-hold-4', title: '주문 홀드 확인 Lua 4석', seats: 4, module: 'order-hold-lua.ts', script: 'ORDER_HOLD_LUA', old: true,
    expect: (r) => r[0] === 'OK',
    setup: orderHoldSetup,
    call: () => ({ keys: [K.epoch, ...holdKeys(S)], args: [HOLD, OWNER, PSID] }),
  });
  add({
    name: 'order-hold-expiry-4', title: '결제 시도 홀드 만료 Lua 4석', seats: 4, module: 'order-hold-lua.ts', script: 'ORDER_HOLD_EXPIRY_LUA', old: true,
    expect: (r) => /^\d+$/.test(String(r)),
    setup: orderHoldSetup,
    call: () => ({ keys: holdKeys(S), args: [HOLD] }),
  });
  // 여기부터 HOT-070의 Lua(1a85da7a에는 없어 그 판과는 견주지 못하고 절대값만 잰다). heldList인 판은 목록 키와 앱이 읽은 목록 글도 받는다
  const listKey = (v) => (v.shape.heldList ? [K.holds(PSID)] : []);
  const seenList = (v, H = S) => (v.shape.heldList ? [listText(H)] : []);
  // 앱이 아래 Lua들 앞에서 목록을 찾는 읽기다. 목록이 세션 상태에 있던 판은 스크립트가 아니라 HGET 한 번이라 견줄 것이 없다
  add({
    name: 'held-seats-4', title: '홀드 좌석 목록 읽기 Lua(4석 홀드)', seats: 4, module: 'hold-lifecycle-lua.ts', script: 'HELD_SEATS_LUA', old: 'auto',
    expect: (r) => r[0] === 'OK' && r[1] === listText(S),
    setup: () => [heldList(S)],
    call: () => ({ keys: [K.epoch, K.holds(PSID)], args: [HOLD] }),
  });
  add({
    name: 'hold-read-4', title: '홀드 다시 읽기 Lua 4석', seats: 4, module: 'hold-lifecycle-lua.ts', script: 'HOLD_READ_LUA', old: 'auto',
    expect: (r) => r[0] === 'OK',
    setup: (ctx) => [...orderHoldSetup(ctx), heldList(S)],
    call: (ctx, v) => ({ keys: [K.epoch, ...listKey(v), ...holdKeys(S)], args: [HOLD, OWNER, PSID, ...seenList(v)] }),
  });
  add({
    name: 'hold-release-4', title: '홀드 해제 Lua 4석', seats: 4, module: 'hold-lifecycle-lua.ts', script: 'HOLD_RELEASE_LUA', old: 'auto',
    expect: (r) => r[0] === 'OK' && Number(r[1]) === 4,
    each: (ctx) => [...holdState(ctx), ['SET', K.quota(OWNER), '4'], ['DEL', K.rel(OWNER)]],
    call: (ctx, v) => ({
      keys: [K.bitmap, K.expiry, K.quota(OWNER), K.stream, K.epoch, K.secver, K.rel(OWNER), K.ordered, K.paused, ...listKey(v), ...holdKeys(S)],
      args: [OWNER, HOLD, PSID, '30000', String(ctx.keep), K.section, ...seenList(v), ...seatArgs(S)],
    }),
  });
  const longer = (name, title, script) => add({
    name, title, seats: 4, module: 'hold-lifecycle-lua.ts', script, old: 'auto',
    expect: (r) => r[0] === 'OK',
    each: holdState,
    call: (ctx, v) => ({ keys: [K.expiry, K.epoch, ...listKey(v), ...holdKeys(S)], args: [OWNER, HOLD, PSID, '180000', ...seenList(v)] }),
  });
  longer('hold-extend-4', '홀드 연장 Lua 4석', 'HOLD_EXTEND_LUA');
  longer('hold-grace-4', '결제 화면 진입 3분 Lua 4석', 'HOLD_GRACE_LUA');
  // 좌석을 하나 더 누른 때: 3석 홀드에 1석을 더한다
  const kept = S.slice(0, 3);
  const added = S.slice(3);
  const keptState = holdStateOf(kept);
  add({
    name: 'hold-amend-4', title: '홀드 좌석 바꾸기 Lua(3석에 1석 더하기)', seats: 4, module: 'hold-lifecycle-lua.ts', script: 'HOLD_AMEND_LUA', old: 'auto',
    expect: (r) => r[0] === 'OK',
    each: (ctx) => [...keptState(ctx), clearBits(added), ['ZREM', K.expiry, ...members(added)], ['SET', K.quota(OWNER), '3'], ['DEL', K.rel(OWNER)]],
    call: (ctx, v) => ({
      keys: [K.bitmap, K.expiry, K.quota(OWNER), K.stream, K.epoch, K.secver, K.rel(OWNER), K.fence, K.ctl, ...listKey(v), ...holdKeys(S)],
      args: [OWNER, PSID, HOLD, String(ctx.keep), '30000', K.section, '4', ...seenList(v, kept), ...S.flatMap((s) => [...seatArgs([s]), added.includes(s) ? '1' : '', ''])],
    }),
  });
  add({
    name: 'hold-mark-4', title: '주문 표시 Lua 4석', seats: 4, module: 'hold-lifecycle-lua.ts', script: 'HOLD_MARK_ORDERED_LUA', old: 'auto',
    expect: (r) => r[0] === 'OK' && Number(r[1]) === 4,
    each: (ctx) => [...holdState(ctx), ['ZREM', K.ordered, ...members(S)]],
    call: (ctx) => ({ keys: [K.ordered, K.epoch, ...holdKeys(S)], args: [OWNER, HOLD, PSID, String(ctx.keep), String(ctx.keep), ...members(S)] }),
  });
}

function freezeScenario(name, n) {
  const S = seats(n);
  add({
    name, title: `결제 정지 옮기기 Lua ${n}석`, seats: n, big: n >= 100, module: 'hold-lifecycle-lua.ts', script: 'HOLD_FREEZE_LUA', old: 'auto',
    expect: (r) => r[0] === 'OK' && Number(r[1]) === n,
    each: (ctx) => {
      const now = ctx.now();
      const exp = now + 300000;
      return [
        ['DEL', ...holdKeys(S)],
        ...S.map((s) => hset(s, exp, OWNER, ['ordAt', String(now - 30000), 'maxStay', String(now + 900000)])),
        ['ZADD', K.expiry, ...pairs(S, exp)],
        ['ZADD', K.ordered, ...pairs(S, now - 30000)],
        ['ZREM', K.paused, ...members(S)],
      ];
    },
    call: (ctx) => ({ keys: [K.ordered, K.expiry, K.paused, K.epoch, ...holdKeys(S)], args: [String(ctx.now() - 10000), String(ctx.keep), ...members(S)] }),
  });
}
function thawScenario(name, n) {
  const S = seats(n);
  add({
    name, title: `결제 정지 되돌리기 Lua ${n}석`, seats: n, big: n >= 100, module: 'hold-lifecycle-lua.ts', script: 'HOLD_THAW_LUA', old: 'auto',
    expect: (r) => r[0] === 'OK' && Number(r[1]) === n,
    each: (ctx) => {
      const now = ctx.now();
      const maxStay = now + 900000;
      return [
        ['DEL', ...holdKeys(S)],
        ...S.map((s) => hset(s, now - 1000, OWNER, ['ordAt', String(now - 30000), 'maxStay', String(maxStay), 'rem', '180000'])),
        ['ZADD', K.paused, ...pairs(S, maxStay)],
        ['ZREM', K.expiry, ...members(S)],
        ['ZREM', K.ordered, ...members(S)],
      ];
    },
    call: (ctx) => ({ keys: [K.paused, K.expiry, K.ordered, K.epoch, ...holdKeys(S)], args: [String(ctx.keep), ...members(S)] }),
  });
}
freezeScenario('hold-freeze-4', 4);
freezeScenario('hold-freeze-200', 200);
thawScenario('hold-thaw-4', 4);
thawScenario('hold-thaw-200', 200);

add({
  name: 'hold-page', title: '홀드 쪽 읽기 Lua 1,000건', seats: 1000, module: 'sale-count-lua.ts', script: 'HOLD_PAGE_LUA', old: 'auto',
  expect: (r) => Array.isArray(r) && r.length === 1000,
  call: (ctx, v) => ({ keys: [K.expiry, K.paused, ...(v.shape.countPrio ? [K.prio] : [])], args: ['0', '1000'] }),
});
add({
  name: 'sale-count', title: '판매 상태 셈 Lua(비트맵 5만 석)', seats: 0, module: 'sale-count-lua.ts', script: 'SALE_COUNT_LUA', old: true,
  expect: (r) => r[0] === 'OK',
  call: (ctx, v) => ({ keys: [K.bitmap, K.expiry, K.epoch, ...(v.shape.ordered ? [K.paused] : []), ...(v.shape.countPrio ? [K.prio] : [])], args: [] }),
});
{
  const jti = '55555555-5555-4555-8555-555555555555';
  const sessionKey = K.session(jti);
  /** 홀드 목록 칸(h:{holdId}·fh) */
  const listFields = (holds) => ['fh', '1', ...Array.from({ length: holds }, (_, h) => [`h:88888888-0000-4000-8000-${String(h).padStart(12, '0')}`, 'seat-1000,seat-1001,seat-1002,seat-1003']).flat()];
  /** 세션 상태. 목록 칸은 목록이 여기 있던 판에만 둔다. sel(세션 TTL)을 모르는 판은 그 칸을 읽지 않는다 */
  const session = (v, until, max, holds) => ['HSET', sessionKey, 'acct', OWNER, 'login', '66666666-6666-4666-8666-666666666666', 'event', E, 'jny', '77777777-7777-4777-8777-777777777777', 'cpk', 'B'.repeat(88), 'seq', '3',
    'idle', String(until), 'started', String(max - 1200000), 'max', String(max), 'sel', String(until), 'sev', '1', ...(v.shape.heldList ? [] : listFields(holds))];
  // 목록이 회차 슬롯에 있는 판은 세션을 끝낸 뒤 목록을 따로 닫는다(close-session). 두 값을 더한 것이 옛 판의 끝내기와 같은 일이다
  for (const holds of [1, 5]) {
    add({
      name: `end-session-${holds}hold${holds > 1 ? 's' : ''}`, title: `세션 끝내기 Lua(홀드 ${holds}개)`, seats: 0, module: 'purchase-session-lua.ts', script: 'END_SESSION_LUA', old: true,
      expect: (r) => r[0] === 'ENDED',
      each: (ctx, v) => [['DEL', sessionKey], session(v, ctx.now() + 300000, ctx.keep, holds)],
      call: () => ({ keys: [sessionKey], args: [] }),
    });
    add({
      name: `close-session-${holds}hold${holds > 1 ? 's' : ''}`, title: `홀드 좌석 목록 닫기 Lua(홀드 ${holds}개)`, seats: 0, module: 'hold-lifecycle-lua.ts', script: 'CLOSE_SESSION_HOLDS_LUA', old: 'auto',
      expect: (r) => r.length === 2 * holds,
      each: (ctx) => [['DEL', K.holds(jti)], ['HSET', K.holds(jti), ...listFields(holds)], ['PEXPIREAT', K.holds(jti), String(ctx.keep)]],
      call: () => ({ keys: [K.holds(jti)], args: ['60000'] }),
    });
  }
  const sweep = (name, title, maxOffset, want) => add({
    name, title, seats: 0, module: 'purchase-session-lua.ts', script: 'SWEEP_SESSION_LUA', old: true,
    expect: (r) => r[0] === want[0] && (want[1] === undefined || r[1] === want[1]),
    each: (ctx, v) => [['DEL', sessionKey], session(v, ctx.now() + 300000, ctx.now() + maxOffset, 1)],
    call: () => ({ keys: [sessionKey], args: ['300000'] }),
  });
  sweep('sweep-live', '세션 정리 점검 Lua(살아 있음)', 900000, ['LIVE']);
  // 유휴 종료는 세션 TTL이 생긴 판(ADR-0491)에서 먼저 오지 않으므로, 어느 판에나 있는 최대 체류 종료로 잰다
  sweep('sweep-ended', '세션 정리 점검 Lua(최대 체류 종료)', -1000, ['ENDED', 'MAX_STAY']);
}
add({
  name: 'begin-rebuild', title: '다시 만들기 시작 Lua', seats: 0, module: 'rebuild-lua.ts', script: 'BEGIN_REBUILD_LUA', old: true,
  expect: (r) => r[0] === 'OK',
  each: (ctx) => {
    const z = (count, from) => Array.from({ length: count }, (_, i) => [String(ctx.keep), String(from + i)]).flat();
    return [['DEL', K.epoch, K.rebuild], ['SET', K.bitmap, BITMAP], ['ZADD', K.expiry, ...z(300, 40000)], ['ZADD', K.ordered, ...z(100, 41000)], ['ZADD', K.paused, ...z(20, 42000)]];
  },
  call: (ctx, v) => {
    const keys = [K.bitmap, K.expiry, K.epoch, K.rebuild];
    return { keys: v.shape.ordered ? [...keys, K.ordered, K.paused] : keys, args: ['2', String(ctx.keep)] };
  },
});
{
  // 한 세션에 홀드 둘씩, 한 번에 부르는 상한 200개
  const items = Array.from({ length: 200 }, (_, i) => ({ key: K.holds(`99999999-0000-4000-8000-${String(i >> 1).padStart(12, '0')}`), holdId: `88888888-0000-4000-8000-${String(i).padStart(12, '0')}` }));
  add({
    name: 'rebuild-lists-200', title: '다시 만들기 홀드 좌석 목록 Lua(홀드 200개)', seats: 200, big: true, module: 'rebuild-lua.ts', script: 'REBUILD_SESSION_HOLDS_LUA', old: 'auto',
    expect: (r) => r[0] === 'OK' && Number(r[1]) === items.length,
    setup: () => [['DEL', K.epoch], ['SET', K.rebuild, '2']],
    each: () => [['DEL', ...items.map((x) => x.key)]],
    call: (ctx) => ({ keys: [K.epoch, K.rebuild, ...items.map((x) => x.key)], args: ['2', String(ctx.keep), ...items.flatMap((x) => [x.holdId, 'seat-1000,seat-1001,seat-1002,seat-1003'])] }),
  });
}

// ── 대기열 입장 확정 Lua(docs/features/queue-admission.md §6 '입장 확정의 첫 구현', docs/data.md §3의 q:{event:E} 키) ─────────────────────────
// 오픈 10분 뒤 회차: serving 100,000, serving_log 600칸(초마다), 빠진 번호 비트맵 12.5KB, verify 1,000칸, 자리 3,000개, 곧 입장 200명, 전진 기록 60칸.
// 잴 번호(50,000)의 차례는 약 5분 전이라 유예(15분) 안이다
const QE = 'perf-queue-1';
const QP = `q:{event:${QE}}`;
const QK = {
  serving: `${QP}:serving`, servingLog: `${QP}:serving_log`, removed: `${QP}:removed`, skipped: `${QP}:skipped`, verify: `${QP}:verify`, notice: `${QP}:notice`,
  soon: `${QP}:soon`, soonAt: `${QP}:soon_at`, soonFirst: `${QP}:soon_first`, slotOf: `${QP}:slot_of`, slots: `${QP}:slots`, admitted: `${QP}:admitted`,
  calls: `${QP}:calls`, callReq: `${QP}:call_req`, ctl: `${QP}:ctl`, admits: `${QP}:admits`, req: `${QP}:req`,
};
const QSEQ = 50000;
const QHASH = 'ab'.repeat(32);
const QJTI = '99999999-9999-4999-8999-999999999999';
// 유예는 정본 값(15분) 대신 6시간을 넘긴다: 긴 측정 도중 잴 번호의 차례(약 5분 전)가 유예를 넘겨 EXPIRED로 바뀌지 않게. 값은 셈의 비용에 들지 않는다
const GRACE_MS = 6 * 3600_000;
function queueState(ctx) {
  const now = ctx.now();
  const nowS = Math.floor(now / 1000);
  const log = Array.from({ length: 600 }, (_, i) => [String(40000 + i * 100), String(nowS - 600 + i)]).flat();
  const verify = Array.from({ length: 1000 }, (_, i) => [`${String(i).padStart(4, '0')}${'cd'.repeat(30)}`, `VERIFYING:${now - 60000}:NETWORK`]).flat();
  const slots = Array.from({ length: 3000 }, (_, i) => [String(now + 300000), `slot-${i}`]).flat();
  const slotOf = Array.from({ length: 3000 }, (_, i) => [`${String(i).padStart(4, '0')}${'ef'.repeat(30)}`, `slot-${i}`]).flat();
  const soon = Array.from({ length: 200 }, (_, i) => [String(60000 + i), `${String(i).padStart(4, '0')}${'aa'.repeat(30)}`]).flat();
  const calls = Array.from({ length: 60 }, (_, i) => [String(94000 + i * 100), `${now - (60 - i) * 1000}:100`]).flat();
  return [
    ['FLUSHALL'],
    ['SET', QK.serving, '100000'],
    ['ZADD', QK.servingLog, ...log],
    ['SET', QK.removed, Buffer.alloc(12500, 0)],
    ['SETBIT', QK.removed, '41234', '1'],
    ['RPUSH', QK.skipped, '1:10:1', '20000:20010:1'],
    ['HSET', QK.verify, ...verify],
    ['HSET', QK.notice, 'saleState', 'ON_SALE'],
    ['HSET', QK.ctl, 'targetNow', '5000'],
    ['ZADD', QK.slots, ...slots],
    ['HSET', QK.slotOf, ...slotOf],
    ['ZADD', QK.soon, ...soon],
    ['ZADD', QK.calls, ...calls],
    ['HSET', QK.admits, ...Array.from({ length: 16 }, (_, i) => [String(i), `${nowS - i}:30`]).flat()],
  ];
}
const precheckCall = () => ({ keys: [QK.serving, QK.servingLog, QK.removed, QK.skipped, QK.verify, QK.notice, QK.soon, QK.slotOf, QK.slots], args: [String(QSEQ), '1', QHASH, String(GRACE_MS), '1000', '60000', '10'] });
/** 잴 대기표의 verify 칸과 빠진 번호 비트(다리마다 같은 상태) */
const ticketState = (verify) => (ctx) => (verify === null ? [['HDEL', QK.verify, QHASH], ['SETBIT', QK.removed, String(QSEQ), '0']] : [['HSET', QK.verify, QHASH, verify(ctx)], ['SETBIT', QK.removed, String(QSEQ), '1']]);
const addQueue = (s) => add({ suite: 'queue', seats: 0, base: queueState, ...s });
addQueue({
  name: 'precheck-ok', title: '회차 슬롯 확인 Lua(차례가 온 평범한 대기표)', module: 'admission-lua.ts', script: 'PRECHECK_LUA', old: true,
  expect: (r) => r[0] === 'OK', setup: ticketState(null), call: precheckCall,
});
addQueue({
  name: 'precheck-verifying', title: '회차 슬롯 확인 Lua(추가 검증 중)', module: 'admission-lua.ts', script: 'PRECHECK_LUA', old: true,
  expect: (r) => r[0] === 'VERIFYING', setup: ticketState((ctx) => `VERIFYING:${ctx.now() - 60000}:NETWORK`), call: precheckCall,
});
// 옛 판은 PASSED를 받지 않고(REMOVED) 일이 달라 절대값만 잰다
addQueue({
  name: 'precheck-passed', title: '회차 슬롯 확인 Lua(빠진 번호지만 통과, 유예는 통과부터)', module: 'admission-lua.ts', script: 'PRECHECK_LUA', old: false,
  expect: (r) => r[0] === 'OK', setup: ticketState((ctx) => `PASSED:${ctx.now() - 30000}:NETWORK`), call: precheckCall,
});
{
  const keys = [QK.serving, QK.removed, QK.slots, QK.soon, QK.soonAt, QK.soonFirst, QK.admitted, QK.calls, QK.callReq, QK.ctl, QK.admits, QK.slotOf, QK.req];
  const admitCall = (ctx, v) => ({
    keys: v.side === 'old' ? keys : [...keys, QK.verify],
    args: [String(QSEQ), QHASH, QJTI, String(Math.floor((ctx.now() - 300000) / 1000) * 1000), '0', '300000', '5000', String(ctx.keep), String(ctx.keep), '1', '5', '10', '2700000'],
  });
  // 다리마다 같은 일: 앞 호출이 잡은 자리·처음 요청 비트를 지운다
  const fresh = () => [['ZREM', QK.slots, QJTI], ['HDEL', QK.slotOf, QHASH, `${QHASH}:at`], ['SETBIT', QK.req, String(QSEQ), '0']];
  addQueue({
    name: 'admit-ok', title: '회차 슬롯 입장 Lua(빈자리, 평범한 대기표)', module: 'admission-lua.ts', script: 'ADMIT_LUA', old: true,
    expect: (r) => r[0] === 'ADMITTED', setup: ticketState(null), each: fresh, call: admitCall,
  });
  addQueue({
    name: 'admit-passed', title: '회차 슬롯 입장 Lua(빠진 번호지만 통과)', module: 'admission-lua.ts', script: 'ADMIT_LUA', old: false,
    expect: (r) => r[0] === 'ADMITTED', setup: ticketState((ctx) => `PASSED:${ctx.now() - 30000}:NETWORK`), each: fresh, call: admitCall,
  });
}
addQueue({
  name: 'mark-removed', title: '1인 1순번 위반 표시 Lua(통과 칸 지우기)', module: 'admission-lua.ts', script: 'MARK_REMOVED_LUA', old: true,
  expect: (r) => Number(r) === 1,
  each: (ctx) => [['HSET', QK.verify, QHASH, `PASSED:${ctx.now() - 30000}:NETWORK`], ['SETBIT', QK.removed, String(QSEQ), '0']],
  call: (ctx, v) => (v.side === 'old' ? { keys: [QK.removed], args: [String(QSEQ), String(ctx.keep)] } : { keys: [QK.removed, QK.verify], args: [String(QSEQ), String(ctx.keep), QHASH] }),
});

// ── 재기: SLOWLOG가 적은 EVALSHA 시간만 쓴다 ──────────────────────────────────────────────────────────────────────
const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const containerName = `peaket-lua-compare-${process.pid}`;
let client = null;
const MAX_MISSING = 2;
const tally = { measured: 0, missing: 0 };
const rawLegs = [];
let fillerSha = '';
const cmd = (c) => client.sendCommand(c);
const pipe = (cmds) => Promise.all(cmds.map(cmd));

/**
 * 다리 하나(호출 calls번): 상태를 만들고 대상 호출만 재서 마이크로초 배열을 돌려준다. 답이 예상과 다르면 잘못 재는 것이므로 멈춘다.
 * Lua 가비지 수거는 스크립트 50번마다 한 걸음 돈다. 호출 수가 늘 같으면 그 걸음이 다리의 같은 자리에 묶여 어느 쪽 스크립트가 값을 치르는지가 고정되고(첫 측정의 p99가 그랬다),
 * A/A는 양쪽이 같은 스크립트라 이것을 보지 못한다. 다리 앞에 임의 횟수(0~49번)의 빈 Lua를 불러 수거 위치를 다리마다 흐트러뜨린다
 */
async function runLeg(s, ctx, variant, calls, where = {}) {
  const fill = Math.floor(DITHER() * 50);
  for (let f = 0; f < fill; f++) await cmd(['EVALSHA', fillerSha, '0']);
  if (s.suite === 'seat') await cmd(['XTRIM', K.stream, 'MAXLEN', '1000']);
  await cmd(['SLOWLOG', 'RESET']);
  for (let i = 0; i < calls; i++) {
    if (s.each) await pipe(s.each(ctx, variant));
    const { keys, args } = s.call(ctx, variant);
    const reply = await cmd(['EVALSHA', variant.sha, String(keys.length), ...keys, ...args]);
    if (!s.expect(reply)) throw new Error(`${s.name}/${variant.label}: 답이 예상과 다르다: ${JSON.stringify(reply).slice(0, 300)}`);
  }
  const log = await cmd(['SLOWLOG', 'GET', '-1']);
  const out = [];
  const inOrder = []; // 기록 번호(id) 순서 = 호출 순서(--raw로 호출 자리별로 볼 때만 쓴다)
  for (const e of log) {
    if (String(e[3][0]).toUpperCase() === 'EVALSHA' && e[3][1] === variant.sha) {
      out.push(Number(e[2]));
      inOrder.push([Number(e[0]), Number(e[2])]);
    }
  }
  if (flag('raw')) {
    inOrder.sort((x, y) => x[0] - y[0]);
    rawLegs.push({ name: s.name, variant: variant.label, ...where, us: inOrder.map((x) => x[1]) });
  }
  // 이 서버는 벽시계(POSIX clock_gettime 판)로 시간을 재서 시계가 잠깐 뒤로 가면 한 건이 기록되지 않는 일이 드물게 있다. 다리마다 MAX_MISSING건까지만 봐주고 수를 남긴다
  const missing = calls - out.length;
  if (missing < 0 || missing > MAX_MISSING) {
    const seen = {};
    for (const e of log) seen[String(e[3][0]).toUpperCase()] = (seen[String(e[3][0]).toUpperCase()] ?? 0) + 1;
    throw new Error(`${s.name}/${variant.label}: SLOWLOG에 대상 호출 ${out.length}건, 호출은 ${calls}번이다(기록이 넘쳤거나 하한 ${SLOWLOG_US}µs보다 짧은 호출이 있다). 전체 ${log.length}건 ${JSON.stringify(seen)}`);
  }
  tally.measured += out.length;
  tally.missing += missing;
  return out;
}

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** 묶음 하나(ABBA): 쪽마다 두 다리를 합쳐 p50·p99를 구한다 */
async function runBlock(s, ctx, a, b, calls, track = '') {
  const legs = [a, b, b, a];
  const durations = { a: [], b: [] };
  for (let i = 0; i < legs.length; i++) {
    const d = await runLeg(s, ctx, legs[i], calls, { track, pos: i === 0 || i === 3 ? 'a' : 'b' });
    (i === 0 || i === 3 ? durations.a : durations.b).push(...d);
  }
  const stat = (d) => {
    const sorted = d.sort((x, y) => x - y);
    return { p50: percentile(sorted, 0.5), p99: percentile(sorted, 0.99), max: sorted[sorted.length - 1], n: sorted.length };
  };
  return { a: stat(durations.a), b: stat(durations.b) };
}

// 판정선: A/A(같은 스크립트끼리) 비율을 묶음 단위로 다시 뽑아(부트스트랩) 99%가 들어가는 폭을 잡음으로 삼고, SLOWLOG 눈금(1µs)보다 좁게는 두지 않는다
function bootstrapWidth(blocks, metric, resamples = 4000) {
  const r = rng(20261110);
  const n = blocks.length;
  const widths = [];
  for (let b = 0; b < resamples; b++) {
    const pa = [];
    const pb = [];
    for (let i = 0; i < n; i++) {
      const k = Math.floor(r() * n);
      pa.push(blocks[k].a[metric]);
      pb.push(blocks[k].b[metric]);
    }
    widths.push(Math.abs(Math.log(median(pb) / median(pa))));
  }
  widths.sort((x, y) => x - y);
  return percentile(widths, 0.99);
}
const summarize = (blocks, metric) => ({ a: median(blocks.map((b) => b.a[metric])), b: median(blocks.map((b) => b.b[metric])) });
const ratioOf = (blocks, metric) => {
  const s = summarize(blocks, metric);
  return s.b / s.a;
};
const pairedRatio = (blocks, metric) => median(blocks.map((b) => b.b[metric] / b.a[metric]));
function thresholds(blocks) {
  const line = {};
  for (const m of ['p50', 'p99']) {
    const value = summarize(blocks, m).a;
    const width = Math.max(bootstrapWidth(blocks, m), Math.log(1 + 1 / value));
    line[m] = { width, ratio: Math.exp(width) };
  }
  return line;
}
const verdict = (ratio, line) => (ratio > line.ratio ? '느림' : ratio < 1 / line.ratio ? '빠름' : '안');
// shebang이 있으면 그 줄 뒤에, 없으면(대기열 Lua) 맨 앞에 끼운다
const wasteLua = (text, count) => {
  const loop = `for __waste_i = 1, ${count} do redis.call('EXISTS', KEYS[1]) end\n`;
  return /^#!lua/.test(text) ? text.replace(/^(#!lua[^\n]*)\n/, `$1\n${loop}`) : `${loop}${text}`;
};

async function scriptVariants(lua, s) {
  const vars = {};
  const load = async (label, side, text) => {
    vars[label] = { label, side, shape: lua.shape[side], text, sha: await cmd(['SCRIPT', 'LOAD', text]) };
  };
  await load('new', 'new', lua.new[s.module][s.script]);
  if (s.old) await load('old', 'old', lua.old[s.module][s.script]);
  return { vars, load };
}

/** 빈 반복 한 번의 값을 재서 약 10%·30%·100% 느린 판을 만든다. 긴 스크립트에서도 잡음보다 크게 재도록 기준의 절반쯤 되는 반복으로 잰다 */
async function calibrateSlow(s, ctx, loaded, calls) {
  const { vars, load } = loaded;
  const warm = await runBlock(s, ctx, vars.new, vars.new, calls);
  const base = median([warm.a.p50, warm.b.p50]);
  const probeLoops = Math.max(100, Math.round((0.5 * base) / 0.45));
  await load('probe', 'new', wasteLua(vars.new.text, probeLoops));
  const probe = await runBlock(s, ctx, vars.new, vars.probe, calls);
  const perLoop = Math.max(0.05, (probe.b.p50 - probe.a.p50) / probeLoops);
  const out = [];
  for (const [label, target] of SLOW_TIERS.map((t) => [`slow${t}`, t / 100])) {
    const loops = target === 0 ? 0 : Math.max(1, Math.round((target * base) / perLoop)); // 0%는 위약 대조(글자만 다르고 일은 같다)
    await load(label, 'new', wasteLua(vars.new.text, loops));
    out.push({ label, target, loops, perLoopUs: perLoop });
  }
  return out;
}

async function runScenario(s, ctx, lua) {
  await pipe((s.base ?? baseState)(ctx));
  if (s.setup) await pipe(s.setup(ctx));
  const calls = s.big ? BIG_CALLS : CALLS;
  const loaded = await scriptVariants(lua, s);
  const { vars } = loaded;
  const tracks = [];
  if (s.old) {
    tracks.push({ name: 'AA1', a: vars.new, b: vars.new }, { name: 'AB', a: vars.old, b: vars.new }, { name: 'AA2', a: vars.new, b: vars.new });
  } else {
    tracks.push({ name: 'ABS', a: vars.new, b: vars.new });
  }
  let slowPlan = null;
  if (s.old && SLOW.has(s.name)) {
    slowPlan = await calibrateSlow(s, ctx, loaded, calls); // 예열을 겸한다
    for (const p of slowPlan) tracks.push({ name: p.label, a: vars.new, b: vars[p.label] });
  } else {
    await runBlock(s, ctx, tracks[0].a, tracks[0].b, calls); // 예열
  }
  const started = Date.now();
  for (const t of tracks) t.blocks = [];
  for (let round = 0; round < BLOCKS; round++) for (const t of tracks) t.blocks.push(await runBlock(s, ctx, t.a, t.b, calls, t.name));
  const result = { name: s.name, title: s.title, seats: s.seats, script: s.script, kind: s.old ? 'compare' : 'absolute', callsPerSide: BLOCKS * 2 * calls, tracks: {} };
  for (const t of tracks) result.tracks[t.name] = { a: t.a.label, b: t.b.label, blocks: t.blocks };
  if (s.old) {
    result.aa = { p50: ratioOf(trackBlocks(result, 'AA1'), 'p50'), p99: ratioOf(trackBlocks(result, 'AA1'), 'p99') };
    result.line = thresholds(trackBlocks(result, 'AA1'));
  }
  if (slowPlan) result.slowPlan = slowPlan;
  console.log(`[끝] ${s.name} (${Math.round((Date.now() - started) / 1000)}초)`);
  return result;
}
const trackBlocks = (r, name) => r.tracks[name].blocks;

function report(results, meta) {
  const us = (x) => (x >= 100 ? x.toFixed(0) : x.toFixed(1));
  const pct = (w) => `±${(100 * (Math.exp(w) - 1)).toFixed(1)}%`;
  const rate = (x) => x.toFixed(3);
  const row = (cells) => `| ${cells.join(' | ')} |`;
  const lines = [`측정: ${meta.startedAt} ~ ${meta.endedAt}, 묶음 ${BLOCKS}, 호출/다리 ${CALLS}(큰 묶음 ${BIG_CALLS}), Valkey ${meta.serverVersion}, 시계 ${meta.monotonicClock}, SLOWLOG 하한 ${SLOWLOG_US}µs, 잰 호출 ${meta.slowlogMeasured}건 가운데 기록이 빠진 호출 ${meta.slowlogMissing}건`, ''];
  const compare = results.filter((r) => r.kind === 'compare');
  lines.push('### 옛 코드 대 새 코드(묶음별 p50·p99의 중앙값, µs)', '');
  lines.push(row(['스크립트', '호출 수(쪽마다)', '옛 p50', '새 p50', 'p50 비율', '옛 p99', '새 p99', 'p99 비율', 'p50 판정선', 'p99 판정선', '판정', '대응 비교 p50', '대응 비교 p99']));
  lines.push(row(Array(13).fill('---')));
  for (const r of compare) {
    const b = trackBlocks(r, 'AB');
    const p50 = summarize(b, 'p50');
    const p99 = summarize(b, 'p99');
    const v50 = verdict(ratioOf(b, 'p50'), r.line.p50);
    const v99 = verdict(ratioOf(b, 'p99'), r.line.p99);
    lines.push(row([`${r.script} ${r.name}`, r.callsPerSide, us(p50.a), us(p50.b), rate(ratioOf(b, 'p50')), us(p99.a), us(p99.b), rate(ratioOf(b, 'p99')), rate(r.line.p50.ratio), rate(r.line.p99.ratio), `${v50}/${v99}`, rate(pairedRatio(b, 'p50')), rate(pairedRatio(b, 'p99'))]));
  }
  lines.push('', '### A/A 잡음(같은 스크립트끼리)', '');
  lines.push(row(['스크립트', 'A/A p50 비율', 'p50 폭(99%)', 'A/A p99 비율', 'p99 폭(99%)', '둘째 A/A p50', '둘째 A/A p99', '둘째 A/A 판정']));
  lines.push(row(Array(8).fill('---')));
  for (const r of compare) {
    const aa2 = trackBlocks(r, 'AA2');
    lines.push(row([r.name, rate(r.aa.p50), pct(r.line.p50.width), rate(r.aa.p99), pct(r.line.p99.width), rate(ratioOf(aa2, 'p50')), rate(ratioOf(aa2, 'p99')), `${verdict(ratioOf(aa2, 'p50'), r.line.p50)}/${verdict(ratioOf(aa2, 'p99'), r.line.p99)}`]));
  }
  lines.push('', '### 새 Lua 절대값(µs, 묶음별 값의 중앙값)', '');
  lines.push(row(['스크립트', '좌석·건', '호출 수', 'p50', 'p99', '가장 오래 걸린 호출']));
  lines.push(row(Array(6).fill('---')));
  for (const r of results.filter((x) => x.kind === 'absolute')) {
    const b = trackBlocks(r, 'ABS');
    const p50s = b.flatMap((x) => [x.a.p50, x.b.p50]);
    const p99s = b.flatMap((x) => [x.a.p99, x.b.p99]);
    const maxOf = Math.max(...b.flatMap((x) => [x.a.max, x.b.max]));
    lines.push(row([r.script, r.seats, r.callsPerSide * 2, us(median(p50s)), us(median(p99s)), us(maxOf)]));
  }
  const slowRows = results.filter((r) => r.slowPlan);
  if (slowRows.length) {
    lines.push('', '### 일부러 느리게 만든 판의 검출(새 코드 대 새 코드 + 빈 반복)', '');
    lines.push(row(['스크립트', '목표', '빈 반복 수', '반복 한 번(µs)', '실제 p50 비율', '실제 p99 비율', 'p50 판정선', 'p99 판정선', '결과']));
    lines.push(row(Array(9).fill('---')));
    for (const r of slowRows) {
      for (const p of r.slowPlan) {
        const b = trackBlocks(r, p.label);
        const v50 = verdict(ratioOf(b, 'p50'), r.line.p50);
        const v99 = verdict(ratioOf(b, 'p99'), r.line.p99);
        lines.push(row([r.name, `+${Math.round(p.target * 100)}%`, p.loops, p.perLoopUs.toFixed(3), rate(ratioOf(b, 'p50')), rate(ratioOf(b, 'p99')), rate(r.line.p50.ratio), rate(r.line.p99.ratio), v50 === '느림' || v99 === '느림' ? `검출(p50 ${v50}, p99 ${v99})` : '놓침']));
      }
    }
  }
  return lines.join('\n');
}

const pickScenarios = () => {
  const inSuite = scenarios.filter((s) => wanted(s.suite));
  return ONLY ? inSuite.filter((s) => ONLY.has(s.name)) : inSuite;
};

/** --help: 시나리오 이름과 묶음만 보인다(Lua를 읽지 않고 컨테이너도 띄우지 않는다) */
function help() {
  console.log('node loadtest/micro/lua-compare.mjs [--suite seat|queue|all] [--base 판] [--head 판|worktree] [--only 이름,…] [--slow 이름,…] [--dry] …(머리 주석 참고)');
  for (const s of scenarios) console.log(`  [${s.suite}] ${s.name}  ${s.title}  (${s.module} ${s.script}, ${s.old === 'auto' ? '옛 판에 있으면 견줌' : s.old ? '옛 판과 견줌' : '절대값만'})`);
}

/** --dry: 두 판의 Lua를 읽어 고른 시나리오마다 스크립트가 있는지만 본다 */
function dryRun(lua) {
  let missing = 0;
  for (const s of pickScenarios()) {
    const has = (side) => typeof lua[side][s.module]?.[s.script] === 'string';
    const ok = has('new') && (!s.old || has('old'));
    if (!ok) missing += 1;
    console.log(`${ok ? '있음' : '없음'} [${s.suite}] ${s.name}: 새 판(${HEAD}) ${has('new') ? 'O' : 'X'}${s.old ? `, 옛 판(${BASE}) ${has('old') ? 'O' : 'X'}` : ''}`);
  }
  if (missing > 0) process.exitCode = 1;
}

let started = false;

async function main() {
  if (flag('help')) return help();
  const lua = { old: await loadLua(BASE), new: await loadLua(HEAD) };
  lua.shape = { old: shapeOf(lua.old), new: shapeOf(lua.new) };
  for (const s of scenarios) if (s.old === 'auto') s.old = typeof lua.old[s.module]?.[s.script] === 'string';
  if (flag('dry')) return dryRun(lua);
  const startedAt = new Date().toISOString();
  started = true;
  docker('run', '-d', '--name', containerName, '-p', '127.0.0.1::6379', IMAGE, 'valkey-server', '--save', '', '--appendonly', 'no');
  const mapped = docker('port', containerName, '6379/tcp').split('\n')[0];
  const port = Number(mapped.slice(mapped.lastIndexOf(':') + 1));
  client = createClient({ url: `redis://127.0.0.1:${port}`, socket: { connectTimeout: 30000 } });
  client.on('error', () => {});
  for (let i = 0; ; i++) {
    try {
      await client.connect();
      await cmd(['PING']);
      break;
    } catch (err) {
      if (i >= 100) throw err;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  await cmd(['CONFIG', 'SET', 'slowlog-log-slower-than', String(SLOWLOG_US)]);
  await cmd(['CONFIG', 'SET', 'slowlog-max-len', '200000']);
  fillerSha = await cmd(['SCRIPT', 'LOAD', '#!lua flags=no-writes\nreturn 1']);
  const server = await cmd(['INFO', 'server']);
  const serverVersion = /valkey_version:(\S+)/.exec(server)?.[1] ?? '?';
  const monotonicClock = /monotonic_clock:([^\r\n]+)/.exec(server)?.[1] ?? '?';
  const [sec, us] = await cmd(['TIME']);
  const offset = Number(sec) * 1000 + Math.floor(Number(us) / 1000) - Date.now();
  const ctx = { now: () => Date.now() + offset, keep: Date.now() + offset + 7 * 86400000 };
  const picked = pickScenarios();
  if (flag('reverse')) picked.reverse(); // 앞 시나리오가 남긴 Lua 상태의 영향을 보려고 순서를 뒤집는다
  console.log(`시나리오 ${picked.length}개, 묶음 ${BLOCKS}, Valkey ${serverVersion}`);
  const results = [];
  for (const s of picked) results.push(await runScenario(s, ctx, lua));
  const meta = { startedAt, endedAt: new Date().toISOString(), suite: SUITE, blocks: BLOCKS, calls: CALLS, bigCalls: BIG_CALLS, base: BASE, head: HEAD, image: IMAGE, serverVersion, monotonicClock, slowlogConfig: { 'slowlog-log-slower-than': SLOWLOG_US, 'slowlog-max-len': 200000 }, slowlogMeasured: tally.measured, slowlogMissing: tally.missing };
  const table = report(results, meta);
  console.log(table);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ meta, results, rawLegs }));
  console.log(`결과 JSON: ${OUT}`);
  if (MD) writeFileSync(MD, `${table}\n`);
}

function cleanup() {
  for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
  if (started && !flag('keep')) {
    try {
      docker('rm', '-f', '-v', containerName);
    } catch {
      // 없으면 그만이다
    }
  }
}
process.on('SIGINT', () => {
  cleanup();
  process.exit(130);
});
process.on('SIGTERM', () => {
  cleanup();
  process.exit(143);
});
try {
  await main();
} finally {
  await client?.quit().catch(() => {});
  cleanup();
}
