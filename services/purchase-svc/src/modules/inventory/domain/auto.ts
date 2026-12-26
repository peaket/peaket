// 자동 좌석 배정의 순수 규칙(docs/features/seat-hold.md §3 '자동 좌석 배정 모드', POL-035, FR-050, ADR-0043, BUILD_ORDER HOT-080).
// 후보 목록 만들기·희망 조건 검사·멱등 지문만 둔다. 실제 비트 확인과 홀드는 auto-hold-lua.ts가 한 원자 연산으로 한다.
// 후보의 선호 차례는 판의 기준점(기본은 무대의 무게중심)에 가까운 차례다(좌석의 autoScore, ADR-0608 결정 4). 기준점이 없는 판은 구역 차례·구역 안 거리 차례다.
import { createHash } from 'node:crypto';
import { type HeldHold, MAX_SEATS, type SeatRef } from './hold.js';

/** 희망 조건(openapi HoldRequest.auto). 브라우저가 대기 중 저장했다가 차례가 오면 보낸다 */
export interface AutoCondition {
  firstTierId: string;
  secondTierId?: string;
  count: number;
  /** 휠체어석이 필요한가. 참이면 휠체어석만, 거짓이면 휠체어석을 뺀다 */
  wheelchair: boolean;
  /** 연석이 없을 때 같은 등급의 분리 좌석을 허용하는가 */
  allowSplit: boolean;
}

/** 배정 결과 유형(openapi Hold.assignResult) */
export type AutoAssignResult = 'FIRST' | 'FIRST_SPLIT' | 'SECOND' | 'SECOND_SPLIT';

/**
 * 자동 배정 후보 묶음 하나.
 * - split=false: seats가 곧 하나의 연석 블록이다(길이 = 희망 매수). 그 좌석들이 모두 비어야 잡는다.
 * - split=true: seats는 같은 등급의 낱개 후보들이다. Lua가 앞에서부터 빈 좌석을 희망 매수만큼 고른다.
 */
export interface AutoCandidateGroup {
  assignResult: AutoAssignResult;
  split: boolean;
  seats: readonly SeatRef[];
}

/** 한 회차의 자동 배정 후보 전체(판매 대상 등급 ID와 휠체어석 수를 함께 준다) */
export interface AutoCandidateList {
  groups: readonly AutoCandidateGroup[];
  /** 판매 대상 등급 ID(문자 코드 순) */
  tiers: readonly string[];
  /** 등급 ID → 판매 대상 휠체어석 수(희망 조건 검사용) */
  wheelchairSeats: ReadonlyMap<string, number>;
}

/** SeatStore.holdAuto의 입력. 부르는 쪽(HoldSeats)이 후보 묶음 페이지와 커서를 맞춰 넘긴다 */
export interface AutoHoldInput {
  eventId: string;
  accountId: string;
  purchaseSessionId: string;
  holdId: string;
  idempotencyKey: string;
  /** 희망 조건의 멱등 지문(autoFingerprint) */
  fingerprint: string;
  /** 희망 매수(분리 후보에서 고를 수) */
  count: number;
  /** 이번 페이지의 후보 묶음(최대 AUTO_CANDIDATE_PAGE개). 남은 자리 찾기에서는 고른 묶음들이고, 분리 묶음은 비어 보이는 좌석만 담는다 */
  groups: readonly AutoCandidateGroup[];
  /** groups의 첫 후보 묶음 차례(0부터). 이어 찾기에서는 auto_cur에서 시작한 페이지의 첫 차례고, 남은 자리 찾기에서는 고른 첫 묶음의 차례다 */
  cursor: number;
  /** auto_cur Hash의 칸 이름(등급·매수·휠체어·분리 조건) */
  cursorField: string;
  /** 1인 한도 */
  limit: number;
  /** 회차 키의 만료 시각(판매 종료 + 1일) */
  keepUntilMs: number;
  /** 구매 세션의 홀드 좌석 목록 키의 만료 시각(HoldInput.sessionKeepUntilMs와 같다, ADR-0512) */
  sessionKeepUntilMs: number;
}

/**
 * SeatStore.holdAuto의 결과. 세대 키·멱등·정지는 HoldResult와 같은 차례이고, 그다음 한도 → 후보마다 경합·방금 놓은 좌석 → 끝난 세션이다.
 * - SESSION_ENDED: 고른 묶음이 있는데 구매 세션이 끝났다(HoldResult와 같다). 한도와 빈자리를 먼저 보므로 끝난 세션이 QUOTA_EXCEEDED·NEXT를 받을 수도 있다. 어느 답이든 잡지 않는다.
 * - NEXT: 이번 페이지의 후보가 모두 찼다. nextCursor는 다음 페이지의 첫 후보 묶음 차례다(목록 끝을 넘으면 0으로 돌려준다).
 * - OK·IDEM_REPLAY: seatIndexes는 잡은 좌석 색인(연석이면 좌석 차례, 분리면 고른 차례), assignResult는 배정 결과 유형이다.
 *   OK의 firstInSession은 HoldResult와 같다(직접 선택과 함께 센다).
 */
export type AutoHoldResult =
  | ({ kind: 'OK'; firstInSession: boolean } & HeldHold & { seatIndexes: number[]; assignResult: AutoAssignResult; nextCursor: number })
  | ({ kind: 'IDEM_REPLAY' } & HeldHold & { seatIndexes: number[]; assignResult: AutoAssignResult })
  | { kind: 'NOT_READY' }
  | { kind: 'IDEM_REUSED' }
  | { kind: 'PAUSED' }
  | { kind: 'SESSION_ENDED' }
  | { kind: 'QUOTA_EXCEEDED' }
  | { kind: 'NEXT'; nextCursor: number };

/** 한 번에 Lua에 넘기는 후보 묶음 수(문서 §3 '한 번에 보는 후보는 32개 [가정]까지') */
export const AUTO_CANDIDATE_PAGE = 32;
/** 요청 하나가 이어 찾는 페이지 수. S-T19 측정에서 4페이지(128묶음)는 동시 요청의 공유 커서가 앞서면 빈 블록을 놓쳐 32페이지(1,024묶음)로 늘렸다 */
export const AUTO_CURSOR_PAGES = 32;
/** 이어 찾기가 못 찾은 뒤 남은 자리를 묻는 횟수의 상한 [가정](ADR-0522). 묻기 전마다 비트맵을 새로 읽는다 */
export const AUTO_LEFTOVER_PAGES = 32;
/** 남은 자리를 한 번에 묻는 좌석 수의 상한 [가정](ADR-0522). 분리 묶음은 비어 보이는 좌석만 센다. 분리 묶음 하나가 32석까지라 묶음 수만 세면 Lua 한 번이 1,024석을 받아 샤드를 오래 쓴다 */
export const AUTO_LEFTOVER_SEATS = 128;
/** 한 회차의 후보 묶음 상한. 넘으면 커서가 앞쪽만 돌고, 뒤쪽 좌석은 수동 선택으로 넘어간다(5만 석에서도 1MB 안팎) */
export const AUTO_CANDIDATE_MAX = 16_384;
/** 분리 좌석 후보 묶음 하나에 담는 낱개 좌석 수(한 Lua 호출의 비트 확인 상한과 같다) */
export const AUTO_SPLIT_GROUP_MAX = 32;

/** 희망 조건의 멱등 지문. 같은 조건이면 보낸 차례와 관계없이 같은 값이다(좌석 ID가 없으므로 조건 전체를 넣는다) */
export function autoFingerprint(c: AutoCondition): string {
  return createHash('sha256').update(JSON.stringify([c.firstTierId, c.secondTierId ?? null, c.count, c.wheelchair, c.allowSplit]), 'utf8').digest('hex');
}

/** 희망 조건의 업무 규칙 위반(받는 층이 400/422로 가른다) */
export type AutoConditionProblem =
  /** 그 공연에 없는 등급(400 auto-condition-invalid) */
  | 'UNKNOWN_TIER'
  /** 1·2순위 등급이 같다(422 invalid-auto-condition) */
  | 'SAME_TIER'
  /** 매수가 1인 한도나 좌석 수 상한을 넘는다(422 purchase-limit-exceeded) */
  | 'COUNT_OVER_LIMIT'
  /** 휠체어석이 필요한데 그 등급에 휠체어석이 없다(422 invalid-auto-condition) */
  | 'NO_WHEELCHAIR_SEATS';

/**
 * 희망 조건을 판과 회차 설정으로 검사한다. 등급이 판에 없으면 UNKNOWN_TIER, 1·2순위가 같으면 SAME_TIER,
 * 매수가 1인 한도·MAX_SEATS를 넘으면 COUNT_OVER_LIMIT, 휠체어석이 필요한데 조건의 등급에 휠체어석이 없으면 NO_WHEELCHAIR_SEATS다.
 * @param tiers 판매 대상 등급 ID
 * @param wheelchairSeats 등급 ID → 판매 대상 휠체어석 수
 * @param perAccountLimit 회차 1인 한도
 */
export function autoConditionProblem(c: AutoCondition, tiers: ReadonlySet<string>, wheelchairSeats: ReadonlyMap<string, number>, perAccountLimit: number): AutoConditionProblem | undefined {
  if (!tiers.has(c.firstTierId)) return 'UNKNOWN_TIER';
  if (c.secondTierId !== undefined && !tiers.has(c.secondTierId)) return 'UNKNOWN_TIER';
  if (c.secondTierId !== undefined && c.secondTierId === c.firstTierId) return 'SAME_TIER';
  if (!Number.isSafeInteger(c.count) || c.count < 1 || c.count > MAX_SEATS || c.count > perAccountLimit) return 'COUNT_OVER_LIMIT';
  if (c.wheelchair) {
    if ((wheelchairSeats.get(c.firstTierId) ?? 0) === 0) return 'NO_WHEELCHAIR_SEATS';
    if (c.secondTierId !== undefined && (wheelchairSeats.get(c.secondTierId) ?? 0) === 0) return 'NO_WHEELCHAIR_SEATS';
  }
  return undefined;
}

/** 구역 색인 → 구역 안 거리 → 색인(모두 오름차순). 연석은 이 차례로 이어진 자리에서 찾는다 */
const byPlace = (a: SeatRef, b: SeatRef): number => a.sectionIndex - b.sectionIndex || a.seatOffset - b.seatOffset || a.index - b.index;

const scoreOfSeat = (s: SeatRef): number => s.autoScore ?? 0;
const scoreOfBlock = (block: readonly SeatRef[]): number => block.reduce((n, s) => n + scoreOfSeat(s), 0) / block.length;
const hasScores = (seats: readonly SeatRef[]): boolean => seats.every((s) => s.autoScore !== undefined);

/** 점수가 낮은 차례로 바꾼다. 같으면 앞 차례를 지킨다. 견줄 때마다 셈하지 않게 점수를 먼저 구한다 */
function sortByScore<T>(items: T[], scoreOf: (item: T) => number): void {
  const scores = new Map(items.map((item) => [item, scoreOf(item)]));
  items.sort((a, b) => scores.get(a)! - scores.get(b)!);
}

/**
 * 판매 대상 좌석들로 자동 배정 후보를 만든다.
 * - 1순위 연석 블록 → (분리 허용 시) 1순위 분리 후보 → 2순위 연석 블록 → (분리 허용 시) 2순위 분리 후보 차례다.
 * - 연석 블록은 같은 구역에서 구역 안 거리가 1씩 이어지고, 사이에 줄 바뀜이나 통로(gapBefore)가 없는 좌석들이다. 블록 시작을 한 칸씩 옮기며 만든다(찾는 쪽이 비트로 거른다).
 * - 연석 블록의 차례는 그 좌석들의 점수 평균이 낮은 차례다. 같으면 구역·좌석 차례다. 점수가 없는 판은 구역·좌석 차례다.
 * - 분리 후보는 등급 좌석을 선호 차례로 32개씩 묶는다. 한 묶음에서 희망 매수만큼 빈 좌석을 고른다.
 * - 휠체어 조건이 참이면 휠체어석만, 거짓이면 휠체어석을 뺀다.
 * - 후보가 AUTO_CANDIDATE_MAX를 넘으면 앞에서 자른다(커서가 앞쪽만 돌고 뒤쪽은 수동 선택으로 간다).
 * @param seats 판매 대상 좌석(판매 제외석 없음)
 * @param c 검사한 희망 조건
 * @param tiers 판매 대상 등급 ID
 */
export function autoCandidatesOf(seats: readonly SeatRef[], c: AutoCondition, tiers: ReadonlySet<string>): AutoCandidateList {
  const byTier = new Map<string, SeatRef[]>();
  for (const s of seats) {
    if (!tiers.has(s.tierId)) continue;
    if (c.wheelchair ? s.wheelchair !== true : s.wheelchair === true) continue;
    const list = byTier.get(s.tierId);
    if (list) list.push(s);
    else byTier.set(s.tierId, [s]);
  }
  for (const list of byTier.values()) list.sort(byPlace);
  const groups: AutoCandidateGroup[] = [];
  const addFull = (tier: string, result: AutoAssignResult): void => {
    const list = byTier.get(tier);
    if (!list || list.length < c.count) return;
    const isScored = hasScores(list);
    // 점수가 있으면 뒤쪽 구역에 더 좋은 자리가 있을 수 있어 끝까지 본 뒤 자른다
    const enough = isScored ? Number.POSITIVE_INFINITY : AUTO_CANDIDATE_MAX - groups.length;
    const blocks: SeatRef[][] = [];
    let start = 0;
    while (start + c.count <= list.length && blocks.length < enough) {
      const first = list[start]!;
      const block = [first];
      let ok = true;
      for (let k = 1; k < c.count; k++) {
        const next = list[start + k]!;
        if (next.sectionIndex !== first.sectionIndex || next.seatOffset !== first.seatOffset + k || next.gapBefore === true) {
          ok = false;
          start += k;
          break;
        }
        block.push(next);
      }
      if (ok) {
        blocks.push(block);
        start += 1;
      }
    }
    if (isScored) sortByScore(blocks, scoreOfBlock);
    for (const seats of blocks.slice(0, AUTO_CANDIDATE_MAX - groups.length)) groups.push({ assignResult: result, split: false, seats });
  };
  const addSplit = (tier: string, result: AutoAssignResult): void => {
    const inPlace = byTier.get(tier);
    if (!inPlace || inPlace.length < c.count) return;
    const list = [...inPlace];
    if (hasScores(list)) sortByScore(list, scoreOfSeat);
    for (let start = 0; start < list.length && groups.length < AUTO_CANDIDATE_MAX; start += AUTO_SPLIT_GROUP_MAX) {
      groups.push({ assignResult: result, split: true, seats: list.slice(start, start + AUTO_SPLIT_GROUP_MAX) });
    }
  };
  addFull(c.firstTierId, 'FIRST');
  if (c.allowSplit && c.count > 1) addSplit(c.firstTierId, 'FIRST_SPLIT');
  if (c.secondTierId !== undefined) {
    addFull(c.secondTierId, 'SECOND');
    if (c.allowSplit && c.count > 1) addSplit(c.secondTierId, 'SECOND_SPLIT');
  }
  return { groups: groups.slice(0, AUTO_CANDIDATE_MAX), tiers: [...tiers].sort(), wheelchairSeats: wheelchairSeatsByTier(seats, tiers) };
}

/** 남은 자리 찾기가 고른 묶음 하나 */
export interface LeftoverPick {
  /** 후보 목록에서의 차례(0부터) */
  position: number;
  /** Lua에 넘길 묶음. 분리 묶음이면 비어 보이는 좌석만 담은 새 객체다 */
  group: AutoCandidateGroup;
}

/**
 * 비트맵에서 비어 보이는 후보 묶음을 선호 차례대로 최대 AUTO_CANDIDATE_PAGE개 고른다(남은 자리 찾기, ADR-0522).
 * 연석 묶음은 모든 좌석이, 분리 묶음은 count개 이상의 좌석이 비어야 한다(자동 배정 Lua가 잡는 조건과 같다).
 * 분리 묶음은 비어 보이는 좌석만 선호 차례 그대로 넘긴다. 찬 좌석까지 세면 한 번에 몇 묶음 못 물어, 요청이 몰릴 때 자리가 남았는데 409가 난다.
 * 넘길 좌석 수 합이 AUTO_LEFTOVER_SEATS를 넘게 되면 그 앞에서 멈추되, 적어도 한 묶음은 고른다. 뒤의 작은 묶음을 당겨 넣으면 선호 차례가 바뀌므로 건너뛰지 않는다.
 * @param groups 모든 요청이 함께 쓰는 후보 목록(바꾸지 않는다)
 * @param taken SeatStore.takenSeats의 비트맵. 없는 바이트는 빈 것으로 본다
 * @param skip 이미 물어 다시 고르지 않을 묶음의 차례
 */
export function leftoverPicks(groups: readonly AutoCandidateGroup[], count: number, taken: Uint8Array, skip: ReadonlySet<number>): LeftoverPick[] {
  const free = (s: SeatRef): boolean => ((taken[s.index >> 3] ?? 0) & (0x80 >> (s.index & 7))) === 0;
  /** 넘길 묶음. 맞지 않으면 undefined */
  const askable = (g: AutoCandidateGroup): AutoCandidateGroup | undefined => {
    if (!g.split) return g.seats.every(free) ? g : undefined;
    const seats = g.seats.filter(free);
    return seats.length >= count ? { ...g, seats } : undefined;
  };
  const picks: LeftoverPick[] = [];
  let seats = 0;
  for (let position = 0; position < groups.length && picks.length < AUTO_CANDIDATE_PAGE; position++) {
    const group = skip.has(position) ? undefined : askable(groups[position]!);
    if (!group) continue;
    seats += group.seats.length;
    if (picks.length > 0 && seats > AUTO_LEFTOVER_SEATS) break;
    picks.push({ position, group });
  }
  return picks;
}

/** 후보 목록에서 등급 ID별 휠체어석 수를 센다(희망 조건 검사용) */
export function wheelchairSeatsByTier(seats: readonly SeatRef[], tiers: ReadonlySet<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const s of seats) {
    if (!tiers.has(s.tierId) || s.wheelchair !== true) continue;
    counts.set(s.tierId, (counts.get(s.tierId) ?? 0) + 1);
  }
  return counts;
}
