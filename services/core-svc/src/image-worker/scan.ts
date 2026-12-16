// F-10-2 악성 코드 검사 태그 해석(계획 docs/review/plans/F-10-2.md §3, ASVS v5.0.0-5.4.3·16.5.3, D-T35 ④).
// 운영 GuardDuty S3 악성코드 보호와 모의 검사기가 같은 태그를 붙인다. NO_THREATS_FOUND만 clean이다.
export const SCAN_TAG_KEY = 'GuardDutyMalwareScanStatus';

export type ScanVerdict = 'CLEAN' | 'THREATS_FOUND' | 'PENDING';

// 태그가 없거나 아직 모르는 값이면 PENDING이다. 검사 결과를 모를 때 clean으로 넘기지 않는
// 보수적 기본값이다.
export function scanVerdict(tags: Record<string, string>): ScanVerdict {
  const value = tags[SCAN_TAG_KEY];
  if (value === 'NO_THREATS_FOUND') return 'CLEAN';
  if (value === 'THREATS_FOUND') return 'THREATS_FOUND';
  return 'PENDING';
}

export interface ScanWaitOptions {
  readTags: () => Promise<Record<string, string>>;
  /** 0이면 한 번만 읽는다(기본 동작). 양의 정수(ms)면 PENDING일 때 그 시한까지 다시 읽는다. */
  waitMs: number;
  /** 다시 읽는 간격(ms, 기본 200). 1 이상의 정수만 받는다. */
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_SCAN_POLL_MS = 200;

/**
 * 검사 태그를 읽어 판정한다. 로컬 데모에서 스캐너가 태그를 붙이기 전에 image-worker가 먼저 부르는
 * 경합을 없애려고 PENDING일 때만 waitMs 시한까지 poll 간격으로 다시 읽는다. 보안 규칙은 그대로다:
 * NO_THREATS_FOUND만 CLEAN, THREATS_FOUND는 바로 거절, 시한까지 태그가 없으면 PENDING(SCAN_PENDING).
 */
export async function awaitScanVerdict(o: ScanWaitOptions): Promise<ScanVerdict> {
  if (!Number.isSafeInteger(o.waitMs) || o.waitMs < 0) throw new RangeError(`waitMs는 0 이상의 정수여야 한다: ${o.waitMs}`);
  const pollMs = o.pollMs ?? DEFAULT_SCAN_POLL_MS;
  if (!Number.isSafeInteger(pollMs) || pollMs < 1) throw new RangeError(`pollMs는 1 이상의 정수여야 한다: ${pollMs}`);
  const now = o.now ?? (() => Date.now());
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let verdict = scanVerdict(await o.readTags());
  if (verdict !== 'PENDING' || o.waitMs === 0) return verdict;
  const deadline = now() + o.waitMs;
  while (verdict === 'PENDING') {
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await sleep(Math.min(pollMs, remaining));
    verdict = scanVerdict(await o.readTags());
  }
  return verdict;
}
