// 관제 세션의 유휴 시계(POL-019, d5 §7.1 '유휴 만료 경고', FE-T23). 규칙은 파트너 콘솔(ADR-0505 결정 4)과 같다.
// 서버는 유휴 만료를 '마지막 토큰 갱신 + 1시간'으로 센다. 그래서 화면도 마지막으로 서버 세션을 늘린 때(로그인·갱신)를 기준으로 경고·만료를 정하고,
// 사람 입력은 갱신을 해도 되는지만 가른다. 주기 조회와 관제 흐름은 사람 입력이 아니다(ADR-0079 결정 11·12).
// 관제 콘솔은 브라우저 저장소에 화면 설정과 기기 식별값만 두므로(docs/frontend.md §3.12) 탭 사이의 시각은 BroadcastChannel로만 나눈다.
// 첫 화면 묶음이 읽으므로 의존 없이 작게 둔다.

export const IDLE_LIMIT_MS = 60 * 60_000;
export const IDLE_WARN_BEFORE_MS = 2 * 60_000;
export const KEEPALIVE_AFTER_MS = 5 * 60_000;
/** 액세스 토큰의 수명. 서버가 세션을 답했으면 토큰은 이 시간 안에 받은 것이다 */
export const ACCESS_TOKEN_MS = 15 * 60_000;

const CHANNEL = 'peaket.console.clock';
/** 다른 탭에 사람 입력을 알리는 간격. 누를 때마다 알리지 않는다 */
const INPUT_SHARE_MS = 5_000;

export type IdlePhase = 'active' | 'warning' | 'expired';

export function idlePhaseOf(now: number, touchedAt: number): IdlePhase {
  const left = touchedAt + IDLE_LIMIT_MS - now;
  if (left <= 0) return 'expired';
  return left <= IDLE_WARN_BEFORE_MS ? 'warning' : 'active';
}

/** 미리 갱신할 때인가: 마지막 갱신 뒤 사람 입력이 있었고, 갱신한 지 5분이 지났다 */
export const keepAliveDue = (now: number, touchedAt: number, lastInputAt: number): boolean => lastInputAt > touchedAt && now - touchedAt >= KEEPALIVE_AFTER_MS;

/** 문서를 연 것도 사람이 한 일이라 첫 갱신은 허락한다 */
const loadedAt = Date.now();
/** 서버 세션을 마지막으로 늘린 때. 0이면 모른다 */
let touchedAt = 0;
let inputAt = loadedAt;
let sharedInputAt = 0;
const inputListeners = new Set<() => void>();
let channel: BroadcastChannel | undefined;

export const sessionTouchedAt = (): number => touchedAt || loadedAt;

/** 이 문서에서 살아 있는 세션을 본 적이 있는가 */
export const hadSession = (): boolean => touchedAt > 0;

/** 로그인·갱신이 성공했다 */
export function markSessionTouched(at = Date.now()): void {
  if (at <= touchedAt) return;
  touchedAt = at;
  channel?.postMessage({ touchedAt });
}

/** 로그아웃했다 */
export function forgetSessionTouched(): void {
  touchedAt = 0;
}

/** 마지막 사람 입력(이 탭과 다른 탭 가운데 늦은 것) */
export const lastHumanInputAt = (): number => inputAt;

export function markHumanInput(now = Date.now()): void {
  inputAt = Math.max(inputAt, now);
  if (now - sharedInputAt >= INPUT_SHARE_MS) {
    sharedInputAt = now;
    channel?.postMessage({ inputAt });
  }
  for (const fn of [...inputListeners]) fn();
}

/** 다른 탭이 알린 시각. 앞날의 값은 유휴 만료를 미루므로 지금까지로 자른다 */
const timeOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(v, Date.now()) : 0);

/** 같은 세션을 쓰는 다른 탭과 시각을 나눈다. 한 탭에서 일하면 다른 탭도 경고하지 않는다 */
function shareClock(): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const opened = new BroadcastChannel(CHANNEL);
  channel = opened;
  opened.onmessage = ({ data }: MessageEvent<unknown>) => {
    const said = (typeof data === 'object' && data !== null ? data : {}) as { touchedAt?: unknown; inputAt?: unknown };
    touchedAt = Math.max(touchedAt, timeOf(said.touchedAt));
    inputAt = Math.max(inputAt, timeOf(said.inputAt));
  };
  return () => {
    opened.close();
    if (channel === opened) channel = undefined;
  };
}

/** 시계를 돌린다: 이 탭의 사람 입력(누르기·키 입력)마다 onInput을 부르고 다른 탭과 시각을 나눈다. 돌려준 함수로 멈춘다 */
export function runSessionClock(onInput: () => void): () => void {
  const mark = () => markHumanInput();
  const options = { capture: true, passive: true };
  const stopSharing = shareClock();
  inputListeners.add(onInput);
  window.addEventListener('pointerdown', mark, options);
  window.addEventListener('keydown', mark, options);
  return () => {
    stopSharing();
    inputListeners.delete(onInput);
    window.removeEventListener('pointerdown', mark, options);
    window.removeEventListener('keydown', mark, options);
  };
}
