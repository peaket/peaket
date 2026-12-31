// 조사 갈래 시험 시드의 회차 모형. 정본: docs/features/forensic-replay.md §5.5·§8 FX-T1.
// 시드와 크기가 같으면 같은 사건 목록이 나온다. 시계·난수·저장소를 쓰지 않는다.
// 대기열 진입 → 입장 → 좌석 잡기(다시 시도) → 결제·판매 또는 이탈까지 세션마다 사건을 만든다. 비율은 모두 시험용 [가정]이다.
import { sampleExponential, sampleResponse } from './cdf.mjs';
import { Xoshiro128 } from './prng.mjs';

export const SALE_START_ISO = '2026-11-28T09:00:00.000Z';

const GENERATOR_VERSION = 3;
const LOBBY_MS = 10 * 60_000;
const MAX_ADMIT_SPREAD_MS = 15 * 60_000;
const MAX_HOLD_TRIES = 6;
/** 이 번째 시도부터 1인 한도에 걸린다 */
const LIMIT_FROM_TRY = 4;
const SEED_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const BOT_CLASSES = ['VOLUME', 'SPEED', 'ACCOUNT', 'QUEUE'];

/** 0 이상 값의 올림. 린트가 막는 Math.ceil 대신 내림으로 만든다 */
function ceilPositive(value) {
  const floor = Math.floor(value);
  return value === floor ? floor : floor + 1;
}
const roundPositive = (value) => Math.floor(value + 0.5);

function shuffle(items, rng) {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = rng.nextInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
}

function assertBetween(name, value, min, max, integer = true) {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`시드 매개변수가 틀렸다: ${name}은 ${min}~${max}이어야 한다(${value})`);
  }
}

function checkParams({ seed, seats, queueSize, windowMs, botRatio }) {
  if (!SEED_PATTERN.test(seed)) throw new Error('시드 매개변수가 틀렸다: seed는 영문·숫자·._- 1~64자다');
  assertBetween('seats', seats, 1_000, 100_000);
  assertBetween('queueSize', queueSize, 1, 2_000_000);
  assertBetween('windowMs', windowMs, 60_000, 30 * 60_000);
  assertBetween('botRatio', botRatio, 0, 0.6, false);
}

/** 진입은 로비 10분에 고르게 퍼뜨리고 지수분포로 흔든다. 판매 시작(0)을 넘지 않는다 */
function queueEnterTimes(sessionCount, rng) {
  const spread = LOBBY_MS / sessionCount;
  return Array.from({ length: sessionCount }, (_, i) => {
    const jitter = Math.floor(sampleExponential(rng) * spread * 0.4);
    return Math.min(0, -LOBBY_MS + Math.floor((i * LOBBY_MS) / sessionCount) + jitter);
  });
}

/** 사람은 이동통신 70%·와이파이 30%, 봇은 이동통신 45%·와이파이 35%·호스팅 12%·프록시 8% */
function networkOf(bot, unit) {
  if (!bot) return unit < 0.7 ? 'MOBILE' : 'WIFI';
  if (unit < 0.45) return 'MOBILE';
  if (unit < 0.8) return 'WIFI';
  return unit < 0.92 ? 'HOSTING' : 'PROXY';
}

function describeSessions(params, botRng, valueRng) {
  const { queueSize, botRatio } = params;
  const order = Array.from({ length: queueSize }, (_, i) => i);
  shuffle(order, botRng);
  const bots = new Set(order.slice(0, Math.min(queueSize, roundPositive(queueSize * botRatio))));
  return Array.from({ length: queueSize }, (_, session) => {
    const bot = bots.has(session);
    const volume = bot && BOT_CLASSES[botRng.nextInt(BOT_CLASSES.length)] === 'VOLUME';
    return {
      session,
      bot,
      volume,
      firstHoldMs: Math.max(1, roundPositive(sampleResponse(valueRng, bot ? 'bot' : 'human'))),
      // 물량형 봇은 한 기기에서 여덟 세션, 그 밖에는 두 세션을 돌린다
      deviceGroup: 1 + (volume ? session >> 3 : session >> 1),
      netType: networkOf(bot, valueRng.nextUnit()),
    };
  });
}

/** 먼저 온 차례로 좌석의 1.5배까지 입장시켜 좌석을 두고 경합이 생기게 한다. 입장은 시간창 앞 절반에 퍼뜨린다 */
function admissions(params, queueEnter) {
  const count = Math.min(params.queueSize, Math.max(1, ceilPositive(params.seats * 1.5)));
  const spread = Math.min(Math.floor(params.windowMs * 0.5), MAX_ADMIT_SPREAD_MS);
  return queueEnter
    .map((at, session) => ({ at, session }))
    .sort((a, b) => a.at - b.at || a.session - b.session)
    .slice(0, count)
    .map(({ session }, rank) => ({ session, at: Math.floor((rank * spread) / count) }));
}

/** 빈 좌석을 다섯 번까지 골라 본다. 없으면 처음 고른 좌석에서 경합에 진다 */
function pickSeat({ first, seats, freeAt, at, rng }) {
  if (freeAt[first] <= at) return { seat: first, free: true };
  for (let tries = 0; tries < 4; tries += 1) {
    const seat = rng.nextInt(seats);
    if (freeAt[seat] <= at) return { seat, free: true };
  }
  return { seat: first, free: false };
}

/** 잡은 좌석의 끝: 82% 판매, 10% 결제 실패, 8% 이탈. 다시 비는 시각(없으면 Infinity)을 돌려준다 */
function finishHold({ at, session, seat, windowMs, rng, push }) {
  const outcome = rng.nextUnit();
  if (outcome >= 0.92) {
    const endAt = at + 30_000 + rng.nextInt(90_000);
    push(endAt, session, 'HOLD_END', { seat });
    return endAt <= windowMs ? endAt : Number.POSITIVE_INFINITY;
  }
  const payAt = at + 800 + rng.nextInt(2_200);
  push(payAt, session, 'PAY_TRY', { seat });
  if (outcome < 0.82) {
    push(payAt + 800 + rng.nextInt(3_000), session, 'SALE', { seat, result: 'PAID' });
    return Number.POSITIVE_INFINITY;
  }
  const failAt = payAt + 500 + rng.nextInt(2_000);
  push(failAt, session, 'PAY_TRY', { seat, result: 'FAILED' });
  return failAt <= windowMs ? failAt : Number.POSITIVE_INFINITY;
}

/** 물량형 봇은 3~6번, 사람은 1~2번 잡아 본다 */
function triesOf({ bot, volume }, rng) {
  if (volume) return 3 + rng.nextInt(4);
  if (bot) return 1 + rng.nextInt(2);
  return rng.nextUnit() < 0.2 ? 2 : 1;
}

/**
 * 같은 인자면 같은 사건 목록이 나온다. 사건은 시각 차례이고 시각은 판매 시작 기준 밀리초다.
 * @param {{seed: string, seats: number, queueSize: number, windowMs: number, botRatio: number}} params
 * @returns {{tMs: number, kind: string, session: number, seat: number | undefined, result: string, netType: string, deviceGroup: number}[]}
 */
export function generateScenario(params) {
  checkParams(params);
  const { seed, seats, queueSize, windowMs, botRatio } = params;
  const canonical = [seed, GENERATOR_VERSION, seats, queueSize, windowMs, botRatio].join('|');
  const rngOf = (name) => new Xoshiro128(`${canonical}|${name}`);
  const valueRng = rngOf('values');
  const seatRng = rngOf('seats');
  const queueEnter = queueEnterTimes(queueSize, rngOf('queue'));
  const sessions = describeSessions(params, rngOf('bots'), valueRng);

  const events = [];
  const push = (at, session, kind, { seat, result = 'NONE' } = {}) => {
    if (at > windowMs) return;
    const { netType, deviceGroup } = sessions[session];
    events.push({ tMs: at, kind, session, seat, result, netType, deviceGroup });
  };

  queueEnter.forEach((at, session) => push(at, session, 'QUEUE_ENTER'));
  const admitted = admissions(params, queueEnter);
  for (const { session, at } of admitted) push(at, session, 'ADMIT');

  const freeAt = new Float64Array(seats).fill(-1);
  for (const { session, at: admittedAt } of admitted) {
    const who = sessions[session];
    const tries = triesOf(who, valueRng);
    let previous = -1;
    for (let attempt = 0; attempt < Math.min(tries, MAX_HOLD_TRIES); attempt += 1) {
      const at = admittedAt + who.firstHoldMs + attempt * (400 + valueRng.nextInt(1_200));
      if (at > windowMs) break;
      const first = who.volume && previous >= 0 && previous + 1 < seats ? previous + 1 : seatRng.nextInt(seats);
      const { seat, free } = pickSeat({ first, seats, freeAt, at, rng: seatRng });
      const failed = valueRng.nextUnit() < (who.bot ? 0.005 : 0.02);
      const result = !free ? 'CONFLICT' : attempt >= LIMIT_FROM_TRY ? 'LIMIT' : failed ? 'ERROR' : 'HELD';
      push(at, session, 'HOLD_TRY', { seat, result });
      if (result !== 'HELD') continue;
      previous = seat;
      freeAt[seat] = finishHold({ at, session, seat, windowMs, rng: valueRng, push });
    }
  }
  // sort는 안정 정렬이라 같은 시각이면 만든 차례가 남는다
  return events.sort((a, b) => a.tMs - b.tMs);
}
