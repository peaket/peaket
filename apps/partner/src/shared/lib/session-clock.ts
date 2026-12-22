// 파트너 세션의 유휴 시계(POL-019, d5 §6.1 '유휴 만료 경고', ADR-0505 결정 4).
// 서버는 유휴 만료를 '마지막 토큰 갱신 + 1시간'으로 센다(docs/features/identity.md '회전'). 그래서 화면도 사람 입력이 아니라
// 마지막으로 서버 세션을 늘린 때(로그인·갱신 성공)를 기준으로 경고·만료를 정한다. 사람 입력은 갱신을 해도 되는지만 가른다(ADR-0079 결정 11).
// - 만료 2분 전(58분) [가정]에 경고, 60분이면 로그인 화면으로 보낸다(ADR-0505 결정 2).
// - 사람 입력이 있었고 마지막 갱신이 5분 [가정] 넘게 지났으면 미리 갱신해 서버 유휴 시간을 다시 시작한다.
//   API를 부르지 않고 긴 글을 쓰는 동안 서버 세션만 끝나 입력을 잃는 일을 막는다. 조회 주기·자동 저장은 사람 입력이 아니다.
// - 같은 세션을 쓰는 다른 탭과 시각을 localStorage로 나눈다(한 탭에서 일하면 다른 탭도 경고하지 않는다).
// 첫 화면 묶음(셸)이 읽으므로 의존 없이 작게 둔다. 경로 별칭 없이 node 시험이 바로 읽는다.

export const IDLE_LIMIT_MS = 60 * 60_000;
export const IDLE_WARN_BEFORE_MS = 2 * 60_000;
export const KEEPALIVE_AFTER_MS = 5 * 60_000;

const TOUCHED_KEY = 'peaket.partner.sessionTouchedAt';
const INPUT_KEY = 'peaket.partner.lastInputAt';
/** 다른 탭에 사람 입력을 알리는 간격. 누를 때마다 저장소에 쓰지 않는다 */
const INPUT_SHARE_MS = 5_000;

export type IdlePhase = 'active' | 'warning' | 'expired';

/** 마지막으로 서버 세션을 늘린 때(touchedAt)로부터 지금의 단계 */
export function idlePhaseOf(now: number, touchedAt: number): IdlePhase {
  const left = touchedAt + IDLE_LIMIT_MS - now;
  if (left <= 0) return 'expired';
  return left <= IDLE_WARN_BEFORE_MS ? 'warning' : 'active';
}

/** 미리 갱신할 때인가: 마지막 갱신 뒤 사람 입력이 있었고, 갱신한 지 5분이 지났다 */
export function keepAliveDue(now: number, touchedAt: number, lastInputAt: number): boolean {
  return lastInputAt > touchedAt && now - touchedAt >= KEEPALIVE_AFTER_MS;
}

function readStored(key: string): number {
  try {
    const v = Number(globalThis.localStorage?.getItem(key));
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

function writeStored(key: string, v: number): void {
  try {
    globalThis.localStorage?.setItem(key, String(v));
  } catch {
    // 저장소를 못 쓰면 이 탭의 시계만 쓴다
  }
}

// 문서를 연 것은 서버 세션을 늘리지 않는다. 로그인·갱신은 늘 저장소에 적으므로 저장소 값이 있으면 그것이 기준이다
// (그 값이 오래됐으면 서버 세션도 이미 유휴 만료다). 저장소를 못 쓰는 브라우저만 이 문서를 연 때부터 센다.
const loadedAt = Date.now();
let touchedAt = 0;
let inputAt = loadedAt;
let sharedInputAt = 0;
const inputListeners = new Set<() => void>();
let tracking = false;

/** 서버 세션을 마지막으로 늘린 때(이 탭과 다른 탭 가운데 늦은 것) */
export function sessionTouchedAt(): number {
  const t = Math.max(touchedAt, readStored(TOUCHED_KEY));
  return t > 0 ? t : loadedAt;
}

/** 로그인·갱신이 성공했다 */
export function markSessionTouched(now = Date.now()): void {
  touchedAt = Math.max(touchedAt, now);
  writeStored(TOUCHED_KEY, touchedAt);
}

/** 로그아웃했다. 다음에 로그인하는 사람이 앞사람의 시각을 이어받지 않게 지운다 */
export function forgetSessionTouched(): void {
  touchedAt = 0;
  try {
    globalThis.localStorage?.removeItem(TOUCHED_KEY);
  } catch {
    // 저장소를 못 쓰면 지울 것도 없다
  }
}

/** 마지막 사람 입력(이 탭과 다른 탭 가운데 늦은 것) */
export function lastHumanInputAt(): number {
  return Math.max(inputAt, readStored(INPUT_KEY));
}

export function markHumanInput(now = Date.now()): void {
  inputAt = Math.max(inputAt, now);
  if (now - sharedInputAt >= INPUT_SHARE_MS) {
    sharedInputAt = now;
    writeStored(INPUT_KEY, now);
  }
  for (const fn of [...inputListeners]) fn();
}

/** 이 탭의 사람 입력(누르기·키 입력)마다 부른다. 돌려준 함수로 끊는다 */
export function onHumanInput(fn: () => void): () => void {
  inputListeners.add(fn);
  return () => inputListeners.delete(fn);
}

/** 누르기·키 입력을 듣기 시작한다(한 번만) */
export function startActivityTracking(): void {
  if (tracking || typeof window === 'undefined') return;
  tracking = true;
  const mark = () => markHumanInput();
  window.addEventListener('pointerdown', mark, { capture: true, passive: true });
  window.addEventListener('keydown', mark, { capture: true, passive: true });
}
