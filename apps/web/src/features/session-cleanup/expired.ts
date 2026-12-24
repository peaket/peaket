// 앱 시작 때 만료된 브라우저 저장물 지우기(docs/frontend.md §3.12 '정리 루틴이 도는 때'·'지우는 때', FE-T13).
// 회차 값은 그 회차 화면을 다시 열 때만 스스로 나이를 본다. 다시 열지 않은 회차의 대기표·참가 토큰(P2)이 남지 않게 셸이 뜰 때 한 번 훑는다.
import type { EnumerableStorage } from './routine.ts';

/** 회차 대기 값(`peaket.queue.{eventId}`·`….resume`)을 두는 가장 긴 시간 [가정] */
const QUEUE_MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;
/** 재입장 대기표의 끝 시각 뒤에 더 두는 시간 [가정] */
const RESUME_SLACK_MS = 24 * 60 * 60 * 1000;
/** 서버 시각 보정값을 쓰는 시간 [가정](shared/lib/clock.ts와 같다) */
const CLOCK_MAX_AGE_MS = 30 * 60 * 1000;

const QUEUE_PREFIX = 'peaket.queue.';
const CLOCK_KEY = 'peaket.clock';

function parse(raw: string | null): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(raw ?? '');
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const tooOld = (at: unknown, now: number, maxAgeMs: number): boolean => typeof at !== 'number' || now - at > maxAgeMs;

/** 만료됐거나 꼴이 틀려 쓸 수 없는 값인가. 이 표가 나이를 정하지 않은 키는 건드리지 않는다 */
function isExpired(key: string, raw: string | null, now: number): boolean {
  if (key === CLOCK_KEY) {
    // 기기 시계로 적은 값이라, 앞날이면 시계가 되감긴 것이고 보정값도 맞지 않는다
    const at = parse(raw)?.sampledAt;
    return tooOld(at, now, CLOCK_MAX_AGE_MS) || (at as number) > now;
  }
  if (!key.startsWith(QUEUE_PREFIX)) return false;
  const v = parse(raw);
  if (!v || tooOld(v.savedAt, now, QUEUE_MAX_AGE_MS)) return true;
  // 끝 시각은 서버 시각이고 여기는 기기 시계다. 시계가 어긋난 기기에서 살아 있는 대기표를 지우지 않게 하루를 더 둔다(정확한 판단은 대기실이 한다)
  return key.endsWith('.resume') && tooOld(v.untilMs, now, RESUME_SLACK_MS);
}

export function sweepExpiredStorage(local: EnumerableStorage | null, now: number): void {
  if (!local) return;
  try {
    const keys = Array.from({ length: local.length }, (_, i) => local.key(i)).filter((k) => k !== null);
    for (const k of keys) if (isExpired(k, local.getItem(k), now)) local.removeItem(k);
  } catch {
    // 저장소를 못 쓰면 다음에 열 때 다시 본다
  }
}
