// F-07-12-todo 미처리 이상 표시 개수의 저장소 계약(계획 docs/review/plans/F-07-12-todo.md §1 P-03, §2 AC-03·AC-07, §5, ADR-0506 결정 2).
// 메모리(test/partner-todo-gate.test.ts)와 Drizzle(test-int/partner-todo-gate.int.test.ts)이 같은 경우를 돈다(짝 가짜의 행동 짝).
// gate_flag에는 파트너 칸이 없어 core-svc가 넘긴 회차 ID 목록 안만 센다. 개수 = event_id = ANY(받은 목록) AND status = 'OPEN'.
// 시험 담당이 구현 전에 썼다(ADR-0372). 저장소 메서드 countOpenFlags는 아직 없다.
import type { GateFlagStatus } from '../src/modules/scanner/domain/scanner-gate.js';

/** 시험이 부르는 저장소 메서드(계획 §5: 받은 회차들의 OPEN 개수만). 진짜 저장소가 이 모양으로 구현한다 */
export interface OpenFlagCounter {
  countOpenFlags(eventIds: readonly string[]): Promise<number>;
}

export interface FlagSeed {
  flagId: string;
  eventId: string;
  ticketId: string;
  status: GateFlagStatus;
  createdAtMs: number;
}

export const NOW_MS = Date.parse('2026-12-21T03:00:00.000Z');
/** 이 파트너의 회차 둘(core-svc가 넘기는 목록) */
export const MINE_A = '0194f0c1-0000-7000-8000-0000000009a1';
export const MINE_B = '0194f0c1-0000-7000-8000-0000000009a2';
/** 다른 파트너의 회차(목록에 들지 않는다) */
export const OTHERS = '0194f0c1-0000-7000-8000-0000000009b1';
/** 표시가 하나도 없는 회차 */
export const QUIET = '0194f0c1-0000-7000-8000-0000000009c1';

let seq = 0;
const uuid = (tag: string): string => `0194f0c1-0000-7000-8000-${tag}${String(++seq).padStart(12 - tag.length, '0')}`;
const flag = (eventId: string, status: GateFlagStatus): FlagSeed => ({ flagId: uuid('f'), eventId, ticketId: uuid('d'), status, createdAtMs: NOW_MS - 60_000 });

/** MINE_A에 OPEN 2·OK·SUSPECT·UNDETERMINED, MINE_B에 OPEN 1, OTHERS에 OPEN 4를 심는다 */
export async function seedFlagCases(insert: (f: FlagSeed) => Promise<void>): Promise<void> {
  const rows = [
    flag(MINE_A, 'OPEN'),
    flag(MINE_A, 'OPEN'),
    flag(MINE_A, 'OK'),
    flag(MINE_A, 'SUSPECT'),
    flag(MINE_A, 'UNDETERMINED'),
    flag(MINE_B, 'OPEN'),
    ...[0, 1, 2, 3].map(() => flag(OTHERS, 'OPEN')),
  ];
  for (const r of rows) await insert(r);
}

/** 기대값(계획 AC-03: 자기 회차의 OPEN만) */
export const EXPECTED = { mine: 3, mineA: 2, others: 4, quiet: 0 } as const;
