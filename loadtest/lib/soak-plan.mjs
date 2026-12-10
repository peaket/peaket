// F-08-5-soak-t1: 6시간 purchase 창의 입장 토큰 만료·30초 다시 잡기·좌석 회전 계획.
// 계획: docs/review/plans/F-08-t1-2026-12-11.md §3.1 ④, F-08-5 계획 §6.1~§6.4·§9.
// 정본: docs/verification.md §3.6·V-T10, docs/architecture.md §7 NFR-003·NFR-006·NFR-027.
// 근거: docs/review/measurements/F-08-5-soak.md §2·§4·§6 — 45분 입장 토큰 만료, 같은 두 좌석을 5초마다 다시 잡아 409 75.5%.
//
// 이 파일은 k6 없이 Node 시험으로 도는 순수 함수만 둔다. 제품 서비스 코드가 아니다.
// 어떤 토큰도 45분을 넘겨 쓰지 않는다: 36분마다 5,000명 코호트를 바꾼다(계정 50,000개).

/**
 * 코호트 계획 정본 값(F-08-5 계획 §6.1). 10 × 36분 = 360분, 토큰 수명 45분 안이다.
 * 예열 전용 계정 5,000개(50,000..54,999)를 본구간 계정 50,000개(0..49,999)와 가른다(IR-07).
 * 예열 계정은 q:adm 재입장 차단에 걸리지 않게 본구간에 쓰지 않는다.
 */
export const COHORT = Object.freeze({
  cohorts: 10,
  rotateMin: 36,
  usersPerCohort: 5000,
  durationMin: 360,
  tokenLifetimeMin: 45,
  accounts: 50_000,
  warmupAccounts: 5000,
  totalAccounts: 55_000,
});

/** 예열 전용 계정 번호의 시작(50,000). 본구간 계정 0..49,999와 겹치지 않는다 */
export const WARMUP_ACCOUNT_BASE = 50_000;

const int = (v) => (typeof v === 'number' && Number.isInteger(v) ? v : null);

/**
 * 6시간 창의 코호트 창 목록. 각 창은 36분(마지막도 36분)이고 토큰 수명 45분보다 짧다.
 * @returns {{ cohorts: number, rotateMin: number, usersPerCohort: number, durationMin: number, tokenLifetimeMin: number, accounts: number, windows: { index: number, fromMin: number, toMin: number }[] }}
 */
export function cohortPlan() {
  const windows = Array.from({ length: COHORT.cohorts }, (_, index) => ({
    index,
    fromMin: index * COHORT.rotateMin,
    toMin: Math.min((index + 1) * COHORT.rotateMin, COHORT.durationMin),
  }));
  return { ...COHORT, windows };
}

/**
 * 실행 경과 초(초)의 코호트 번호. 0~35:59는 0번, 36:00부터 1번, 5:59:59는 9번, 6:00:00은 실행 밖(null)이다.
 * 음수·숫자가 아닌 값도 null이다.
 * @param {number} sec
 * @returns {number | null}
 */
export function cohortIndexAt(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return null;
  if (sec >= COHORT.durationMin * 60) return null;
  return Math.floor(sec / (COHORT.rotateMin * 60));
}

/**
 * 코호트·자리(slot)의 계정 번호. 0..49,999를 겹치지 않게 한 번씩 준다.
 * @param {number} cohort
 * @param {number} slot
 */
export function accountOf(cohort, slot) {
  if (!Number.isInteger(cohort) || cohort < 0 || cohort >= COHORT.cohorts) throw new RangeError(`코호트 번호는 0~${COHORT.cohorts - 1}이다: ${cohort}`);
  if (!Number.isInteger(slot) || slot < 0 || slot >= COHORT.usersPerCohort) throw new RangeError(`자리 번호는 0~${COHORT.usersPerCohort - 1}이다: ${slot}`);
  return cohort * COHORT.usersPerCohort + slot;
}

/**
 * 예열 전용 계정 번호(50,000..54,999). 본구간 accountOf(0..49,999)와 겹치지 않는다(IR-07).
 * @param {number} slot 0..4,999
 */
export function warmupAccountOf(slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= COHORT.warmupAccounts) {
    throw new RangeError(`예열 자리 번호는 0~${COHORT.warmupAccounts - 1}이다: ${slot}`);
  }
  return WARMUP_ACCOUNT_BASE + slot;
}

/**
 * 한 사람의 사용 간격·필요 회전 수·필요 좌석 수·예상 limit_hit 비율.
 * 30초 다시 잡기 동안 같은 좌석을 다시 잡으면 409(limit_hit)다. 한 사람이 5초마다 잡으면 6자리가 필요하다.
 * 좌석 풀이 모자라면 남은 회전만큼 409가 난다: limitHitRate = 1 − seats ÷ seatsNeeded.
 *
 * 지금 모양(1,000/s·5,000명·2석·50,000석)은 60,000석이 필요해 1/6이 409다. 공식 T1 모양은 1석이라 30,000석으로 0이다.
 * 2석 모양은 참고 실행으로만 남기고 NFR-027 비교에 그 사실을 적는다.
 *
 * @param {{ rate: number, users: number, holdSize?: number, seats?: number, reholdWaitMs?: number }} o
 */
export function purchaseSeatPlan({ rate, users, holdSize = 1, seats = 50_000, reholdWaitMs = 30_000 } = {}) {
  for (const [k, v, lo, hi] of [
    ['rate', rate, 1, 100_000],
    ['users', users, 1, 131_072],
    ['holdSize', holdSize, 1, 4],
  ]) {
    if (!Number.isInteger(v) || v < lo || v > hi) throw new RangeError(`${k}는 ${lo}~${hi} 정수다: ${v}`);
  }
  if (!Number.isInteger(seats) || seats < 1) throw new RangeError(`좌석 수는 1 이상 정수다: ${seats}`);
  if (!Number.isInteger(reholdWaitMs) || reholdWaitMs < 0) throw new RangeError(`다시 잡기 기다림은 0 이상 정수(ms)다: ${reholdWaitMs}`);
  const userIntervalMs = (users / rate) * 1000;
  // 30초를 채우려면 그 안에 서로 다른 회전이 몇 번 필요한가(6번째 뒤 30초가 지나 7번째에 처음 자리로 돌아온다)
  const rotationsNeeded = Math.max(1, Math.ceil(reholdWaitMs / userIntervalMs));
  const seatsNeeded = users * holdSize * rotationsNeeded;
  const feasible = seatsNeeded <= seats;
  const limitHitRate = feasible ? 0 : Math.max(0, 1 - seats / seatsNeeded);
  return { rate, users, holdSize, seats, reholdWaitMs, userIntervalMs, rotationsNeeded, seatsNeeded, feasible, limitHitRate };
}

/** 공식 T1 purchase 모양: 1석·1,000/s·5,000명·30초 다시 잡기·6회전(30,000석, limit_hit 예산 0) */
export function purchaseSoakShape() {
  return purchaseSeatPlan({ rate: 1000, users: 5000, holdSize: 1, seats: 50_000, reholdWaitMs: 30_000 });
}

/**
 * 한 사람의 회차별 좌석(0 이상 좌석 수 미만 정수 번호). 사람마다 `holdSize × rotations` 자리 블록을 쓰고,
 * 회차가 바뀌면 그 안에서 다음 좌석으로 간다. `rotations`번째(7번째 홀드)에 처음 자리로 돌아와
 * 30초가 지난 뒤 같은 좌석을 다시 잡게 한다(그 전에는 절대 같은 좌석을 잡지 않는다).
 * @param {{ user: number, iteration: number, holdSize?: number, seats: number, rotations?: number }} o
 * @returns {number[]}
 */
export function seatPairAt({ user, iteration, holdSize = 1, seats, rotations = 6 } = {}) {
  if (!Number.isInteger(user) || user < 0) throw new RangeError(`사용자 번호는 0 이상 정수다: ${user}`);
  if (!Number.isInteger(iteration) || iteration < 0) throw new RangeError(`회차 번호는 0 이상 정수다: ${iteration}`);
  if (!Number.isInteger(holdSize) || holdSize < 1 || holdSize > 4) throw new RangeError(`한 번에 잡는 좌석은 1~4다: ${holdSize}`);
  if (!Number.isInteger(rotations) || rotations < 1) throw new RangeError(`회전 수는 1 이상 정수다: ${rotations}`);
  if (!Number.isInteger(seats) || seats < 1) throw new RangeError(`좌석 수는 1 이상 정수다: ${seats}`);
  const block = holdSize * rotations;
  if (block > seats) throw new RangeError(`한 사람의 자리 블록(${block})이 좌석 수(${seats})보다 크다`);
  const start = (user * block) % seats;
  const rotation = iteration % rotations;
  return Array.from({ length: holdSize }, (_, k) => (start + rotation * holdSize + k) % seats);
}
