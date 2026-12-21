// F-07-12-todo 수락 안 한 스태프 초대 개수의 저장소 계약(계획 docs/review/plans/F-07-12-todo.md §1 P-05, §2 AC-04·AC-07, §5).
// 메모리(test/partner-todo-staff.test.ts)와 Drizzle(test-int/partner-todo-staff.int.test.ts)이 같은 경우를 돈다(짝 가짜의 행동 짝).
// 정본: docs/features/identity.md §6.1(현장 스태프 초대: INVITED는 수락 전, 24시간 또는 역할 유효 끝에 만료).
// 개수 = promoter_id = 그 파트너 AND status = 'INVITED' AND invite_expires_at > now AND valid_until > now(계획 P-05 [가정]).
// 시험 담당이 구현 전에 썼다(ADR-0372). 저장소 메서드 countPendingInvitations는 아직 없다.
import { createHash } from 'node:crypto';
import type { NewStaffInvitationRow, StaffAssignmentStatus, StaffAssignmentStore } from '../src/modules/session/domain/staff.js';

/** 시험이 부르는 저장소 메서드(계획 §5: 개수만). 진짜 저장소가 이 모양으로 구현한다 */
export interface PendingInvitationCounter {
  countPendingInvitations(i: { promoterId: string; nowMs: number }): Promise<number>;
}

export const NOW_MS = Date.parse('2026-12-21T03:00:00.000Z');
export const PROMOTER = '0194f0c1-0000-7000-8000-0000000008a1';
export const OTHER_PROMOTER = '0194f0c1-0000-7000-8000-0000000008a2';
export const EMPTY_PROMOTER = '0194f0c1-0000-7000-8000-0000000008a3';
const ADMIN = '0194f0c1-0000-7000-8000-0000000008ad';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let seq = 0;
const uuid = (tag: string): string => `0194f0c1-0000-7000-8000-${tag}${String(++seq).padStart(12 - tag.length, '0')}`;

function invitation(o: { promoterId: string; expiresAtMs: number; validUntilMs?: number }): NewStaffInvitationRow {
  const n = ++seq;
  return {
    assignmentId: uuid('a'),
    // 행마다 회차를 달리해 (회차, 이메일) INVITED 중복 막기에 걸리지 않게 한다
    eventId: uuid('e'),
    promoterId: o.promoterId,
    role: 'gate_staff',
    email: `f0712todo-${n}@example.test`,
    tokenHash: createHash('sha256').update(`f0712todo-token-${n}`, 'utf8').digest('hex'),
    expiresAtMs: o.expiresAtMs,
    invitedBy: ADMIN,
    validFromMs: NOW_MS - DAY,
    validUntilMs: o.validUntilMs ?? NOW_MS + 7 * DAY,
  };
}

/**
 * 세는 것 둘(만료 1시간 뒤, 만료 1ms 뒤)과 세지 않는 것(만료 = now, 지난 만료, 역할 유효 끝 지남, ASSIGNED·REVOKED·EXPIRED, 다른 파트너)을 심는다.
 * 상태는 초대를 만든 뒤 setStatus로 바꾼다(메모리는 행을, Drizzle은 SQL로).
 */
export async function seedInvitationCases(
  store: Pick<StaffAssignmentStore, 'createInvitations'>,
  setStatus: (assignmentId: string, status: StaffAssignmentStatus) => Promise<void>,
): Promise<void> {
  const counted = [invitation({ promoterId: PROMOTER, expiresAtMs: NOW_MS + HOUR }), invitation({ promoterId: PROMOTER, expiresAtMs: NOW_MS + 1 })];
  const notCounted = [
    // AC-04 ② 만료 시각 = now: 만료된 초대는 '수락 안 한 초대'로 세지 않는다
    invitation({ promoterId: PROMOTER, expiresAtMs: NOW_MS }),
    invitation({ promoterId: PROMOTER, expiresAtMs: NOW_MS - HOUR }),
    // AC-04 ③ 초대 만료는 남았지만 역할 유효 끝이 지났다(다시 보내기도 막히는 초대, P-05)
    invitation({ promoterId: PROMOTER, expiresAtMs: NOW_MS + HOUR, validUntilMs: NOW_MS - 1 }),
  ];
  const assigned = invitation({ promoterId: PROMOTER, expiresAtMs: NOW_MS + HOUR });
  const revoked = invitation({ promoterId: PROMOTER, expiresAtMs: NOW_MS + HOUR });
  const expired = invitation({ promoterId: PROMOTER, expiresAtMs: NOW_MS + HOUR });
  // AC-07 다른 파트너의 수락 전 초대 셋
  const other = [0, 1, 2].map(() => invitation({ promoterId: OTHER_PROMOTER, expiresAtMs: NOW_MS + HOUR }));
  for (const row of [...counted, ...notCounted, assigned, revoked, expired, ...other]) {
    const r = await store.createInvitations([row]);
    if (r.result !== 'OK') throw new Error(`시험 초대 ${row.assignmentId}를 넣지 못했다`);
  }
  await setStatus(assigned.assignmentId, 'ASSIGNED');
  await setStatus(revoked.assignmentId, 'REVOKED');
  await setStatus(expired.assignmentId, 'EXPIRED');
}

/** 기대값(정본 identity §6.1과 계획 P-05) */
export const EXPECTED = { promoter: 2, other: 3, empty: 0 } as const;
